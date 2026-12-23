// The Edge's HTTP API (the Cloudflare Worker, worker/index.ts): each /api endpoint's URL and answer, and how a
// failed call becomes an EngineError. The Worker types its answers against EdgeAnswers; the Engine client
// (src/lib/engine.ts) and the Engine (src/engine/) call it with askEdge, so a path, a query or an answer changed
// on one side and not the other fails `tsc`.
// Keep this file free of Node and DOM imports: the browser, the Engine's Web Worker and the Worker all include it.
import { EngineError, type ErrorCode } from './engine.ts'
import type { LatLon, Place, ReverseResponse, ServiceAlert, StreetWalk } from './types.ts'

/**
 * One arrival (SIRI StopMonitoring) as curlbus gives it, passed through by /api/curlbus; the Ministry's own answers
 * are put in the same shape (worker/siri.ts), without the names and the stop's place. Numbers are strings.
 */
export interface CurlbusVisit {
  route_id?: string
  line_id?: string
  line_name: string
  operator_id: string
  vehicle_ref: string
  eta: string | null
  /** When MOT made this prediction (SIRI RecordedAtTime), curlbus's time format or ISO. */
  timestamp?: string
  /** The ride's planned departure from its first stop, curlbus's time format or ISO. */
  departed?: string | null
  /** The code of its last stop. */
  destination_id?: string
  location?: { lat: string; lon: string }
  static_info?: { route?: { destination?: { name?: { HE?: string } } } }
}

/** A direct train between two stations, from Israel Railways (worker/rail.ts). Stations by Israel Railways' ids. */
export interface RailTrain {
  /** The train's number. */
  n: number
  /** When it leaves the station asked, on Israel's clock: "HH:MM". */
  dep: string
  /** Every station of its whole ride, in order: platform, and minutes late (null while it isn't running). */
  stops: { id: number; platform: number | null; late: number | null }[]
}

/** What each endpoint answers when it succeeds. */
export interface EdgeAnswers {
  geocode: Place[]
  reverse: ReverseResponse
  walk: StreetWalk
  /** `stop_info.location`: where the stop is (numbers here, unlike the visits'). */
  curlbus: { visits?: Record<string, CurlbusVisit[]>; stop_info?: { location?: { lat: number; lon: number } } }
  alerts: ServiceAlert[]
  rail: RailTrain[]
  feedback: { ok: true }
}
export type Endpoint = keyof EdgeAnswers

const ll = (p: LatLon) => `${p.lat},${p.lon}`

/** Each endpoint's URL (GET query, or POST for feedback), on the site's own origin. */
export const edgeUrl = {
  geocode: (q: string, lang: string) => `/api/geocode?${new URLSearchParams({ q, lang })}`,
  reverse: ({ lat, lon }: LatLon, lang: string) =>
    `/api/reverse?${new URLSearchParams({ lat: String(lat), lon: String(lon), lang })}`,
  walk: (from: LatLon, to: LatLon) => `/api/walk?${new URLSearchParams({ from: ll(from), to: ll(to) })}`,
  curlbus: (stopCode: number | string) => `/api/curlbus/${encodeURIComponent(stopCode)}`,
  alerts: () => '/api/alerts',
  rail: (from: number, to: number, date: string) =>
    `/api/rail?${new URLSearchParams({ from: String(from), to: String(to), date })}`,
  feedback: () => '/api/feedback',
} satisfies Record<Endpoint, (...args: never[]) => string>

/** The error codes the Edge itself sends; any other failure is read from its HTTP status. */
export type EdgeErrorCode = Extract<ErrorCode, 'feedback-off' | 'rate-limit'>
const EDGE_CODES: readonly string[] = ['feedback-off', 'rate-limit'] satisfies EdgeErrorCode[]

/** Error body of a failed Edge call. */
export interface ApiErrorBody {
  error: string
  code: EdgeErrorCode | null
}

/** A failed answer's EngineError: the Edge's own code, else 4xx is `bad-input` and anything else `unavailable`. */
function edgeError(status: number, body: Partial<ApiErrorBody>): EngineError {
  const code: ErrorCode =
    body.code && EDGE_CODES.includes(body.code)
      ? body.code
      : status >= 400 && status < 500
        ? 'bad-input'
        : 'unavailable'
  return new EngineError(code, body.error ?? `HTTP ${status}`)
}

/**
 * Calls one endpoint with its edgeUrl arguments. Fails with an EngineError, `unavailable` when the Edge can't be
 * reached; a cancelled call (or one past its timeout signal) fails with the signal's reason, as fetch does.
 */
export async function askEdge<E extends Endpoint>(
  endpoint: E,
  args: Parameters<(typeof edgeUrl)[E]>,
  init?: RequestInit,
): Promise<EdgeAnswers[E]> {
  const url = (edgeUrl[endpoint] as (...a: typeof args) => string)(...args)
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (e) {
    if (init?.signal?.aborted) throw e
    throw new EngineError('unavailable', `${url}: ${(e as Error).message}`)
  }
  const body = (await res.json().catch(() => ({}))) as unknown
  if (res.ok) return body as EdgeAnswers[E]
  throw edgeError(res.status, (body ?? {}) as Partial<ApiErrorBody>)
}
