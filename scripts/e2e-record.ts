// Records the engine specs' outside world again (`npm run e2e:record`): runs e2e/engine/ against the real
// Stride, the built /data/ files and the Edge, then trims each HAR so the committed fixtures stay small:
//   - requests the test left unfinished are dropped (they would replay as failures), and so are repeats of a URL
//   - the national stops file keeps only the stops in Gush Dan, where the specs' trips are, and each
//     line-stops file and mot-lines.json only the lines that call there; of the timetable's rides, only those
//     near the moments the specs ask about (the recording, which a replay runs at, and the next morning), and a
//     line with none left goes; the train stations all stay; stop-bearings.json keeps the stops in the area
//   - the traffic layer's GPS tiles are dropped: big, and no spec reads them (replayed, the map shows no colours)
//   - the other bus GPS rows keep only the fields the engine reads (VEHICLE_FIELDS)
// and fails when a trimmed HAR is still over the size limit. Record at a busy hour: the stop spec needs lines
// that call soon. Run `npm run data` first, so today's static files exist, or take them from the live site:
// E2E_DATA_ORIGIN=https://<site> npm run e2e:record (behind an HTTPS proxy, add NODE_USE_ENV_PROXY=1).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import type { MotLines } from '../src/engine/dataFormat.ts'
import { nextWeekdayAt8, tomorrowAt8 } from '../e2e/engine/when.ts'

const DIR = path.resolve(import.meta.dirname, '..', 'e2e', 'fixtures', 'engine')
const MAX_BYTES = 1_000_000
/** Gush Dan, generously: every stop a trip in the specs could board, change at or leave from. */
const AREA = { s: 31.9, n: 32.25, w: 34.65, e: 35.0 }

interface Entry {
  request: { url: string }
  response: { status: number; content: { text?: string; size?: number } }
}

/** The traffic layer's queries: bus GPS in a lat/lon box (src/engine/trafficBus.ts). */
const TRAFFIC_TILE = /\/siri_vehicle_locations\/list\?lat__greater_or_equal=/

const inArea = (s: { lat: number; lon: number }) =>
  s.lat >= AREA.s && s.lat <= AREA.n && s.lon >= AREA.w && s.lon <= AREA.e

/** Bus GPS rows: the fields the engine reads (history, live vehicles); the rest is dropped. */
const VEHICLE_LOCATIONS = /\/siri_vehicle_locations\/list\?/
const VEHICLE_FIELDS = [
  'id',
  'recorded_at_time',
  'lon',
  'lat',
  'bearing',
  'velocity',
  'distance_from_journey_start',
  'siri_route__line_ref',
  'siri_ride__id',
  'siri_ride__scheduled_start_time',
  'siri_ride__vehicle_ref',
]

const DAY_MS = 86_400_000
/** The timetable's rides kept: those starting this close to the recording. */
const RIDES_AROUND = 4 * 3600_000

const STOPS_FILE = /\/data\/stops\.json$/
const LINE_STOPS_FILE = /\/data\/line-stops\/\d+\.json$/
const STOP_BEARINGS_FILE = /\/data\/stop-bearings\.json$/
const MOT_LINES_FILE = /\/data\/mot-lines\.json$/

function trim(entries: Entry[], recorded: number): Entry[] {
  // A replay answers each URL with its first answer (e2e/engine/fixtures.ts), so later ones are dropped.
  const urls = new Set<string>()
  const kept = entries.filter((e) => {
    if (e.response.status <= 0 || TRAFFIC_TILE.test(e.request.url) || urls.has(e.request.url)) return false
    urls.add(e.request.url)
    return true
  })
  // The stops in the area, by code, from the stops file: the lines kept are the ones that call there.
  const areaCodes = new Set<number>()
  for (const e of kept)
    if (STOPS_FILE.test(e.request.url) && e.response.content.text?.startsWith('['))
      for (const s of JSON.parse(e.response.content.text) as { lat: number; lon: number; code: number }[])
        if (inArea(s)) areaCodes.add(s.code)
  // The timetable's rides kept (mot-lines.json gives the window's first day): those starting within RIDES_AROUND
  // of the recording, the moment a replay runs at, or of the next morning's (and next weekday's) 08:00 that the plan specs ask about. Israel's offset is taken as +2; the margin covers summer's +3.
  const motLines = kept.find((e) => MOT_LINES_FILE.test(e.request.url) && e.response.content.text?.startsWith('{'))
  const windowStart = motLines
    ? Date.parse(`${(JSON.parse(motLines.response.content.text!) as { from: string }).from}T00:00:00+02:00`)
    : NaN
  // Every train station stays, in the area or not: a train is known by all its stops (src/engine/rail.ts).
  const stations = new Set<number>()
  if (motLines) {
    const lines = JSON.parse(motLines.response.content.text!) as MotLines
    for (const [code, refs] of Object.entries(lines.stops))
      if (refs.some((r) => lines.routes[String(r)]?.[3] === 2)) stations.add(Number(code))
  }
  /** A pattern's rides (w: [start, days, profile]…) near the recording, on the days they run then. */
  const moments = [recorded, Date.parse(tomorrowAt8(recorded)), Date.parse(nextWeekdayAt8(recorded))]
  const keepRides = (w: number[]) => {
    if (Number.isNaN(windowStart)) return w
    const out: number[] = []
    for (let k = 0; k < w.length; k += 3) {
      let days = 0
      for (let d = 0; d < 31; d++)
        if (w[k + 1]! & (1 << d)) {
          const start = windowStart + d * DAY_MS + w[k]! * 1000
          if (moments.some((t) => Math.abs(start - t) <= RIDES_AROUND)) days |= 1 << d
        }
      if (days) out.push(w[k]!, days, w[k + 2]!)
    }
    return out
  }
  const withText = (e: Entry, body: unknown) => {
    const text = JSON.stringify(body)
    return { ...e, response: { ...e.response, content: { ...e.response.content, text, size: text.length } } }
  }
  return kept.map((e) => {
    const { text } = e.response.content
    if (STOPS_FILE.test(e.request.url) && text?.startsWith('['))
      return withText(
        e,
        (JSON.parse(text) as { lat: number; lon: number; code: number }[]).filter(
          (s) => inArea(s) || stations.has(s.code),
        ),
      )
    if (LINE_STOPS_FILE.test(e.request.url) && text?.startsWith('{')) {
      const lines = Object.entries(JSON.parse(text) as Record<string, { c: number[]; w?: number[] }[]>)
      return withText(
        e,
        Object.fromEntries(
          lines
            .filter(([, ps]) => ps.some((p) => p.c.some((c) => areaCodes.has(c))))
            .map(([line, ps]) => [line, ps.map((p) => (p.w ? { ...p, w: keepRides(p.w) } : p))] as const)
            .filter(([, ps]) => ps.some((p) => !p.w || p.w.length)),
        ),
      )
    }
    if (STOP_BEARINGS_FILE.test(e.request.url) && text?.startsWith('{')) {
      const file = JSON.parse(text) as { byCode: Record<string, number> }
      const byCode = Object.fromEntries(Object.entries(file.byCode).filter(([code]) => areaCodes.has(Number(code))))
      return withText(e, { ...file, byCode })
    }
    if (VEHICLE_LOCATIONS.test(e.request.url) && text?.startsWith('['))
      return withText(
        e,
        (JSON.parse(text) as Record<string, unknown>[]).map((row) =>
          Object.fromEntries(VEHICLE_FIELDS.filter((k) => k in row).map((k) => [k, row[k]])),
        ),
      )
    if (MOT_LINES_FILE.test(e.request.url) && text?.startsWith('{')) {
      const lines = JSON.parse(text) as { routes: Record<string, unknown>; stops: Record<string, number[]> }
      const stops = Object.fromEntries(Object.entries(lines.stops).filter(([code]) => areaCodes.has(Number(code))))
      const running = new Set(Object.values(stops).flat().map(String))
      const routes = Object.fromEntries(Object.entries(lines.routes).filter(([id]) => running.has(id)))
      return withText(e, { ...lines, routes, stops })
    }
    return e
  })
}

// `npm run e2e:record -- e2e/engine/perf` records only those specs (default: every engine spec).
const specs = process.argv.slice(2)
execFileSync('npx', ['playwright', 'test', ...(specs.length ? specs : ['e2e/engine']), '--reporter=line'], {
  stdio: 'inherit',
  env: { ...process.env, E2E_RECORD: '1' },
})

let tooBig = false
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.har'))) {
  const raw = path.join(DIR, file)
  const har = JSON.parse(readFileSync(raw, 'utf8')) as { log: { entries: Entry[] } }
  const { recorded } = JSON.parse(readFileSync(raw.replace(/\.har$/, '.json'), 'utf8')) as { recorded: string }
  har.log.entries = trim(har.log.entries, Date.parse(recorded))
  const gz = gzipSync(JSON.stringify(har), { level: 9 })
  writeFileSync(`${raw}.gz`, gz)
  rmSync(raw)
  console.log(`${file}.gz: ${har.log.entries.length} requests, ${(gz.length / 1e6).toFixed(2)} MB`)
  if (gz.length > MAX_BYTES) tooBig = true
}
if (tooBig) {
  console.error(`A HAR is over ${MAX_BYTES / 1e6} MB: trim more in scripts/e2e-record.ts, or shorten the spec.`)
  process.exit(1)
}
