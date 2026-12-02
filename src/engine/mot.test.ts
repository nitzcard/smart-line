// The timetable from our MOT files: what calls at a stop and when, and a ride's stops from its id.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { LineStopsFile, MotLines } from './dataFormat.ts'

const STOPS = [
  { id: 1, code: 101, name: 'A', city: 'TLV', lat: 32.0, lon: 34.8 },
  { id: 2, code: 102, name: 'B', city: 'TLV', lat: 32.01, lon: 34.8 },
  { id: 3, code: 103, name: 'C', city: 'TLV', lat: 32.02, lon: 34.8 },
  // the same code listed twice in the day's stops (a light-rail station)
  { id: 4, code: 103, name: 'C', city: 'TLV', lat: 32.02, lon: 34.8 },
]
const h = (hh: number, mm = 0) => hh * 3600 + mm * 60

// Window: 1–3 Dec 2026 (bits 0, 1, 2). Line 10 (bus): 08:00 every day, 09:00 on 2 Dec only, 24:30 on 1 Dec.
// Line 20 (light rail "1" of Tavel): 08:10 on 2 Dec.
const LINES: MotLines = {
  feed: 'x',
  from: '2026-12-01',
  days: 3,
  agencies: { '5': 'דן', '22': 'תבל' },
  routes: { '10': [5, '10', 'A-TLV<->C-TLV-1#', 3], '20': [22, '1', 'A-TLV<->C-TLV-1#', 0] },
  stops: { '101': [10, 20], '102': [10], '103': [10, 20] },
}
const FILES: Record<string, LineStopsFile> = {
  [`line-stops/10.json`]: {
    '10': [{ c: [101, 102, 103], t: [[0, 300, 300]], w: [h(8), 0b111, 0, h(9), 0b010, 0, h(24, 30), 0b001, 0] }],
  },
  [`line-stops/20.json`]: { '20': [{ c: [101, 103], q: [3, 7], t: [[0, 120]], w: [h(8, 10), 0b010, 0] }] },
}

beforeEach(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/data/stops/index.json') return Response.json({ dates: ['2026-12-02'] })
    if (url === '/data/stops/2026-12-02.json') return Response.json(STOPS)
    if (url === '/data/mot-lines.json') return Response.json(LINES)
    const file = FILES[url.slice('/data/'.length)]
    return file ? Response.json(file) : new Response('{}', { status: 404 })
  })
  vi.resetModules()
})
afterEach(() => vi.unstubAllGlobals())

/** Israel winter time: UTC+2. */
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+02:00`)
const iso = (date: string, hhmm: string) => new Date(at(date, hhmm)).toISOString()

describe('motCallsAt', () => {
  it("gives the calls in the window from the line's rides and stop times, in Stride's row shape", async () => {
    const { motCallsAt } = await import('./mot.ts')
    const rows = await motCallsAt([2], at('2026-12-02', '07:00'), at('2026-12-02', '10:00'))
    expect(rows.map((r) => [r.gtfs_route__line_ref, r.arrival_time, r.stop_sequence])).toEqual([
      [10, iso('2026-12-02', '08:05'), 2],
      [10, iso('2026-12-02', '09:05'), 2],
    ])
    expect(rows[0]).toMatchObject({
      gtfs_stop_id: 2,
      gtfs_stop__name: 'B',
      gtfs_ride__start_time: iso('2026-12-02', '08:00'),
      gtfs_route__route_short_name: '10',
      gtfs_route__agency_name: 'דן',
      gtfs_route__route_type: '3',
      pickup_type: 0,
      drop_off_type: 0,
    })
    expect(rows[0]!.gtfs_ride_id).toBeLessThan(0)
    expect(rows[0]!.gtfs_ride_id).not.toBe(rows[1]!.gtfs_ride_id)
  })

  it('keeps to the days each ride runs on', async () => {
    const { motCallsAt } = await import('./mot.ts')
    const rows = await motCallsAt([2], at('2026-12-03', '07:00'), at('2026-12-03', '10:00'))
    expect(rows.map((r) => r.arrival_time)).toEqual([iso('2026-12-03', '08:05')])
    expect(await motCallsAt([2], at('2026-12-04', '07:00'), at('2026-12-04', '10:00'))).toEqual([])
  })

  it('counts a ride after midnight on the day it belongs to (past 24:00 of the day before)', async () => {
    const { motCallsAt } = await import('./mot.ts')
    const rows = await motCallsAt([1], at('2026-12-02', '00:00'), at('2026-12-02', '01:00'))
    expect(rows.map((r) => r.arrival_time)).toEqual([iso('2026-12-02', '00:30')])
  })

  it('takes no one off at the first stop and no one on at the last', async () => {
    const { motCallsAt } = await import('./mot.ts')
    const day = [at('2026-12-01', '07:00'), at('2026-12-01', '10:00')] as const
    expect((await motCallsAt([1], ...day))[0]).toMatchObject({ drop_off_type: 1, pickup_type: 0 })
    expect((await motCallsAt([3], ...day))[0]).toMatchObject({ drop_off_type: 0, pickup_type: 1 })
  })

  it('filters by route type, short name and line', async () => {
    const { motCallsAt } = await import('./mot.ts')
    const day = [at('2026-12-02', '07:00'), at('2026-12-02', '10:00')] as const
    const lines = async (filter: Parameters<typeof motCallsAt>[3]) => [
      ...new Set((await motCallsAt([1], ...day, filter)).map((r) => r.gtfs_route__line_ref)),
    ]
    expect(await lines({})).toEqual([10, 20])
    expect(await lines({ routeType: '0' })).toEqual([20])
    expect(await lines({ shortName: '10' })).toEqual([10])
    expect(await lines({ lineRef: 20 })).toEqual([20])
  })

  it('answers a code listed twice once, with the stop the code finds', async () => {
    const { motCallsAt } = await import('./mot.ts')
    const rows = await motCallsAt([3, 4], at('2026-12-02', '08:00'), at('2026-12-02', '08:30'), { lineRef: 20 })
    expect(rows.map((r) => [r.gtfs_stop_id, r.stop_sequence, r.arrival_time])).toEqual([
      [4, 7, iso('2026-12-02', '08:12')],
    ])
  })

  it("is empty when the files can't be read", async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }))
    const { motCallsAt } = await import('./mot.ts')
    expect(await motCallsAt([1], at('2026-12-02', '07:00'), at('2026-12-02', '10:00'))).toEqual([])
  })
})

describe('a ride from its id', () => {
  it('gives its whole stop sequence and times', async () => {
    const { motCallsAt, motRideStops } = await import('./mot.ts')
    const [row] = await motCallsAt([2], at('2026-12-02', '08:30'), at('2026-12-02', '09:30'))
    const stops = await motRideStops(row!.gtfs_ride_id)
    expect(stops!.map((s) => [s.seq, s.code, s.arrival])).toEqual([
      [1, 101, iso('2026-12-02', '09:00')],
      [2, 102, iso('2026-12-02', '09:05')],
      [3, 103, iso('2026-12-02', '09:10')],
    ])
  })

  it("is null when the files don't know the ride", async () => {
    const { motRideId, motRideStops } = await import('./mot.ts')
    expect(await motRideStops(motRideId(10, 0, '2026-12-02', h(11)))).toBeNull()
  })

  it("lists a line's rides of one day with their ends", async () => {
    const { motLineRides } = await import('./mot.ts')
    const rides = await motLineRides(10, '2026-12-02')
    expect(rides.map((r) => [new Date(r.start).toISOString(), new Date(r.end).toISOString()])).toEqual([
      [iso('2026-12-02', '08:00'), iso('2026-12-02', '08:10')],
      [iso('2026-12-02', '09:00'), iso('2026-12-02', '09:10')],
    ])
  })
})
