import { describe, expect, test } from 'vite-plus/test'
import type { Itinerary, Leg, StreetWalk } from '../../shared/types.ts'
import { streetSec } from '../../shared/geo.ts'
import { walkEnds, withStreetWalks } from './streets.ts'

const stop = (time: string, lat: number) => ({
  stop_id: 1,
  code: 1,
  name: 's',
  seq: 1,
  dist: null,
  time,
  lat,
  lon: 34.8,
})
const leg = (board: string, alight: string, lat: number): Leg =>
  ({ board: stop(board, lat), alight: stop(alight, lat + 0.01) }) as Leg
const base = (): Itinerary => ({
  id: 'x',
  legs: [
    leg('2026-12-08T08:10:00Z', '2026-12-08T08:20:00Z', 32.0),
    leg('2026-12-08T08:30:00Z', '2026-12-08T08:40:00Z', 32.02),
  ],
  walks: [120, 100, 60],
  walkMeters: [100, 80, 50],
  leave: '2026-12-08T08:08:00Z',
  arrive: '2026-12-08T08:41:00Z',
  durationMin: 41,
  transfers: 1,
})
const t0 = +new Date('2026-12-08T08:00:00Z')
const route = (meters: number): StreetWalk => ({
  meters,
  path: [
    [34.8, 32],
    [34.8, 32.001],
  ],
})

describe('withStreetWalks', () => {
  test('lists start, each change and end as walk ends', () => {
    expect(walkEnds(base(), { lat: 31.9, lon: 34.8 }, { lat: 32.1, lon: 34.8 })).toHaveLength(3)
  })
  test('keeps the itinerary when no route came', () => {
    const itin = base()
    expect(withStreetWalks(itin, [null, null, null], t0)).toBe(itin)
  })
  test('re-times walks from street metres and keeps the paths', () => {
    const out = withStreetWalks(base(), [route(600), null, route(300)], t0)!
    expect(out.walks).toEqual([streetSec(600), 100, streetSec(300)])
    expect(out.walkMeters).toEqual([600, 80, 300])
    expect(out.leave).toBe(new Date(+new Date('2026-12-08T08:10:00Z') - streetSec(600) * 1000).toISOString())
    expect(out.arrive).toBe(new Date(+new Date('2026-12-08T08:40:00Z') + streetSec(300) * 1000).toISOString())
    expect(out.walkPaths?.[1]).toBeNull()
    expect(out.walkPaths?.[0]).toEqual(route(600).path)
  })
  test('drops it when the street walk to the first stop starts before now', () => {
    expect(withStreetWalks(base(), [route(2000), null, null], t0)).toBeNull()
  })
  test('drops it when the street walk makes the change impossible', () => {
    expect(withStreetWalks(base(), [null, route(1500), null], t0)).toBeNull()
  })
})
