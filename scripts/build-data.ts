// Builds the static data the app reads in the browser (src/engine/) into public/data/, which the build copies to
// the site. Run hourly by .github/workflows/deploy.yml, and locally with `npm run data`. Files already there are
// kept, so a rerun only fetches what's new:
//   stops/<date>.json, stops/index.json   each service date's stops (Stride), the last DAYS days
//   shapes/index.json, shapes/<id>.json   route geometry (MOT GTFS), rebuilt when MOT publishes a new feed
//   stop-bearings.json                    the way traffic faces at each stop (MOT GTFS)
//   line-stops/<n>.json, mot-lines.json   each line's stops and rides, and the lines at each stop (MOT GTFS): the
//                                         timetable of the next TIMETABLE_DAYS days that every screen shows at once
// Each fetch's outcome goes to the run's annotations and summary on GitHub (`npm run data:log` lists them); a
// failed fetch fails the run after whatever did succeed is deployed.
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  lineStopsFile,
  MOT_LINES,
  type MotLines,
  motFiles,
  SHAPES_INDEX,
  STOP_BEARINGS,
  type ShapeRoutes,
} from '../src/engine/dataFormat.ts'
import { FEED_URL, importMot } from '../src/engine/gtfsImport.ts'
import { israelDate, strideStops } from '../src/engine/stops.ts'
import { UA } from '../shared/ua.ts'
import { type DataSource, type DataStatus, SOURCES, STATUS_FILE, type SourceStatus } from '../shared/dataStatus.ts'

const OUT = path.resolve(import.meta.dirname, '..', 'public', 'data')
/** Planning a later day uses the same weekday up to 4 weeks back (planner.ts), so keep a little over 4 weeks. */
const DAYS = 30
const DAY_MS = 24 * 3600_000
/** The MOT timetable's window: from yesterday (rides after midnight belong to it), two weeks on. */
const TIMETABLE_DAYS = 15
/** Imported again, even with no new feed, once fewer days than this are left in the window. */
const TIMETABLE_MIN_AHEAD = 8

const exists = (file: string) =>
  readFile(file).then(
    () => true,
    () => false,
  )

async function stops() {
  const rep = (level: Level, text: string) => report(level, text, 'stride-stops')
  const dir = path.join(OUT, 'stops')
  await mkdir(dir, { recursive: true })
  const now = Date.now()
  const wanted = Array.from({ length: DAYS }, (_, i) => israelDate(new Date(now - i * DAY_MS)))
  for (const [i, date] of wanted.entries()) {
    const file = path.join(dir, `${date}.json`)
    if (await exists(file)) continue
    let list: Awaited<ReturnType<typeof strideStops>>
    try {
      list = await strideStops(date)
    } catch (e) {
      rep('fail', `Stride stops ${date}: ${(e as Error).message.slice(0, 300)}`)
      continue
    }
    if (!list.length) {
      // Today's appears some time after midnight; an older day that never appeared is a gap in the data.
      rep(i === 0 ? 'ok' : 'warn', `Stride stops ${date}: not published${i === 0 ? ' yet' : ''}`)
      continue
    }
    await writeFile(file, JSON.stringify(list))
    fresh.add('stride-stops')
    rep('ok', `Stride stops ${date}: ${list.length} stops (new)`)
  }
  const keep = new Set(wanted.map((d) => `${d}.json`))
  const dates: string[] = []
  for (const f of await readdir(dir)) {
    if (f === 'index.json') continue
    if (!keep.has(f)) await rm(path.join(dir, f))
    else dates.push(f.slice(0, 10))
  }
  await writeFile(path.join(dir, 'index.json'), JSON.stringify({ dates: dates.toSorted() }))
}

async function shapes() {
  const rep = (level: Level, text: string) => report(level, text, 'mot-feed')
  const dir = path.join(OUT, 'shapes')
  const head = await fetch(FEED_URL, { method: 'HEAD', headers: { 'User-Agent': UA } })
  if (!head.ok) throw new Error(`MOT GTFS HEAD ${head.status}`)
  const feed = head.headers.get('last-modified') ?? new Date().toISOString().slice(0, 10)
  const current = await readFile(path.join(OUT, SHAPES_INDEX), 'utf8')
    .then((t) => (JSON.parse(t) as ShapeRoutes).feed)
    .catch(() => null)
  // A feed already imported is imported again for files an older version of this script didn't write, and when
  // its timetable window runs short.
  const complete = (await exists(path.join(OUT, STOP_BEARINGS))) && (await exists(path.join(OUT, lineStopsFile(0))))
  const window = await readFile(path.join(OUT, MOT_LINES), 'utf8')
    .then((t) => JSON.parse(t) as MotLines)
    .catch(() => null)
  const today = israelDate()
  const windowEnd = window ? israelDate(new Date(Date.parse(`${window.from}T12:00:00Z`) + window.days * DAY_MS)) : ''
  const ahead = window ? Math.round((Date.parse(windowEnd) - Date.parse(today)) / DAY_MS) : 0
  if (current === feed && complete && ahead >= TIMETABLE_MIN_AHEAD) {
    rep('ok', `MOT feed unchanged (${feed})`)
    return
  }
  console.log(`[shapes] importing MOT GTFS (${feed})…`)
  const started = Date.now()
  const res = await fetch(FEED_URL, { headers: { 'User-Agent': UA } })
  if (!res.ok || !res.body) throw new Error(`MOT GTFS ${res.status}`)
  const from = israelDate(new Date(Date.now() - DAY_MS))
  const mot = await importMot(res.body, { from, days: TIMETABLE_DAYS })
  if (!mot.lines) throw new Error('MOT GTFS has no calendar or routes')
  const ids = Object.keys(mot.shapes)
  if (!ids.length) throw new Error('MOT GTFS has no shapes')
  const lineDir = path.join(OUT, path.dirname(lineStopsFile(0)))
  for (const d of [dir, lineDir]) {
    await rm(d, { recursive: true, force: true })
    await mkdir(d, { recursive: true })
  }
  for (const [file, body] of Object.entries(motFiles(feed, mot)))
    await writeFile(path.join(OUT, file), JSON.stringify(body))
  fresh.add('mot-feed')
  const lineCount = Object.keys(mot.lineStops).length
  const running = Object.keys(mot.lines.routes).length
  rep(
    'ok',
    `MOT feed ${feed}: ${ids.length} shapes, ${lineCount} lines' stops, timetable ${from} +${TIMETABLE_DAYS}d of ${running} lines (new, ${Math.round((Date.now() - started) / 1000)}s)`,
  )
}

type Level = 'ok' | 'warn' | 'fail'
const lines: { level: Level; text: string; source: DataSource }[] = []
function report(level: Level, text: string, source: DataSource) {
  lines.push({ level, text, source })
  ;(level === 'ok' ? console.log : console.warn)(`[data] ${level === 'ok' ? '' : `${level}: `}${text}`)
}

/** A GitHub workflow command's message: newlines and % escaped. */
const ghEscape = (s: string) => s.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

/** The sources that fetched something new in this run. */
const fresh = new Set<DataSource>()
await mkdir(OUT, { recursive: true })
await Promise.all([
  stops().catch((e: Error) => report('fail', `Stride stops: ${e.message}`, 'stride-stops')),
  shapes().catch((e: Error) => report('fail', `MOT feed: ${e.message}`, 'mot-feed')),
])
const changed = fresh.size > 0
const failed = lines.some((l) => l.level === 'fail')
const headline = failed ? 'failed' : changed ? 'new data' : 'nothing new'
console.log(`[data] ${headline}`)

// The status the map's info dialog shows: per source, when it was last checked and what came of it, and when it last
// brought new data (kept from the previous run, which the workflow's cache carries over).
const previous = await readFile(path.join(OUT, STATUS_FILE), 'utf8')
  .then((t) => JSON.parse(t) as Partial<DataStatus>)
  .catch(() => ({}) as Partial<DataStatus>)
const now = new Date().toISOString()
const sources = {} as DataStatus['sources']
for (const source of SOURCES) {
  const mine = lines.filter((l) => l.source === source)
  const result: SourceStatus['result'] = mine.some((l) => l.level === 'fail')
    ? 'failed'
    : mine.some((l) => l.level === 'warn')
      ? 'warn'
      : fresh.has(source)
        ? 'new'
        : 'unchanged'
  sources[source] = {
    checked: now,
    result,
    updated: fresh.has(source) ? now : (previous.sources?.[source]?.updated ?? null),
  }
}
await writeFile(path.join(OUT, STATUS_FILE), JSON.stringify({ sources } satisfies DataStatus))

if (process.env.GITHUB_ACTIONS) {
  // One notice per run holds the whole outcome, so `npm run data:log` reads a run's history in one request.
  const body = lines.map((l) => `${l.level === 'ok' ? '' : `${l.level.toUpperCase()} `}${l.text}`)
  console.log(`::notice title=Data::${ghEscape([headline, ...body].join('\n'))}`)
  for (const l of lines)
    if (l.level !== 'ok') console.log(`::${l.level === 'fail' ? 'error' : 'warning'}::${ghEscape(l.text)}`)
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const icon = { ok: '✅', warn: '⚠️', fail: '❌' }
  const rows = lines.map((l) => `| ${icon[l.level]} | ${l.text.replaceAll('|', '\\|').replaceAll('\n', ' ')} |`)
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Data: ${headline}\n\n| | |\n|---|---|\n${rows.join('\n')}\n`)
}
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\nfailed=${failed}\n`)
