// Thin client for the public data sources, with in-memory caching,
// request de-duplication and a concurrency limit (Stride is slow-ish: 1-10s/query).
import { UA } from '../../shared/ua.ts'
import { edgeUrl } from './data.ts'

const STRIDE = 'https://open-bus-stride-api.hasadna.org.il'
/** Still exported here for scripts/build-data.ts. */
export { UA }
/** Browsers send their own User-Agent, and a custom one would cost every request a CORS preflight. */
const headers: Record<string, string> =
  'process' in globalThis ? { 'User-Agent': UA, Accept: 'application/json' } : { Accept: 'application/json' }

// ---- Row shapes of the Stride endpoints we use (only the fields we read).
export interface StopRow {
  id: number
  code: number
  name: string
  city: string
  lat: number
  lon: number
}

interface RouteFields {
  gtfs_route__line_ref: number
  gtfs_route__operator_ref: number
  gtfs_route__route_short_name: string
  gtfs_route__route_long_name: string
  gtfs_route__agency_name: string
  gtfs_route__route_type: string
}

export interface RideStopRow extends RouteFields {
  gtfs_ride_id: number
  gtfs_stop_id: number
  stop_sequence: number
  arrival_time: string
  departure_time: string
  pickup_type: number | null
  drop_off_type: number | null
  shape_dist_traveled: number | null
  gtfs_ride__gtfs_route_id: number
  gtfs_ride__start_time: string | null
  gtfs_stop__code: number
  gtfs_stop__name: string
  gtfs_stop__city: string
  gtfs_stop__lat: number
  gtfs_stop__lon: number
}

export interface RouteRow {
  id: number
  line_ref: number
  operator_ref: number
  route_short_name: string
  route_long_name: string
  agency_name: string
  route_type: string
}

export interface RideRow {
  id: number
  start_time: string
  end_time: string
}

export interface VehicleRow {
  lat: number
  lon: number
  bearing: number | null
  velocity: number
  recorded_at_time: string
  distance_from_journey_start: number | null
  siri_route__line_ref: number | null
  siri_ride__id: number
  siri_ride__vehicle_ref: string
  siri_ride__scheduled_start_time: string
}

/** One arrival from curlbus (SIRI StopMonitoring). Numbers arrive as strings. */
export interface CurlbusVisit {
  route_id?: string
  line_id?: string
  line_name: string
  operator_id: string
  vehicle_ref: string
  eta: string | null
  location?: { lat: string; lon: string }
  static_info?: { route?: { destination?: { name?: { HE?: string } } } }
}

const cache = new Map<string, { exp: number; promise: Promise<unknown> }>()
const MAX_CONCURRENT = 10
let active = 0
const waiting: (() => void)[] = []

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((r) => waiting.push(r))
  active++
  try {
    return await fn()
  } finally {
    active--
    waiting.shift()?.()
  }
}

async function fetchJson(url: string, timeoutMs = 90_000, attempts = 2): Promise<unknown> {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) {
        const body = await res.text()
        throw new Error(`HTTP ${res.status} ${url} :: ${body.slice(0, 200)}`)
      }
      return await res.json()
    } catch (e) {
      lastErr = e
      if (String((e as Error).message).includes('HTTP 4')) break // don't retry client errors
    }
  }
  throw lastErr
}

function cached<T>(key: string, ttlSec: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && hit.exp > now) return hit.promise as Promise<T>
  const promise = loader().catch((e: unknown) => {
    cache.delete(key)
    throw e
  })
  cache.set(key, { exp: now + ttlSec * 1000, promise })
  if (cache.size > 4000) {
    for (const [k, v] of cache) if (v.exp <= now) cache.delete(k)
  }
  return promise
}

export type Params = Record<string, string | number | (string | number)[] | null | undefined>

function qs(params: Params) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    p.set(k, Array.isArray(v) ? v.join(',') : String(v))
  }
  return p.toString()
}

export function stride<Row>(path: string, params: Params = {}, ttlSec = 60): Promise<Row[]> {
  const url = `${STRIDE}${path}?${qs(params)}`
  return cached(url, ttlSec, () => withSlot(() => fetchJson(url) as Promise<Row[]>))
}

/**
 * Live ETAs per stop code (SIRI StopMonitoring from curlbus.app, which doesn't allow browser calls, so through
 * the Worker's /api/curlbus). Never throws: [] when unavailable.
 */
export function curlbusStop(stopCode: number | string): Promise<CurlbusVisit[]> {
  const url = edgeUrl(`curlbus/${encodeURIComponent(stopCode)}`)
  return cached(url, 20, () =>
    withSlot(() => fetchJson(url, 15_000, 1)).then(
      (j) => (j as { visits?: Record<string, CurlbusVisit[]> } | null)?.visits?.[String(stopCode)] ?? [],
    ),
  ).catch(() => [])
}

/** curlbus times look like `2026-11-26 01:17:00+02:00`. */
export const parseCurlbusTime = (s: string) => +new Date(s.replace(' ', 'T'))

export const iso = (d: number | Date) => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z')
