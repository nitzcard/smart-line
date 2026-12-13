// Traffic source 1: buses as traffic probes. Each bus's consecutive GPS pings (~1/min) form short
// segments that follow the street it drove. Segment speed = distance / time between pings, compared with
// the usual speed in that spot (same method, same time of day, one week ago). Free, and it measures
// exactly what a rider gets: stops, lights and bus lanes included.
import type { LngLat, TrafficLevel } from '../../shared/types.ts'
import { haversine } from '../../shared/geo.ts'
import { iso, stride, type VehicleRow } from './stride.ts'
import type { Reading } from './traffic.ts'
import { KY, median, probesAlong, type Probe } from './trafficGeo.ts'

const MIN = 60_000
const WEEK = 7 * 24 * 3600 * 1000
const BASE_GRID = 10 * MIN
const CELL = 0.0025 // ~250m baseline cells
const COARSE = 0.01 // ~1km fallback cells where the fine cell has too little data
const TILE = 0.02 // fetch grid: nearby rides share Stride queries (and their cache)
const MAX_TILES = 30

interface Segment extends Probe {
  kmh: number
}

export interface Classified extends Segment {
  usual: number | null
  /** Live speed as a share of the usual speed here (null: no history). */
  ratio: number | null
  level: TrafficLevel
}

async function segments(s: number, w: number, n: number, e: number, fromMs: number, toMs: number, ttl: number) {
  const rows = await stride<VehicleRow>(
    '/siri_vehicle_locations/list',
    {
      lat__greater_or_equal: s.toFixed(3),
      lat__lower_or_equal: n.toFixed(3),
      lon__greater_or_equal: w.toFixed(3),
      lon__lower_or_equal: e.toFixed(3),
      recorded_at_time_from: iso(fromMs),
      recorded_at_time_to: iso(toMs),
      limit: 15000,
    },
    ttl,
    'later', // the map's colour layer: never ahead of what the rider tapped
  )
  const byRide = new Map<number, VehicleRow[]>()
  for (const r of rows) {
    const list = byRide.get(r.siri_ride__id)
    if (list) list.push(r)
    else byRide.set(r.siri_ride__id, [r])
  }
  const segs: Segment[] = []
  for (const unsorted of byRide.values()) {
    const pts = unsorted.toSorted((a, b) => a.recorded_at_time.localeCompare(b.recorded_at_time))
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!
      const b = pts[i]!
      const dt = (+new Date(b.recorded_at_time) - +new Date(a.recorded_at_time)) / 1000
      if (dt < 20 || dt > 200) continue // duplicate ping or data gap
      const d = haversine(a.lat, a.lon, b.lat, b.lon)
      if (d > 400) continue // long hops are straight chords across blocks; short ones follow the street
      if (d < 10 && dt > 150) continue // parked at a terminal
      segs.push({ a: [a.lon, a.lat], b: [b.lon, b.lat], kmh: (d / dt) * 3.6 })
    }
  }
  return segs
}

const cellOf = (seg: Segment, size = CELL) =>
  `${Math.floor((seg.a[1] + seg.b[1]) / 2 / size)}:${Math.floor((seg.a[0] + seg.b[0]) / 2 / size)}`

// Last resort when there is no history here: absolute bus speed (buses stop often, so thresholds are low).
const absLevel = (kmh: number): TrafficLevel => (kmh < 6 ? 'heavy' : kmh < 14 ? 'mod' : 'ok')
const ratioLevel = (ratio: number): TrafficLevel => (ratio < 0.6 ? 'heavy' : ratio < 0.85 ? 'mod' : 'ok')

/** Live bus segments in one fetch tile, each compared with the usual speed at that spot. */
async function classified(s: number, w: number, n: number, e: number): Promise<Classified[]> {
  const now = Math.floor(Date.now() / MIN) * MIN
  // The usual speed a week ago, on a 10-minute grid: the same query (and cache) for ten minutes, where a window
  // moving with every minute asked Stride again on each refresh.
  const then = Math.round(now / BASE_GRID) * BASE_GRID - WEEK
  const [live, base] = await Promise.all([
    segments(s, w, n, e, now - 8 * MIN, now + MIN, 45),
    segments(s, w, n, e, then - 15 * MIN, then + 15 * MIN, 6 * 3600).catch((): Segment[] => []),
  ])
  const usual = new Map<string, { sum: number; n: number }>()
  const add = (k: string, kmh: number) => {
    const u = usual.get(k) ?? { sum: 0, n: 0 }
    u.sum += kmh
    u.n++
    usual.set(k, u)
  }
  for (const sg of base) {
    add(cellOf(sg), sg.kmh)
    add(`c${cellOf(sg, COARSE)}`, sg.kmh)
  }
  return live.map((sg) => {
    const fine = usual.get(cellOf(sg))
    const coarse = usual.get(`c${cellOf(sg, COARSE)}`)
    const u = fine && fine.n >= 2 ? fine : coarse && coarse.n >= 3 ? coarse : null
    const usualKmh = u ? u.sum / u.n : null
    const ratio = usualKmh ? sg.kmh / usualKmh : null
    return { ...sg, usual: usualKmh, ratio, level: ratio == null ? absLevel(sg.kmh) : ratioLevel(ratio) }
  })
}

const tileKey = (lon: number, lat: number) => `${Math.floor(lat / TILE)}:${Math.floor(lon / TILE)}`

/** Reads every piece from the buses that just drove along it, in the same direction. */
export async function busSource(pieces: LngLat[][][]): Promise<(Reading | null)[][]> {
  // Which fetch tiles the paths cross, in path order (so a capped long trip keeps its start).
  const tiles: string[] = []
  const seen = new Set<string>()
  const pad = 27 / KY
  for (const path of pieces)
    for (const piece of path)
      for (const p of piece)
        for (const [dx, dy] of [
          [0, 0],
          [pad, 0],
          [-pad, 0],
          [0, pad],
          [0, -pad],
        ] as const) {
          const k = tileKey(p[0] + dx, p[1] + dy)
          if (seen.has(k)) continue
          seen.add(k)
          tiles.push(k)
        }
  const segs = (
    await Promise.all(
      tiles.slice(0, MAX_TILES).map((k) => {
        const [i, j] = k.split(':').map(Number) as [number, number]
        // Round to the grid exactly so the Stride query (and its cache key) repeats.
        const s = Math.round(i * TILE * 50) / 50
        const w = Math.round(j * TILE * 50) / 50
        return classified(s, w, s + TILE, w + TILE).catch((): Classified[] => [])
      }),
    )
  ).flat()
  return readBus(pieces, segs)
}

/** Each piece levelled by the live bus segments along it; null where fewer than two buses drove it. */
export function readBus(pieces: LngLat[][][], segs: Classified[]): (Reading | null)[][] {
  const along = probesAlong(segs)
  return pieces.map((path) =>
    path.map((piece): Reading | null => {
      const found = along(piece)
      if (found.length < 2) return null
      const kmh = median(found.map((f) => f.kmh))
      const withHistory = found.filter((f) => f.ratio != null)
      const level =
        withHistory.length * 2 >= found.length ? ratioLevel(median(withHistory.map((f) => f.ratio!))) : absLevel(kmh)
      const usual = withHistory.length ? median(withHistory.map((f) => f.usual!)) : null
      return {
        source: 'bus',
        level,
        kmh: Math.round(kmh),
        usual: usual == null ? null : Math.round(usual),
        samples: found.length,
      }
    }),
  )
}
