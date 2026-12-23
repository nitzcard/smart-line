// The Cloudflare Worker: the only server-side code. It answers the few /api calls a browser can't make itself;
// everything else is static files (the app and /data/) or runs in the browser (src/engine/).
//   GET  /api/geocode?q&lang     places for a text (Nominatim asks for no search-as-you-type straight from browsers)
//   GET  /api/reverse?lat&lon&lang  { name } of the street at a point
//   GET  /api/walk?from=lat,lon&to=lat,lon  { meters, path } along real streets (OSRM foot)
//   GET  /api/live/<stop code>      live arrivals: the Ministry's SIRI-SM, through our own server (worker/siri.ts)
//   GET  /api/alerts                announced service changes that name lines or stops (worker/alerts.ts)
//   GET  /api/rail?from&to&date     a day's direct trains between two stations, with platforms and delays (worker/rail.ts)
//   POST /api/feedback              opens a GitHub issue (needs the GITHUB_TOKEN secret)
//   GET  /api/feedback-image/<key>  a feedback screenshot, kept by the FeedbackImages Durable Object
// Each answer is typed against shared/edge.ts, which the app calls these endpoints with.
// `npm run dev` and `vp preview` run the same handler inside Vite (vite.config.ts).
import type { ApiErrorBody, EdgeAnswers, Endpoint } from '../shared/edge.ts'
import { HttpError } from './httpError.ts'
import { fetchAlerts } from './alerts.ts'
import { type FeedbackEnv, sendFeedback } from './feedback.ts'
import { FeedbackImages, type ObjectNamespace, objectBucket } from './feedbackImages.ts'
import { geocode, reverseGeocode } from './geocode.ts'
import { RAIL_SEC, type RailEnv, fetchRail } from './rail.ts'
import { type SiriEnv, fetchSiri } from './siri.ts'
import { MAX_WALK_M, streetWalk } from './walk.ts'
import { haversine } from '../shared/geo.ts'
import type { LngLat } from '../shared/types.ts'

/** FEEDBACK_SHOTS is the screenshot store (wrangler.jsonc); a test or dev setup may hand FEEDBACK_IMAGES directly. */
export type Env = FeedbackEnv & RailEnv & SiriEnv & { FEEDBACK_SHOTS?: ObjectNamespace }

const withImages = (env: Env): FeedbackEnv =>
  env.FEEDBACK_SHOTS && !env.FEEDBACK_IMAGES ? { ...env, FEEDBACK_IMAGES: objectBucket(env.FEEDBACK_SHOTS) } : env

const MAX_BODY = 20_000
/** The feedback form can carry a screenshot as base64: room for the largest one it sends. */
const MAX_FEEDBACK_BODY = 600_000
const IMAGE_KEY = /^[\w-]+\.(jpg|png|webp)$/

const json = (body: unknown, status = 200, cacheSec = 0) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheSec ? `public, max-age=${cacheSec}` : 'no-store',
    },
  })

/** An endpoint's answer, typed against what the app expects of it (shared/edge.ts). */
const answer = <E extends Endpoint>(_endpoint: E, body: EdgeAnswers[E], cacheSec = 0) => json(body, 200, cacheSec)

const num = (u: URL, name: string) => {
  const n = Number(u.searchParams.get(name) ?? '')
  if (!u.searchParams.get(name) || !Number.isFinite(n)) throw new HttpError(400, `bad or missing "${name}"`)
  return n
}

/** Cloudflare's edge cache (absent in local dev): visitors asking the same thing share one answer. */
const edgeCache = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default
interface EdgeCache {
  match(key: string): Promise<Response | undefined>
  put(key: string, res: Response): Promise<void>
}

/** A stop's live arrivals: everyone watching it shares one answer for LIVE_SEC. */
async function live(code: string, env: Env) {
  if (!/^\d{1,6}$/.test(code)) throw new HttpError(400, 'bad stop code')
  const key = `https://smart-line.internal/api/live/${code}`
  const hit = await edgeCache?.match(key)
  if (hit) return hit
  const visits = await fetchSiri(code, env).catch((e: unknown) => {
    console.error(`[siri] ${code}`, (e as Error).message)
    throw e
  })
  const res = answer('live', visits, LIVE_SEC)
  await edgeCache?.put(key, res.clone())
  return res
}
const LIVE_SEC = 5

/** Service alerts change every few minutes: every visitor shares one fetch per edge location for 5 minutes. */
async function alerts() {
  const key = 'https://smart-line.internal/api/alerts'
  const hit = await edgeCache?.match(key)
  if (hit) return hit
  const list = answer('alerts', await fetchAlerts(), 300)
  await edgeCache?.put(key, list.clone())
  return list
}

/** A day's trains between two stations: every visitor shares one call to Israel Railways for RAIL_SEC. */
async function rail(u: URL, env: Env) {
  const [from, to] = [num(u, 'from'), num(u, 'to')]
  const date = u.searchParams.get('date') ?? ''
  const key = `https://smart-line.internal/api/rail/${from}/${to}/${date}`
  const hit = await edgeCache?.match(key)
  if (hit) return hit
  const trains = answer('rail', await fetchRail(from, to, date, env), RAIL_SEC)
  await edgeCache?.put(key, trains.clone())
  return trains
}

/** "lat,lon" → [lon, lat]. */
const point = (u: URL, name: string): LngLat => {
  const [lat, lon] = (u.searchParams.get(name) ?? '').split(',').map(Number)
  if (lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon))
    throw new HttpError(400, `bad or missing "${name}"`)
  return [lon, lat]
}

async function readBody(req: Request, max = MAX_BODY): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > max) throw new HttpError(413, 'request body too large')
  let body: unknown
  try {
    body = JSON.parse(text || '{}')
  } catch {
    throw new HttpError(400, 'invalid JSON body')
  }
  // `null`, a list or a bare value is valid JSON but no form: say so, rather than fail reading its fields (502).
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'invalid JSON body')
  return body as Record<string, unknown>
}

async function route(req: Request, env: Env): Promise<Response> {
  const u = new URL(req.url)
  const at = `${req.method} ${u.pathname}`
  if (at === 'GET /api/geocode') {
    const q = u.searchParams.get('q')?.trim() ?? ''
    const places = q ? await geocode(q, u.searchParams.get('lang') ?? undefined) : []
    // Nothing found can also mean the search failed: not kept, so asking again really asks.
    return answer('geocode', places, places.length ? 3600 : 0)
  }
  if (at === 'GET /api/reverse') {
    const name = await reverseGeocode(num(u, 'lat'), num(u, 'lon'), u.searchParams.get('lang') ?? undefined).catch(
      () => null,
    )
    return answer('reverse', { name }, name ? 3600 : 0)
  }
  if (at === 'GET /api/walk') {
    const [from, to] = [point(u, 'from'), point(u, 'to')]
    if (haversine(from[1], from[0], to[1], to[0]) > MAX_WALK_M) throw new HttpError(400, 'too far to walk')
    return answer('walk', await streetWalk(from, to), 3600)
  }
  if (at === 'GET /api/alerts') return alerts()
  if (at === 'GET /api/rail') return rail(u, env)
  if (req.method === 'GET' && u.pathname.startsWith('/api/live/')) return live(u.pathname.slice(10), env)
  if (at === 'POST /api/feedback')
    return answer('feedback', await sendFeedback(await readBody(req, MAX_FEEDBACK_BODY), withImages(env), u.origin))
  if (req.method === 'GET' && u.pathname.startsWith('/api/feedback-image/')) {
    const key = u.pathname.slice('/api/feedback-image/'.length)
    const image = IMAGE_KEY.test(key) ? await withImages(env).FEEDBACK_IMAGES?.get(key) : null
    if (!image) throw new HttpError(404, 'no such screenshot')
    return new Response(image.body, {
      headers: {
        'Content-Type': image.httpMetadata?.contentType ?? 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400',
      },
    })
  }
  throw new HttpError(404, `no route ${at}`)
}

/** Answers one request; errors become `{ error, code }` with their status, like the rest of the API. */
export async function handleEdge(req: Request, env: Env): Promise<Response> {
  try {
    return await route(req, env)
  } catch (e) {
    const err = e instanceof HttpError ? e : null
    if (!err) console.error(`[edge] ${new URL(req.url).pathname}`, (e as Error).message)
    return json({ error: (e as Error).message, code: err?.code ?? null } satisfies ApiErrorBody, err?.status ?? 502)
  }
}

export { FeedbackImages }
export default { fetch: handleEdge }
