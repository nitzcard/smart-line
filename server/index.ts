import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import type { ApiErrorBody, Basis, Itinerary, LatLon, LngLat, Mode } from '../shared/types.ts'
import { sendFeedback } from './feedback.ts'
import { geocode, reverseGeocode } from './geocode.ts'
import { HttpError } from './geo.ts'
import { startShapes } from './gtfsShapes.ts'
import { insights } from './insights.ts'
import { nextLines, plan } from './planner.ts'
import { getStops, nearbyStops, stopsReady, searchStops, stopsInBbox } from './stops.ts'
import { pathTraffic } from './traffic.ts'
import { lineDetails, lineTimetable, rideShape, rideStops, searchLines, stopLines } from './transit.ts'

// `npm start` serves the built frontend (dist/) and the API on one port.
// `npm run dev` runs this on API_PORT behind the Vite dev server, which proxies /api here.
const PORT = Number(process.env.PORT ?? 5173)
const DIST = path.resolve(import.meta.dirname, '..', 'dist')
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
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

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    // The biggest legitimate body is a ~20,000-point path (about 600 kB).
    if (size > 2_000_000) throw new HttpError(413, 'request body too large')
    chunks.push(c as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
  } catch {
    throw new HttpError(400, 'invalid JSON body')
  }
}

const routes: Record<string, (q: Query, body: Record<string, unknown>) => unknown> = {
  'GET /api/status': () => ({ ready: stopsReady() }),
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
  'GET /api/reverse': async (q) => ({
    name: await reverseGeocode(num(q, 'lat'), num(q, 'lon'), q.lang).catch(() => null),
  }),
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
  'POST /api/feedback': (_, body) => sendFeedback(body),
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

async function serveStatic(pathname: string, res: http.ServerResponse): Promise<void> {
  // The Vite build. Hashed assets are immutable; index.html must always revalidate.
  let p = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '')
  if (p === '/' || p === '') p = '/index.html'
  const file = path.join(DIST, p)
  if (!file.startsWith(DIST)) {
    res.writeHead(403).end()
    return
  }
  try {
    const data = await fs.readFile(file)
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    res.end(data)
  } catch {
    // App routes (/stop/123, /plan?...) have no file: serve the app and let the client router take over.
    if (!path.extname(p)) return serveStatic('/', res)
    if (p === '/index.html')
      res
        .writeHead(503, { 'Content-Type': 'text/plain' })
        .end('Frontend not built. Run `npm run build`, or use `npm run dev`.')
    else res.writeHead(404).end('not found')
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
  const handler = routes[`${req.method} ${url.pathname}`]
  if (!handler) {
    await serveStatic(url.pathname, res)
    return
  }
  const started = Date.now()
  try {
    const body = req.method === 'POST' ? await readBody(req) : {}
    const data = await handler(Object.fromEntries(url.searchParams), body)
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(data))
  } catch (e) {
    const err = e instanceof HttpError ? e : null
    console.error(`[api] ${url.pathname}`, (e as Error).message)
    res.writeHead(err?.status ?? 502, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: (e as Error).message, code: err?.code ?? null } satisfies ApiErrorBody))
  } finally {
    console.log(`[api] ${req.method} ${url.pathname} ${Date.now() - started}ms`)
  }
})

server.listen(PORT, () => console.log(`Smart Line running on http://localhost:${PORT}`))
getStops().catch((e: Error) => console.error('[stops] initial load failed', e.message))
void startShapes()
