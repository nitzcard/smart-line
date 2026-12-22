import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { RailTrain } from '../../shared/edge.ts'
import type { LineStopsFile, MotLines } from './dataFormat.ts'
import { coverStops, findTrain } from './rail.ts'

// Modi'in 17002 (400), the airport 17090 (8600), Savidor 17038 (3700), Hof HaKarmel 17020 (2300).
const RIDE = [17002, 17090, 17038, 17020]
const IDS = [400, 8600, 3700, 2300]
const train = (n: number, dep: string, late: number | null = null, ids = IDS, platform = 1): RailTrain => ({
  n,
  dep,
  stops: ids.map((id) => ({ id, platform, late })),
})
/** Israel winter time: UTC+2. */
const at = (hhmm: string) => new Date(`2026-12-22T${hhmm}:00+02:00`).toISOString()

describe('findTrain', () => {
  it('takes the train with the same stops leaving at the timetable time, or a few minutes after it comes in', () => {
    const trains = [train(1, '08:01'), train(2, '08:04'), train(3, '08:19')]
    expect(findTrain(trains, RIDE, at('08:02'))?.n).toBe(2)
    expect(findTrain(trains, RIDE, at('08:01'))?.n).toBe(1)
    expect(findTrain(trains, RIDE, at('08:10'))).toBeUndefined()
  })

  it('never takes a train with other stops, even at the same minute', () => {
    expect(findTrain([train(1, '08:02', null, [400, 3700, 2300])], RIDE, at('08:02'))).toBeUndefined()
  })
})

describe('coverStops', () => {
  it('finds few stops that every ride calls at one of', () => {
    expect(coverStops([[1, 2, 3], [2, 4], [5], []])).toEqual([2, 5])
  })
})

describe('at a station', () => {
  const NOW = Date.parse('2026-12-22T08:10:00+02:00')
  const h = (hh: number, mm: number) => hh * 3600 + mm * 60
  const LINES: MotLines = {
    feed: 'x',
    from: '2026-12-22',
    days: 1,
    agencies: { '2': 'רכבת ישראל' },
    routes: { '10': [2, '', 'מודיעין מרכז-מודיעין<->חוף הכרמל-חיפה', 2] },
    stops: Object.fromEntries(RIDE.map((c) => [c, [10]])),
  }
  // From Modi'in 07:30, 08:00 and 08:30; at Savidor 35 minutes later.
  const FILE: LineStopsFile = {
    '10': [{ c: RIDE, t: [[0, 900, 1200, 3600]], w: [h(7, 30), 1, 0, h(8, 0), 1, 0, h(8, 30), 1, 0] }],
  }
  const STOPS = RIDE.map((code, i) => ({ id: i + 1, code, name: `s${code}`, city: '', lat: 32 + i / 10, lon: 34.8 }))
  let rail: () => Response
  const asked: string[] = []

  beforeEach(() => {
    asked.length = 0
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/data/stops.json') return Response.json(STOPS)
      if (url === '/data/mot-lines.json') return Response.json(LINES)
      if (url === '/data/line-stops/10.json') return Response.json(FILE)
      if (url.startsWith('/api/rail')) {
        asked.push(url)
        return rail()
      }
      return new Response('{}', { status: 404 })
    })
    vi.resetModules()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const stopLive = async (code: number) => (await import('./transit.ts')).stopLive(code)

  it('a late train is still coming, with its delay; the platform is the next train’s', async () => {
    // Due 08:05, 8 minutes late: comes 08:13. The next, due 08:35, hasn't set off.
    rail = () => Response.json([train(1, '08:05', 8, IDS, 3), train(2, '08:35', null, IDS, 4)])
    const { lines, live_available } = await stopLive(17038)
    expect(live_available).toBe(true)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ line_ref: 10, platform: 3 })
    expect(lines[0]!.live.map((v) => [v.eta, v.sched])).toEqual([[at('08:13'), at('08:05')]])
    expect(asked).toEqual(['/api/rail?from=3700&to=2300&date=2026-12-22'])
  })

  it('a train behind one with no live time is not shown as live ahead of it', async () => {
    rail = () => Response.json([train(1, '08:05', 0), train(2, '08:35'), train(3, '09:05', 1)])
    const { lines } = await stopLive(17038)
    expect(lines[0]!.live).toEqual([])
  })

  it('fails when Israel Railways does, so the screen says live is unavailable', async () => {
    rail = () => Response.json({ error: 'x', code: null }, { status: 502 })
    await expect(stopLive(17038)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it("gives a ride's platforms and delay by stop, and nothing for a ride of buses", async () => {
    const { trainStops } = await import('./rail.ts')
    rail = () => Response.json([train(1, '08:00', 2, IDS, 5)])
    expect(await trainStops(RIDE, at('08:00'))).toEqual(RIDE.map((code) => ({ code, platform: 5, late: 2 })))
    expect(await trainStops([1, 2], at('08:00'))).toEqual([])
  })
})
