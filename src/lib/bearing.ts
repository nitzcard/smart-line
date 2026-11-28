import type { LngLat } from '../types'

/** Stop signs are drawn with their arrow in this many directions (every 15°). */
export const DIRECTIONS = 24

/** Which of the arrow sprites a bearing (degrees clockwise from north) is closest to. */
export const directionOf = (bearing: number) => Math.round((bearing * DIRECTIONS) / 360) % DIRECTIONS

/**
 * The direction a path travels at the point on it nearest to `at`: the bearing of the closest segment, in degrees
 * clockwise from north. Null when the path has no length. Used to point a route's stop signs the way the bus goes.
 */
export function bearingAlong(path: readonly LngLat[], at: LngLat): number | null {
  const kx = Math.cos((at[1] * Math.PI) / 180) // a degree of longitude is shorter the further from the equator
  let best = Infinity
  let bearing: number | null = null
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]!
    const [bx, by] = path[i]!
    const dx = (bx - ax) * kx
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    if (len2 === 0) continue
    const t = Math.max(0, Math.min(1, ((at[0] - ax) * kx * dx + (at[1] - ay) * dy) / len2))
    const ex = (at[0] - ax) * kx - t * dx
    const ey = at[1] - ay - t * dy
    const d = ex * ex + ey * ey
    if (d < best) {
      best = d
      bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360
    }
  }
  return bearing
}

/** `{ dir }` for a stop on `path`, to spread into the stop's feature properties; nothing when the way is unknown. */
export function signDirection(path: readonly LngLat[], at: LngLat): { dir?: number } {
  const b = bearingAlong(path, at)
  return b == null ? {} : { dir: directionOf(b) }
}
