// The timetable from MOT's GTFS in our own files (dataFormat.ts: line-stops, mot-lines.json), read in the browser:
// what calls at a stop and when, every line there, a ride's stops. Every screen and the planner take their
// timetable from here at once; Stride only adds what it alone knows (live vehicles, history), in the background.
//
// Rows come in the shape of Stride's ride-stop rows (RideStopRow), so the planner and the screens read both alike.
// A ride from here has a negative id that says which ride it is (motRideId), so its stops need no lookup.
import type { RideStop } from '../../shared/types.ts'
import { readData } from './data.ts'
import {
  lineStopsFile,
  MOT_LINES,
  type LinePattern,
  type LineStopsFile,
  type MotLines,
  type MotRoute,
} from './dataFormat.ts'
import { getStops, israelDate, israelMidnight, type Index } from './stops.ts'
import type { RideStopRow } from './stride.ts'

const DAY_MS = 86_400_000

let linesFile: Promise<MotLines | null> | null = null

/** mot-lines.json, read once; null when it can't be read (asked again next time). */
export function motLines(): Promise<MotLines | null> {
  if (!linesFile) {
    linesFile = readData(MOT_LINES, async (res) => (res.ok ? ((await res.json()) as MotLines) : null)).catch(() => null)
    linesFile.then(
      (f) => f ?? (linesFile = null),
      () => {},
    )
  }
  return linesFile
}

const lineFiles = new Map<string, Promise<LineStopsFile | null>>()

/** One of the line-stops files, read once; null when it can't be read (asked again next time). */
function lineFile(path: string): Promise<LineStopsFile | null> {
  let hit = lineFiles.get(path)
  if (!hit) {
    hit = readData(path, async (res) => (res.ok ? ((await res.json()) as LineStopsFile) : null)).catch(() => null)
    hit.then(
      (f) => f ?? lineFiles.delete(path),
      () => {},
    )
    lineFiles.set(path, hit)
  }
  return hit
}

/** A line's stop sequences, stop times and rides; null when our files don't know it. */
export async function linePatterns(lineRef: number): Promise<LinePattern[] | null> {
  return (await lineFile(lineStopsFile(lineRef)))?.[String(lineRef)] ?? null
}

// ---- Ride ids: -(((line × 16 + pattern) × 1024 + day) × 2^17 + first departure), all of it under 2^48.
const PATTERNS = 16
const DAYS = 1024
const SECS = 1 << 17
/** Days since 1 Jan 2026, modulo DAYS: enough to tell a ride from those of the days around it. */
function dayNumber(date: string) {
  const n = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.UTC(2026, 0, 1, 12)) / DAY_MS)
  return ((n % DAYS) + DAYS) % DAYS
}

export const motRideId = (line: number, pattern: number, date: string, start: number) =>
  -(((line * PATTERNS + pattern) * DAYS + dayNumber(date)) * SECS + start)

export const isMotRide = (id: number) => id < 0

function decodeRide(id: number) {
  let n = -id
  const start = n % SECS
  n = (n - start) / SECS
  const day = n % DAYS
  n = (n - day) / DAYS
  const pattern = n % PATTERNS
  return { line: (n - pattern) / PATTERNS, pattern, day, start }
}

/** Seconds from the ride's first stop to each stop, per timing profile. */
const offsetsOf = (p: LinePattern) =>
  p.t.map((steps) => {
    let sum = 0
    return steps.map((s) => (sum += s))
  })

/** The window's index of a service day, or -1 outside it. */
function dayIndex(lines: MotLines, date: string) {
  const i = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${lines.from}T12:00:00Z`)) / DAY_MS)
  return i >= 0 && i < lines.days ? i : -1
}

/** The service days whose rides can call between `from` and `to` (a ride after midnight belongs to the day before). */
function serviceDays(from: number, to: number) {
  const out: string[] = []
  for (let d = israelDate(new Date(from - DAY_MS)); ;) {
    const start = israelMidnight(d)
    if (start > to) break
    out.push(d)
    d = israelDate(new Date(start + DAY_MS + 3 * 3600_000))
  }
  return out
}

/** The route fields of a row, from mot-lines.json's entry for the line. */
function routeFields(lines: MotLines, line: number, r: MotRoute) {
  return {
    gtfs_route__line_ref: line,
    gtfs_route__operator_ref: r[0],
    gtfs_route__route_short_name: r[1],
    gtfs_route__route_long_name: r[2],
    gtfs_route__agency_name: lines.agencies[String(r[0])] ?? '',
    gtfs_route__route_type: String(r[3]),
  }
}

export interface CallFilter {
  /** Only lines of this GTFS route_type ("0" light rail, "2" train, "3" bus …). */
  routeType?: string
  /** Only lines with this GTFS short name (Stride's: "1" for R1). */
  shortName?: string
  /** Only this line. */
  lineRef?: number
}

/**
 * Scheduled calls at the given stops (ids of `idx`'s stops, else today's) arriving in [from, to], from our files
 * alone. Empty when the files can't be read. The first stop of a ride takes no one off, its last no one on.
 */
export async function motCallsAt(
  stopIds: number[],
  from: number,
  to: number,
  filter: CallFilter = {},
  idx?: Index,
): Promise<RideStopRow[]> {
  const lines = await motLines()
  if (!lines || !stopIds.length) return []
  const stops = idx ?? (await getStops())
  const wanted = (line: number) => {
    const r = lines.routes[String(line)]
    if (!r) return false
    if (filter.lineRef != null && line !== filter.lineRef) return false
    if (filter.routeType != null && String(r[3]) !== filter.routeType) return false
    return filter.shortName == null || r[1] === filter.shortName
  }
  // One stop per code: the day's list can hold a code twice (a light-rail station), and a ride's stops (motRideStops)
  // name the one the code finds, so its calls must too.
  const codes = new Set(stopIds.flatMap((id) => stops.byId.get(id)?.code ?? []))
  const atStop = [...codes].flatMap((code) => {
    const stop = stops.byCode.get(code)
    return stop ? [{ stop, lines: (lines.stops[String(code)] ?? []).filter(wanted) }] : []
  })
  const lineRefs = [...new Set(atStop.flatMap((s) => s.lines))]
  const patterns = new Map(await Promise.all(lineRefs.map(async (l) => [l, await linePatterns(l)] as const)))
  const days = serviceDays(from, to).flatMap((date) => {
    const i = dayIndex(lines, date)
    return i < 0 ? [] : [{ date, bit: 1 << i, midnight: israelMidnight(date) }]
  })
  const rows: RideStopRow[] = []
  for (const { stop, lines: here } of atStop)
    for (const line of here) {
      const route = routeFields(lines, line, lines.routes[String(line)]!)
      ;(patterns.get(line) ?? []).forEach((p, pi) => {
        if (!p.w) return
        const offsets = offsetsOf(p)
        p.c.forEach((code, at) => {
          if (code !== stop.code) return
          for (let k = 0; k < p.w!.length; k += 3) {
            const start = p.w![k]!
            const mask = p.w![k + 1]!
            const time = (midnight: number) => midnight + (start + offsets[p.w![k + 2]!]![at]!) * 1000
            for (const d of days) {
              if (!(mask & d.bit)) continue
              const when = time(d.midnight)
              if (when < from || when > to) continue
              const iso = new Date(when).toISOString()
              rows.push({
                gtfs_ride_id: motRideId(line, pi, d.date, start),
                gtfs_stop_id: stop.id,
                stop_sequence: p.q ? p.q[at]! : at + 1,
                arrival_time: iso,
                departure_time: iso,
                pickup_type: at === p.c.length - 1 ? 1 : 0,
                drop_off_type: at === 0 ? 1 : 0,
                shape_dist_traveled: null,
                gtfs_ride__gtfs_route_id: line,
                gtfs_ride__start_time: new Date(d.midnight + start * 1000).toISOString(),
                gtfs_stop__code: stop.code,
                gtfs_stop__name: stop.name,
                gtfs_stop__city: stop.city,
                gtfs_stop__lat: stop.lat,
                gtfs_stop__lon: stop.lon,
                ...route,
              })
            }
          }
        })
      })
    }
  return rows
}

/**
 * A ride's stops from its id (motRideId), on `idx`'s stops (else today's). Stops the day's list doesn't have are
 * left out. Null when our files no longer know the ride.
 */
export async function motRideStops(id: number, idx?: Index): Promise<RideStop[] | null> {
  const { line, pattern, day, start } = decodeRide(id)
  const [lines, patterns] = await Promise.all([motLines(), linePatterns(line)])
  const p = patterns?.[pattern]
  if (!lines || !p?.w) return null
  // The service day: the one in the window with this day number.
  let date: string | null = null
  for (let i = 0; i < lines.days; i++) {
    const d = israelDate(new Date(Date.parse(`${lines.from}T12:00:00Z`) + i * DAY_MS))
    if (dayNumber(d) === day) date = d
  }
  if (!date) return null
  const bit = 1 << dayIndex(lines, date)
  let profile = -1
  for (let k = 0; k < p.w.length; k += 3) if (p.w[k] === start && p.w[k + 1]! & bit) profile = p.w[k + 2]!
  if (profile < 0) return null
  const off = offsetsOf(p)[profile]!
  const midnight = israelMidnight(date)
  const stops = idx ?? (await getStops())
  return p.c.flatMap((code, i) => {
    const s = stops.byCode.get(code)
    if (!s) return []
    const time = new Date(midnight + (start + off[i]!) * 1000).toISOString()
    return [
      {
        seq: p.q ? p.q[i]! : i + 1,
        stop_id: s.id,
        code,
        name: s.name,
        city: s.city,
        lat: s.lat,
        lon: s.lon,
        arrival: time,
        departure: time,
        dist: null,
      },
    ]
  })
}

/** The line a ride id is of. */
export const motRideLine = (id: number) => decodeRide(id).line

/** A ride's start and end on one service day, as motLineRides gives them. */
export interface MotRide {
  id: number
  start: number
  end: number
}

/** A line's rides on the service day `date` (YYYY-MM-DD), by start. */
export async function motLineRides(lineRef: number, date: string): Promise<MotRide[]> {
  const [lines, patterns] = await Promise.all([motLines(), linePatterns(lineRef)])
  if (!lines || !patterns) return []
  const i = dayIndex(lines, date)
  if (i < 0) return []
  const bit = 1 << i
  const midnight = israelMidnight(date)
  const out: MotRide[] = []
  patterns.forEach((p, pi) => {
    if (!p.w) return
    const offsets = offsetsOf(p)
    for (let k = 0; k < p.w.length; k += 3) {
      if (!(p.w[k + 1]! & bit)) continue
      const start = midnight + p.w[k]! * 1000
      out.push({
        id: motRideId(lineRef, pi, date, p.w[k]!),
        start,
        end: start + offsets[p.w[k + 2]!]!.at(-1)! * 1000,
      })
    }
  })
  return out.toSorted((a, b) => a.start - b.start)
}

/** The lines with rides calling at a stop in the window, by stop code. */
export async function motStopLines(code: number): Promise<number[]> {
  return (await motLines())?.stops[String(code)] ?? []
}
