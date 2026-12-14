import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Itinerary, Leg, ReplayDay } from '../../shared/types.ts'
import {
  combineTransfers,
  insights,
  replay,
  riskScore,
  transferRisk,
  transferWait,
  type History,
  type Pass,
} from './insights.ts'
import type * as StrideModule from './stride.ts'
import type { CurlbusVisit } from '../../shared/edge.ts'
import { curlbusStop, stride, type VehicleRow } from './stride.ts'
import type * as TransitModule from './transit.ts'
import { liveVehicles } from './transit.ts'

vi.mock('./stride.ts', async (orig) => ({
  ...(await orig<typeof StrideModule>()),
  stride: vi.fn<typeof stride>(),
  curlbusStop: vi.fn<typeof curlbusStop>(),
}))
vi.mock('./transit.ts', async (orig) => ({
  ...(await orig<typeof TransitModule>()),
  liveVehicles: vi.fn<typeof liveVehicles>(),
}))

const MIN = 60_000
const DAY = 24 * 60 * MIN
const at = (hhmm: string, date = '2026-11-26') => new Date(`${date}T${hhmm}:00+02:00`).toISOString()
const ms = (hhmm: string, date?: string) => +new Date(at(hhmm, date))

function leg(line: number, board: string, alight: string, extra: Partial<Leg> = {}): Leg {
  return {
    route: {
      mode: 'bus',
      short_name: String(line),
      line_ref: line,
      operator_ref: 3,
      long_name: '',
      headsign: '',
      agency: '',
      route_type: 3,
    },
    gtfs_ride_id: line * 10,
    ride_start: at(board),
    board: { stop_id: 1, code: 1001, name: 'A', lat: 32, lon: 34.8, seq: 2, dist: 1000, time: at(board) },
    alight: { stop_id: 2, code: 1002, name: 'B', lat: 32.04, lon: 34.8, seq: 9, dist: 5000, time: at(alight) },
    board_offset_sec: 0,
    alight_offset_sec: Math.round((ms(alight) - ms(board)) / 1000),
    scheduled_min: Math.round((ms(alight) - ms(board)) / MIN),
    ...extra,
  }
}

function itin(legs: Leg[], walks: number[], leave = at('08:00')): Itinerary {
  return {
    id: 'x',
    legs,
    walks,
    walkMeters: walks,
    leave,
    arrive: legs.at(-1)!.alight.time,
    durationMin: 0,
    transfers: legs.length - 1,
  }
}

const pass = (
  shift: number,
  board: string,
  rideMin: number | null,
  delayMin = 0,
  alightDelayMin: number | null = 0,
): Pass => ({
  day: '',
  shift,
  boardTs: ms(board),
  alightTs: rideMin == null ? null : ms(board) + rideMin * MIN,
  durationSec: rideMin == null ? null : rideMin * 60,
  delaySec: delayMin * 60,
  alightDelaySec: alightDelayMin == null ? null : alightDelayMin * 60,
})

const hist = (passes: Pass[], p50: number | null = null, pinged = passes.length > 0): History => ({
  passes,
  pinged,
  days: 0,
  samples: 0,
  duration: p50 == null ? null : { p10: p50, p50, p90: p50, min: p50, max: p50 },
  delay: null,
  lineSpeed: null,
  scheduledSec: 0,
})

const W1 = 7 * DAY
const W2 = 14 * DAY

describe('replay', () => {
  const one = itin([leg(10, '08:05', '08:15')], [120, 180])

  it('takes the first bus that actually came after you reached the stop', () => {
    // you reach the stop at 08:02; an 08:01 bus is gone, the 08:07 one is yours
    const [day] = replay(one, [hist([pass(W1, '08:01', 10), pass(W1, '08:07', 12), pass(W1, '08:20', 9)])], [W1])
    expect(day).toMatchObject({ ok: true, estimated: false, totalMin: 22 })
    expect(day!.legs).toEqual([{ wait: 300, ride: 720, estimated: false }])
    expect(day!.arrive).toBe(new Date(ms('08:19') + 180_000).toISOString())
  })

  it('accepts a bus arriving up to 30s before you do', () => {
    const [day] = replay(one, [hist([pass(W1, '08:02', 10)])], [W1])
    expect(day!.ok).toBe(true)
    const [late] = replay(itin([leg(10, '08:05', '08:15')], [151, 180]), [hist([pass(W1, '08:02', 10)])], [W1])
    expect(late).toMatchObject({ ok: false, reason: 'no-later-ride' })
  })

  it('tells "no GPS that day" apart from "no later bus"', () => {
    const days = replay(one, [hist([pass(W1, '08:07', 10)])], [W1, W2])
    expect(days.map((d) => [d.ok, d.reason])).toEqual([
      [true, undefined],
      [false, 'no-data'],
    ])
  })

  it('falls back to the typical ride time when the alight point is missing', () => {
    const [day] = replay(one, [hist([pass(W1, '08:07', null)], 660)], [W1])
    expect(day).toMatchObject({ ok: true, estimated: true })
    expect(day!.legs[0]).toMatchObject({ ride: 660, estimated: true })
  })

  it('does not assume the timetable for a GPS line that just has no usable pings', () => {
    expect(replay(one, [hist([], null, true)], [W1])[0]).toMatchObject({ ok: false, reason: 'no-data' })
  })

  it('assumes the timetable for lines with no GPS feed at all (rail)', () => {
    const [day] = replay(one, [hist([])], [W1])
    expect(day).toMatchObject({ ok: true, estimated: true, totalMin: 18 })
    expect(day!.legs[0]).toMatchObject({ wait: 180, ride: 600, timetable: true })
  })

  it('chains a transfer: walk, then the next real bus of leg 2', () => {
    const two = itin([leg(10, '08:05', '08:15'), leg(20, '08:20', '08:30')], [120, 60, 180])
    // leg 1 actually arrives 08:18; with the 1 min walk you're at the stop 08:19 → the 08:18 bus is missed, take 08:26
    const [day] = replay(
      two,
      [hist([pass(W1, '08:06', 12)]), hist([pass(W1, '08:18', 10), pass(W1, '08:26', 10)])],
      [W1],
    )
    expect(day!.legs.map((l) => l.wait)).toEqual([240, 420])
    expect(day!.totalMin).toBe(39)
  })

  it('chains two transfers on a three-line route', () => {
    const three = itin(
      [leg(10, '08:05', '08:15'), leg(20, '08:20', '08:30'), leg(30, '08:35', '08:45')],
      [0, 60, 60, 0],
    )
    // at stop 2 at 08:16 (wait 4 → 08:20, ride 10) → stop 3 at 08:31, wait 5 for 08:36, ride 10 → 08:46
    const [day] = replay(
      three,
      [hist([pass(W1, '08:05', 10)]), hist([pass(W1, '08:20', 10)]), hist([pass(W1, '08:36', 10)])],
      [W1],
    )
    expect(day).toMatchObject({ ok: true, totalMin: 46 })
    expect(day!.legs.map((l) => l.wait)).toEqual([300, 240, 300]) // left at 08:00
  })

  it('labels each replayed day with its Israel date', () => {
    const night = itin([leg(10, '00:35', '00:45')], [60, 60], at('00:30'))
    expect(replay(night, [hist([])], [W1])[0]!.day).toBe('2026-11-19') // the UTC date would be 2026-11-18
  })
})

describe('transferRisk', () => {
  const two = itin([leg(10, '08:05', '08:15'), leg(20, '08:20', '08:30')], [0, 60, 0])
  const h1 = (...alightDelays: number[]) => hist(alightDelays.map((d) => pass(W1, '08:05', 10, 0, d)))
  const h2 = (...delays: number[]) => hist(delays.map((d) => pass(W1, '08:20', 10, d)))

  it('needs at least two observations on each side', () => {
    expect(transferRisk(h1(0), h2(0, 0), two)).toBeNull()
    expect(transferRisk(h1(0, 0), h2(0), two)).toBeNull()
  })

  it('counts the delay pairs in which you still make the connection', () => {
    // 5 min slack minus 1 min walk: you make it unless leg 1 is ≥4 min later than leg 2
    expect(transferRisk(h1(0, 0), h2(0, 0), two)).toEqual({ successRate: 1, pairs: 4 })
    expect(transferRisk(h1(0, 6), h2(0, 0), two)).toEqual({ successRate: 0.5, pairs: 4 })
    expect(transferRisk(h1(6, 6), h2(3, 0), two)).toEqual({ successRate: 0.5, pairs: 4 }) // a late leg 2 saves you
  })

  it('ignores missing alight delays and rides far from the planned time', () => {
    const far = hist([pass(W1, '09:00', 10, 0, 30), pass(W1, '09:00', 10, 0, 30)])
    expect(transferRisk(far, h2(0, 0), two)).toBeNull()
    expect(
      transferRisk(hist([pass(W1, '08:05', 10, 0, null), pass(W1, '08:05', 10, 0, null)]), h2(0, 0), two),
    ).toBeNull()
  })
})

describe('transferWait', () => {
  const day = (waits: number[], ok = true): ReplayDay => ({
    shift: W1,
    day: '',
    ok,
    legs: waits.map((wait) => ({ wait, ride: 600, estimated: false })),
  })

  it('sums every change on a day, then averages the days that reached the last ride', () => {
    const rep = [day([0, 240, 300]), day([60, 360, 180]), day([0, 120], false)]
    expect(transferWait(rep, 3)).toBe(9) // (540 + 540) / 2 s; the day that stopped after 2 rides is left out
  })

  it('is null for direct routes and when no day reached the last ride', () => {
    expect(transferWait([day([0])], 1)).toBeNull()
    expect(transferWait([day([0, 60], false)], 3)).toBeNull()
  })
})

describe('combineTransfers', () => {
  it('multiplies the known transfers and keeps the thinnest sample', () => {
    expect(combineTransfers([{ successRate: 0.5, pairs: 4 }, null, { successRate: 0.8, pairs: 9 }])).toEqual({
      successRate: 0.4,
      pairs: 4,
    })
    expect(combineTransfers([null, null])).toBeNull()
  })
})

describe('riskScore', () => {
  const summary = {
    typicalMin: null,
    badDayMin: null,
    bestMin: null,
    daysWithData: 0,
    reliability: null,
    transfer: null,
    transferWaitMin: null,
  }
  const one = itin([leg(10, '08:05', '08:15')], [0, 0])

  it('is the scheduled arrival when nothing is known', () => {
    expect(riskScore(one, summary, null)).toBe(ms('08:15'))
  })

  it('prefers the live arrival and adds a quarter of the bad-day tail', () => {
    const live = { arrive: at('08:20'), parts: [], totalMin: 20 }
    expect(riskScore(one, { ...summary, typicalMin: 20, badDayMin: 40 }, live)).toBe(ms('08:20') + 5 * MIN)
  })

  it('without a live estimate, trusts the measured usual trip over the timetable', () => {
    // timetabled 08:00 → 08:15, but on past days it usually took 30 min (bad day 36)
    const slow = { ...one, leave: at('08:00') }
    expect(riskScore(slow, { ...summary, typicalMin: 30, badDayMin: 36 }, null)).toBe(ms('08:30') + 1.5 * MIN)
  })

  it('ranks a route that is usually slow below one the timetable calls a minute slower', () => {
    const a = { ...itin([leg(10, '08:01', '08:15')], [0, 0]), leave: at('08:00') }
    const b = { ...itin([leg(20, '08:01', '08:16')], [0, 0]), leave: at('08:00') }
    const sa = riskScore(a, { ...summary, typicalMin: 30, badDayMin: 36 }, null)
    const sb = riskScore(b, { ...summary, typicalMin: 19, badDayMin: 25 }, null)
    expect(sb).toBeLessThan(sa)
  })

  it('charges a missed transfer the wait for the next ride (how often a bus comes, 15 min, if unknown)', () => {
    const t = (next?: string) =>
      itin([leg(10, '08:05', '08:15'), leg(20, '08:20', '08:30', { next_departure: next })], [0, 0, 0])
    const s = { ...summary, transfer: { successRate: 0.5, pairs: 4 } }
    expect(riskScore(t(at('08:40')), s, null)).toBe(ms('08:30') + 10 * MIN)
    expect(riskScore(t(), s, null)).toBe(ms('08:30') + 7.5 * MIN)
  })

  it('counts a change to a line that comes every 5 min or less as made', () => {
    const t = itin([leg(10, '08:05', '08:15'), leg(20, '08:20', '08:30', { next_departure: at('08:24') })], [0, 0, 0])
    expect(riskScore(t, { ...summary, transfer: { successRate: 0.2, pairs: 4 } }, null)).toBe(ms('08:30'))
  })

  it('charges each transfer of a longer route separately', () => {
    const three = itin(
      [
        leg(10, '08:05', '08:15'),
        leg(20, '08:20', '08:30', { next_departure: at('08:40') }),
        leg(30, '08:35', '08:45'),
      ],
      [0, 0, 0, 0],
    )
    const risks = [
      { successRate: 0.5, pairs: 4 },
      { successRate: 0.75, pairs: 4 },
    ]
    expect(riskScore(three, summary, null, risks)).toBe(ms('08:45') + 10 * MIN + 3.75 * MIN) // 0.5 × 20 min + 0.25 × 15 min
  })
})

describe('insights (GPS measurement and live data)', () => {
  let VEHICLES: VehicleRow[] = []
  /** One past ride: [clock time, metres along the route] GPS pings. */
  const pastRide = (id: number, date: string, start: string, pings: [string, number][], velocity = 20) =>
    pings.forEach(([hhmm, d]) =>
      VEHICLES.push({
        lat: 31, // far from the stops, so the nearest-point fallback never kicks in
        lon: 34,
        bearing: 0,
        velocity,
        recorded_at_time: at(hhmm, date),
        distance_from_journey_start: d,
        siri_route__line_ref: 10,
        siri_ride__id: id,
        siri_ride__vehicle_ref: 'v',
        siri_ride__scheduled_start_time: at(start, date),
      }),
    )
  // board at 1000m, alight at 5000m along the route; scheduled 08:05 → 08:15
  const trip = itin([leg(10, '08:05', '08:15')], [120, 180])

  beforeEach(() => {
    VEHICLES = []
    vi.mocked(stride)
      .mockReset()
      .mockImplementation(
        async (_path, p = {}) =>
          VEHICLES.filter(
            (v) =>
              +new Date(v.siri_ride__scheduled_start_time) >=
                +new Date(String(p.siri_rides__scheduled_start_time_from)) &&
              +new Date(v.siri_ride__scheduled_start_time) <= +new Date(String(p.siri_rides__scheduled_start_time_to)),
          ) as never,
      )
    vi.mocked(curlbusStop).mockReset().mockResolvedValue([])
    vi.mocked(liveVehicles).mockReset().mockResolvedValue({ vehicles: [], avgSpeed: null })
  })
  afterEach(() => vi.useRealTimers())

  it('interpolates when a bus crossed each stop and replays each past week', async () => {
    pastRide(1, '2026-11-19', '08:05', [
      ['08:06', 0],
      ['08:08', 2000],
      ['08:18', 4000],
      ['08:20', 6000],
    ]) // 08:07 → 08:19
    pastRide(2, '2026-11-12', '08:05', [
      ['08:04', 0],
      ['08:06', 2000],
      ['08:14', 4000],
      ['08:16', 6000],
    ]) // 08:05 → 08:15
    const r = await insights(trip, { n: 2 })
    expect(r.legs[0]!.history).toMatchObject({
      days: 2,
      samples: 2,
      duration: { min: 600, max: 720 },
      delay: { p50: 60 },
    })
    expect(r.replay.map((d) => [d.day, d.totalMin])).toEqual([
      ['2026-11-19', 22],
      ['2026-11-12', 18],
    ])
    expect(r.summary).toMatchObject({ typicalMin: 20, bestMin: 18, reliability: 1 })
  })

  it('treats a gap in the GPS as missing data, not as a slow bus', async () => {
    pastRide(1, '2026-11-19', '08:05', [
      ['08:04', 0],
      ['08:20', 2000],
    ]) // 16 min between pings
    const r = await insights(trip, { n: 1 })
    expect(r.legs[0]!.history.samples).toBe(0)
    expect(r.replay[0]).toMatchObject({ ok: false, reason: 'no-data' })
    expect(r.legs[0]!.gps).toBe(true) // the line does report GPS: don't call it a no-GPS line
  })

  it('drops an implausibly short ride (distance glitch) but keeps the boarding time', async () => {
    pastRide(1, '2026-11-19', '08:05', [
      ['08:04', 0],
      ['08:06', 2000],
      ['08:07', 4000],
      ['08:08', 6000],
    ]) // 1.5 min ride
    const r = await insights(trip, { n: 1 })
    expect(r.legs[0]!.history.samples).toBe(0)
    expect(r.replay[0]).toMatchObject({ ok: true, estimated: true })
  })

  it('skips live data for a trip that is not leaving around now', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(ms('05:00'))
    const r = await insights(trip, { n: 1 })
    expect(curlbusStop).not.toHaveBeenCalled()
    expect(r.liveEstimate).toBeNull()
    expect(r.legs[0]!.live).toBeNull()
  })

  it('estimates arrival from the live ETA, typical ride time and congestion', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(ms('08:00'))
    // pings every few minutes, as buses report (a gap over 5 min isn't counted as driving)
    pastRide(1, '2026-11-19', '08:05', [
      ['08:06', 0],
      ['08:08', 2000],
      ['08:13', 3000],
      ['08:18', 4000],
      ['08:20', 6000],
    ])
    pastRide(2, '2026-11-12', '08:05', [
      ['08:04', 0],
      ['08:06', 2000],
      ['08:10', 3000],
      ['08:14', 4000],
      ['08:16', 6000],
    ])
    vi.mocked(curlbusStop).mockResolvedValue([
      { route_id: '99', line_name: '99', operator_id: '3', vehicle_ref: 'other', eta: '2026-11-26 08:03:00+02:00' },
      { route_id: '10', line_name: '10', operator_id: '3', vehicle_ref: 'gone', eta: '2026-11-26 07:50:00+02:00' },
      { route_id: '10', line_name: '10', operator_id: '3', vehicle_ref: 'mine', eta: '2026-11-26 08:09:00+02:00' },
    ] satisfies CurlbusVisit[])
    const fresh = {
      ride_id: 1,
      vehicle_ref: 'mine',
      lat: 0,
      lon: 0,
      bearing: 0,
      velocity: 10,
      recorded_at: at('07:59'),
      scheduled_start: at('08:05'),
    }
    // usually 10 km along the route in 24 min of driving (25 km/h; ride 2's 08:04 ping is before its start): half that now
    vi.mocked(liveVehicles).mockResolvedValue({ vehicles: [fresh], avgSpeed: 12.5 })
    const r = await insights(trip, { n: 2 })
    expect(r.legs[0]!.live).toMatchObject({ congestion: 'heavy', speedRatio: 0.5, activeVehicles: 1 })
    expect(r.legs[0]!.live!.etas.map((e) => e.vehicle_ref)).toEqual(['mine'])
    // board 08:09 (live), ride = typical 11 min × 1.5 for heavy traffic, then a 3 min walk
    expect(r.liveEstimate!.parts[0]).toMatchObject({ board: at('08:09'), source: 'live', factor: 1.5 })
    expect(r.liveEstimate!.arrive).toBe(new Date(ms('08:09') + 11 * 1.5 * MIN + 180_000).toISOString())
  })

  it('leaving now, boards a late bus still reachable before the planned ride (#58)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(ms('07:50'))
    // the 07:45 bus runs late, due 07:53; the planned ride is 08:05; the stop is a 2 min walk
    vi.mocked(curlbusStop).mockResolvedValue([
      { route_id: '10', line_name: '10', operator_id: '3', vehicle_ref: 'late', eta: '2026-11-26 07:53:00+02:00' },
      { route_id: '10', line_name: '10', operator_id: '3', vehicle_ref: 'mine', eta: '2026-11-26 08:06:00+02:00' },
    ] satisfies CurlbusVisit[])
    const now = await insights(trip, { n: 1, now: true })
    expect(now.liveEstimate!.parts[0]).toMatchObject({ board: at('07:53'), source: 'live' })
    // planned for a chosen time: the bus for that time
    const later = await insights(trip, { n: 1 })
    expect(later.liveEstimate!.parts[0]).toMatchObject({ board: at('08:06'), source: 'live' })
  })
})
