// Official route geometry from the Ministry of Transport GTFS feed (shapes.txt).
// Stride's copy of GTFS has no shapes, so the server downloads MOT's zip when it changes (about daily),
// keeps trips.txt (route → shape) and shapes.txt, and stores them compactly in data/gtfs/:
//   shapes.bin          Int32 pairs (lon, lat in microdegrees), one shape after another
//   shapes.json         { feed, routes: { route_id: [shape_id] }, shapes: { shape_id: [offset, count] } }
//   stop-bearings.json  { feed, byCode: { stop_code: degrees } }, the way traffic faces at each stop (stopBearings.ts)
// Stride's `line_ref` is MOT's `route_id`, so a ride finds its shape through its route.
import fs from 'node:fs/promises'
import path from 'node:path'
import { Unzip, UnzipInflate } from 'fflate'
import type { LngLat } from '../shared/types.ts'
import { stopBearingCollector } from './stopBearings.ts'
import { UA } from './stride.ts'

const FEED_URL = 'https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip'
const DIR = path.resolve(import.meta.dirname, '..', 'data', 'gtfs')
const BIN = path.join(DIR, 'shapes.bin')
const INDEX = path.join(DIR, 'shapes.json')
const BEARINGS = path.join(DIR, 'stop-bearings.json')
const CHECK_MS = 6 * 3600_000
const E6 = 1e6

export interface ShapeIndex {
  /** The feed's Last-Modified header: a new value means a new feed to import. */
  feed: string
  routes: Record<string, string[]>
  /** [offset, count] in points into shapes.bin. */
  shapes: Record<string, [number, number]>
}

/** Splits one CSV line, honouring double-quoted fields ("a,b" and "" escapes). */
export function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(',')
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (q && c === '"' && line[i + 1] === '"') {
      cur += c
      i++
    } else if (c === '"') q = !q
    else if (c === ',' && !q) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

/** Feeds text chunks in, calls `row` with each data row keyed by the header's column positions. */
function csvReader(row: (cols: string[], col: (name: string) => number) => void) {
  const dec = new TextDecoder('utf-8')
  let rest = ''
  let header: Map<string, number> | null = null
  const col = (name: string) => {
    const i = header?.get(name)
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
    row(splitCsv(l), col)
  }
  return (chunk: Uint8Array, final: boolean) => {
    const text = rest + dec.decode(chunk, { stream: !final })
    const lines = text.split('\n')
    rest = final ? '' : lines.pop()!
    for (const l of lines) line(l)
  }
}

/** Reads trips, shapes, stop_times and stops out of a GTFS zip stream. Everything else in the zip is skipped unread. */
export async function buildShapes(zip: AsyncIterable<Uint8Array>, feed: string) {
  const bearings = stopBearingCollector()
  const routes = new Map<string, Set<string>>()
  const shapes: ShapeIndex['shapes'] = {}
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
  const readers: Record<string, (chunk: Uint8Array, final: boolean) => void> = {
    'trips.txt': csvReader((c, col) => {
      const route = c[col('route_id')]
      const shape = c[col('shape_id')]
      if (!route || !shape) return
      bearings.trip(c[col('trip_id')]!, shape)
      let set = routes.get(route)
      if (!set) routes.set(route, (set = new Set()))
      set.add(shape)
    }),
    'shapes.txt': csvReader((c, col) => {
      const id = c[col('shape_id')]!
      if (id !== cur) {
        flush()
        cur = id
      }
      pts.push([Number(c[col('shape_pt_sequence')]), Number(c[col('shape_pt_lon')]), Number(c[col('shape_pt_lat')])])
    }),
    'stop_times.txt': csvReader((c, col) =>
      bearings.stopTime(c[col('trip_id')]!, Number(c[col('stop_id')]), Number(c[col('stop_sequence')])),
    ),
    'stops.txt': csvReader((c, col) =>
      bearings.stop(
        Number(c[col('stop_id')]),
        Number(c[col('stop_code')]),
        Number(c[col('stop_lat')]),
        Number(c[col('stop_lon')]),
      ),
    ),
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
  const index: ShapeIndex = {
    feed,
    routes: Object.fromEntries([...routes].map(([r, s]) => [r, [...s].filter((id) => shapes[id])])),
    shapes,
  }
  const packed = bin.subarray(0, n * 2)
  const byCode =
    done.has('stop_times.txt') && done.has('stops.txt') ? bearings.finish((id) => shapePoints(packed, shapes[id])) : {}
  return { index, bin: packed, bearings: byCode }
}

const shapePoints = (bin: Int32Array, at: [number, number] | undefined) =>
  at && bin.subarray(at[0] * 2, (at[0] + at[1]) * 2)

// ---- Loaded state: the small index in memory, points read from disk on demand.
let state: {
  index: ShapeIndex
  file: fs.FileHandle
  bearings: Record<string, number> | null
} | null = null
let refreshing: Promise<void> | null = null
const cache = new Map<string, LngLat[]>()

async function open() {
  const index = JSON.parse(await fs.readFile(INDEX, 'utf8')) as ShapeIndex
  const file = await fs.open(BIN, 'r')
  // Only trust directions that were made from the same feed as the shapes.
  const stored = await fs
    .readFile(BEARINGS, 'utf8')
    .then((t) => JSON.parse(t) as { feed: string; byCode: Record<string, number> })
    .catch(() => null)
  const bearings = stored?.feed === index.feed ? stored.byCode : null
  const old = state
  state = { index, file, bearings }
  cache.clear()
  // let reads already in flight on the old file finish
  if (old) setTimeout(() => void old.file.close().catch(() => {}), 60_000).unref()
  console.log(
    `[shapes] ${Object.keys(index.shapes).length} MOT shapes loaded (feed ${index.feed}), ${Object.keys(bearings ?? {}).length} stop directions`,
  )
}

async function refresh() {
  const head = await fetch(FEED_URL, {
    method: 'HEAD',
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(20_000),
  })
  if (!head.ok) throw new Error(`MOT GTFS HEAD ${head.status}`)
  const feed = head.headers.get('last-modified') ?? new Date().toISOString().slice(0, 10)
  if (state?.index.feed === feed && state.bearings) return
  console.log(`[shapes] importing MOT GTFS (${feed})…`)
  const started = Date.now()
  const res = await fetch(FEED_URL, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(15 * 60_000),
  })
  if (!res.ok || !res.body) throw new Error(`MOT GTFS ${res.status}`)
  const { index, bin, bearings } = await buildShapes(res.body, feed)
  if (!Object.keys(index.shapes).length) throw new Error('MOT GTFS has no shapes')
  await fs.mkdir(DIR, { recursive: true })
  await fs.writeFile(`${BIN}.tmp`, new Uint8Array(bin.buffer, bin.byteOffset, bin.byteLength))
  await fs.writeFile(`${INDEX}.tmp`, JSON.stringify(index))
  await fs.writeFile(`${BEARINGS}.tmp`, JSON.stringify({ feed, byCode: bearings }))
  await fs.rename(`${BIN}.tmp`, BIN)
  await fs.rename(`${INDEX}.tmp`, INDEX)
  await fs.rename(`${BEARINGS}.tmp`, BEARINGS)
  console.log(`[shapes] import took ${Math.round((Date.now() - started) / 1000)}s`)
  await open()
}

/** Loads the stored shapes, then keeps them in step with MOT's feed. Safe to call more than once. */
export function startShapes() {
  if (refreshing) return refreshing
  const tick = () =>
    (refreshing = refresh()
      .catch((e: Error) => console.error('[shapes] MOT GTFS import failed:', e.message))
      .finally(() => (refreshing = null)))
  const first = open()
    .catch(() => console.log('[shapes] no stored MOT shapes yet'))
    .then(tick)
  setInterval(() => void (refreshing ?? tick()), CHECK_MS).unref()
  return first
}

async function readShape(id: string): Promise<LngLat[] | null> {
  const s = state
  const at = s?.index.shapes[id]
  if (!s || !at) return null
  const hit = cache.get(id)
  if (hit) return hit
  const [offset, count] = at
  const buf = Buffer.alloc(count * 8)
  await s.file.read(buf, 0, buf.length, offset * 8)
  const ints = new Int32Array(buf.buffer, buf.byteOffset, count * 2)
  const coords: LngLat[] = []
  for (let i = 0; i < count; i++) coords.push([ints[i * 2]! / E6, ints[i * 2 + 1]! / E6])
  cache.set(id, coords)
  if (cache.size > 500) cache.delete(cache.keys().next().value!)
  return coords
}

/** Every MOT shape drawn for a route (usually one). Empty when the route or the feed isn't known. */
export async function routeShapes(routeId: number): Promise<LngLat[][]> {
  const ids = state?.index.routes[String(routeId)] ?? []
  const all = await Promise.all(ids.map(readShape))
  return all.filter((s): s is LngLat[] => !!s)
}

/** The way traffic faces at a stop, in degrees clockwise from north. Undefined when no trip with a shape serves it. */
export const stopBearing = (code: number): number | undefined => state?.bearings?.[code]
