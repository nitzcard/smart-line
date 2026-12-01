import type { LatLon, LineStop } from '../../types'
import type { SavedLine } from '../../lib/history'

/** Farthest a favorite line's stop can be from the user and still show on Home, in metres. */
export const FAVORITE_RANGE_M = 1000

const toRad = (x: number) => (x * Math.PI) / 180
/** Metres between two points (haversine). */
export function metersBetween(a: LatLon, b: LatLon) {
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}

export interface FavoriteStopGroup {
  stop: LineStop
  /** Metres from the user. */
  dist: number
  lines: SavedLine[]
}

/**
 * Favorite lines (each one direction) under the stop nearest `me` that each one serves, within `range`; the nearest
 * stop first, and lines in the order given (most used first). Lines whose stops aren't known yet, or are all out of
 * range, are left out. The last stop is skipped: nobody boards there.
 */
export function groupByNearestStop(
  me: LatLon,
  favorites: { line: SavedLine; stops: LineStop[] | undefined }[],
  range = FAVORITE_RANGE_M,
): FavoriteStopGroup[] {
  const groups = new Map<number, FavoriteStopGroup>()
  for (const { line, stops } of favorites) {
    let best: { stop: LineStop; dist: number } | undefined
    for (const stop of stops?.slice(0, -1) ?? []) {
      const dist = metersBetween(me, stop)
      if (dist <= range && (!best || dist < best.dist)) best = { stop, dist }
    }
    if (!best) continue
    const g = groups.get(best.stop.code)
    if (g) g.lines.push(line)
    else groups.set(best.stop.code, { ...best, lines: [line] })
  }
  return [...groups.values()].toSorted((a, b) => a.dist - b.dist)
}
