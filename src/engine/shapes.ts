// Official route geometry and stop directions, read from the static files the nightly data job publishes
// (scripts/build-data.ts):
//   /data/shapes/index.json       { feed, routes: { route_id: [shape_id] } }
//   /data/shapes/<shape_id>.json  [lon0, lat0, dlon1, dlat1, ...] in 1e-5 degrees, each point a step from the last
//   /data/stop-bearings.json      { feed, byCode: { stop_code: degrees } }, the way traffic faces at each stop
import type { LngLat } from '../../shared/types.ts'
import { dataUrl } from './data.ts'

export const SHAPE_SCALE = 1e5

export interface ShapeRoutes {
  feed: string
  routes: Record<string, string[]>
}

/** Delta-encodes a shape for its static file (see the header). */
export function encodeShape(points: Iterable<LngLat>): number[] {
  const out: number[] = []
  let lon = 0
  let lat = 0
  for (const [x, y] of points) {
    const ix = Math.round(x * SHAPE_SCALE)
    const iy = Math.round(y * SHAPE_SCALE)
    out.push(ix - lon, iy - lat)
    lon = ix
    lat = iy
  }
  return out
}

export function decodeShape(deltas: number[]): LngLat[] {
  const out: LngLat[] = []
  let lon = 0
  let lat = 0
  for (let i = 0; i + 1 < deltas.length; i += 2) {
    lon += deltas[i]!
    lat += deltas[i + 1]!
    out.push([lon / SHAPE_SCALE, lat / SHAPE_SCALE])
  }
  return out
}

async function json<T>(path: string): Promise<T> {
  const res = await fetch(dataUrl(path))
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return (await res.json()) as T
}

let routes: Promise<ShapeRoutes | null> | null = null
const loadRoutes = () =>
  (routes ??= json<ShapeRoutes>('shapes/index.json').catch(() => {
    routes = null // try again next time
    return null
  }))

const cache = new Map<string, Promise<LngLat[] | null>>()

function readShape(id: string): Promise<LngLat[] | null> {
  let hit = cache.get(id)
  if (!hit) {
    hit = json<number[]>(`shapes/${encodeURIComponent(id)}.json`)
      .then(decodeShape)
      .catch(() => {
        cache.delete(id)
        return null
      })
    cache.set(id, hit)
    if (cache.size > 500) cache.delete(cache.keys().next().value!)
  }
  return hit
}

/** Every MOT shape drawn for a route (usually one). Empty when the route or the feed isn't known. */
export async function routeShapes(routeId: number): Promise<LngLat[][]> {
  const ids = (await loadRoutes())?.routes[String(routeId)] ?? []
  const all = await Promise.all(ids.map(readShape))
  return all.filter((s): s is LngLat[] => !!s)
}

let bearings: Record<string, number> | null = null
let bearingsLoad: Promise<void> | null = null

/** Loads the stop directions once; stopBearing answers from them afterwards. Never rejects. */
export const loadBearings = () =>
  (bearingsLoad ??= json<{ byCode: Record<string, number> }>('stop-bearings.json').then(
    (b) => void (bearings = b.byCode),
    () => void (bearingsLoad = null),
  ))

/** The way traffic faces at a stop, in degrees clockwise from north. Undefined when no trip with a shape serves it. */
export const stopBearing = (code: number): number | undefined => bearings?.[code]
