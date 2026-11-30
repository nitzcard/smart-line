// Builds the static data the app reads in the browser (src/engine/) into public/data/, which the build copies to
// the site. Run hourly by .github/workflows/deploy.yml, and locally with `npm run data`. Files already there are
// kept, so a rerun only fetches what's new:
//   stops/<date>.json, stops/index.json   each service date's stops (Stride), the last DAYS days
//   shapes/index.json, shapes/<id>.json   route geometry (MOT GTFS), rebuilt when MOT publishes a new feed
//   stop-bearings.json                    the way traffic faces at each stop (MOT GTFS)
// Each fetch's outcome goes to the run's annotations and summary on GitHub (`npm run data:log` lists them); a
// failed fetch fails the run after whatever did succeed is deployed.
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { buildShapes, FEED_URL } from '../src/engine/gtfsImport.ts'
import { encodeShape, type ShapeRoutes } from '../src/engine/shapes.ts'
import { israelDate, strideStops } from '../src/engine/stops.ts'
import { UA } from '../src/engine/stride.ts'
import type { LngLat } from '../shared/types.ts'

const OUT = path.resolve(import.meta.dirname, '..', 'public', 'data')
/** Planning a later day uses the same weekday up to 4 weeks back (planner.ts), so keep a little over 4 weeks. */
const DAYS = 30
const DAY_MS = 24 * 3600_000

const exists = (file: string) =>
  readFile(file).then(
    () => true,
    () => false,
  )

async function stops() {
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
      report('fail', `Stride stops ${date}: ${(e as Error).message.slice(0, 300)}`)
      continue
    }
    if (!list.length) {
      // Today's appears some time after midnight; an older day that never appeared is a gap in the data.
      report(i === 0 ? 'ok' : 'warn', `Stride stops ${date}: not published${i === 0 ? ' yet' : ''}`)
      continue
    }
    await writeFile(file, JSON.stringify(list))
    changed = true
    report('ok', `Stride stops ${date}: ${list.length} stops (new)`)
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
  const dir = path.join(OUT, 'shapes')
  const head = await fetch(FEED_URL, { method: 'HEAD', headers: { 'User-Agent': UA } })
  if (!head.ok) throw new Error(`MOT GTFS HEAD ${head.status}`)
  const feed = head.headers.get('last-modified') ?? new Date().toISOString().slice(0, 10)
  const current = await readFile(path.join(dir, 'index.json'), 'utf8')
    .then((t) => (JSON.parse(t) as ShapeRoutes).feed)
    .catch(() => null)
  if (current === feed && (await exists(path.join(OUT, 'stop-bearings.json')))) {
    report('ok', `MOT feed unchanged (${feed})`)
    return
  }
  console.log(`[shapes] importing MOT GTFS (${feed})…`)
  const started = Date.now()
  const res = await fetch(FEED_URL, { headers: { 'User-Agent': UA } })
  if (!res.ok || !res.body) throw new Error(`MOT GTFS ${res.status}`)
  const built = await buildShapes(res.body, feed)
  const ids = Object.keys(built.index.shapes)
  if (!ids.length) throw new Error('MOT GTFS has no shapes')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  for (const id of ids) {
    const [offset, count] = built.index.shapes[id]!
    const points: LngLat[] = []
    for (let i = offset; i < offset + count; i++) points.push([built.bin[i * 2]! / 1e6, built.bin[i * 2 + 1]! / 1e6])
    await writeFile(path.join(dir, `${encodeURIComponent(id)}.json`), JSON.stringify(encodeShape(points)))
  }
  await writeFile(
    path.join(dir, 'index.json'),
    JSON.stringify({ feed, routes: built.index.routes } satisfies ShapeRoutes),
  )
  await writeFile(path.join(OUT, 'stop-bearings.json'), JSON.stringify({ feed, byCode: built.bearings }))
  changed = true
  report('ok', `MOT feed ${feed}: ${ids.length} shapes (new, ${Math.round((Date.now() - started) / 1000)}s)`)
}

type Level = 'ok' | 'warn' | 'fail'
const lines: { level: Level; text: string }[] = []
function report(level: Level, text: string) {
  lines.push({ level, text })
  ;(level === 'ok' ? console.log : console.warn)(`[data] ${level === 'ok' ? '' : `${level}: `}${text}`)
}

/** A GitHub workflow command's message: newlines and % escaped. */
const ghEscape = (s: string) => s.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

/** Whether this run fetched anything new: the hourly workflow deploys only then. */
let changed = false
await mkdir(OUT, { recursive: true })
await Promise.all([
  stops().catch((e: Error) => report('fail', `Stride stops: ${e.message}`)),
  shapes().catch((e: Error) => report('fail', `MOT feed: ${e.message}`)),
])
const failed = lines.some((l) => l.level === 'fail')
const headline = failed ? 'failed' : changed ? 'new data' : 'nothing new'
console.log(`[data] ${headline}`)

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
