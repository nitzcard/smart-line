// The MOT files the nightly data job writes (scripts/build-data.ts) and the Engine reads (shapes.ts): the one
// place their paths and formats are defined, so the writer and the reader can't drift apart.
//   shapes/index.json       { feed, routes: { route_id: [shape_id] } }
//   shapes/<shape_id>.json  [lon0, lat0, dlon1, dlat1, ...] in 1e-5 degrees, each point a step from the last
//   stop-bearings.json      { feed, byCode: { stop_code: degrees } }, the way traffic faces at each stop
//   line-stops/<n>.json     { route_id: LinePattern[] } for the routes with route_id % LINE_STOP_FILES = n: each
//                           line's stops in order, its ride times between them, and its rides (see LinePattern)
//   mot-lines.json          MotLines: the timetable window, every line's name and operator, and the lines at each
//                           stop
//   stops.json              Stop[]: every stop a ride calls at in the window (id, code, name, city, position)
//   names-en.json           EnglishNames: those stops', cities' and operators' English names, by Hebrew name
import { type EnglishNames, NAMES_EN_FILE } from '../../shared/names.ts'
import type { LngLat, Stop } from '../../shared/types.ts'

const SHAPE_SCALE = 1e5
export const SHAPES_INDEX = 'shapes/index.json'
export const STOP_BEARINGS = 'stop-bearings.json'
export const MOT_LINES = 'mot-lines.json'
export const MOT_STOPS = 'stops.json'
export const shapeFile = (id: string) => `shapes/${encodeURIComponent(id)}.json`

/** The lines' stops come in this many files (a planner asks for a few dozen lines; ~7.8k lines in all). */
const LINE_STOP_FILES = 256
export const lineStopsFile = (routeId: number) => `line-stops/${routeId % LINE_STOP_FILES}.json`

/**
 * One stop sequence of a line (MOT's route_id, Stride's line_ref): nearly every line has one, with one set of
 * ride times between its stops, the same for all its rides.
 */
export interface LinePattern {
  /** The stop codes in riding order. */
  c: number[]
  /** Their stop_sequence numbers, only when they aren't 1, 2, 3…. */
  q?: number[]
  /** The ride times, one list per timing profile: seconds from the previous stop (0 for the first). */
  t: number[][]
  /** With more than one profile: the first stop's departures of each, in seconds from the service day's start. */
  s?: number[][]
  /**
   * Its rides in the timetable window (MotLines: from, days), flat: [first departure in seconds from the service
   * day's start, days bitmask (bit 0: the window's first day), timing profile (index into t)], …, by departure.
   */
  w?: number[]
}
export type LineStopsFile = Record<string, LinePattern[]>

/** The stop_sequence of a pattern's `i`th stop. */
export const seqAt = (p: LinePattern, i: number) => (p.q ? p.q[i]! : i + 1)

/** A line as MotLines lists it: [agency_id (Stride's operator_ref), short name, long name, route_type]. */
export type MotRoute = [operator: number, short: string, long: string, type: number]

/** The timetable from MOT that the screens show at once (see mot.ts), before any Stride answer. */
export interface MotLines {
  feed: string
  /** The window's first service day (YYYY-MM-DD) and its length in days: what LinePattern.w's bitmasks count. */
  from: string
  days: number
  /** agency_id → name. */
  agencies: Record<string, string>
  /** route_id (Stride's line_ref) → the line, for the lines with rides in the window. */
  routes: Record<string, MotRoute>
  /** stop code → the lines (route_id) with rides calling there in the window. */
  stops: Record<string, number[]>
}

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
  lineStops: Record<string, LinePattern[]>
  /** Without the feed's name: motFiles adds it. Absent when the zip has no calendar or routes. */
  lines: Omit<MotLines, 'feed'> | null
  /** The stops the window's rides call at (with `lines`). */
  stops: Stop[] | null
  /** English names by Hebrew name (with `lines`): the app shows them in English. */
  english: EnglishNames | null
}

/** Every file of one MOT import, by its path under /data/. */
export function motFiles(feed: string, mot: MotImport): Record<string, unknown> {
  const files: Record<string, unknown> = {
    [SHAPES_INDEX]: { feed, routes: mot.routes } satisfies ShapeRoutes,
    [STOP_BEARINGS]: { feed, byCode: mot.bearings } satisfies StopBearings,
  }
  if (mot.lines) files[MOT_LINES] = { feed, ...mot.lines } satisfies MotLines
  if (mot.stops) files[MOT_STOPS] = mot.stops
  if (mot.english) files[NAMES_EN_FILE] = mot.english
  for (const [id, deltas] of Object.entries(mot.shapes)) files[shapeFile(id)] = deltas
  // Every file is written, empty ones too: a missing one would read as "not published" rather than "no lines".
  for (let n = 0; n < LINE_STOP_FILES; n++) files[lineStopsFile(n)] = {}
  for (const [route, patterns] of Object.entries(mot.lineStops))
    (files[lineStopsFile(Number(route))] as LineStopsFile)[route] = patterns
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
