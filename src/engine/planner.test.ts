// Planner over a tiny synthetic network: real planning logic, only the data fetches are mocked.
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { NearStop } from '../../shared/types.ts'
import { haversine, walkSec } from '../../shared/geo.ts'
import { nextLines, plan, walkInstead } from './planner.ts'
import type { Draft } from './legs.ts'
import type * as StopsModule from './stops.ts'
import type * as MotModule from './mot.ts'
import { motCallsAt, motLines } from './mot.ts'
import { getStops, nearbyStops } from './stops.ts'
import type { RideStopRow } from './stride.ts'
import type * as TransitModule from './transit.ts'
import { rideStops, rideStopsFrom } from './transit.ts'

vi.mock('./stops.ts', async (orig) => ({
  ...(await orig<typeof StopsModule>()),
  getStops: vi.fn<typeof getStops>(),
  nearbyStops: vi.fn<typeof nearbyStops>(),
}))
vi.mock('./mot.ts', async (orig) => ({
  ...(await orig<typeof MotModule>()),
  motCallsAt: vi.fn<typeof motCallsAt>(),
  motLines: vi.fn<typeof motLines>(),
}))
vi.mock('./transit.ts', async (orig) => ({
  ...(await orig<typeof TransitModule>()),
  rideStops: vi.fn<typeof rideStops>(),
  rideStopsFrom: vi.fn<typeof rideStopsFrom>(),
}))

const M_PER_DEG_LAT = 111_194.93
const FROM = { lat: 32.0, lon: 34.8 }
const TO = { lat: 32.05, lon: 34.8 }
const north = (p: { lat: number; lon: number }, m: number) => ({ lat: p.lat + m / M_PER_DEG_LAT, lon: p.lon })

const STOPS = {
  O1: { id: 1, ...north(FROM, 100) }, // 100m from the origin
  O2: { id: 2, ...north(FROM, 400) },
  O_FAR: { id: 3, ...north(FROM, -900) }, // bus stop too far to walk to
  O_RAIL: { id: 4, ...north(FROM, -900) }, // a rail station at the same distance is fine
  D1: { id: 11, ...north(TO, -150) },
  D_WALK: { id: 12, ...north(TO, -850) }, // past the walking radius, still a fair walk after one ride
  X1: { id: 21, lat: 32.03, lon: 34.8 }, // transfer pair, 50m apart
  X2: { id: 22, ...north({ lat: 32.03, lon: 34.8 }, 50) },
  Z: { id: 31, lat: 32.2, lon: 34.8 }, // far away
  Y1: { id: 41, lat: 32.04, lon: 34.81 }, // a second transfer pair, 50m apart (for three-line routes)
  Y2: { id: 42, ...north({ lat: 32.04, lon: 34.81 }, 50) },
}
type StopName = keyof typeof STOPS
const nameOf = (id: number) => Object.entries(STOPS).find(([, s]) => s.id === id)![0]

/** `08:05` on a date, in Israel time with the given UTC offset. */
const at = (hhmm: string, date = '2026-11-26', off = '+02:00') => new Date(`${date}T${hhmm}:00${off}`).toISOString()
const ms = (s: string) => +new Date(s)

let ROWS: RideStopRow[] = []

function ride(
  id: number,
  route: { id: number; line: number; type?: string },
  stops: [StopName, string, { pickup?: number; dropoff?: number }?][],
  date?: string,
  off?: string,
) {
  const times = stops.map(([, hhmm]) => at(hhmm, date, off))
  stops.forEach(([name, , o], i) => {
    const s = STOPS[name]
    ROWS.push({
      gtfs_ride_id: id,
      gtfs_stop_id: s.id,
      stop_sequence: i + 1,
      arrival_time: times[i]!,
      departure_time: times[i]!,
      pickup_type: o?.pickup ?? 0,
      drop_off_type: o?.dropoff ?? 0,
      shape_dist_traveled: i * 1000,
      gtfs_ride__gtfs_route_id: route.id,
      gtfs_ride__start_time: times[0]!,
      gtfs_stop__code: s.id + 1000,
      gtfs_stop__name: name,
      gtfs_stop__city: 'Test',
      gtfs_stop__lat: s.lat,
      gtfs_stop__lon: s.lon,
      gtfs_route__line_ref: route.line,
      gtfs_route__operator_ref: 3,
      gtfs_route__route_short_name: String(route.line),
      gtfs_route__route_long_name: 'A<->B-1#',
      gtfs_route__agency_name: 'Test',
      gtfs_route__route_type: route.type ?? '3',
    })
  })
}

/** Every day's stops: the same ids and codes (code = id + 1000). */
const byCode = new Map(Object.values(STOPS).map((s) => [s.id + 1000, { ...s, code: s.id + 1000 }]))

/** MOT's timetable window in our files: the days it covers (planner.ts: timetableFor). */
const timetableUntil = (last: string) =>
  vi.mocked(motLines).mockResolvedValue({
    feed: 'test',
    from: '2026-01-01',
    days: Math.round((Date.parse(last) - Date.parse('2026-01-01')) / 86_400_000) + 1,
    agencies: {},
    routes: {},
    stops: {},
  })

beforeEach(() => {
  ROWS = []
  vi.mocked(getStops)
    .mockReset()
    .mockResolvedValue({ date: '2026-11-26', byCode } as never)
  vi.mocked(motLines).mockReset()
  timetableUntil('2027-12-31')
  vi.mocked(nearbyStops)
    .mockReset()
    .mockImplementation(async (lat, lon, radius = 600) =>
      Object.entries(STOPS)
        .map(([name, s]): NearStop => ({
          ...s,
          code: s.id + 1000,
          name,
          city: 'Test',
          dist: Math.round(haversine(lat, lon, s.lat, s.lon)),
        }))
        .filter((s) => s.dist <= radius)
        .toSorted((a, b) => a.dist - b.dist),
    )
  vi.mocked(motCallsAt)
    .mockReset()
    .mockImplementation(async (ids, from, to, filter = {}) =>
      ROWS.filter(
        (r) =>
          ids.includes(r.gtfs_stop_id) &&
          ms(r.arrival_time) >= from &&
          ms(r.arrival_time) <= to &&
          (!filter.routeType || r.gtfs_route__route_type === filter.routeType) &&
          (!filter.shortName || r.gtfs_route__route_short_name === filter.shortName) &&
          (filter.lineRef == null || r.gtfs_route__line_ref === filter.lineRef),
      ),
    )
  vi.mocked(rideStops)
    .mockReset()
    .mockImplementation(async (rideId) =>
      ROWS.filter((r) => r.gtfs_ride_id === rideId)
        .map((r) => ({
          seq: r.stop_sequence,
          stop_id: r.gtfs_stop_id,
          code: r.gtfs_stop__code,
          name: r.gtfs_stop__name,
          city: r.gtfs_stop__city,
          lat: r.gtfs_stop__lat,
          lon: r.gtfs_stop__lon,
          arrival: r.arrival_time,
          departure: r.departure_time,
          dist: r.shape_dist_traveled,
        }))
        .toSorted((a, b) => a.seq - b.seq),
    )
  // Whether a ride's stops come from our files or from Stride is transit.ts's business (transit.test.ts).
  vi.mocked(rideStopsFrom)
    .mockReset()
    .mockImplementation(async (r) => rideStops(r.gtfs_ride_id))
})

const run = (time: string) => plan({ from: FROM, to: TO, time })
const lines = (p: Awaited<ReturnType<typeof plan>>) =>
  p.itineraries.map((i) => i.legs.map((l) => l.route.short_name).join('>'))
const walk100 = walkSec(100) * 1000
const walk150 = walkSec(150) * 1000

describe('plan: direct rides', () => {
  it('builds leave / arrive / duration from walks and the timetable', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:05'],
      ['D1', '08:20'],
    ])
    const p = await run(at('08:00'))
    expect(lines(p)).toEqual(['10'])
    const it0 = p.itineraries[0]!
    expect(it0.leave).toBe(new Date(ms(at('08:05')) - walk100).toISOString())
    expect(it0.arrive).toBe(new Date(ms(at('08:20')) + walk150).toISOString())
    expect(it0.durationMin).toBe(Math.round((ms(it0.arrive) - ms(at('08:00'))) / 60_000))
    expect(it0.transfers).toBe(0)
    expect(it0.walkMeters).toEqual([100, 150])
    expect(p.timetableDate).toBeUndefined()
  })

  it("skips a bus you can't walk to in time and takes the next one", async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:01'],
      ['D1', '08:15'],
    ]) // 100m walk takes ~108s
    ride(1001, { id: 10, line: 10 }, [
      ['O1', '08:10'],
      ['D1', '08:25'],
    ])
    const p = await run(at('08:00'))
    expect(p.itineraries).toHaveLength(1)
    expect(p.itineraries[0]!.legs[0]!.board.time).toBe(at('08:10'))
  })

  it('keeps only the earliest arrival per route', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:05'],
      ['D1', '08:20'],
    ])
    ride(1001, { id: 10, line: 10 }, [
      ['O1', '08:15'],
      ['D1', '08:30'],
    ])
    const p = await run(at('08:00'))
    expect(p.itineraries.map((i) => i.legs[0]!.gtfs_ride_id)).toEqual([1000])
  })

  it('ignores rides going the wrong way', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['D1', '08:05'],
      ['O1', '08:20'],
    ])
    expect((await run(at('08:00'))).itineraries).toEqual([])
  })

  it('respects no-pickup and no-drop-off stops', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:05', { pickup: 1 }],
      ['D1', '08:20'],
    ])
    ride(1100, { id: 11, line: 11 }, [
      ['O1', '08:05'],
      ['D1', '08:20', { dropoff: 1 }],
    ])
    expect((await run(at('08:00'))).itineraries).toEqual([])
  })

  it('boards at the nearest stop when a ride passes several', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O2', '08:03'],
      ['O1', '08:05'],
      ['D1', '08:20'],
    ])
    const leg = (await run(at('08:00'))).itineraries[0]!.legs[0]!
    expect(nameOf(leg.board.stop_id)).toBe('O1')
  })

  it('walks up to 1.2km to rail, but not to a bus stop', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O_FAR', '08:25'],
      ['D1', '08:40'],
    ])
    ride(1100, { id: 11, line: 99, type: '2' }, [
      ['O_RAIL', '08:25'],
      ['D1', '08:40'],
    ])
    const p = await run(at('08:00'))
    expect(p.itineraries.map((i) => i.legs[0]!.route.mode)).toEqual(['train'])
  })

  it('offers one bus with a longer walk at the end (850 m), beside faster routes with a change (#52)', async () => {
    ride(1000, { id: 50, line: 50 }, [
      ['O1', '08:05'],
      ['D_WALK', '08:20'],
    ])
    // A faster way with a change, and a slower bus that stops nowhere near the destination.
    ride(2000, { id: 20, line: 20 }, [
      ['O2', '08:09'],
      ['X1', '08:13'],
    ])
    ride(2100, { id: 21, line: 21 }, [
      ['X2', '08:16'],
      ['D1', '08:20'],
    ])
    const p = await run(at('08:00'))
    expect(lines(p)).toEqual(['20>21', '50'])
    expect(p.itineraries[1]!.walkMeters).toEqual([100, 850])
  })

  it('says which end has no stops nearby', async () => {
    const p = await plan({ from: { lat: 33, lon: 35.5 }, to: TO, time: at('08:00') })
    expect(p).toMatchObject({ itineraries: [], errorCode: 'no-origin-stops' })
    const q = await plan({ from: FROM, to: { lat: 33, lon: 35.5 }, time: at('08:00') })
    expect(q.errorCode).toBe('no-destination-stops')
  })

  it('rejects an unreadable time instead of planning for now', async () => {
    await expect(run('tomorrow')).rejects.toMatchObject({ code: 'bad-input' })
  })
})

describe('plan: one transfer', () => {
  const lineA = () =>
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
      ['Z', '08:40'],
    ])
  const lineB = (line = 30) => {
    ride(3001, { id: 30, line }, [
      ['X2', '08:14'],
      ['D1', '08:24'],
    ]) // leaves before leg 1 even arrives
    ride(3002, { id: 30, line }, [
      ['X2', '08:20'],
      ['D1', '08:30'],
    ])
    ride(3003, { id: 30, line }, [
      ['X2', '08:30'],
      ['D1', '08:40'],
    ])
  }

  it('connects to the first catchable ride and records the next one', async () => {
    lineA()
    lineB()
    const p = await run(at('08:00'))
    expect(lines(p)).toEqual(['20>30'])
    const it0 = p.itineraries[0]!
    const [a, b] = it0.legs
    expect(nameOf(a!.alight.stop_id)).toBe('X1')
    expect(nameOf(b!.board.stop_id)).toBe('X2')
    expect(b!.board.time).toBe(at('08:20'))
    expect(b!.next_departure).toBe(at('08:30'))
    expect(it0.walks[1]).toBe(walkSec(50))
    expect(it0.arrive).toBe(new Date(ms(at('08:30')) + walk150).toISOString())
  })

  it('needs the 90s transfer buffer, not just the walk', async () => {
    lineA()
    // 08:15 arrival + ~54s walk = 08:15:54, but the buffer pushes "ready" to 08:17:24
    ride(3001, { id: 30, line: 30 }, [
      ['X2', '08:16'],
      ['D1', '08:26'],
    ])
    ride(3002, { id: 30, line: 30 }, [
      ['X2', '08:18'],
      ['D1', '08:28'],
    ])
    expect((await run(at('08:00'))).itineraries[0]!.legs[1]!.board.time).toBe(at('08:18'))
  })

  it('never transfers to the same line', async () => {
    lineA()
    lineB(20)
    expect((await run(at('08:00'))).itineraries).toEqual([])
  })

  it('asked for direct rides only, answers without asking for any line’s stops', async () => {
    lineA()
    lineB()
    ride(4000, { id: 40, line: 40 }, [
      ['O1', '08:06'],
      ['D1', '08:35'],
    ])
    const p = await plan({ from: FROM, to: TO, time: at('08:00'), direct: true })
    expect(lines(p)).toEqual(['40'])
    expect(rideStopsFrom).not.toHaveBeenCalled()
    expect(lines(await run(at('08:00')))).toEqual(['20>30', '40'])
  })

  it('finds nothing when the last connection has left', async () => {
    lineA()
    ride(3001, { id: 30, line: 30 }, [
      ['X2', '08:14'],
      ['D1', '08:24'],
    ])
    expect((await run(at('08:00'))).itineraries).toEqual([])
  })
})

describe('plan: which timetable', () => {
  it("uses the requested day's timetable when our files cover it", async () => {
    timetableUntil('2026-11-26')
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:05'],
      ['D1', '08:20'],
    ])
    const p = await run(at('08:00'))
    expect(lines(p)).toEqual(['10'])
    expect(p.timetableDate).toBeUndefined()
  })

  it('plans a day after the timetable window on the same weekday a week back, then shifts the times forward', async () => {
    timetableUntil('2026-11-25')
    ride(
      1000,
      { id: 10, line: 10 },
      [
        ['O1', '08:05'],
        ['D1', '08:20'],
      ],
      '2026-11-19',
    )
    ride(
      2000,
      { id: 20, line: 20 },
      [
        ['O1', '08:05'],
        ['X1', '08:15'],
        ['Z', '08:40'],
      ],
      '2026-11-19',
    )
    ride(
      3002,
      { id: 30, line: 30 },
      [
        ['X2', '08:20'],
        ['D1', '08:35'],
      ],
      '2026-11-19',
    )
    ride(
      3003,
      { id: 30, line: 30 },
      [
        ['X2', '08:30'],
        ['D1', '08:45'],
      ],
      '2026-11-19',
    )
    const p = await run(at('08:00'))
    expect(p.t0).toBe(at('08:00'))
    expect(p.timetableDate).toBe('2026-11-19')
    expect(lines(p)).toEqual(['10', '20>30'])
    const [direct, transfer] = p.itineraries
    expect(direct!.legs[0]!.board.time).toBe(at('08:05'))
    expect(direct!.legs[0]!.ride_start).toBe(at('08:05'))
    expect(direct!.leave).toBe(new Date(ms(at('08:05')) - walk100).toISOString())
    expect(transfer!.legs[1]!.board.time).toBe(at('08:20'))
    expect(transfer!.legs[1]!.next_departure).toBe(at('08:30'))
    // durations don't change with the shift
    expect(direct!.durationMin).toBe(Math.round((ms(direct!.arrive) - ms(at('08:00'))) / 60_000))
  })

  it('goes back several weeks if needed', async () => {
    timetableUntil('2026-11-18')
    ride(
      1000,
      { id: 10, line: 10 },
      [
        ['O1', '08:05'],
        ['D1', '08:20'],
      ],
      '2026-11-12',
    )
    const p = await run(at('08:00'))
    expect(p.timetableDate).toBe('2026-11-12')
    expect(p.itineraries[0]!.legs[0]!.board.time).toBe(at('08:05'))
  })

  it('plans a day weeks ahead on the last week the timetable covers', async () => {
    // The window ends on Tue 1 Dec 2026. Sun 17 Jan 2027 is seven weeks after the last Sunday in it, 29 Nov.
    timetableUntil('2026-12-01')
    {
      ride(
        1000,
        { id: 10, line: 10 },
        [
          ['O1', '08:05'],
          ['D1', '08:20'],
        ],
        '2026-11-29',
      )
      const p = await run(at('08:00', '2027-01-17'))
      expect(p.timetableDate).toBe('2026-11-29')
      expect(lines(p)).toEqual(['10'])
      expect(p.itineraries[0]!.legs[0]!.board.time).toBe(at('08:05', '2027-01-17'))
    }
  })

  it('keeps the wall-clock time across a DST change', async () => {
    // 2026-04-01 is summer time (+03:00); a week earlier was winter time (+02:00)
    timetableUntil('2026-03-31')
    ride(
      1000,
      { id: 10, line: 10 },
      [
        ['O1', '08:05'],
        ['D1', '08:20'],
      ],
      '2026-03-25',
      '+02:00',
    )
    const p = await run(at('08:00', '2026-04-01', '+03:00'))
    expect(p.timetableDate).toBe('2026-03-25')
    expect(p.itineraries[0]!.legs[0]!.board.time).toBe(at('08:05', '2026-04-01', '+03:00'))
  })

  it("counts trips after midnight toward the previous day's service", async () => {
    timetableUntil('2026-11-25')
    expect((await run(at('01:00'))).timetableDate).toBeUndefined()
    expect((await run(at('04:00'))).timetableDate).toBe('2026-11-19')
  })

  it("plans on the requested day when our timetable files can't be read", async () => {
    vi.mocked(motLines).mockResolvedValue(null)
    const p = await run(at('08:00'))
    expect(p.timetableDate).toBeUndefined()
    expect(p.itineraries).toEqual([])
  })
})

describe("plan: the user's own route (via)", () => {
  const runVia = (via: string[]) => plan({ from: FROM, to: TO, time: at('08:00'), via })

  it('plans only on the given line, even when another is faster', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:05'],
      ['D1', '08:20'],
    ])
    ride(1100, { id: 11, line: 11 }, [
      ['O1', '08:10'],
      ['D1', '08:40'],
    ])
    const p = await runVia([' 11 '])
    expect(lines(p)).toEqual(['11'])
    expect(p.itineraries[0]!.id).toMatch(/^my-/)
  })

  it('rides the two lines in the given order, with no direct ride', async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:05'],
      ['D1', '08:20'],
    ])
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['X2', '08:20'],
      ['D1', '08:30'],
    ])
    expect(lines(await runVia(['20', '30']))).toEqual(['20>30'])
    expect((await runVia(['30', '20'])).errorCode).toBe('via-not-near-origin')
  })

  it('says why the route is impossible', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['Z', '08:20'],
      ['D1', '08:30'],
    ]) // never meets line 20
    expect((await runVia(['99'])).errorCode).toBe('via-not-near-origin')
    expect((await runVia(['20'])).errorCode).toBe('via-not-near-destination')
    expect((await runVia(['20', '30'])).errorCode).toBe('via-no-route')
  })

  it('finishes with one more line when the last one named does not get there (someone already on it)', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['X2', '08:20'],
      ['D1', '08:30'],
    ])
    // a line from the change stop that doesn't go to the destination is no use
    ride(4000, { id: 40, line: 40 }, [
      ['X2', '08:18'],
      ['Z', '08:40'],
    ])
    const p = await runVia(['20'])
    expect(lines(p)).toEqual(['20>30'])
    expect(p.itineraries[0]!.id).toMatch(/^my-/)
  })
})

describe('automatic transfer rounds', () => {
  it('keeps a two-line trip even when the feeder travels away from the destination', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['Z', '08:25'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['Z', '08:30'],
      ['D1', '09:05'],
    ])
    expect(lines(await run(at('08:00')))).toEqual(['20>30'])
  })

  it('reaches a fourth line through a feeder, allowing time for each change', async () => {
    const network = await motLines()
    Object.assign(network!.stops, { 1022: [30], 1031: [30, 35], 1041: [35] })
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['X2', '08:20'],
      ['Z', '08:30'],
    ])
    ride(3500, { id: 35, line: 35 }, [
      ['Z', '08:31'],
      ['Y1', '08:40'],
    ])
    ride(4000, { id: 40, line: 40 }, [
      ['Y2', '08:50'],
      ['D1', '09:00'],
    ])
    expect(lines(await run(at('08:00')))).toEqual([])
    ride(3501, { id: 35, line: 35 }, [
      ['Z', '08:35'],
      ['Y1', '08:45'],
    ])
    const p = await run(at('08:00'))
    expect(lines(p)).toEqual(['20>30>35>40'])
    expect(p.itineraries[0]!.walkMeters).toEqual([100, 50, 0, 50, 150])
    ride(5000, { id: 50, line: 50 }, [
      ['O1', '08:10'],
      ['D1', '08:55'],
    ])
    expect(lines(await run(at('08:00')))).toEqual(['50'])
  })
})

describe("plan: the user's own route, more than two lines", () => {
  const runVia = (via: string[]) => plan({ from: FROM, to: TO, time: at('08:00'), via })

  it('automatically finds three lines with a walk at each change', async () => {
    const network = await motLines()
    network!.stops['1022'] = [30]
    network!.stops['1041'] = [30]
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['X2', '08:20'],
      ['Y1', '08:30'],
    ])
    ride(4000, { id: 40, line: 40 }, [
      ['Y2', '08:35'],
      ['D1', '08:45'],
    ])
    const p = await run(at('08:00'))
    expect(lines(p)).toEqual(['20>30>40'])
    const it0 = p.itineraries[0]!
    expect(it0.transfers).toBe(2)
    expect(it0.walkMeters).toEqual([100, 50, 50, 150])
    expect(it0.arrive).toBe(new Date(ms(at('08:45')) + walk150).toISOString())
  })

  it('chains three lines with a walk at each change', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['X2', '08:20'],
      ['Y1', '08:30'],
    ])
    ride(4000, { id: 40, line: 40 }, [
      ['Y2', '08:35'],
      ['D1', '08:45'],
    ])
    const p = await runVia(['20', '30', '40'])
    expect(lines(p)).toEqual(['20>30>40'])
    const it0 = p.itineraries[0]!
    expect(it0.transfers).toBe(2)
    expect(it0.walkMeters).toEqual([100, 50, 50, 150])
    expect(it0.arrive).toBe(new Date(ms(at('08:45')) + walk150).toISOString())
    // a change needs the walk plus a 90 s buffer: a bus leaving right on arrival is missed
    expect((await runVia(['20', '40'])).errorCode).toBe('via-no-route')
  })

  it('waits for the next ride when the first one leaves before you can make the change', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['X2', '08:16'],
      ['D1', '08:26'],
    ]) // 1 min after arriving: too soon
    ride(3001, { id: 30, line: 30 }, [
      ['X2', '08:25'],
      ['D1', '08:35'],
    ])
    const p = await runVia(['20', '30'])
    expect(p.itineraries[0]!.legs[1]!.board.time).toBe(at('08:25'))
  })

  it('refuses more than five lines', async () => {
    await expect(runVia(['1', '2', '3', '4', '5', '6'])).rejects.toThrow(/bad "via"/)
  })
})

describe('next lines for the route builder', () => {
  const next = (via: string[]) => nextLines({ from: FROM, to: TO, time: at('08:00'), via })

  it('first suggests lines leaving near the start, the ones that reach the destination first', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(1000, { id: 10, line: 10 }, [
      ['O2', '08:12'],
      ['D1', '08:30'],
    ])
    ride(5000, { id: 50, line: 50 }, [
      ['Z', '08:05'],
      ['D1', '08:30'],
    ]) // doesn't leave near the start
    const { options } = await next([])
    expect(options.map((o) => [o.name, o.reaches])).toEqual([
      ['10', true],
      ['20', false],
    ])
    expect(options[1]).toMatchObject({ stop: 'O1', depart: at('08:05') })
  })

  it('then suggests lines you can change to where the last line leaves you', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    ride(3000, { id: 30, line: 30 }, [
      ['X2', '08:25'],
      ['D1', '08:35'],
    ])
    ride(6000, { id: 60, line: 60 }, [
      ['X1', '08:30'],
      ['Z', '08:50'],
    ])
    ride(5000, { id: 50, line: 50 }, [
      ['Z', '08:20'],
      ['D1', '08:30'],
    ]) // nowhere near X1
    const { options } = await next(['20'])
    expect(options.map((o) => [o.name, o.reaches])).toEqual([
      ['30', true],
      ['60', false],
    ])
  })

  it('says when the lines so far already fail', async () => {
    ride(2000, { id: 20, line: 20 }, [
      ['O1', '08:05'],
      ['X1', '08:15'],
    ])
    expect(await next(['99'])).toEqual({ options: [], errorCode: 'via-not-near-origin' })
  })

  // The original bug: a day the timetable doesn't cover must not fall back to "now" or to nothing.
  it("suggests lines for a day after the timetable window from last week's, at the requested day's times", async () => {
    timetableUntil('2026-11-25')
    ride(
      1000,
      { id: 10, line: 10 },
      [
        ['O2', '08:12'],
        ['D1', '08:30'],
      ],
      '2026-11-19',
    )
    const { options } = await next([])
    expect(options).toHaveLength(1)
    expect(options[0]).toMatchObject({ name: '10', reaches: true, depart: at('08:12') }) // 26.11, not 19.11
  })

  it('rejects an unreadable time instead of suggesting lines for now', async () => {
    await expect(nextLines({ from: FROM, to: TO, time: 'tomorrow', via: [] })).rejects.toMatchObject({
      code: 'bad-input',
    })
  })
})

describe('walkInstead', () => {
  const stop = (p: { lat: number; lon: number }, time: string) => ({ ...p, time })
  const leg = (board: ReturnType<typeof stop>, alight: ReturnType<typeof stop>) =>
    ({ board, alight }) as unknown as Draft['legs'][number]
  const draft = (a: Draft['legs'][number], b: Draft['legs'][number]): Draft => ({
    legs: [a, b],
    walks: [60, 30, 60],
    walkMeters: [55, 30, 55],
    leave: ms(at('08:00')),
    arrive: ms(at('08:40')),
  })

  it('drops a short last ride the destination is a walk of 10 min or less from', () => {
    const x = north(TO, -400) // 400 m: about 7 min on foot
    const d = draft(
      leg(stop(FROM, at('08:01')), stop(x, at('08:30'))),
      leg(stop(x, at('08:33')), stop(TO, at('08:35'))),
    )
    const w = walkInstead(d, FROM, TO, ms(at('08:00')))
    expect(w.legs).toHaveLength(1)
    expect(w.walks).toEqual([60, walkSec(400)])
    expect(w.arrive).toBe(ms(at('08:30')) + walkSec(400) * 1000)
  })

  it('drops a short first ride when its stop is a short walk from the start, and the second ride can be caught', () => {
    const x = north(FROM, 300)
    const d = draft(
      leg(stop(FROM, at('08:01')), stop(x, at('08:03'))),
      leg(stop(x, at('08:10')), stop(TO, at('08:35'))),
    )
    const w = walkInstead(d, FROM, TO, ms(at('08:00')))
    expect(w.legs).toHaveLength(1)
    expect(w.leave).toBe(ms(at('08:10')) - walkSec(300) * 1000)
    // leaving now would be too late to walk there: the ride stays
    expect(walkInstead(d, FROM, TO, ms(at('08:09'))).legs).toHaveLength(2)
  })

  it('keeps a change when both rides are too long to walk', () => {
    const x = north(FROM, 3000)
    const d = draft(
      leg(stop(FROM, at('08:01')), stop(x, at('08:15'))),
      leg(stop(x, at('08:20')), stop(TO, at('08:35'))),
    )
    expect(walkInstead(d, FROM, TO, ms(at('08:00')))).toBe(d)
  })
})
