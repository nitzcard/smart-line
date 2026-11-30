// The MOT files the nightly data job writes (scripts/build-data.ts) and the Engine reads (shapes.ts): the one
// place their paths and formats are defined, so the writer and the reader can't drift apart.
//   shapes/index.json       { feed, routes: { route_id: [shape_id] } }
//   shapes/<shape_id>.json  [lon0, lat0, dlon1, dlat1, ...] in 1e-5 degrees, each point a step from the last
//   stop-bearings.json      { feed, byCode: { stop_code: degrees } }, the way traffic faces at each stop
import type { LngLat } from '../../shared/types.ts'

export const SHAPE_SCALE = 1e5
export const SHAPES_INDEX = 'shapes/index.json'
export const STOP_BEARINGS = 'stop-bearings.json'
export const shapeFile = (id: string) => `shapes/${encodeURIComponent(id)}.json`

export interface ShapeRoutes {
  /** The feed's Last-Modified header: a new value means a new feed to import. */
  feed: string
  routes: Record<string, string[]>
}

export interface StopBearings {
  feed: string
  byCode: Record<string, number>
}

/** What one MOT GTFS import gives (gtfsImport.ts): shapes already in their file encoding. */
export interface MotImport {
  routes: Record<string, string[]>
  shapes: Record<string, number[]>
  bearings: Record<string, number>
}

/** Every file of one MOT import, by its path under /data/. */
export function motFiles(feed: string, mot: MotImport): Record<string, unknown> {
  const files: Record<string, unknown> = {
    [SHAPES_INDEX]: { feed, routes: mot.routes } satisfies ShapeRoutes,
    [STOP_BEARINGS]: { feed, byCode: mot.bearings } satisfies StopBearings,
  }
  for (const [id, deltas] of Object.entries(mot.shapes)) files[shapeFile(id)] = deltas
  return files
}

/** Delta-encodes a shape for its file (see the header). */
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
