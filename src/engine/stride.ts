// Thin client for the public data sources, with in-memory caching, request de-duplication and two queues with a
// concurrency limit (Stride is slow-ish: 1-10s/query).
import { UA } from '../../shared/ua.ts'
import { haversine } from '../../shared/geo.ts'
import { EngineError, type Topic } from '../../shared/engine.ts'
import { strideTopic, track, tracked } from './activity.ts'
import { askEdge, type CurlbusVisit, edgeUrl } from '../../shared/edge.ts'

const STRIDE = 'https://open-bus-stride-api.hasadna.org.il'
/** Browsers send their own User-Agent, and a custom one would cost every request a CORS preflight. */
const headers: Record<string, string> =
  'process' in globalThis ? { 'User-Agent': UA, Accept: 'application/json' } : { Accept: 'application/json' }

// ---- Row shapes of the Stride endpoints we use (only the fields we read).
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

/**
 * Which queue a Stride request waits in, most urgent first. `now`: what the rider is looking at (a stop's
 * arrivals, a line, a plan). `soon`: past days' history for a plan already on screen. `later`: the map's traffic
 * colours, dozens of slow GPS queries a minute.
 */
type Lane = 'now' | 'soon' | 'later'

// A waiting request always starts before any waiting request of a later lane, and `soon`/`later` together never
// take the last few slots, so tapping a stop doesn't wait behind the traffic layer or a plan's history. (Stride
// answers over HTTP/2, so the browser itself doesn't cap connections at 6.)
const MAX_CONCURRENT = 10
const MAX_BACKGROUND = 6

interface Job {
  lane: Lane
  start: () => void
}
const queues: Record<Lane, Job[]> = { now: [], soon: [], later: [] }
let running = 0
let runningBackground = 0

/** The job to start next, while a slot is free. */
function next(): Job | undefined {
  if (running >= MAX_CONCURRENT) return undefined
  if (queues.now.length) return queues.now.shift()
  if (runningBackground >= MAX_BACKGROUND) return undefined
  return queues.soon.shift() ?? queues.later.shift()
}

function pump() {
  // job.start() raises `running`, so next() stops handing out jobs once every slot is taken.
  for (let job = next(); job; job = next()) job.start()
}

/** Runs fn when its lane gets a connection. `promote` moves it to the `now` lane while it still waits. */
function schedule<T>(fn: () => Promise<T>, lane: Lane, topic: Topic): { promise: Promise<T>; promote: () => void } {
  const seen = track('stride', topic, true)
  let job!: Job
  const promise = new Promise<T>((resolve, reject) => {
    job = {
      lane,
      start: () => {
        const background = job.lane !== 'now'
        running++
        if (background) runningBackground++
        seen.started()
        fn()
          .then(resolve, reject)
          .finally(() => {
            seen.done()
            running--
            if (background) runningBackground--
            pump()
          })
      },
    }
  })
  queues[lane].push(job)
  pump()
  const promote = () => {
    const queue = queues[job.lane]
    const i = queue.indexOf(job)
    if (job.lane === 'now' || i < 0) return
    queue.splice(i, 1)
    job.lane = 'now'
    queues.now.push(job)
    pump()
  }
  return { promise, promote }
}

const cache = new Map<string, { exp: number; promise: Promise<unknown>; promote?: () => void }>()

/** Between a failed try and the next: Stride's overload comes in waves, so an instant retry mostly fails too. */
const RETRY_PAUSE_MS = 1500

/**
 * An answer no retry changes: a client error, or Stride's 500 for a row it can't write as JSON (a NaN coordinate,
 * see stops.ts). Overload, timeouts and dropped connections are worth another try.
 */
const permanent = (e: unknown) => /HTTP 4|Out of range float values/.test(String((e as Error).message))

async function fetchJson(url: string, timeoutMs = 90_000, attempts = 2): Promise<unknown> {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS))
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
      if (permanent(e)) break
    }
  }
  // Overloaded, Stride cancels a query after about a minute and answers 500 without its CORS header, so a browser
  // sees only "Failed to fetch" (and a CORS error in the console). Say what it is; the message keeps the cause.
  if (url.startsWith(STRIDE) && !permanent(lastErr))
    throw new EngineError('stride', `Stride didn't answer: ${(lastErr as Error).message}`)
  throw lastErr
}

function cached<T>(
  key: string,
  ttlSec: number,
  loader: () => { promise: Promise<T>; promote?: () => void },
  lane: Lane = 'now',
): Promise<T> {
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && hit.exp > now) {
    if (lane === 'now') hit.promote?.() // asked for now while it still waits in a later lane
    return hit.promise as Promise<T>
  }
  const { promise: loading, promote } = loader()
  // Still waiting or on the wire, it never expires: asking again joins it instead of queueing a copy (a slow
  // Stride used to pile up one more copy per refresh). Its time to live starts when the answer comes, which is
  // when the data is from.
  const entry: { exp: number; promise: Promise<unknown>; promote?: () => void } = {
    exp: Infinity,
    promise: loading.then(
      (v) => {
        entry.exp = Date.now() + ttlSec * 1000
        return v
      },
      (e: unknown) => {
        if (cache.get(key) === entry) cache.delete(key)
        throw e
      },
    ),
    promote,
  }
  const promise = entry.promise as Promise<T>
  cache.set(key, entry)
  if (cache.size > 4000) {
    for (const [k, v] of cache) if (v.exp <= now) cache.delete(k)
  }
  return promise
}

type Params = Record<string, string | number | (string | number)[] | null | undefined>

function qs(params: Params) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    p.set(k, Array.isArray(v) ? v.join(',') : String(v))
  }
  return p.toString()
}

export function stride<Row>(path: string, params: Params = {}, ttlSec = 60, lane: Lane = 'now'): Promise<Row[]> {
  const url = `${STRIDE}${path}?${qs(params)}`
  // The map's traffic layer is counted apart, so a slow plan doesn't seem to wait for it.
  const topic = lane === 'later' ? 'traffic' : strideTopic(path)
  return cached(url, ttlSec, () => schedule(() => fetchJson(url) as Promise<Row[]>, lane, topic), lane)
}

/**
 * Live ETAs per stop code (SIRI StopMonitoring from curlbus.app, which doesn't allow browser calls, so through
 * the Worker's /api/curlbus). Never throws: [] when unavailable. Our own origin, fast and cached at the edge, so
 * it never waits in Stride's queues.
 */
export function curlbusStop(stopCode: number | string): Promise<CurlbusVisit[]> {
  return curlbusStopOrFail(stopCode).catch(() => [])
}

/**
 * curlbusStop that throws when curlbus can't answer, for callers that must tell "none" from "unknown". curlbus
 * sometimes takes over 15 s for a stop: then the stop's last answer, up to LAST_GOOD_MS old, stands in, so a live
 * time doesn't drop to the timetable for one slow refresh (#58).
 */
export function curlbusStopOrFail(stopCode: number | string): Promise<CurlbusVisit[]> {
  const key = String(stopCode)
  return cached(edgeUrl.curlbus(stopCode), 4, () => ({
    promise: tracked('curlbus', 'live', () => curlbusLimited(stopCode)).then(
      (j) => {
        const at = j?.stop_info?.location
        const visits = (j?.visits?.[key] ?? []).filter((v) => !at || reachable(v, at))
        lastGood.set(key, { at: Date.now(), visits })
        return visits
      },
      (e: unknown) => {
        const last = lastGood.get(key)
        if (last && Date.now() - last.at < LAST_GOOD_MS) return last.visits
        throw e
      },
    ),
  }))
}

/**
 * curlbus throttles our Worker when it asks for many stops at once (a plan's routes each ask for their boarding
 * stop: in a burst of 7, most answered 429, #67). So at most CURLBUS_CONCURRENT stops are asked at a time, and a
 * throttled stop is asked once more after CURLBUS_RETRY_MS.
 */
async function curlbusLimited(stopCode: number | string) {
  for (let attempt = 0; ; attempt++) {
    await curlbusSlot()
    try {
      return await askEdge('curlbus', [stopCode], { signal: AbortSignal.timeout(15_000) })
    } catch (e) {
      if (attempt >= 1 || !(e instanceof EngineError && e.code === 'rate-limit')) throw e
    } finally {
      curlbusRunning--
      curlbusWaiting.shift()?.()
    }
    await new Promise((r) => setTimeout(r, CURLBUS_RETRY_MS))
  }
}
const CURLBUS_CONCURRENT = 2
const CURLBUS_RETRY_MS = 1500
let curlbusRunning = 0
const curlbusWaiting: (() => void)[] = []
/** Resolves once a curlbus slot is free, and takes it. */
function curlbusSlot(): Promise<void> {
  if (curlbusRunning < CURLBUS_CONCURRENT) {
    curlbusRunning++
    return Promise.resolve()
  }
  return new Promise((r) =>
    curlbusWaiting.push(() => {
      curlbusRunning++
      r()
    }),
  )
}

/**
 * Whether a visit's bus can be at the stop by its ETA. MOT sometimes keeps a bus's ETA at a stop it already passed
 * ("now", while it drives on away from it) or gives one far too soon for where the bus is (#63): a bus farther, in a
 * straight line, than it could drive by then is dropped. Generous on purpose: SLACK_M for a position a little old or
 * a road that winds, and MAX_M_PER_MIN (72 km/h as the crow flies) from when MOT recorded the prediction.
 */
export function reachable(v: CurlbusVisit, stop: { lat: number; lon: number }) {
  const lat = Number(v.location?.lat)
  const lon = Number(v.location?.lon)
  if (!v.eta || !lat || !lon) return true
  const from = v.timestamp ? parseCurlbusTime(v.timestamp) : Date.now()
  const mins = Math.max(0, (parseCurlbusTime(v.eta) - (Number.isNaN(from) ? Date.now() : from)) / 60_000)
  return haversine(lat, lon, stop.lat, stop.lon) <= SLACK_M + mins * MAX_M_PER_MIN
}
const SLACK_M = 1500
const MAX_M_PER_MIN = 1200

/** How long a stop's last curlbus answer stands in for one that failed. */
const LAST_GOOD_MS = 2 * 60_000
const lastGood = new Map<string, { at: number; visits: CurlbusVisit[] }>()

/** curlbus times look like `2026-11-26 01:17:00+02:00`. */
export const parseCurlbusTime = (s: string) => +new Date(s.replace(' ', 'T'))

export const iso = (d: number | Date) => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z')
