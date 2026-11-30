// Builds the static data the app reads in the browser (src/engine/) into public/data/, which the build copies to
// the site. Run nightly by .github/workflows/deploy.yml, and locally with `npm run data`. Files already there are
// kept, so a rerun only fetches what's new:
//   stops/<date>.json, stops/index.json   each service date's stops (Stride), the last DAYS days
//   shapes/index.json, shapes/<id>.json   route geometry (MOT GTFS), rebuilt when MOT publishes a new feed
//   stop-bearings.json                    the way traffic faces at each stop (MOT GTFS)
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
  for (const date of wanted) {
    const file = path.join(dir, `${date}.json`)
    if (await exists(file)) continue
    const list = await strideStops(date).catch((e: Error) => {
      console.warn(`[stops] ${date}: ${e.message}`)
      return []
    })
    if (!list.length) {
      console.log(`[stops] ${date}: not published yet`)
      continue
    }
    await writeFile(file, JSON.stringify(list))
    changed = true
    console.log(`[stops] ${date}: ${list.length} stops`)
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
    console.log(`[shapes] up to date (${feed})`)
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
  console.log(`[shapes] ${ids.length} shapes in ${Math.round((Date.now() - started) / 1000)}s`)
}

/** Whether this run fetched anything new: the hourly workflow deploys only then. */
let changed = false
await mkdir(OUT, { recursive: true })
await Promise.all([stops(), shapes()])
console.log(changed ? '[data] new data' : '[data] nothing new')
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`)
