// Official route geometry and stop directions, read from the static files the nightly data job publishes.
// Their paths and formats are defined in dataFormat.ts.
import type { LngLat } from '../../shared/types.ts'
import {
  decodeShape,
  SHAPES_INDEX,
  shapeFile,
  STOP_BEARINGS,
  type ShapeRoutes,
  type StopBearings,
} from './dataFormat.ts'
import { dataUrl } from './data.ts'

async function json<T>(path: string): Promise<T> {
  const res = await fetch(dataUrl(path))
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return (await res.json()) as T
}

let routes: Promise<ShapeRoutes | null> | null = null
const loadRoutes = () =>
  (routes ??= json<ShapeRoutes>(SHAPES_INDEX).catch(() => {
    routes = null // try again next time
    return null
  }))

const cache = new Map<string, Promise<LngLat[] | null>>()

function readShape(id: string): Promise<LngLat[] | null> {
  let hit = cache.get(id)
  if (!hit) {
    hit = json<number[]>(shapeFile(id))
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
  (bearingsLoad ??= json<StopBearings>(STOP_BEARINGS).then(
    (b) => void (bearings = b.byCode),
    () => void (bearingsLoad = null),
  ))

/** The way traffic faces at a stop, in degrees clockwise from north. Undefined when no trip with a shape serves it. */
export const stopBearing = (code: number): number | undefined => bearings?.[code]
