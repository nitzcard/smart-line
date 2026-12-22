// The Shabbat buses' own GTFS feeds (shared/weekendLines.ts), made part of MOT's import so every screen and the
// planner have them with no code of their own. Build time only, run by scripts/build-data.ts.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { SABABUS, WEEKEND_LINES_FROM } from '../../shared/weekendLines.ts'
import { haversine } from '../../shared/geo.ts'
import type { Stop } from '../../shared/types.ts'
import type { MotImport } from './dataFormat.ts'
import { importMot, splitCsv, type TimetableWindow } from './gtfsImport.ts'

export interface WeekendFeed {
  id: string
  url: string
  /** The operator as riders know it (the feed names the municipality). */
  agency: { he: string; en: string }
}

export const WEEKEND_FEEDS: WeekendFeed[] = [
  {
    id: 'sababus',
    url: 'https://hopon-gtfs.s3.eu-central-1.amazonaws.com/hopon_sababus_gtfs.zip',
    agency: { he: SABABUS, en: 'Sababus' },
  },
]

/** Each feed's lines get this many ids. */
const IDS = 1_000_000

/**
 * Our id for a feed's line: a ride id (mot.ts, motRideId) has room for lines up to 4 million, and these feeds'
 * ids go past it. Made from the feed's own id, not its place in the list, so a starred line stays the same line.
 */
const lineId = (feed: number, routeId: string) => {
  const n = Number(routeId)
  if (!Number.isSafeInteger(n)) throw new Error(`route_id "${routeId}" isn't a number`)
  return WEEKEND_LINES_FROM + feed * IDS + (n % IDS)
}

/** The tables importMot reads, in the order it needs them (MOT's own order; other feeds' differ). */
const TABLES = [
  'agency.txt',
  'calendar.txt',
  'calendar_dates.txt',
  'routes.txt',
  'shapes.txt',
  'stop_times.txt',
  'stops.txt',
  'trips.txt',
]

/** A table's rows put together by one column, as importMot reads them; these feeds may scatter a shape's points. */
function grouped(table: Uint8Array, column: string) {
  const [header, ...rows] = strFromU8(table).split(/\r?\n/)
  const at = splitCsv(header!.replace(/^\uFEFF/, '')).indexOf(column)
  const groups = new Map<string, string[]>()
  for (const row of rows) {
    if (!row) continue
    const key = splitCsv(row)[at] ?? ''
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return strToU8([header, ...[...groups.values()].flat()].join('\n'))
}

/** The feed zipped again the way importMot needs it: tables in MOT's order, rows grouped as MOT's are. */
function likeMot(zip: Uint8Array) {
  const files = unzipSync(zip, { filter: (f) => TABLES.includes(f.name) })
  for (const [table, column] of [
    ['shapes.txt', 'shape_id'],
    ['stop_times.txt', 'trip_id'],
  ] as const)
    if (files[table]) files[table] = grouped(files[table], column)
  return zipSync(Object.fromEntries(TABLES.flatMap((t) => (files[t] ? [[t, files[t]]] : []))), { level: 0 })
}

/** These buses run in and around one metropolis: a stop farther than this from its middle is misplaced. */
const FAR_M = 60_000
const middle = (xs: number[]) => xs.toSorted((a, b) => a - b)[xs.length >> 1]!

function farStops(stops: Stop[]) {
  const lat = middle(stops.map((s) => s.lat))
  const lon = middle(stops.map((s) => s.lon))
  return new Set(stops.filter((s) => haversine(lat, lon, s.lat, s.lon) > FAR_M).map((s) => s.id))
}

/** Reads one feed and adds its lines, rides, stops and shapes to MOT's import. Throws, adding nothing, when it can't. */
export async function addWeekendFeed(mot: MotImport, zip: Uint8Array, feed: WeekendFeed, window: TimetableWindow) {
  const { lines, stops } = mot
  if (!lines || !stops) throw new Error('no MOT timetable to add to')
  const ordered = likeMot(zip)
  let add = await importMot([ordered], window)
  // Sababus has a stop typed 111 km off its street (Dec 2026): a stop far from all the others is left out.
  const lost = add.stops ? farStops(add.stops) : new Set<number>()
  if (lost.size) add = await importMot([ordered], window, lost)
  if (!add.lines || !add.stops?.length) throw new Error('no rides in the timetable window')
  const at = WEEKEND_FEEDS.indexOf(feed)
  const ids = new Map(Object.keys(add.lines.routes).map((r) => [r, lineId(at, r)]))
  if (new Set(ids.values()).size < ids.size) throw new Error('two lines got the same id')

  // A stop both have is MOT's: these feeds copy MOT's stops, some of them years old.
  const byCode = new Map([...add.stops, ...stops].map((s) => [s.code, s]))
  const known = new Set(stops.map((s) => s.code))
  stops.push(...add.stops.filter((s) => !known.has(s.code)))
  mot.bearings = { ...add.bearings, ...mot.bearings }
  /** "stop-city", as MOT writes the ends of a line's long name; these feeds say only "to Tel Aviv". */
  const end = (code: number) => [byCode.get(code)?.name, byCode.get(code)?.city].filter(Boolean).join('-')

  for (const [route, id] of ids) {
    const patterns = add.lineStops[route]!
    const [operator, short, , type] = add.lines.routes[route]!
    const calls = patterns.find((p) => p.w)!.c
    lines.agencies[operator] = feed.agency.he
    lines.routes[id] = [operator, short, `${end(calls[0]!)}<->${end(calls.at(-1)!)}`, type]
    mot.lineStops[id] = patterns
    mot.routes[id] = (add.routes[route] ?? []).map((s) => `${feed.id}-${s}`)
  }
  for (const [shape, points] of Object.entries(add.shapes)) mot.shapes[`${feed.id}-${shape}`] = points
  for (const [code, refs] of Object.entries(add.lines.stops))
    lines.stops[code] = [...(lines.stops[code] ?? []), ...refs.map((r) => ids.get(String(r))!)]
  if (mot.english) mot.english[feed.agency.he] = feed.agency.en
  return ids.size
}
