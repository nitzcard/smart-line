// Live traffic along a ride path (the line drawn on the map), Waze style. The path is cut into
// ~150 m pieces. Sources run in order and each one reads only the pieces still unread. Today the only
// source is live bus GPS; a road-traffic feed slots in after it (see docs/DATA-PROVIDERS.md). Only the line's own
// road is read, never the whole area, and the pieces keep the path's exact coordinates.
import type { LngLat, PathTrafficPiece, PathTrafficResponse, TrafficLevel } from '../../shared/types.ts'
import { busSource } from './trafficBus.ts'
import { cut } from './trafficGeo.ts'

export type Reading = Omit<PathTrafficPiece, 'coords' | 'level' | 'source'> & {
  level: TrafficLevel
  source: 'bus' | 'roads'
}

/**
 * Reads the pieces of each path: per path, per piece, a reading or null (no data there now).
 * `wanted` marks the pieces earlier sources left unread; a source may skip the others.
 */
export type TrafficSource = (pieces: LngLat[][][], wanted: boolean[][]) => Promise<(Reading | null)[][]>

const PIECE_M = 150
const MAX_GAP = 2 // pieces

export async function pathTraffic(paths: LngLat[][]): Promise<PathTrafficResponse> {
  const pieces = paths.map((p) => cut(p, PIECE_M))
  const sources: TrafficSource[] = [busSource]
  const readings: ((Reading | null)[][] | null)[] = []
  let wanted = pieces.map((path) => path.map(() => true))
  for (const read of sources) {
    if (!wanted.some((path) => path.some(Boolean))) break
    const r = await read(pieces, wanted).catch(() => null)
    readings.push(r)
    if (r) wanted = wanted.map((path, pi) => path.map((w, i) => w && r[pi]?.[i] == null))
  }
  return { generated: new Date().toISOString(), paths: paint(pieces, readings) }
}

/**
 * The pieces with their readings (first source that has one), smoothed: a short unread gap between two
 * stretches at the same level takes that level, and neighbours at the same level become one piece.
 */
export function paint(pieces: LngLat[][][], readings: ((Reading | null)[][] | null)[]): PathTrafficPiece[][] {
  return pieces.map((path, pi) => {
    const out: PathTrafficPiece[] = path.map((coords, i) => {
      const r = readings.map((src) => src?.[pi]?.[i]).find((x) => x != null)
      return r ? { coords, ...r } : { coords, level: null, kmh: null, usual: null, samples: 0, source: null }
    })
    // One continuous colour reads like the road, not like the sampling.
    for (let i = 0; i < out.length; i++) {
      if (out[i]!.level !== null) continue
      let j = i
      while (j < out.length && out[j]!.level === null) j++
      const before = out[i - 1]
      const after = out[j]
      if (before && after && before.level === after.level && before.source === after.source && j - i <= MAX_GAP)
        for (let k = i; k < j; k++) {
          const { coords } = out[k]!
          out[k] = { ...before, coords, samples: 0 }
        }
      i = j
    }
    const merged: PathTrafficPiece[] = []
    for (const p of out) {
      const prev = merged.at(-1)
      if (prev && p.level !== null && prev.level === p.level && prev.source === p.source) {
        const n = prev.samples + p.samples
        const avg = (x: number | null, y: number | null) =>
          x != null && y != null ? Math.round(n ? (x * prev.samples + y * p.samples) / n : x) : (x ?? y)
        prev.kmh = avg(prev.kmh, p.kmh)
        prev.usual = avg(prev.usual, p.usual)
        prev.samples = n
        prev.coords = [...prev.coords, ...p.coords.slice(1)]
      } else merged.push({ ...p, coords: [...p.coords] })
    }
    return merged
  })
}
