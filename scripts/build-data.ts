// Builds the static data the app reads in the browser (src/engine/) into public/data/, which the build copies to
// the site, all of it from the Ministry of Transport's GTFS feed and the Shabbat buses' own (Stride is only asked live, for what MOT doesn't
// publish: bus positions). Run hourly by .github/workflows/deploy.yml, and locally with `npm run data`. A run
// imports the feed again only when MOT publishes a new one or the timetable's window runs short:
//   stops.json                            every stop a ride calls at in the window
//   line-stops/<n>.json, mot-lines.json   each line's stops and rides, and the lines at each stop: the timetable of
//                                         the next TIMETABLE_DAYS days that every screen shows at once
//   shapes/index.json, shapes/<id>.json   route geometry
//   stop-bearings.json                    the way traffic faces at each stop
//   names-en.json                         English names of the stops, cities and operators
// Each fetch's outcome goes to the run's annotations and summary on GitHub (`npm run data:log` lists them); a
// failed fetch fails the run after whatever did succeed is deployed.
import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  lineStopsFile,
  MOT_LINES,
  MOT_STOPS,
  type MotLines,
  motFiles,
  SHAPES_INDEX,
  STOP_BEARINGS,
  type ShapeRoutes,
} from '../src/engine/dataFormat.ts'
import { FEED_URL, importMot } from '../src/engine/gtfsImport.ts'
import { addWeekendFeed, WEEKEND_FEEDS, type WeekendFeed } from '../src/engine/weekendFeeds.ts'
import { israelDate } from '../src/engine/stops.ts'
import { NAMES_EN_FILE } from '../shared/names.ts'
import { UA } from '../shared/ua.ts'
import { type DataSource, type DataStatus, SOURCES, STATUS_FILE, type SourceStatus } from '../shared/dataStatus.ts'

const OUT = path.resolve(import.meta.dirname, '..', 'public', 'data')
const DAY_MS = 24 * 3600_000
/** The MOT timetable's window: from yesterday (rides after midnight belong to it), two weeks on. */
const TIMETABLE_DAYS = 15
/** Imported again, even with no new feed, once fewer days than this are left in the window. */
const TIMETABLE_MIN_AHEAD = 8
/** Raised when the import reads the feed differently: the feed already imported is then imported again. */
const IMPORT_VERSION = 5

const exists = (file: string) =>
  readFile(file).then(
    () => true,
    () => false,
  )

/** One of our files in public/data/, read back; null when it isn't there or can't be read. */
const readJson = <T>(file: string) =>
  readFile(path.join(OUT, file), 'utf8')
    .then((t) => JSON.parse(t) as T)
    .catch(() => null)

/**
 * The Shabbat buses' feeds. They are small, so each is downloaded on every run and compared with the last good
 * copy, kept in weekend/<id>.zip; that copy also stands in when the download fails.
 */
async function weekendZips() {
  const dir = path.join(OUT, 'weekend')
  await mkdir(dir, { recursive: true })
  const out: { feed: WeekendFeed; zip: Uint8Array; tag: string }[] = []
  for (const feed of WEEKEND_FEEDS) {
    const file = path.join(dir, `${feed.id}.zip`)
    const old = await readFile(file).catch(() => null)
    let zip: Uint8Array | null = old
    try {
      const res = await fetch(feed.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const got = new Uint8Array(await res.arrayBuffer())
      if (got[0] !== 0x50 || got[1] !== 0x4b) throw new Error('not a zip')
      zip = got
      if (!old?.equals(got)) {
        await writeFile(file, got)
        fresh.add('weekend')
      }
    } catch (e) {
      report('warn', `${feed.id}: ${(e as Error).message}${old ? ', kept the last copy' : ''}`, 'weekend')
    }
    if (zip) out.push({ feed, zip, tag: `${feed.id} ${createHash('sha256').update(zip).digest('hex').slice(0, 8)}` })
  }
  return out
}

async function mot() {
  const rep = (level: Level, text: string) => report(level, text, 'mot-feed')
  const dir = path.join(OUT, 'shapes')
  const head = await fetch(FEED_URL, { method: 'HEAD', headers: { 'User-Agent': UA } })
  if (!head.ok) throw new Error(`MOT GTFS HEAD ${head.status}`)
  const weekend = await weekendZips()
  const parts = [`import ${IMPORT_VERSION}`, ...weekend.map((w) => w.tag)].join(', ')
  const feed = `${head.headers.get('last-modified') ?? new Date().toISOString().slice(0, 10)} (${parts})`
  const current = (await readJson<ShapeRoutes>(SHAPES_INDEX))?.feed ?? null
  // A feed already imported is imported again for files an older version of this script didn't write, and when
  // its timetable window runs short.
  const complete = (
    await Promise.all([STOP_BEARINGS, lineStopsFile(0), MOT_STOPS, NAMES_EN_FILE].map((f) => exists(path.join(OUT, f))))
  ).every(Boolean)
  const window = await readJson<MotLines>(MOT_LINES)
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
  if (!mot.lines || !mot.stops?.length) throw new Error('MOT GTFS has no calendar, routes or stops')
  for (const { feed, zip } of weekend)
    try {
      const { added, broken } = await addWeekendFeed(mot, zip, feed, { from, days: TIMETABLE_DAYS })
      const left = broken.length ? `, left out for impossible times: ${broken.join(', ')}` : ''
      report('ok', `${feed.id}: ${added} lines${left}`, 'weekend')
    } catch (e) {
      report('warn', `${feed.id}: ${(e as Error).message}`, 'weekend')
    }
  const ids = Object.keys(mot.shapes)
  if (!ids.length) throw new Error('MOT GTFS has no shapes')
  const lineDir = path.join(OUT, path.dirname(lineStopsFile(0)))
  for (const d of [dir, lineDir]) {
    await rm(d, { recursive: true, force: true })
    await mkdir(d, { recursive: true })
  }
  // Each day's stops from Stride, which earlier versions of this script wrote.
  await rm(path.join(OUT, 'stops'), { recursive: true, force: true })
  for (const [file, body] of Object.entries(motFiles(feed, mot)))
    await writeFile(path.join(OUT, file), JSON.stringify(body))
  fresh.add('mot-feed')
  const lineCount = Object.keys(mot.lineStops).length
  const running = Object.keys(mot.lines.routes).length
  rep(
    'ok',
    `MOT feed ${feed}: ${mot.stops.length} stops, ${ids.length} shapes, ${lineCount} lines' stops, timetable ${from} +${TIMETABLE_DAYS}d of ${running} lines (new, ${Math.round((Date.now() - started) / 1000)}s)`,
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
await mot().catch((e: Error) => report('fail', `MOT feed: ${e.message}`, 'mot-feed'))
const changed = fresh.size > 0
const failed = lines.some((l) => l.level === 'fail')
const headline = failed ? 'failed' : changed ? 'new data' : 'nothing new'
console.log(`[data] ${headline}`)

// The status the map's info dialog shows: per source, when it was last checked and what came of it, and when it last
// brought new data (kept from the previous run, which the workflow's cache carries over).
const previous = (await readJson<Partial<DataStatus>>(STATUS_FILE)) ?? {}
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
