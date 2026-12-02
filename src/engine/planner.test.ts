// Planner over a tiny synthetic network: real planning logic, only the data fetches are mocked.
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { NearStop } from '../../shared/types.ts'
import { haversine, walkSec } from './geo.ts'
import { nextLines, plan } from './planner.ts'
import { resetTimetableGaps } from './timetableGaps.ts'
import type * as StopsModule from './stops.ts'
import { nearbyStops, stopsForDate } from './stops.ts'
import type * as StrideModule from './stride.ts'
import { stride, type RideStopRow } from './stride.ts'
import type * as TransitModule from './transit.ts'
import { rideStops, rideStopsAt, rideStopsFrom } from './transit.ts'

vi.mock('./stops.ts', async (orig) => ({
  ...(await orig<typeof StopsModule>()),
  stopsForDate: vi.fn<typeof stopsForDate>(),
  nearbyStops: vi.fn<typeof nearbyStops>(),
}))
vi.mock('./stride.ts', async (orig) => ({ ...(await orig<typeof StrideModule>()), stride: vi.fn<typeof stride>() }))
vi.mock('./transit.ts', async (orig) => ({
  ...(await orig<typeof TransitModule>()),
  rideStopsAt: vi.fn<typeof rideStopsAt>(),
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

beforeEach(() => {
  ROWS = []
  vi.mocked(stopsForDate)
    .mockReset()
    .mockImplementation(async (date) => ({ date, byCode }) as never)
  resetTimetableGaps()
  // Stride's rides of a few lines on a day (timetableGaps.ts): by default they have their stops.
  vi.mocked(stride)
    .mockReset()
    .mockImplementation(async () => [{ start_time: '2026-11-26T06:00:00Z' }] as never)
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
  vi.mocked(rideStopsAt)
    .mockReset()
    .mockImplementation(async (ids, from, to, _ttl, type) =>
      ROWS.filter(
        (r) =>
          ids.includes(r.gtfs_stop_id) &&
          ms(r.arrival_time) >= from &&
          ms(r.arrival_time) <= to &&
          (!type || r.gtfs_route__route_type === type),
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

  describe('a day whose rides Stride sent without their stops', () => {
    const lastWeek = (id: number, line: number, type?: string) =>
      ride(
        id,
        { id: line, line, type },
        [
          ['O1', '08:25'],
          ['D1', '08:40'],
        ],
        '2026-11-19',
      )
    const broken = () => vi.mocked(stride).mockImplementation(async () => [{ start_time: null }] as never)

    it("fills the missing lines in from a week before, at this day's times", async () => {
      broken()
      lastWeek(1100, 116)
      lastWeek(1200, 99, '0')
      // line 55 has its stops this day: last week's ride of it isn't added again
      lastWeek(1300, 55)
      ride(1301, { id: 55, line: 55 }, [
        ['O1', '08:30'],
        ['D1', '08:45'],
      ])
      const p = await run(at('08:00'))
      expect(lines(p).toSorted()).toEqual(['116', '55', '99'])
      const l116 = p.itineraries.find((i) => i.legs[0]!.route.short_name === '116')!.legs[0]!
      expect([l116.board.time, l116.alight.time]).toEqual([at('08:25'), at('08:40')])
      expect(p.itineraries.find((i) => i.legs[0]!.route.short_name === '55')!.legs[0]!.board.time).toBe(at('08:30'))
      expect(p.timetableDate).toBeUndefined()
    })

    it('adds nothing on a day whose rides have their stops', async () => {
      lastWeek(1100, 116)
      expect((await run(at('08:00'))).itineraries).toEqual([])
    })

    it("asks for a moved ride's stops with how far it was moved", async () => {
      broken()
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
      await run(at('08:00'))
      expect(vi.mocked(rideStopsFrom).mock.calls.find(([r]) => r.gtfs_ride_id === 2000)?.[2]).toBe(7 * 24 * 3600_000)
    })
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
  const unpublished = (...dates: string[]) =>
    vi.mocked(stopsForDate).mockImplementation(async (date) => {
      if (dates.includes(date)) throw new Error(`no GTFS for ${date}`)
      return { date } as never
    })

  it("uses the requested day's timetable when it's published", async () => {
    ride(1000, { id: 10, line: 10 }, [
      ['O1', '08:05'],
      ['D1', '08:20'],
    ])
    const p = await run(at('08:00'))
    expect(vi.mocked(stopsForDate).mock.calls[0]![0]).toBe('2026-11-26')
    expect(p.timetableDate).toBeUndefined()
  })

  it('plans an unpublished day on the same weekday a week back, then shifts the times forward', async () => {
    unpublished('2026-11-26')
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
    unpublished('2026-11-26', '2026-11-19')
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

  it('plans a day weeks ahead on a past week, not on the future weeks before it', async () => {
    // Today is 1 Dec 2026 (Israel). Sun 17 Jan 2027 is 47 days ahead: its last four weeks back (10 Jan, 3 Jan,
    // 27 Dec, 20 Dec) are all still in the future, and Stride has no timetable for a future day. The newest
    // Sunday that exists is 29 Nov, seven weeks back.
    vi.useFakeTimers({ now: new Date('2026-12-01T08:00:00Z'), toFake: ['Date'] })
    try {
      vi.mocked(stopsForDate).mockImplementation(async (date) => {
        if (date > '2026-12-01') throw new Error(`no GTFS for ${date}`)
        return { date } as never
      })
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
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the wall-clock time across a DST change', async () => {
    // 2026-04-01 is summer time (+03:00); a week earlier was winter time (+02:00)
    unpublished('2026-04-01')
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
    await run(at('01:00'))
    expect(vi.mocked(stopsForDate).mock.calls[0]![0]).toBe('2026-11-25')
    vi.mocked(stopsForDate).mockClear()
    await run(at('04:00'))
    expect(vi.mocked(stopsForDate).mock.calls[0]![0]).toBe('2026-11-26')
  })

  it('falls back to the current stops index when no recent timetable is published', async () => {
    vi.mocked(stopsForDate).mockRejectedValue(new Error('down'))
    const p = await run(at('08:00'))
    expect(stopsForDate).toHaveBeenCalledTimes(5)
    expect(vi.mocked(nearbyStops).mock.calls[0]![4]).toBeUndefined()
    expect(p.timetableDate).toBeUndefined()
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
})

describe("plan: the user's own route, more than two lines", () => {
  const runVia = (via: string[]) => plan({ from: FROM, to: TO, time: at('08:00'), via })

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

  // The original bug: a day whose timetable isn't published yet must not fall back to "now" or to nothing.
  it("suggests lines for an unpublished day from last week's timetable, at the requested day's times", async () => {
    vi.mocked(stopsForDate).mockImplementation(async (date) => {
      if (date === '2026-11-26') throw new Error('not published')
      return { date } as never
    })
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
