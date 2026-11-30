// The app's API, answered in the browser (in the engine's Web Worker, see worker.ts) instead of on a server.
// Same paths, parameters and answers the Node server had; the UI calls it through src/lib/api.ts.
// Geocoding, live ETAs and feedback still need a server: those go to the Cloudflare Worker (worker/index.ts).
import type { ApiErrorBody, Basis, Itinerary, LatLon, LngLat, Mode, Place } from '../../shared/types.ts'
import { edgeUrl } from './data.ts'
import { HttpError } from './geo.ts'
import { insights } from './insights.ts'
import { nextLines, plan } from './planner.ts'
import { nearbyStops, searchStops, stopsInBbox } from './stops.ts'
import { pathTraffic } from './traffic.ts'
import { lineDetails, lineTimetable, rideShape, rideStops, searchLines, stopLines } from './transit.ts'

async function geocode(text: string, lang?: string): Promise<Place[]> {
  const res = await fetch(edgeUrl(`geocode?${new URLSearchParams({ q: text, lang: lang ?? 'he' })}`))
  if (!res.ok) throw new Error(`geocode: HTTP ${res.status}`)
  return (await res.json()) as Place[]
}

type Query = Record<string, string | undefined>

// ---- Query parsing: bad input is a 400, not a NaN deep inside a calculation.
const bad = (name: string) => new HttpError(400, `bad or missing "${name}"`)
const optNum = (q: Query, name: string) => {
  const v = q[name]
  if (v == null || v === '') return undefined
  const n = Number(v)
  if (!Number.isFinite(n)) throw bad(name)
  return n
}
const num = (q: Query, name: string) =>
  optNum(q, name) ??
  (() => {
    throw bad(name)
  })()
const latlon = (q: Query, name: string): LatLon => {
  const [lat, lon] = String(q[name] ?? '')
    .split(',')
    .map(Number)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw bad(name)
  return { lat: lat!, lon: lon! }
}
const bbox = (q: Query) => [num(q, 's'), num(q, 'w'), num(q, 'n'), num(q, 'e')] as const
const MODES = new Set<string>(['bus', 'brt', 'train', 'lrt', 'cable', 'ondemand'])
const mode = (q: Query) => (q.mode && MODES.has(q.mode) ? (q.mode as Mode) : undefined)

const routes: Record<string, (q: Query, body: Record<string, unknown>) => unknown> = {
  'GET /api/stops': (q) => stopsInBbox(...bbox(q), 800),
  'GET /api/stops/near': (q) => nearbyStops(num(q, 'lat'), num(q, 'lon'), optNum(q, 'r') ?? 400, 20),
  'GET /api/search': async (q) => {
    const text = q.q ?? ''
    const lat = optNum(q, 'lat')
    const lon = optNum(q, 'lon')
    const near = lat != null && lon != null ? { lat, lon } : undefined
    // kind=place: a start or destination (no lines). kind=line: a line or stop (no addresses). Neither: all.
    const wantPlaces = q.kind !== 'line'
    const wantLines = q.kind !== 'place'
    const [stops, places, lines] = await Promise.all([
      searchStops(text),
      wantPlaces && text.length > 2 && !/^\d+$/.test(text) ? geocode(text, q.lang).catch(() => []) : [],
      wantLines ? searchLines(text, near).catch(() => []) : [],
    ])
    return { lines, stops, places }
  },
  'GET /api/stop': (q) => stopLines(num(q, 'code')),
  'GET /api/line': (q) =>
    lineDetails({
      gtfs_ride_id: optNum(q, 'ride'),
      gtfs_route_id: optNum(q, 'route'),
      line_ref: optNum(q, 'line_ref'),
      operator_ref: optNum(q, 'operator_ref'),
      mode: mode(q),
    }),
  'GET /api/line/timetable': (q) => lineTimetable(num(q, 'line_ref'), num(q, 'operator_ref'), num(q, 'stop')),
  'GET /api/ride': async (q) => {
    const id = num(q, 'id')
    const [stops, shape] = await Promise.all([rideStops(id), rideShape(id)])
    return { stops, shape }
  },
  'GET /api/plan': (q) =>
    plan({
      from: latlon(q, 'from'),
      to: latlon(q, 'to'),
      time: q.time || undefined,
      via: q.via ? q.via.split(',') : undefined,
    }),
  'GET /api/plan/lines': (q) =>
    nextLines({
      from: latlon(q, 'from'),
      to: latlon(q, 'to'),
      time: q.time || undefined,
      via: q.via ? q.via.split(',') : [],
    }),
  'POST /api/insights': (_, body) => {
    const itin = body.itinerary as Itinerary | undefined
    if (!Array.isArray(itin?.legs) || !Array.isArray(itin.walks)) throw bad('itinerary')
    const basis: Basis = body.basis === 'daily' ? 'daily' : 'weekday'
    return insights(itin, { basis, n: typeof body.n === 'number' ? body.n : 4, live: body.live !== false })
  },
  'POST /api/traffic/path': (_, body) => {
    const paths = body.paths
    const isPt = (p: unknown) =>
      Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x))
    if (
      !Array.isArray(paths) ||
      paths.length > 6 ||
      !paths.every((p) => Array.isArray(p) && p.length <= 20_000 && p.every(isPt))
    )
      throw bad('paths')
    return pathTraffic(paths as LngLat[][])
  },
}

export interface EngineAnswer {
  status: number
  body: unknown
}

/** Runs one API call. Never throws: errors come back as the same status and body the server used to send. */
export async function handle(method: string, url: string, body: Record<string, unknown> = {}): Promise<EngineAnswer> {
  const u = new URL(url, 'http://engine')
  const handler = routes[`${method} ${u.pathname}`]
  if (!handler) return { status: 404, body: { error: `no route ${method} ${u.pathname}`, code: null } }
  try {
    return { status: 200, body: await handler(Object.fromEntries(u.searchParams), body) }
  } catch (e) {
    const err = e instanceof HttpError ? e : null
    if (!err) console.error(`[engine] ${u.pathname}`, (e as Error).message)
    return {
      status: err?.status ?? 502,
      body: { error: (e as Error).message, code: err?.code ?? null } satisfies ApiErrorBody,
    }
  }
}
