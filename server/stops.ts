// National stops index (GTFS stops of the current Israel service date), with a grid for spatial lookups.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { NearStop, Stop } from '../shared/types.ts'
import { haversine } from './geo.ts'
import { stopBearing } from './gtfsShapes.ts'
import { stride, type StopRow } from './stride.ts'

const DATA_DIR = path.resolve(import.meta.dirname, '..', 'data')
const CELL = 0.01 // ~1.1km

export interface Index {
  date: string
  stops: Stop[]
  byId: Map<number, Stop>
  byCode: Map<number, Stop>
  grid: Map<string, Stop[]>
}

let state: Index | null = null
let loading: Promise<Index> | null = null
let lastAttempt = 0
const RETRY_MS = 10 * 60_000

export const israelDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d)

/** Milliseconds Israel local time is ahead of UTC at a given moment (2h or 3h). */
function israelOffset(ms: number) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jerusalem',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(ms)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - Math.floor(ms / 60_000) * 60_000
}

/** How far back to go from `at` to reach the same Israel wall-clock time `back` ms earlier, across DST changes. */
export const sameClockShift = (at: number, back: number) =>
  back ? back + israelOffset(at - back) - israelOffset(at) : 0

const cellKey = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`

async function readStops(file: string): Promise<Stop[]> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as Stop[]
  } catch {
    return []
  }
}

async function fetchAll(date: string): Promise<Stop[]> {
  const file = path.join(DATA_DIR, `stops-${date}.json`)
  const cachedStops = await readStops(file)
  if (cachedStops.length) return cachedStops
  const pageSize = 15000
  const all: StopRow[] = []
  for (let offset = 0; ; offset += pageSize) {
    const page = await stride<StopRow>(
      '/gtfs_stops/list',
      { date_from: date, date_to: date, limit: pageSize, offset },
      3600,
    )
    all.push(...page)
    if (page.length < pageSize) break
  }
  const slim: Stop[] = all.map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    city: s.city,
    lat: s.lat,
    lon: s.lon,
  }))
  // Just after midnight Stride may not have the new service date yet. Never cache an empty index.
  if (!slim.length) throw new Error(`no GTFS stops published for ${date} yet`)
  await fs.mkdir(DATA_DIR, { recursive: true })
  await fs.writeFile(file, JSON.stringify(slim))
  return slim
}

/** Newest non-empty stops file from an earlier date: stops barely change day to day. */
async function latestCached(before: string) {
  const files = (await fs.readdir(DATA_DIR).catch(() => [] as string[]))
    .filter((f) => /^stops-\d{4}-\d{2}-\d{2}\.json$/.test(f) && f < `stops-${before}.json`)
    .toSorted()
    .toReversed()
  for (const f of files) {
    const stops = await readStops(path.join(DATA_DIR, f))
    if (stops.length) return { date: f.slice(6, 16), stops }
  }
  return null
}

async function fetchDayBefore(date: string) {
  const day = new Date(`${date}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() - 1)
  const before = day.toISOString().slice(0, 10)
  const stops = await fetchAll(before).catch(() => [] as Stop[])
  return stops.length ? { date: before, stops } : null
}

async function load(date: string) {
  let stops: Stop[]
  try {
    stops = await fetchAll(date)
  } catch (e) {
    // A fresh disk (e.g. a host that wipes it on restart) has no older file: ask Stride for yesterday's.
    const prev = (await latestCached(date)) ?? (await fetchDayBefore(date))
    if (!prev) throw e
    console.warn(`[stops] ${(e as Error).message}; using ${prev.date} until it is available`)
    return index(prev.date, prev.stops)
  }
  return index(date, stops)
}

function index(date: string, stops: Stop[]): Index {
  state = buildIndex(date, stops)
  console.log(`[stops] loaded ${stops.length} stops for ${date}`)
  return state
}

export function buildIndex(date: string, stops: Stop[]): Index {
  const byId = new Map<number, Stop>()
  const byCode = new Map<number, Stop>()
  const grid = new Map<string, Stop[]>()
  for (const s of stops) {
    byId.set(s.id, s)
    byCode.set(s.code, s)
    const k = cellKey(s.lat, s.lon)
    const cell = grid.get(k)
    if (cell) cell.push(s)
    else grid.set(k, [s])
  }
  return { date, stops, byId, byCode, grid }
}

export async function getStops(): Promise<Index> {
  const today = israelDate()
  if (state?.date === today) return state
  // Serving an older index (e.g. today's isn't published yet): retry now and then, not on every request.
  if (state && Date.now() - lastAttempt < RETRY_MS) return state
  if (!loading) {
    lastAttempt = Date.now()
    loading = load(today).finally(() => (loading = null))
  }
  if (state) return state // serve yesterday's while today's loads
  return loading
}

/**
 * For the app's "getting ready" notice: false until the first stop index has loaded (a fresh start downloads
 * the whole country's stops, which takes a while). Being asked also retries a failed first load, at most every 30s.
 */
export function stopsReady() {
  if (!state && !loading && Date.now() - lastAttempt > 30_000)
    getStops().catch((e: Error) => console.error('[stops] load failed', e.message))
  return state != null
}

/** The stops in a box, each with the way traffic faces there when the timetable's shapes say so. */
export async function stopsInBbox(s: number, w: number, n: number, e: number, max = 600) {
  const { grid } = await getStops()
  const out: Stop[] = []
  for (let la = Math.floor(s / CELL); la <= Math.floor(n / CELL); la++)
    for (let lo = Math.floor(w / CELL); lo <= Math.floor(e / CELL); lo++)
      for (const st of grid.get(`${la}:${lo}`) ?? [])
        if (st.lat >= s && st.lat <= n && st.lon >= w && st.lon <= e) {
          const bearing = stopBearing(st.code)
          out.push(bearing == null ? st : { ...st, bearing })
          if (out.length >= max) return out
        }
  return out
}

// Stop ids are per service date, so planning against another date's timetable needs that date's index.
const byDate = new Map<string, Promise<Index>>()

/** The stops index of a given service date. Rejects if Stride hasn't published that date. */
export function stopsForDate(date: string): Promise<Index> {
  if (state?.date === date) return Promise.resolve(state)
  let p = byDate.get(date)
  if (!p) {
    p = fetchAll(date).then((stops) => buildIndex(date, stops))
    p.catch(() => byDate.delete(date))
    byDate.set(date, p)
    if (byDate.size > 8) byDate.delete(byDate.keys().next().value!)
  }
  return p
}

export async function nearbyStops(lat: number, lon: number, radiusM = 600, max = 10, idx?: Index): Promise<NearStop[]> {
  const { grid } = idx ?? (await getStops())
  const r = Math.ceil(radiusM / 1000 / 1.1 / CELL) + 1
  const la0 = Math.floor(lat / CELL)
  const lo0 = Math.floor(lon / CELL)
  const out: NearStop[] = []
  for (let la = la0 - r; la <= la0 + r; la++)
    for (let lo = lo0 - r; lo <= lo0 + r; lo++)
      for (const st of grid.get(`${la}:${lo}`) ?? []) {
        const d = haversine(lat, lon, st.lat, st.lon)
        if (d <= radiusM) out.push({ ...st, dist: Math.round(d) })
      }
  const sorted = out.toSorted((a, b) => a.dist - b.dist)
  // Never cut between stops at the same spot: a light-rail station is one stop per direction, both at
  // identical coordinates, and keeping only one of them would hide a whole direction.
  let n = Math.min(max, sorted.length)
  while (n > 0 && n < sorted.length && sorted[n]!.dist === sorted[n - 1]!.dist) n++
  return sorted.slice(0, n)
}

export async function searchStops(q: string, max = 8) {
  const { stops } = await getStops()
  const needle = q.trim()
  if (!needle) return []
  const isCode = /^\d+$/.test(needle)
  const res: Stop[] = []
  for (const s of stops) {
    if (isCode ? String(s.code).startsWith(needle) : `${s.name} ${s.city}`.includes(needle)) {
      res.push(s)
      if (res.length >= max) break
    }
  }
  return res
}

let centroids: { date: string; byCity: Map<string, { lat: number; lon: number }> } | null = null

/** Average position of each city's stops: where a GTFS city name is on the map. */
export async function cityCentroids() {
  const idx = await getStops()
  if (centroids?.date !== idx.date) {
    const sum = new Map<string, { lat: number; lon: number; n: number }>()
    for (const s of idx.stops) {
      const c = sum.get(s.city) ?? { lat: 0, lon: 0, n: 0 }
      c.lat += s.lat
      c.lon += s.lon
      c.n++
      sum.set(s.city, c)
    }
    const byCity = new Map([...sum].map(([city, c]) => [city, { lat: c.lat / c.n, lon: c.lon / c.n }]))
    centroids = { date: idx.date, byCity }
  }
  return centroids.byCity
}

/** Stop codes (the number on the sign) stay the same from day to day; stop ids don't. */
export async function stopByCode(code: number) {
  return (await getStops()).byCode.get(code)
}
