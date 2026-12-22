// Reads the Ministry of Transport GTFS zip: the stops, the timetable of a window of days, route geometry
// (shapes.txt) and the way traffic faces at each stop. Build time only: scripts/build-data.ts runs it in the data
// job and writes the static files the Engine reads in the browser (dataFormat.ts). Stride's `line_ref` is MOT's
// `route_id`, so Stride's live data joins up with these.
import { Unzip, UnzipInflate } from 'fflate'
import { type EnglishNames, hebrewKey, tidyEnglish } from '../../shared/names.ts'
import type { Stop } from '../../shared/types.ts'
import { encodeShape, type MotImport, type MotLines, type MotRoute } from './dataFormat.ts'
import { linePatternCollector } from './linePatterns.ts'
import { stopBearingCollector } from './stopBearings.ts'

export const FEED_URL = 'https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip'
const E6 = 1e6

/** The operators' English names: translations.txt has only a few of them (דן, כפיר, כרמלית). */
const AGENCY_EN: EnglishNames = {
  'רכבת ישראל': 'Israel Railways',
  אגד: 'Egged',
  'אלקטרה אפיקים תחבורה': 'Electra Afikim',
  'אלקטרה אפיקים': 'Electra Afikim',
  'ש.א.מ': 'S.A.M',
  'נסיעות ותיירות': 'Nesiot VeTayarut',
  'גי.בי.טורס': 'G.B. Tours',
  'מועצה אזורית אילות': 'Eilot Regional Council',
  'נתיב אקספרס': 'Nateev Express',
  מטרופולין: 'Metropoline',
  סופרבוס: 'Superbus',
  קווים: 'Kavim',
  תבל: 'Tevel',
  גלים: 'Galim',
  'מועצה אזורית גולן': 'Golan Regional Council',
  'דן בדרום': 'Dan BaDarom',
  'דן באר שבע': "Dan Be'er Sheva",
  'כבל אקספרס': 'Cable Express',
  תנופה: 'Tnufa',
  'בית שמש אקספרס': 'Beit Shemesh Express',
  אקסטרה: 'Extra',
  'אקסטרה ירושלים': 'Extra Jerusalem',
  'דן נתיבים בעמ': 'Dan Netivim',
  'יונייטד טורס': 'United Tours',
  'ירושלים-רמאללה איחוד': 'Jerusalem-Ramallah United',
  'ירושלים-אבו-תור-ענאתא איחוד': 'Jerusalem-Abu Tor-Anata United',
  'ירושלים-אלווסט איחוד': 'Jerusalem-Al Wasat United',
  'ירושלים - עיסאוויה מחנה שעפאט איחוד': 'Jerusalem-Isawiya-Shuafat United',
  'ירושלים-דרום איחוד': 'Jerusalem South United',
  'ירושלים-צור באהר איחוד': 'Jerusalem-Tzur Baher United',
  'מוניות מטרו קו': 'Metro Kav Taxis',
  'אודליה מוניות בעמ': 'Odelia Taxis',
  'דרך אגד עוטף ירושלים': 'Derech Egged Jerusalem',
}

/**
 * Splits one CSV line, honouring double-quoted fields ("a,b" and "" escapes). A quote opens a quoted field only at
 * the field's start: MOT's headsigns write abbreviations with a bare one (`ת"א`), which is just a character.
 */
export function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(',')
  const out: string[] = []
  let cur = ''
  let q = false
  let start = true
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (q && c === '"' && line[i + 1] === '"') {
      cur += c
      i++
    } else if (q && c === '"') q = false
    else if (c === '"' && start) q = true
    else if (c === ',' && !q) {
      out.push(cur)
      cur = ''
      start = true
      continue
    } else cur += c
    start = false
  }
  out.push(cur)
  return out
}

/** Feeds text chunks in, calls `row` with each data row keyed by the header's column positions. */
function csvReader(file: string, row: (cols: string[], col: (name: string, optional?: boolean) => number) => void) {
  const dec = new TextDecoder('utf-8')
  let rest = ''
  let rows = 0
  let malformed = 0
  let header: Map<string, number> | null = null
  /** A column's position; an optional column that's missing is -1 (its cells read as undefined). */
  const col = (name: string, optional = false) => {
    const i = header?.get(name)
    if (i == null && optional) return -1
    if (i == null) throw new Error(`GTFS column "${name}" missing`)
    return i
  }
  const line = (l: string) => {
    if (l.endsWith('\r')) l = l.slice(0, -1)
    if (!l) return
    if (!header) {
      header = new Map(splitCsv(l.replace(/^﻿/, '')).map((h, i) => [h.trim(), i]))
      return
    }
    const cols = splitCsv(l)
    // A row with another column count than the header was misread (a stray quote, say): its fields are wrong.
    if (cols.length !== header.size) malformed++
    rows++
    row(cols, col)
  }
  return (chunk: Uint8Array, final: boolean) => {
    const text = rest + dec.decode(chunk, { stream: !final })
    const lines = text.split('\n')
    rest = final ? '' : lines.pop()!
    for (const l of lines) line(l)
    if (final && malformed > rows / 1000)
      throw new Error(`${file}: ${malformed} of ${rows} rows don't have the header's column count (CSV misread)`)
  }
}

/** The service days the timetable files cover: `days` days from `from` (YYYY-MM-DD). */
export interface TimetableWindow {
  from: string
  days: number
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

/** The window's days as GTFS dates (YYYYMMDD) and weekday columns. */
function windowDays(w: TimetableWindow) {
  const start = Date.parse(`${w.from}T12:00:00Z`)
  return Array.from({ length: w.days }, (_, i) => {
    const d = new Date(start + i * 86_400_000)
    return { ymd: d.toISOString().slice(0, 10).replaceAll('-', ''), weekday: WEEKDAYS[d.getUTCDay()]! }
  })
}

/**
 * Reads trips, shapes, stop_times and stops out of a GTFS zip stream (everything else in the zip is skipped
 * unread) into what the data files hold (dataFormat.ts: motFiles). Points are packed into one Int32Array while
 * reading, so the whole country's shapes fit in memory for working out the stop directions.
 */
export async function importMot(
  zip: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  window?: TimetableWindow,
  /** Stops to leave out of every ride, by stop_id. */
  skip: ReadonlySet<number> = new Set(),
): Promise<MotImport> {
  const days = window ? windowDays(window) : []
  /** service_id → the window's days it runs on (bitmask). Read before trips.txt (MOT's zip lists calendar first). */
  const service = new Map<string, number>()
  const agencies: Record<string, string> = {}
  const routeInfo = new Map<string, MotRoute>()
  /** translations.txt's English names (trans_id is the Hebrew text itself). */
  const translated: EnglishNames = {}
  /** stops.txt's stops (with a window), by stop_id. */
  const stopInfo: Stop[] = []
  const bearings = stopBearingCollector()
  const patterns = linePatternCollector()
  const routes = new Map<string, Set<string>>()
  /** [offset, count] of each shape's points in `bin`. */
  const shapes: Record<string, [number, number]> = {}
  let bin = new Int32Array(1 << 22)
  let n = 0 // points written
  let cur: string | null = null
  let pts: [seq: number, lon: number, lat: number][] = []
  const flush = () => {
    if (cur == null || !pts.length) return
    if (shapes[cur]) throw new Error(`shapes.txt is not grouped by shape_id (${cur} appears twice)`)
    pts.sort((a, b) => a[0] - b[0])
    while (bin.length < (n + pts.length) * 2) {
      const bigger = new Int32Array(bin.length * 2)
      bigger.set(bin)
      bin = bigger
    }
    shapes[cur] = [n, pts.length]
    for (const [, lon, lat] of pts) {
      bin[n * 2] = Math.round(lon * E6)
      bin[n * 2 + 1] = Math.round(lat * E6)
      n++
    }
    pts = []
  }
  // The timetable's tables are read only when a window is asked for.
  const timetable: Record<string, (chunk: Uint8Array, final: boolean) => void> = {
    'calendar.txt': csvReader('calendar.txt', (c, col) => {
      const from = c[col('start_date')]!
      const to = c[col('end_date')]!
      let mask = 0
      days.forEach((d, i) => {
        if (from <= d.ymd && d.ymd <= to && c[col(d.weekday)] === '1') mask |= 1 << i
      })
      if (mask) service.set(c[col('service_id')]!, mask)
    }),
    // Single days a service also runs on (1) or skips (2). MOT's feed has none; the weekend buses' do.
    'calendar_dates.txt': csvReader('calendar_dates.txt', (c, col) => {
      const bit = days.findIndex((d) => d.ymd === c[col('date')])
      if (bit < 0) return
      const id = c[col('service_id')]!
      const mask = service.get(id) ?? 0
      service.set(id, c[col('exception_type')] === '1' ? mask | (1 << bit) : mask & ~(1 << bit))
    }),
    'agency.txt': csvReader('agency.txt', (c, col) => {
      agencies[c[col('agency_id')]!] = c[col('agency_name')]!
    }),
    'routes.txt': csvReader('routes.txt', (c, col) => {
      routeInfo.set(c[col('route_id')]!, [
        Number(c[col('agency_id')]),
        c[col('route_short_name')]!,
        c[col('route_long_name')]!,
        Number(c[col('route_type')]),
      ])
    }),
    'translations.txt': csvReader('translations.txt', (c, col) => {
      const he = hebrewKey(c[col('trans_id')]!)
      const en = tidyEnglish(c[col('translation')] ?? '')
      if (c[col('lang')] === 'EN' && en && en !== he) translated[he] = en
    }),
  }
  const readers: Record<string, (chunk: Uint8Array, final: boolean) => void> = {
    ...(window ? timetable : {}),
    'trips.txt': csvReader('trips.txt', (c, col) => {
      const route = c[col('route_id')]
      const shape = c[col('shape_id')]
      const runs = window ? (service.get(c[col('service_id')]!) ?? 0) : 0
      if (route) patterns.trip(c[col('trip_id')]!, route, runs) // a line with no shape still has stops
      if (!route || !shape) return
      bearings.trip(c[col('trip_id')]!, shape)
      let set = routes.get(route)
      if (!set) routes.set(route, (set = new Set()))
      set.add(shape)
    }),
    'shapes.txt': csvReader('shapes.txt', (c, col) => {
      const id = c[col('shape_id')]!
      if (id !== cur) {
        flush()
        cur = id
      }
      pts.push([Number(c[col('shape_pt_sequence')]), Number(c[col('shape_pt_lon')]), Number(c[col('shape_pt_lat')])])
    }),
    'stop_times.txt': csvReader('stop_times.txt', (c, col) => {
      const trip = c[col('trip_id')]!
      const stop = Number(c[col('stop_id')])
      const seq = Number(c[col('stop_sequence')])
      if (skip.has(stop)) return
      bearings.stopTime(trip, stop, seq)
      patterns.stopTime(trip, stop, seq, c[col('arrival_time')]!)
    }),
    'stops.txt': csvReader('stops.txt', (c, col) => {
      const id = Number(c[col('stop_id')])
      const code = Number(c[col('stop_code')])
      const lat = Number(c[col('stop_lat')])
      const lon = Number(c[col('stop_lon')])
      bearings.stop(id, code, lat, lon)
      patterns.stop(id, code)
      // stop_desc reads "רחוב: … עיר: <city> רציף: … קומה: …".
      if (window) {
        const city = /עיר:(.*?)(?:רציף:|$)/.exec(c[col('stop_desc', true)] ?? '')?.[1]?.trim() ?? ''
        stopInfo.push({ id, code, name: c[col('stop_name')]!.trim(), city, lat, lon })
      }
    }),
  }
  let failure: Error | null = null
  const done = new Set<string>()
  const uz = new Unzip((file) => {
    const read = readers[file.name]
    if (!read) return
    file.ondata = (err, chunk, final) => {
      if (err) return void (failure ??= err)
      try {
        read(chunk, final)
        if (final) done.add(file.name)
      } catch (e) {
        failure ??= e as Error
      }
    }
    file.start()
  })
  uz.register(UnzipInflate)
  for await (const chunk of zip) {
    uz.push(chunk)
    if (failure) throw failure
  }
  uz.push(new Uint8Array(0), true)
  if (failure) throw failure
  flush()
  // The stop directions are a bonus: a zip without stop_times or stops still gives its shapes.
  for (const f of ['trips.txt', 'shapes.txt']) if (!done.has(f)) throw new Error(`GTFS zip has no ${f}`)
  const packed = bin.subarray(0, n * 2)
  const byCode =
    done.has('stop_times.txt') && done.has('stops.txt') ? bearings.finish((id) => shapePoints(packed, shapes[id])) : {}
  const encoded: Record<string, number[]> = {}
  for (const [id, at] of Object.entries(shapes)) {
    const xy = shapePoints(packed, at)!
    const lngLats = function* () {
      for (let i = 0; i < xy.length; i += 2) yield [xy[i]! / E6, xy[i + 1]! / E6] as [number, number]
    }
    encoded[id] = encodeShape(lngLats())
  }
  const lineStops = done.has('stop_times.txt') && done.has('stops.txt') ? patterns.finish() : {}
  const lines = window && done.has('calendar.txt') && done.has('routes.txt') ? motLines(window, lineStops) : null
  // The stops a ride calls at in the window: the rest (retired, not yet served) would only crowd the map.
  const served = lines ? stopInfo.filter((s) => lines.stops[s.code]) : null
  return {
    routes: Object.fromEntries([...routes].map(([r, s]) => [r, [...s].filter((id) => shapes[id])])),
    shapes: encoded,
    bearings: byCode,
    // Like the directions, a bonus: without stop_times or stops the planner asks Stride for each line's stops.
    lineStops,
    lines,
    stops: served,
    english: lines && served ? englishNames(lines.agencies, served) : null,
  }

  /** The English names of what the screens show: the window's stops, their cities and the operators. */
  function englishNames(operators: Record<string, string>, stops: Stop[]): EnglishNames {
    const out: EnglishNames = {}
    for (const he of [...stops.flatMap((s) => [s.name, s.city]), ...Object.values(operators)]) {
      const key = hebrewKey(he)
      const en = translated[key] ?? AGENCY_EN[he]
      if (en) out[key] = en
    }
    return out
  }

  /** The lines with rides in the window, and the stops they call at. */
  function motLines(w: TimetableWindow, byRoute: MotImport['lineStops']): Omit<MotLines, 'feed'> {
    const routesOut: MotLines['routes'] = {}
    const atStop = new Map<number, Set<number>>()
    for (const [route, list] of Object.entries(byRoute)) {
      const info = routeInfo.get(route)
      const running = list.filter((p) => p.w?.length)
      if (!info || !running.length) continue
      routesOut[route] = info
      for (const p of running)
        for (const code of p.c) {
          let set = atStop.get(code)
          if (!set) atStop.set(code, (set = new Set()))
          set.add(Number(route))
        }
    }
    const stops: MotLines['stops'] = {}
    for (const [code, set] of atStop) stops[code] = [...set].toSorted((a, b) => a - b)
    return { from: w.from, days: w.days, agencies, routes: routesOut, stops }
  }
}

const shapePoints = (bin: Int32Array, at: [number, number] | undefined) =>
  at && bin.subarray(at[0] * 2, (at[0] + at[1]) * 2)
