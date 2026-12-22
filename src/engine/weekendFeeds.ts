// The Shabbat buses' own GTFS feeds (shared/weekendLines.ts), made part of MOT's import so every screen and the
// planner have them with no code of their own. Build time only, run by scripts/build-data.ts.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { NAIM, SABABUS, WEEKEND_LINES_FROM } from '../../shared/weekendLines.ts'
import { haversine } from '../../shared/geo.ts'
import type { Stop } from '../../shared/types.ts'
import type { LinePattern, MotImport, MotLines } from './dataFormat.ts'
import { importMot, splitCsv, type TimetableWindow } from './gtfsImport.ts'

export interface WeekendFeed {
  id: string
  url: string
  /** The operator as riders know it (the feed names the municipality), its id far above MOT's. */
  agency: { id: number; he: string; en: string }
}

export const WEEKEND_FEEDS: WeekendFeed[] = [
  {
    id: 'sababus',
    url: 'https://hopon-gtfs.s3.eu-central-1.amazonaws.com/hopon_sababus_gtfs.zip',
    agency: { id: 1_000_001, he: SABABUS, en: 'Sababus' },
  },
  {
    id: 'naim',
    url: 'https://opendatasource.tel-aviv.gov.il/OpenData_Ducaments/gtfs.zip',
    agency: { id: 1_000_002, he: NAIM, en: "Na'im" },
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

/** Na'im has some stops with no number on a sign: their stop_id, longer than any number MOT gives, is the code. */
function withCodes(stops: Uint8Array) {
  const [header, ...rows] = strFromU8(stops).split(/\r?\n/)
  const cols = splitCsv(header!.replace(/^\uFEFF/, ''))
  const [id, code] = [cols.indexOf('stop_id'), cols.indexOf('stop_code')]
  const quoted = (v: string) => (/[",]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
  const filled = rows.map((row) => {
    const c = splitCsv(row)
    return row && !c[code] ? c.with(code, c[id]!).map(quoted).join(',') : row
  })
  return strToU8([header, ...filled].join('\n'))
}

/** The feed zipped again the way importMot needs it: tables in MOT's order, rows grouped as MOT's are. */
function likeMot(zip: Uint8Array) {
  const files = unzipSync(zip, { filter: (f) => TABLES.includes(f.name) })
  if (files['stops.txt']) files['stops.txt'] = withCodes(files['stops.txt'])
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

/** The city of the stop nearest to one whose feed doesn't say (Na'im's never does). */
function nearestCity(at: Stop, stops: Stop[]) {
  let best = { city: '', dist: Infinity }
  for (const s of stops) {
    const dist = s.city ? haversine(at.lat, at.lon, s.lat, s.lon) : Infinity
    if (dist < best.dist) best = { city: s.city, dist }
  }
  return best.city
}

/**
 * A ride whose times were never filled in: over 40% of its stops at the same minute as the one before (Na'im's
 * 706 crosses Tel Aviv in 6 minutes, Dec 2026). The planner would take it for the fastest bus in town.
 */
const untimed = (p: LinePattern) => p.t.some((steps) => steps.filter((s, i) => i && !s).length > steps.length * 0.4)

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
  const broken = Object.keys(add.lines.routes).filter((r) => add.lineStops[r]!.some(untimed))
  const kept = Object.keys(add.lines.routes).filter((r) => !broken.includes(r))
  const ids = new Map(kept.map((r) => [r, lineId(at, r)]))
  if (new Set(ids.values()).size < ids.size) throw new Error('two lines got the same id')

  const calls: MotLines['stops'] = {}
  for (const [code, refs] of Object.entries(add.lines.stops)) {
    const mine = refs.flatMap((r) => ids.get(String(r)) ?? [])
    if (mine.length) calls[code] = mine
  }

  // A stop both have is MOT's: these feeds copy MOT's stops, some of them years old.
  const byCode = new Map([...add.stops, ...stops].map((s) => [s.code, s]))
  const known = new Set(stops.map((s) => s.code))
  for (const s of add.stops) {
    if (known.has(s.code) || !calls[s.code]) continue
    s.name = s.name.replace(` (${s.code})`, '')
    s.city ||= nearestCity(s, stops)
    stops.push(s)
  }
  mot.bearings = { ...add.bearings, ...mot.bearings }
  /** "stop-city", as MOT writes the ends of a line's long name; these feeds say only "to Tel Aviv". */
  const end = (code: number) => [byCode.get(code)?.name, byCode.get(code)?.city].filter(Boolean).join('-')

  lines.agencies[feed.agency.id] = feed.agency.he
  for (const [route, id] of ids) {
    const patterns = add.lineStops[route]!
    const [, short, , type] = add.lines.routes[route]!
    const run = patterns.find((p) => p.w)!.c
    lines.routes[id] = [feed.agency.id, short, `${end(run[0]!)}<->${end(run.at(-1)!)}`, type]
    mot.lineStops[id] = patterns
    mot.routes[id] = (add.routes[route] ?? []).map((s) => `${feed.id}-${s}`)
  }
  for (const [shape, points] of Object.entries(add.shapes)) mot.shapes[`${feed.id}-${shape}`] = points
  for (const [code, mine] of Object.entries(calls)) lines.stops[code] = [...(lines.stops[code] ?? []), ...mine]
  if (mot.english) mot.english[feed.agency.he] = feed.agency.en
  return { added: ids.size, broken: broken.map((r) => `${add.lines!.routes[r]![1]} (${r})`) }
}
