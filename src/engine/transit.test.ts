import { describe, expect, it } from 'vite-plus/test'
import {
  departedAt,
  fitShape,
  liveSampleStops,
  lineShortName,
  progress,
  progressKmh,
  routeCities,
  vehiclesFromVisits,
} from './transit.ts'
import { gtfsShortName, lineMatches, lineQuery } from '../../shared/lineQuery.ts'
import type { LiveVisit } from '../../shared/edge.ts'
import type { VehicleRow } from './stride.ts'

describe('routeCities', () => {
  it('reads both end cities from a GTFS long name', () => {
    expect(routeCities("מסוף משה ארנס/רציפים-פתח תקווה<->ת.רק''ל הקוממיות/דרך בגין-בת ים-10")).toEqual([
      'פתח תקווה',
      'בת ים',
    ])
    expect(routeCities('ת. רכבת יבנה מערב-יבנה<->ת. רכבת יבנה מזרח-יבנה-1#')).toEqual(['יבנה', 'יבנה'])
  })
  it('copes with a missing direction suffix or an empty name', () => {
    expect(routeCities('שוק-אופקים<->תחנה-אופקים')).toEqual(['אופקים', 'אופקים'])
    expect(routeCities('')).toEqual([])
  })
})

describe('lineShortName', () => {
  it("names Tel Aviv's Red Line branches R1, R2, R3", () => {
    expect(lineShortName('1', '0', 'תבל')).toBe('R1')
    expect(lineShortName('3', 0, 'תבל')).toBe('R3')
  })
  it('leaves buses and other light rail alone', () => {
    expect(lineShortName('1', '3', 'דן')).toBe('1')
    expect(lineShortName('1', '0', 'כפיר')).toBe('1')
    expect(lineShortName('NaN', '2', 'רכבת ישראל')).toBe('רכבת')
  })
  it('maps R1 back to the GTFS name', () => {
    expect(gtfsShortName('R1')).toBe('1')
    expect(gtfsShortName('r2')).toBe('2')
    expect(gtfsShortName('18א')).toBe('18א')
  })
})

describe('fitShape', () => {
  // a road going east 0→1 km, then back west on the same road to 0.5 km (an out-and-back)
  const lon = (m: number) => 34.8 + m / 94_400
  const coords: [number, number][] = []
  for (let m = 0; m <= 1000; m += 50) coords.push([lon(m), 32])
  for (let m = 950; m >= 500; m -= 50) coords.push([lon(m), 32])

  it('snaps a stop on a road driven twice to the pass its shape distance names', () => {
    const stops = [
      { lat: 32, lon: lon(0), dist: 0 },
      { lat: 32, lon: lon(700), dist: 700 },
      { lat: 32, lon: lon(700), dist: 1300 },
      { lat: 32, lon: lon(500), dist: 1500 },
    ]
    const fit = fitShape(coords, stops)!
    expect(fit.shape.stopIdx).toEqual([0, 14, 26, 30])
  })

  it('snaps in order when stops have no shape distance', () => {
    const stops = [
      { lat: 32, lon: lon(0), dist: null },
      { lat: 32, lon: lon(1000), dist: null },
      { lat: 32, lon: lon(500), dist: null },
    ]
    expect(fitShape(coords, stops)!.shape.stopIdx).toEqual([0, 20, 30])
  })

  it('rejects a shape that a stop is far from', () => {
    expect(fitShape(coords, [{ lat: 32.01, lon: lon(0), dist: null }])).toBeNull()
  })
})

describe('lineQuery', () => {
  it('reads a line number, with or without "קו", and the Red Line branches', () => {
    expect(lineQuery('480')).toEqual({ route_short_name: '480' })
    expect(lineQuery('קו 5א')).toEqual({ route_short_name: '5א' })
    expect(lineQuery('R1')).toMatchObject({ route_short_name: '1', route_type: 0 })
  })
  it('reads the light rail by name, also part-typed', () => {
    expect(lineQuery('רכבת קלה')).toEqual({ route_type: 0 })
    expect(lineQuery('רכבת ק')).toEqual({ route_type: 0 })
    expect(lineQuery('הקו האדום')).toEqual({ route_type: 0 })
    expect(lineQuery('light')).toEqual({ route_type: 0 })
  })
  it('reads every name of the light rail, the way riders write it', () => {
    for (const q of ['הרכבת הקלה', 'רק"ל', 'רק״ל', "רק''ל", 'רק׳׳ל', 'אדום', 'Light rail', 'the red line'])
      expect({ q, line: lineQuery(q) }).toEqual({ q, line: { route_type: 0 } })
  })
  it('leaves places and addresses alone, even ones that contain a light-rail word', () => {
    for (const q of ['קלאוזנר', 'מקלט', 'אדמונד פלג', 'שוק הכרמל', 'הרצל 5', 'Fred', 'Highlight', 'Redwood', 'דיזנגוף'])
      expect({ q, line: lineQuery(q) }).toEqual({ q, line: null })
  })
})

describe('lineMatches: one reading of a line search, for the home page and the my-route picker', () => {
  const lrt = { short_name: 'R1', mode: 'lrt' as const, agency: 'תבל' }
  const jlm = { short_name: '1', mode: 'lrt' as const, agency: 'סיטיפס' }
  const bus = { short_name: '1', mode: 'bus' as const, agency: 'דן' }
  const bus10 = { short_name: '10', mode: 'bus' as const, agency: 'דן' }
  const match = (q: string, prefix = false) =>
    [lrt, jlm, bus, bus10].filter((l) => lineMatches(lineQuery(q)!, l, prefix)).map((l) => `${l.short_name}/${l.mode}`)

  it('finds the light rail by name, in Tel Aviv and Jerusalem, and no bus', () => {
    expect(match('הרכבת הקלה')).toEqual(['R1/lrt', '1/lrt'])
    expect(match('רק״ל', true)).toEqual(['R1/lrt', '1/lrt'])
  })
  it('a number is that line on the home page, and every line starting with it in the picker', () => {
    expect(match('1')).toEqual(['R1/lrt', '1/lrt', '1/bus'])
    expect(match('קו 1', true)).toEqual(['R1/lrt', '1/lrt', '1/bus', '10/bus'])
    expect(match('R1', true)).toEqual(['R1/lrt'])
  })
})

describe('lineDetails for a line opened from a stop with no ride id (known from live arrivals)', () => {
  it("takes the line's ride at that stop nearest to now from our files, asking Stride nothing", async () => {
    const { vi } = await import('vite-plus/test')
    vi.useFakeTimers({ now: new Date('2026-12-01T13:00:00Z'), toFake: ['Date'] }) // 15:00 in Israel
    const asked: string[] = []
    // Rides leave 25608 at 14:26, 15:02 and 15:36 and reach 25609 four minutes later.
    const lineStops = { '23919': [{ c: [25608, 25609], t: [[0, 240]], w: [51_960, 1, 0, 54_120, 1, 0, 56_160, 1, 0] }] }
    const motLines = {
      feed: 'x',
      from: '2026-12-01',
      days: 1,
      agencies: { '5': 'דן' },
      routes: { '23919': [5, '5', 'א-תל אביב<->ב-תל אביב-1#', 3] },
      stops: { '25608': [23919], '25609': [23919] },
    }
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url === '/data/stops.json')
        return Response.json([
          { id: 776, code: 25608, name: 'א', city: 'תל אביב', lat: 32.06, lon: 34.77 },
          { id: 777, code: 25609, name: 'דיזנגוף סנטר', city: 'תל אביב', lat: 32.07, lon: 34.77 },
        ])
      if (url === '/data/mot-lines.json') return Response.json(motLines)
      if (url === `/data/line-stops/${23919 % 256}.json`) return Response.json(lineStops)
      if (url === '/data/shapes/index.json') return Response.json({ feed: 'x', routes: {} })
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
    const { lineDetails } = await import('./transit.ts')
    const { stops } = await lineDetails({ line_ref: 23919, operator_ref: 5, stop_code: 25609 })
    // the 15:02 ride: at the stop at 15:06, the next one there (14:30's left half an hour ago)
    expect(stops.map((x) => [x.code, x.arrival])).toEqual([
      [25608, '2026-12-01T13:02:00.000Z'],
      [25609, '2026-12-01T13:06:00.000Z'],
    ])
    expect(asked.some((u) => u.includes('stride'))).toBe(false)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})

describe("a ride's stops from one of its timetable rows", () => {
  const row = {
    gtfs_ride_id: 9,
    gtfs_route__line_ref: 23919,
    gtfs_stop__code: 25609,
    stop_sequence: 2,
    departure_time: '2026-12-01T13:06:00Z',
  }
  const stops = [
    { id: 776, code: 25608, name: 'א', city: 'תל אביב', lat: 32.06, lon: 34.77 },
    { id: 777, code: 25609, name: 'ב', city: 'תל אביב', lat: 32.07, lon: 34.77 },
  ]

  async function withFiles(lineStops: unknown, strideRows: unknown[] = []) {
    const { vi } = await import('vite-plus/test')
    vi.useFakeTimers({ now: new Date('2026-12-01T13:00:00Z'), toFake: ['Date'] })
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url === '/data/stops.json') return Response.json(stops)
      if (url === `/data/line-stops/${23919 % 256}.json`) return Response.json(lineStops)
      if (url.includes('gtfs_ride_ids=9')) return Response.json(strideRows)
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
    const { rideStopsFrom } = await import('./transit.ts')
    const got = await rideStopsFrom(row as never)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    return { got, asked }
  }

  it("comes from the line's stops in our files, without asking Stride", async () => {
    const { got, asked } = await withFiles({ '23919': [{ c: [25608, 25609], t: [[0, 240]] }] })
    expect(got.map((s) => [s.seq, s.stop_id, s.name, s.arrival])).toEqual([
      [1, 776, 'א', '2026-12-01T13:02:00.000Z'],
      [2, 777, 'ב', '2026-12-01T13:06:00.000Z'],
    ])
    expect(asked.some((u) => u.includes('stride'))).toBe(false)
  })

  it("leaves out a stop the day's list doesn't have, and keeps the rest of the ride", async () => {
    const { got, asked } = await withFiles({ '23919': [{ c: [25608, 25609, 11111], t: [[0, 240, 60]] }] })
    expect(got.map((s) => s.seq)).toEqual([1, 2])
    expect(asked.some((u) => u.includes('stride'))).toBe(false)
  })

  it('asks Stride for a line our files don’t know', async () => {
    const { asked } = await withFiles({})
    expect(asked.some((u) => u.includes('gtfs_ride_ids=9'))).toBe(true)
  })
})

describe("a line's stops from our files alone (lineSketch)", () => {
  const stops = [
    { id: 1, code: 100, name: 'א', city: 'תל אביב', lat: 32.06, lon: 34.77 },
    { id: 2, code: 200, name: 'ב', city: 'תל אביב', lat: 32.07, lon: 34.77 },
    { id: 3, code: 300, name: 'ג', city: 'תל אביב', lat: 32.08, lon: 34.77 },
  ]

  async function sketch(lineStops: unknown, stop?: number) {
    const { vi } = await import('vite-plus/test')
    vi.useFakeTimers({ now: new Date('2026-12-01T13:00:00Z'), toFake: ['Date'] })
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url === '/data/stops.json') return Response.json(stops)
      if (url === `/data/line-stops/${23919 % 256}.json`) return Response.json(lineStops)
      if (url === '/data/shapes/index.json') return Response.json({ feed: 'x', routes: {} })
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
    const { lineSketch } = await import('./transit.ts')
    const got = await lineSketch(23919, stop)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    return { got, asked }
  }

  it('takes the stop sequence through the stop it was opened from, and asks Stride nothing', async () => {
    const files = {
      '23919': [
        { c: [100, 200], t: [[0, 60]] },
        { c: [100, 300], q: [1, 5], t: [[0, 60]] },
      ],
    }
    const { got, asked } = await sketch(files, 300)
    expect(got.stops.map((s) => [s.seq, s.name])).toEqual([
      [1, 'א'],
      [5, 'ג'],
    ])
    expect(got.shape?.coords).toHaveLength(2) // no MOT shape: straight from stop to stop
    expect(asked.some((u) => u.includes('stride'))).toBe(false)
  })

  it("takes the line's most common sequence without a stop, and nothing for a line our files don't know", async () => {
    const files = {
      '23919': [
        { c: [100, 200], t: [[0, 60]] },
        { c: [100, 300], t: [[0, 60]] },
      ],
    }
    expect((await sketch(files)).got.stops.map((s) => s.code)).toEqual([100, 200])
    expect((await sketch({})).got).toEqual({ stops: [], shape: null })
  })
})

describe("a line's average speed (progress)", () => {
  /** A ping of ride `id` at minute `min` past 08:00, `d` metres along the route, reading `velocity` km/h. */
  const ping = (id: number, min: number, d: number | null, velocity = 0, start = 0): VehicleRow => ({
    lat: 32,
    lon: 34.8,
    bearing: 0,
    velocity,
    recorded_at_time: new Date(Date.UTC(2026, 10, 26, 6, min)).toISOString(),
    distance_from_journey_start: d,
    siri_route__line_ref: 1,
    siri_ride__id: id,
    siri_ride__vehicle_ref: 'v',
    siri_ride__scheduled_start_time: new Date(Date.UTC(2026, 10, 26, 6, start)).toISOString(),
  })

  it('is distance along the route over time, so a bus reading 0 km/h at a red light does not sink it', () => {
    // 2 km in 6 min = 20 km/h, though the speedometer read 0 at every ping (lights, stops)
    const rows = [ping(1, 0, 0), ping(1, 2, 500), ping(1, 4, 1200), ping(1, 6, 2000)]
    expect(progressKmh(progress(rows))).toBeCloseTo(20)
  })

  it('leaves out waiting at the terminal before the start, GPS jumps back, and long gaps in the feed', () => {
    const rows = [
      ping(1, 0, 0, 0, 3), // before the ride's start at 08:03
      ping(1, 3, 0, 0, 3),
      ping(1, 6, 1000, 0, 3),
      ping(1, 7, 900, 0, 3), // a jump back
      ping(1, 20, 3000, 0, 3), // 13 min since the last ping: the feed lost it
    ]
    expect(progress(rows)).toEqual({ meters: 1000, seconds: 3 * 60 })
  })

  it('says nothing from under 3 min of driving', () => {
    expect(progressKmh(progress([ping(1, 0, 0), ping(1, 2, 300)]))).toBeNull()
  })
})

describe('liveSampleStops', () => {
  it('asks the end, two thirds and a third of each stop sequence, at most six stops', () => {
    expect(liveSampleStops([{ c: [1, 2, 3, 4, 5, 6, 7, 8, 9] }])).toEqual([9, 6, 3])
    expect(liveSampleStops([{ c: [1, 2] }])).toEqual([2, 1])
    const many = [{ c: [1, 2, 3] }, { c: [4, 5, 6] }, { c: [7, 8, 9] }]
    expect(liveSampleStops(many)).toHaveLength(6)
  })
})

describe('vehiclesFromVisits', () => {
  const NOW = +new Date('2026-12-11T21:31:30Z')
  const visit = (o: Partial<LiveVisit>): LiveVisit => ({
    line_ref: 10,
    line_name: '5',
    operator_ref: 3,
    last_stop: null,
    vehicle_ref: 'A',
    eta: '2026-12-11T23:40:00+02:00',
    recorded_at: '2026-12-11T23:30:00+02:00',
    scheduled_start: '2026-12-11T23:00:00+02:00',
    at: { lat: 32.1, lon: 34.8 },
    bearing: 90,
    velocity: 30,
    ...o,
  })
  it("keeps the line's buses with a position, the newest prediction of each, heard from in the last 5 min (#65)", () => {
    const got = vehiclesFromVisits(
      10,
      [
        visit({}),
        visit({ recorded_at: '2026-12-11T23:31:00+02:00', at: { lat: 32.2, lon: 34.8 } }),
        visit({ vehicle_ref: 'B', line_ref: 11 }),
        visit({ vehicle_ref: 'C', at: null }),
        visit({ vehicle_ref: 'D', recorded_at: '2026-12-11T23:25:00+02:00' }),
      ],
      NOW,
    )
    expect(got).toEqual([
      {
        vehicle_ref: 'A',
        lat: 32.2,
        lon: 34.8,
        bearing: 90,
        velocity: 30,
        recorded_at: '2026-12-11T21:31:00.000Z',
        scheduled_start: '2026-12-11T21:00:00.000Z',
      },
    ])
  })
})

describe("a line's directions (lineDirections, #51)", () => {
  it("adds the route the line runs back on, when it is a route of its own, and not another town's line", async () => {
    const { vi } = await import('vite-plus/test')
    const stops = [
      { id: 1, code: 100, name: 'מסוף רדינג', city: 'תל אביב יפו', lat: 32.1, lon: 34.79 },
      { id: 2, code: 200, name: 'מתחם מידטאון', city: 'תל אביב יפו', lat: 32.08, lon: 34.79 },
      { id: 3, code: 300, name: 'מסוף', city: 'חולון', lat: 32.01, lon: 34.77 },
    ]
    const motLines = {
      feed: 'x',
      from: '2026-12-01',
      days: 1,
      agencies: { '15': 'מטרופולין' },
      routes: {
        '963': [15, '36', 'מתחם מידטאון-תל אביב יפו<->מסוף רדינג-תל אביב יפו-1#', 3],
        '964': [15, '36', 'מסוף רדינג-תל אביב יפו<->מתחם מידטאון-תל אביב יפו-2#', 3],
        '965': [15, '36', 'מסוף-חולון<->מסוף-חולון-1#', 3],
      },
      stops: {},
    }
    // 963, 964 and 965 all fall in different line-stops files (ref % 256).
    const files: Record<number, unknown> = {
      [963 % 256]: { '963': [{ c: [200, 100], t: [[0, 60]] }] },
      [964 % 256]: { '964': [{ c: [100, 200], t: [[0, 60]] }] },
      [965 % 256]: { '965': [{ c: [300, 300], t: [[0, 60]] }] },
    }
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/data/stops.json') return Response.json(stops)
      if (url === '/data/mot-lines.json') return Response.json(motLines)
      const file = /\/data\/line-stops\/(\d+)\.json$/.exec(url)?.[1]
      if (file && files[Number(file)]) return Response.json(files[Number(file)])
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
    const { lineDirections } = await import('./transit.ts')
    expect(await lineDirections(963)).toEqual([
      { dir: 0, last: 100, headsign: 'מסוף רדינג' },
      { dir: 0, last: 200, headsign: 'מתחם מידטאון', lineRef: 964 },
    ])
    vi.unstubAllGlobals()
  })
})

describe("a line's timetable at a stop (lineTimetable, #73)", () => {
  it('has the rides of its other route variants to the same last stop, and no other line', async () => {
    const { vi } = await import('vite-plus/test')
    vi.useFakeTimers({ now: new Date('2026-12-01T13:00:00Z'), toFake: ['Date'] })
    const refs = [951, 952, 953]
    const long = (to: string) => `א-תל אביב<->${to}`
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/data/stops.json')
        return Response.json([
          { id: 1, code: 11, name: 'א', city: 'תל אביב', lat: 32.06, lon: 34.77 },
          { id: 2, code: 12, name: 'ב', city: 'תל אביב', lat: 32.07, lon: 34.77 },
        ])
      if (url === '/data/mot-lines.json')
        return Response.json({
          feed: 'x',
          from: '2026-12-01',
          days: 1,
          agencies: { '15': 'מטרופולין' },
          routes: {
            '951': [15, '1', long('ב-תל אביב-10'), 3],
            '952': [15, '1', long('ב-תל אביב-11'), 3],
            '953': [15, '1', long('ג-תל אביב-20'), 3],
          },
          stops: { '11': refs, '12': refs },
        })
      // Each leaves stop 11 once: at 16:00, 17:00 and 18:00 in Israel.
      const line = refs.find((r) => url === `/data/line-stops/${r % 256}.json`)
      if (line) return Response.json({ [line]: [{ c: [11, 12], t: [[0, 240]], w: [(line - 935) * 3600, 1, 0] }] })
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
    const { lineTimetable } = await import('./transit.ts')
    const both = ['2026-12-01T14:00:00.000Z', '2026-12-01T15:00:00.000Z']
    expect((await lineTimetable(951, 11)).times).toEqual(both)
    expect((await lineTimetable(952, 11)).times).toEqual(both)
    expect((await lineTimetable(953, 11)).times).toEqual(['2026-12-01T16:00:00.000Z'])
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})

describe('departedAt', () => {
  const at = (min: number, sec = 0) => new Date(Date.UTC(2026, 11, 22, 19, min, sec)).toISOString()
  const ping = (min: number, d: number | null, sec = 0) => ({
    recorded_at_time: at(min, sec),
    distance_from_journey_start: d,
  })

  it('goes back from the first ping on the road by the time to drive that far', () => {
    expect(departedAt([ping(36, 1000), ping(20, 0), ping(38, 1800)])).toBe(at(32))
  })
  it('is never before the last ping at the stop', () => {
    expect(departedAt([ping(30, 0), ping(35, 0, 30), ping(36, 750), ping(37, 1200)])).toBe(at(35, 30))
  })
  it("can't tell while the bus stands at its first stop, or when first seen far along", () => {
    expect(departedAt([ping(30, 0), ping(31, 60), ping(32, null)])).toBeNull()
    expect(departedAt([ping(30, 4000), ping(31, 4300)])).toBeNull()
  })
})
