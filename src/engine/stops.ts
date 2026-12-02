// National stops index (GTFS stops of the current Israel service date), with a grid for spatial lookups.
// The nightly data job publishes each service date's stops as /data/stops/<date>.json (and the list of dates in
// /data/stops/index.json); a date it hasn't published yet is read from Stride directly.
import type { NearStop, Stop } from '../../shared/types.ts'
import { readData } from './data.ts'
import { haversine } from './geo.ts'
import { loadBearings, stopBearing } from './shapes.ts'
import { stride, type StopRow } from './stride.ts'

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
/** How often an index of an older day looks for today's (the data job publishes it soon after midnight). */
const RETRY_MS = 5 * 60_000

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

/** Midnight in Israel at the start of `date` (YYYY-MM-DD), epoch ms: where a GTFS service day's times count from. */
export function israelMidnight(date: string) {
  const utc = Date.parse(`${date}T00:00:00Z`)
  return utc - israelOffset(utc - 2 * 3600_000)
}

/** How far back to go from `at` to reach the same Israel wall-clock time `back` ms earlier, across DST changes. */
export const sameClockShift = (at: number, back: number) =>
  back ? back + israelOffset(at - back) - israelOffset(at) : 0

const cellKey = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`

/** A published day's stops. The file never changes once published, so the browser's cache can keep it. */
async function staticStops(date: string): Promise<Stop[]> {
  try {
    return await readData(`stops/${date}.json`, async (res) => (res.ok ? ((await res.json()) as Stop[]) : []))
  } catch {
    return []
  }
}

/** Stride's 500 for a row it can't write as JSON (a NaN coordinate): one such stop fails every page holding it. */
const badRow = (e: unknown) => String((e as Error).message).includes('Out of range float values')

/**
 * Rows offset..offset+limit of a day's stops. A page failing on a bad row is split in halves down to that row,
 * which is skipped, so one broken stop costs about 30 small requests instead of the whole day.
 */
async function stopRows(date: string, offset: number, limit: number): Promise<{ rows: StopRow[]; skipped: number }> {
  try {
    const rows = await stride<StopRow>('/gtfs_stops/list', { date_from: date, date_to: date, limit, offset }, 3600)
    return { rows, skipped: 0 }
  } catch (e) {
    if (!badRow(e)) throw e
    if (limit === 1) {
      console.warn(`[stops] ${date}: skipped the stop at row ${offset}: Stride can't send it`)
      return { rows: [], skipped: 1 }
    }
    const half = Math.ceil(limit / 2)
    const a = await stopRows(date, offset, half)
    // The first half came back short: the day ends inside it.
    if (a.rows.length + a.skipped < half) return a
    const b = await stopRows(date, offset + half, limit - half)
    return { rows: [...a.rows, ...b.rows], skipped: a.skipped + b.skipped }
  }
}

/** Every stop of a service date, straight from Stride (slow: the whole country, in pages). */
export async function strideStops(date: string): Promise<Stop[]> {
  const pageSize = 15000
  const all: StopRow[] = []
  for (let offset = 0; ; offset += pageSize) {
    const { rows, skipped } = await stopRows(date, offset, pageSize)
    all.push(...rows)
    if (rows.length + skipped < pageSize) break
  }
  return all.map((s) => ({ id: s.id, code: s.code, name: s.name, city: s.city, lat: s.lat, lon: s.lon }))
}

async function fetchAll(date: string): Promise<Stop[]> {
  const published = await staticStops(date)
  if (published.length) return published
  const stops = await strideStops(date)
  // Just after midnight Stride may not have the new service date yet.
  if (!stops.length) throw new Error(`no GTFS stops published for ${date} yet`)
  return stops
}

/** The days the data job has published, newest first. A few hundred bytes, always asked fresh. */
const publishedDates = () =>
  readData(
    'stops/index.json',
    (r) => (r.ok ? (r.json() as Promise<{ dates: string[] }>) : Promise.resolve({ dates: [] })),
    {
      cache: 'no-cache',
    },
  )
    .then((j) => j.dates.toSorted().toReversed())
    .catch(() => [] as string[])

/**
 * The index for the map, nearby stops and search. Stop codes and positions barely change from day to day, so a
 * day the data job hasn't published yet (just after midnight) is answered at once from the newest published day.
 * getStops checks again every few minutes, and each check reads only the list of published days: a stops file is
 * downloaded once, when its day appears. Only with nothing published at all does the browser download the whole
 * country's stops from Stride. The planner needs the exact day's stop ids: stopsForDate.
 */
async function load(date: string) {
  // On a cold start, today's file is asked for alongside the list of days: it's almost always there, and the
  // first screen then waits one round trip instead of two.
  const [dates, todays] = await Promise.all([publishedDates(), state ? [] : staticStops(date)])
  if (todays.length) return index(date, todays)
  if (state && !dates.includes(date)) return state // today's not out yet: keep what's shown, download nothing
  for (const d of dates.filter((x) => x <= date)) {
    const stops = await staticStops(d)
    if (stops.length) return index(d, stops)
  }
  return index(date, await fetchAll(date))
}

function index(date: string, stops: Stop[]): Index {
  state = buildIndex(date, stops)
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

/** The stops in a box, each with the way traffic faces there when the timetable's shapes say so. */
export async function stopsInBbox(s: number, w: number, n: number, e: number, max = 600) {
  const [{ grid }] = await Promise.all([getStops(), loadBearings()])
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
