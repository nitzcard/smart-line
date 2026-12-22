// Answers the app's Operations from recorded responses, and logs every call so tests can assert on exactly
// what the screens asked for (e.g. the departure time they sent). Handlers are typed per Operation against
// shared/engine.ts, so an answer of the wrong shape fails `tsc`.
import type { Page, Route } from '@playwright/test'
import type { Args, EngineErrorBody, ErrorCode, Operation, Result } from '../shared/engine.ts'
import type { Insights, Itinerary, LineOption, LineOptions, NearStop, Plan, SearchResponse } from '../shared/types.ts'
import insightsFixture from './fixtures/insights.json' with { type: 'json' }
import nearFixture from './fixtures/near.json' with { type: 'json' }
import planFixture from './fixtures/plan.json' with { type: 'json' }
import searchFixture from './fixtures/search.json' with { type: 'json' }
import { parseViaLine } from '../shared/via.ts'
import { SOURCE } from './places.ts'

const RECORDED = planFixture as Plan
const INSIGHTS = insightsFixture as unknown as Record<string, Insights | null>

interface Call<O extends Operation = Operation> {
  op: O
  args: Args<O>
}

type Handler<O extends Operation> = (args: Args<O>) => Result<O> | Promise<Result<O>>

/** Thrown from a handler to fail the Operation with this code. */
export class OperationError {
  readonly body: EngineErrorBody
  constructor(code: ErrorCode, message = 'test error') {
    this.body = { code, message }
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
const lineRefOf = (name: string, mode: LineOption['mode'] = 'bus') =>
  (mode === 'lrt' ? 90000 : 0) + Number.parseInt(name, 10) * 100

function lineOptionsFor(via: string[], t0: string): LineOptions {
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
  const names = via.map((v) => parseViaLine(v).name).join(',')
  return { options: next[names] ?? [] }
}

export class MockApi {
  readonly log: Call[] = []
  /** Calls the tests didn't expect: any of these fails the test (see fixtures.ts). */
  readonly unexpected: string[] = []
  private handlers = new Map<Operation, Handler<never>>()
  private readonly now: () => string

  constructor(now: () => string) {
    this.now = now
    this.on('nearStops', () => nearFixture as NearStop[])
    this.on('stopsInArea', () => [])
    this.on('search', () => searchFixture as SearchResponse)
    this.on('reverse', () => ({ name: SOURCE.address }))
    // Announced service changes: none, unless a spec gives some.
    this.on('alerts', () => [])
    this.on('plan', ({ time }) => planAt(time || this.now()))
    // The routes with no transfer, out of whatever the spec's `plan` answers.
    this.on('planDirect', async (args) => {
      const plan = await this.answerOf('plan', args)
      return { ...plan, itineraries: plan.itineraries.filter((it) => it.transfers === 0) }
    })
    this.on('insights', ({ itinerary }) => {
      const found = INSIGHTS[itinerary.id]
      if (!found) throw new OperationError('unavailable', 'no recorded insights')
      return found
    })
    this.on('nextLines', ({ via, time }) => lineOptionsFor(via, time || this.now()))
    this.on('ride', () => ({ stops: [], shape: { coords: [], stopIdx: [] } }))
    // A stop from the nearby list (home shows the nearest ones): no rides, unless a spec gives its own answer.
    this.on('stop', ({ code }) => {
      const near = (nearFixture as NearStop[]).find((st) => st.code === code)
      if (!near) throw new OperationError('not-found', `stop ${code}`)
      const { dist: _, ...stop } = near
      return { stop, lines: [], live_available: false }
    })
    // Live arrivals: none, at whatever stop the spec's `stop` answer names (a spec can give its own).
    this.on('stopLive', async (args) => ({ ...(await this.answerOf('stop', args)), lines: [], live_available: false }))
    // Lines not running now: none, unless a spec gives some.
    this.on('stopDayLines', () => [])
    this.on('timetable', () => ({ times: [] }))
    this.on('line', () => ({ stops: [], shape: null }))
    this.on('lineLocal', () => ({ stops: [], shape: null }))
    this.on('lineStops', () => [])
    this.on('lineDirections', () => [])
    this.on('vehicles', () => [])
    this.on('vehiclesLive', () => [])
    this.on('rideDeparted', () => null)
    // Trains: no platforms or delays, unless a spec gives some.
    this.on('train', () => [])
    this.on('trafficPath', ({ paths }) => ({ generated: this.now(), paths: paths.map(() => []) }))
  }

  /** Replace the answer to one Operation, e.g. `api.on('plan', () => { throw new OperationError('unavailable') })`. */
  on<O extends Operation>(op: O, handler: Handler<O>) {
    this.handlers.set(op, handler as unknown as Handler<never>)
    return this
  }

  /** What the handler registered for `op` answers to `args` (it throws when the spec made it fail). */
  async answerOf<O extends Operation>(op: O, args: Args<O>): Promise<Result<O>> {
    const handler = this.handlers.get(op) as Handler<O> | undefined
    if (!handler) throw new OperationError('unavailable', `${op} not mocked`)
    return handler(args)
  }

  /** The arguments of every call to an Operation so far, in order. */
  calls<O extends Operation>(op: O): Args<O>[] {
    return this.log.filter((c): c is Call<O> => c.op === op).map((c) => c.args)
  }

  async install(page: Page) {
    // The app answers its Operations in a Web Worker; this makes the Engine client send every one over the
    // network instead, where the route below answers it.
    await page.addInitScript(() => {
      ;(globalThis as { __engineOverNetwork?: boolean }).__engineOverNetwork = true
    })
    await page.route('**/__engine/*', (route) => this.answer(route))
  }

  private async answer(route: Route) {
    const op = new URL(route.request().url()).pathname.split('/').pop() as Operation
    const args = route.request().postDataJSON() as Args<typeof op>
    this.log.push({ op, args })
    const handler = this.handlers.get(op) as Handler<typeof op> | undefined
    if (!handler) {
      this.unexpected.push(`${op} ${JSON.stringify(args)}`)
      return route.fulfill({ json: { ok: false, error: { code: 'unavailable', message: 'not mocked' } } })
    }
    try {
      return await route.fulfill({ json: { ok: true, result: await handler(args) } })
    } catch (e) {
      if (e instanceof OperationError) return route.fulfill({ json: { ok: false, error: e.body } })
      throw e
    }
  }
}
