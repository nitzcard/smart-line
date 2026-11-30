import { describe, expect, it } from 'vite-plus/test'
import type { LngLat } from '../../shared/types.ts'
import { paint } from './traffic.ts'
import { readBus, type Classified } from './trafficBus.ts'
import { cut } from './trafficGeo.ts'

/** The paths painted from bus segments alone, as the server does with no other source. */
const paintPaths = (paths: LngLat[][], segs: Classified[]) => {
  const pieces = paths.map((p) => cut(p, 150))
  return paint(pieces, [readBus(pieces, segs)])
}

// A straight street running north, ~1.1 km long.
const LON = 34.7816
const street: LngLat[] = [
  [LON, 32.07],
  [LON, 32.08],
]
const lat = (m: number) => 32.07 + m / 110_540

/** A bus segment along the street from `m0` to `m1` metres, at `ratio` of its usual speed. */
const seg = (m0: number, m1: number, ratio: number, dLon = 0): Classified => ({
  a: [LON + dLon, lat(m0)],
  b: [LON + dLon, lat(m1)],
  kmh: 15 * ratio,
  usual: 15,
  ratio,
  level: ratio < 0.6 ? 'heavy' : ratio < 0.85 ? 'mod' : 'ok',
})

describe('paintPaths', () => {
  it('colours the stretch buses crawled along, in the same direction only', () => {
    const segs = [seg(300, 380, 0.3), seg(320, 400, 0.4), seg(360, 440, 0.35), seg(800, 700, 0.2), seg(820, 720, 0.3)]
    const [pieces] = paintPaths([street], segs)
    const heavy = pieces!.filter((p) => p.level === 'heavy')
    expect(heavy).toHaveLength(1)
    // The southbound jam at 700–820 m is on the other side of the road: not on this path.
    const atM = (p: LngLat) => (p[1] - 32.07) * 110_540
    expect(atM(heavy[0]!.coords[0]!)).toBeLessThan(400)
    expect(pieces!.every((p) => p.level === 'heavy' || p.level === null)).toBe(true)
  })

  it('ignores buses on a parallel street', () => {
    const far = 60 / (111_320 * Math.cos((31.8 * Math.PI) / 180))
    const [pieces] = paintPaths([street], [seg(300, 380, 0.3, far), seg(320, 400, 0.4, far)])
    expect(pieces!.every((p) => p.level === null)).toBe(true)
  })

  it('bridges a short unknown gap between two slow stretches', () => {
    const segs = [seg(0, 100, 0.7), seg(20, 120, 0.7), seg(400, 500, 0.7), seg(420, 520, 0.75)]
    const [pieces] = paintPaths([street], segs)
    expect(pieces![0]!.level).toBe('mod')
    // 0–~600 m is one continuous slow piece, then unknown.
    expect(pieces![1]!.level).toBeNull()
    const end = (pieces![0]!.coords.at(-1)![1] - 32.07) * 110_540
    expect(end).toBeGreaterThan(500)
  })

  it('keeps the whole path, piece after piece', () => {
    const [pieces] = paintPaths([street], [])
    expect(pieces!.length).toBeGreaterThan(5)
    expect(pieces![0]!.coords[0]).toEqual(street[0])
    expect(pieces!.at(-1)!.coords.at(-1)).toEqual(street[1])
  })
})

describe('paint with two sources', () => {
  it('prefers buses, and fills the rest from road traffic', () => {
    const pieces = [cut(street, 150)]
    const bus = pieces.map((p) =>
      p.map((_, i) =>
        i === 0 ? { source: 'bus' as const, level: 'ok' as const, kmh: 20, usual: 20, samples: 3 } : null,
      ),
    )
    const roads = pieces.map((p) =>
      p.map(() => ({ source: 'roads' as const, level: 'heavy' as const, kmh: 5, usual: 40, samples: 1 })),
    )
    const [out] = paint(pieces, [bus, roads])
    expect(out![0]).toMatchObject({ source: 'bus', level: 'ok' })
    expect(out!.slice(1).every((p) => p.source === 'roads' && p.level === 'heavy')).toBe(true)
    // The road-traffic stretch after the first piece is one piece.
    expect(out).toHaveLength(2)
    expect(out!.at(-1)!.coords.at(-1)).toEqual(street[1])
  })
})
