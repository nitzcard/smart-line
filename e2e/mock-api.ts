// Answers the app's /api calls from recorded responses, and logs every request so tests can assert
// on exactly what the frontend asked the server for (e.g. the departure time it sent).
import type { Page, Request, Route } from '@playwright/test'
import type { Insights, Itinerary, LineOption, LineOptions, Plan } from '../shared/types.ts'
import insightsFixture from './fixtures/insights.json' with { type: 'json' }
import nearFixture from './fixtures/near.json' with { type: 'json' }
import planFixture from './fixtures/plan.json' with { type: 'json' }
import searchFixture from './fixtures/search.json' with { type: 'json' }
import { SOURCE } from './places.ts'

const RECORDED = planFixture as Plan
const INSIGHTS = insightsFixture as unknown as Record<string, Insights | null>

export interface ApiCall {
  path: string
  query: URLSearchParams
  body: unknown
}

type Handler = (call: ApiCall) => unknown | Promise<unknown>

/** Thrown from a handler to answer with an HTTP error instead of JSON. */
export class ApiError {
  readonly status: number
  readonly error: string
  readonly code: string | null
  constructor(status: number, error = 'test error', code: string | null = null) {
    this.status = status
    this.error = error
    this.code = code
  }
}

const shiftIso = (iso: string, by: number) => new Date(+new Date(iso) + by).toISOString()

/** The recorded plan, moved to start at `t0` (all times keep their offsets from the start). */
export function planAt(t0: string, extra: Partial<Plan> = {}): Plan {
  const by = +new Date(t0) - +new Date(RECORDED.t0)
  const shiftIt = (it: Itinerary): Itinerary => ({
    ...it,
    leave: shiftIso(it.leave, by),
    arrive: shiftIso(it.arrive, by),
    legs: it.legs.map((l) => ({
      ...l,
      ride_start: l.ride_start && shiftIso(l.ride_start, by),
      board: { ...l.board, time: shiftIso(l.board.time, by) },
      alight: { ...l.alight, time: shiftIso(l.alight.time, by) },
      ...(l.next_departure ? { next_departure: shiftIso(l.next_departure, by) } : {}),
    })),
  })
  const { timetableDate: _recorded, ...plan } = RECORDED
  return { ...plan, t0: new Date(t0).toISOString(), itineraries: plan.itineraries.map(shiftIt), ...extra }
}

/**
 * Route-builder suggestions: 26 and 24 leave near the start (24 goes all the way), after 26 you can change
 * to 1 (reaches) or 5, after 26,5 to 18 (reaches). Anything else has no continuation.
 */
/** A made-up line_ref per line (the real ones are the line's id in one direction). */
export const lineRefOf = (name: string, mode: LineOption['mode'] = 'bus') =>
  (mode === 'lrt' ? 90000 : 0) + Number.parseInt(name, 10) * 100

export function lineOptionsFor(via: string | null, t0: string): LineOptions {
  const at = (min: number) => new Date(+new Date(t0) + min * 60_000).toISOString()
  const opt = (
    name: string,
    headsign: string,
    stop: string,
    min: number,
    reaches: boolean,
    mode: LineOption['mode'] = 'bus',
  ): LineOption => ({
    name,
    mode,
    line_ref: lineRefOf(name, mode),
    operator_ref: 3,
    headsign,
    agency: 'דן',
    depart: at(min),
    stop,
    reaches,
  })
  const next: Record<string, LineOption[]> = {
    '': [
      opt('24', 'תל אביב יפו', 'אבן גבירול/ארלוזורוב', 6, true),
      opt('26', 'בת ים', 'אבן גבירול/ארלוזורוב', 1, false),
      opt('1', 'הקוממיות-בת ים', 'ארלוזורוב', 9, false, 'lrt'),
    ],
    '26': [opt('1', 'בת ים', 'כיכר רבין', 12, true), opt('5', 'חולון', 'כיכר רבין', 14, false)],
    '26,5': [opt('18', 'בת ים', 'דיזנגוף סנטר', 22, true)],
  }
  // The builder sends each line with its direction ("26~2600"): look the step up by line names.
  const names = (via ?? '')
    .split(',')
    .filter(Boolean)
    .map((v) => v.split('~')[0])
    .join(',')
  return { options: next[names] ?? [] }
}

export class MockApi {
  readonly calls: ApiCall[] = []
  /** Calls the tests didn't expect: any of these fails the test (see fixtures.ts). */
  readonly unexpected: string[] = []
  private handlers = new Map<string, Handler>()
  private readonly now: () => string

  constructor(now: () => string) {
    this.now = now
    this.on('GET /api/stops/near', () => nearFixture)
    this.on('GET /api/stops', () => [])
    this.on('GET /api/search', () => searchFixture)
    this.on('GET /api/reverse', () => ({ name: SOURCE.address }))
    this.on('GET /api/plan', ({ query }) => planAt(query.get('time') || this.now()))
    this.on('POST /api/insights', ({ body }) => INSIGHTS[(body as { itinerary: Itinerary }).itinerary.id] ?? null)
    this.on('GET /api/plan/lines', ({ query }) => lineOptionsFor(query.get('via'), query.get('time') || this.now()))
    this.on('GET /api/ride', () => ({ stops: [], shape: { coords: [], stopIdx: [] } }))
    this.on('GET /api/line/timetable', () => ({ times: [], live: [] }))
    this.on('GET /api/line', () => ({ stops: [], vehicles: [], shape: null }))
    this.on('POST /api/traffic/path', ({ body }) => ({
      generated: this.now(),
      paths: (body as { paths: unknown[] }).paths.map(() => []),
    }))
  }

  /** Replace the answer for one endpoint, e.g. `api.on('GET /api/plan', () => { throw new ApiError(502) })`. */
  on(key: `${'GET' | 'POST'} /api/${string}`, handler: Handler) {
    this.handlers.set(key, handler)
    return this
  }

  /** Every call to an endpoint so far. */
  callsTo(path: string) {
    return this.calls.filter((c) => c.path === path)
  }

  async install(page: Page) {
    // The app answers its API in a Web Worker; this makes it send every call over the network instead,
    // where the route below answers it.
    await page.addInitScript(() => {
      ;(globalThis as { __apiOverNetwork?: boolean }).__apiOverNetwork = true
    })
    await page.route('**/api/**', (route) => this.handle(route, route.request()))
  }

  private async handle(route: Route, req: Request) {
    const url = new URL(req.url())
    const call: ApiCall = { path: url.pathname, query: url.searchParams, body: req.postDataJSON() as unknown }
    this.calls.push(call)
    const handler = this.handlers.get(`${req.method()} ${url.pathname}`)
    if (!handler) {
      this.unexpected.push(`${req.method()} ${url.pathname}${url.search}`)
      return route.fulfill({ status: 599, json: { error: 'not mocked', code: null } })
    }
    try {
      return await route.fulfill({ json: await handler(call) })
    } catch (e) {
      if (e instanceof ApiError) return route.fulfill({ status: e.status, json: { error: e.error, code: e.code } })
      throw e
    }
  }
}
