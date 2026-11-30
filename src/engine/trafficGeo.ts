// Geometry shared by the traffic sources: a ride path cut into short pieces, and a finder for the
// measured road segments ("probes") that run along a piece in the same direction.
import type { LngLat } from '../../shared/types.ts'

// Local flat projection, metres. Israel spans ~29.5°–33.3°N, so one reference latitude is plenty.
export const KX = 111_320 * Math.cos((31.8 * Math.PI) / 180)
export const KY = 110_540
export const xy = ([lon, lat]: LngLat) => [lon * KX, lat * KY] as const

const SAMPLE_M = 25
const NEAR_M = 22 // a probe this close to the path is on the same road
const MAX_TURN = 40 // degrees between the probe's heading and the path's: same direction of travel
const CELL_M = 50

export function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

const heading = (dx: number, dy: number) => (Math.atan2(dx, dy) * 180) / Math.PI
const turn = (h1: number, h2: number) => {
  const d = Math.abs(h1 - h2) % 360
  return d > 180 ? 360 - d : d
}

export const median = (xs: number[]) => {
  const s = xs.toSorted((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** The path cut every `step` metres: each piece's coordinates (with the cut points interpolated in). */
export function cut(path: LngLat[], step: number): LngLat[][] {
  if (path.length < 2) return []
  const pieces: LngLat[][] = []
  let cur: LngLat[] = [path[0]!]
  let left = step
  for (let i = 1; i < path.length; i++) {
    let a = path[i - 1]!
    const b = path[i]!
    let d = Math.hypot((b[0] - a[0]) * KX, (b[1] - a[1]) * KY)
    while (d > left) {
      const t = left / d
      const mid: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
      cur.push(mid)
      pieces.push(cur)
      cur = [mid]
      a = mid
      d -= left
      left = step
    }
    cur.push(b)
    left -= d
  }
  if (cur.length > 1) {
    // A short tail joins the piece before it.
    const last = pieces.at(-1)
    if (last && left > step / 2) last.push(...cur.slice(1))
    else pieces.push(cur)
  }
  return pieces
}

/** Points every `step` metres along a piece, with the piece's heading there. */
function samples(piece: LngLat[], step: number) {
  const out: { x: number; y: number; h: number }[] = []
  let carry = 0
  for (let i = 1; i < piece.length; i++) {
    const [ax, ay] = xy(piece[i - 1]!)
    const [bx, by] = xy(piece[i]!)
    const d = Math.hypot(bx - ax, by - ay)
    if (!d) continue
    const h = heading(bx - ax, by - ay)
    for (let at = carry; at < d; at += step) out.push({ x: ax + ((bx - ax) * at) / d, y: ay + ((by - ay) * at) / d, h })
    carry = (carry - d) % step
    if (carry < 0) carry += step
  }
  return out
}

/** A measured stretch of road, from `a` to `b` in the direction traffic moved. */
export interface Probe {
  a: LngLat
  b: LngLat
}

/** Builds a lookup: the probes that lie along a piece (within ~22 m) and point the same way. */
export function probesAlong<P extends Probe>(probes: P[]): (piece: LngLat[]) => P[] {
  const grid = new Map<string, number[]>()
  const proj = probes.map((p) => {
    const [ax, ay] = xy(p.a)
    const [bx, by] = xy(p.b)
    return { ax, ay, bx, by, h: heading(bx - ax, by - ay), len: Math.hypot(bx - ax, by - ay) }
  })
  proj.forEach((g, idx) => {
    const n = Math.max(1, Math.ceil(g.len / CELL_M))
    const keys = new Set<string>()
    for (let t = 0; t <= n; t++)
      keys.add(
        `${Math.floor((g.ax + ((g.bx - g.ax) * t) / n) / CELL_M)}:${Math.floor((g.ay + ((g.by - g.ay) * t) / n) / CELL_M)}`,
      )
    for (const k of keys) {
      const list = grid.get(k)
      if (list) list.push(idx)
      else grid.set(k, [idx])
    }
  })
  return (piece) => {
    const hit = new Set<number>()
    for (const p of samples(piece, SAMPLE_M)) {
      const cx = Math.floor(p.x / CELL_M)
      const cy = Math.floor(p.y / CELL_M)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const idx of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
            if (hit.has(idx)) continue
            const g = proj[idx]!
            // A probe this short has no reliable heading: count it if it is on the path at all.
            if (g.len > 15 && turn(g.h, p.h) > MAX_TURN) continue
            if (distToSeg(p.x, p.y, g.ax, g.ay, g.bx, g.by) <= NEAR_M) hit.add(idx)
          }
    }
    return [...hit].map((i) => probes[i]!)
  }
}
