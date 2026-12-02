import { describe, expect, it } from 'vite-plus/test'
import { fitShape, gtfsShortName, lineQuery, lineShortName, routeCities } from './transit.ts'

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
  it('leaves places and addresses alone, even ones that contain a light-rail word', () => {
    for (const q of ['קלאוזנר', 'מקלט', 'אדמונד פלג', 'שוק הכרמל', 'הרצל 5', 'Fred', 'Highlight', 'Redwood', 'דיזנגוף'])
      expect({ q, line: lineQuery(q) }).toEqual({ q, line: null })
  })
})

describe('lineDetails for a line opened from a stop with no ride id (known from live arrivals)', () => {
  it("takes the line's ride at that stop nearest to now, without looking up its route", async () => {
    const { vi } = await import('vite-plus/test')
    vi.useFakeTimers({ now: new Date('2026-12-01T13:00:00Z'), toFake: ['Date'] })
    const asked: string[] = []
    const call = (ride: number, departure: string) => ({
      gtfs_ride_id: ride,
      departure_time: departure,
      arrival_time: departure,
      pickup_type: 0,
    })
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url === '/data/stops/index.json') return Response.json({ dates: ['2026-12-01'] })
      if (url === '/data/stops/2026-12-01.json')
        return Response.json([{ id: 777, code: 25609, name: 'דיזנגוף סנטר', city: 'תל אביב', lat: 32.07, lon: 34.77 }])
      if (url.includes('gtfs_stop_ids=777'))
        return Response.json([
          call(1, '2026-12-01T12:30:00Z'), // left half an hour ago
          call(2, '2026-12-01T13:06:00Z'), // the next one
          call(3, '2026-12-01T13:40:00Z'),
        ])
      if (url.includes('gtfs_ride_ids=2')) return Response.json([])
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
    const { lineDetails } = await import('./transit.ts')
    await lineDetails({ line_ref: 23919, operator_ref: 5, stop_code: 25609 })
    expect(asked.some((u) => u.includes('gtfs_ride_ids=2&'))).toBe(true)
    expect(asked.some((u) => u.includes('/gtfs_routes') || u.includes('/gtfs_rides'))).toBe(false)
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

  async function withFiles(lineStops: unknown, strideRows: unknown[] = [], back = 0) {
    const { vi } = await import('vite-plus/test')
    vi.useFakeTimers({ now: new Date('2026-12-01T13:00:00Z'), toFake: ['Date'] })
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url === '/data/stops/index.json') return Response.json({ dates: ['2026-12-01'] })
      if (url === '/data/stops/2026-12-01.json') return Response.json(stops)
      if (url === `/data/line-stops/${23919 % 256}.json`) return Response.json(lineStops)
      if (url.includes('gtfs_ride_ids=9')) return Response.json(strideRows)
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
    const { rideStopsFrom } = await import('./transit.ts')
    const got = await rideStopsFrom(row as never, undefined, back)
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

  it("moves a week-old ride's stops from Stride onto this day's stops and times", async () => {
    const week = 7 * 24 * 3600_000
    const old = (seq: number, id: number, code: number, time: string) => ({
      stop_sequence: seq,
      gtfs_stop_id: id,
      gtfs_stop__code: code,
      gtfs_stop__name: 'x',
      gtfs_stop__city: 'x',
      gtfs_stop__lat: 32,
      gtfs_stop__lon: 34.7,
      arrival_time: time,
      departure_time: time,
      shape_dist_traveled: null,
    })
    const { got } = await withFiles(
      {},
      [
        old(1, 5776, 25608, '2026-11-24T13:02:00Z'),
        old(2, 5777, 25609, '2026-11-24T13:06:00Z'),
        old(3, 5778, 11111, '2026-11-24T13:09:00Z'), // not a stop of this day
      ],
      week,
    )
    expect(got.map((s) => [s.seq, s.stop_id, s.arrival])).toEqual([
      [1, 776, '2026-12-01T13:02:00.000Z'],
      [2, 777, '2026-12-01T13:06:00.000Z'],
    ])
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
      if (url === '/data/stops/index.json') return Response.json({ dates: ['2026-12-01'] })
      if (url === '/data/stops/2026-12-01.json') return Response.json(stops)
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
