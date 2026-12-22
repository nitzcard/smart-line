// The Operations the screens can ask the Engine client (src/lib/engine.ts), each with its arguments and result.
// The Engine (src/engine/operations.ts), the client's adapters and the e2e fake (e2e/mock-api.ts) are all typed
// against this table, so an Operation added or changed in one place and not the others fails `tsc`.
// Keep this file free of Node and DOM imports: the browser, the Engine's Web Worker and Node all include it.
import type {
  Basis,
  Insights,
  Itinerary,
  LatLon,
  LineOptions,
  LineResponse,
  LineDirection,
  LineSketch,
  LineStop,
  LngLat,
  Mode,
  NearStop,
  PathTrafficResponse,
  Plan,
  ReverseResponse,
  Route,
  RideResponse,
  SearchResponse,
  ServiceAlert,
  Stop,
  StopLinesResponse,
  TrainStop,
  TimetableResponse,
  Vehicle,
} from './types.ts'

/** Most lines the user's own route may name. */
export const MAX_VIA = 5
/** Most stops `stopsInArea` returns: as many as this means the area had more, and a smaller one shows them all. */
export const STOP_CAP = 800
/** Most paths, and points per path, one `trafficPath` call may carry. */
export const MAX_TRAFFIC_PATHS = 6
export const MAX_TRAFFIC_POINTS = 20_000

/** A trip: its two ends and when it leaves (ISO; absent = now). */
export interface Trip {
  from: LatLon
  to: LatLon
  time?: string
}

/** One line in one direction. */
interface LineId {
  lineRef: number
  operatorRef: number
}

/** Longest screenshot the form sends, as a data: URL (base64 characters). Larger ones are shrunk first. */
export const MAX_SCREENSHOT = 450_000

interface FeedbackArgs {
  message: string
  contact?: string
  lang?: string
  page?: string
  browser?: string
  /** A JPEG, PNG or WebP screenshot as a data: URL (at most MAX_SCREENSHOT characters). */
  screenshot?: string
}

/** The parts of a search, each its own answer (see the search Operation). */
export type SearchPart = 'stops' | 'places' | 'lines'

interface Operations {
  /** Stops within `radius` metres of a point, nearest first. */
  nearStops: { args: LatLon & { radius: number }; result: NearStop[] }
  /** Stops in a box, at most STOP_CAP. */
  stopsInArea: { args: { s: number; w: number; n: number; e: number }; result: Stop[] }
  /**
   * One part of a search, answered on its own so the fast part doesn't wait for a slow one: `stops` (our files),
   * `places` (address search, only for kind `place`) or `lines` (our files, only for kind `line`). `place`: a start
   * or destination; `line`: a line, or a stop to see its lines. The answer fills only the part asked.
   */
  search: {
    args: { text: string; kind: 'place' | 'line'; part: SearchPart; lang: string; near?: LatLon }
    result: SearchResponse
  }
  /** A stop's lines in the next ~2h from the timetable (our MOT files, at once). Merge with stopLive: mergeStopLines. */
  stop: { args: { code: number }; result: StopLinesResponse }
  /** Every line that picks up at a stop today, without times (our files): the stop screen's lines not running now. */
  stopDayLines: { args: { code: number }; result: Route[] }
  /** A stop's lines from its live arrivals alone (curlbus, about a second). */
  stopLive: { args: { code: number }; result: StopLinesResponse }
  /** A line's stops and path (its vehicles: `vehicles`). A ride or route id picks the ride; without either, today's. */
  /** `stop`: the stop it was opened from; without a ride or route id, the line's ride there nearest to now. */
  line: {
    args: LineId & { mode: Mode; ride?: number; route?: number; stop?: number; dir?: number }
    result: LineResponse
  }
  /**
   * A line's stops and path from our files alone (MOT's line-stops and shapes): at once, with no times, while `line`
   * picks the ride. `stop`: the stop it was opened from, so the stop sequence through it is chosen.
   * Empty when our files don't know the line.
   */
  lineLocal: { args: LineId & { stop?: number; dir?: number }; result: LineSketch }
  /** A line's directions (its stop sequences with different last stops) from our files; empty when they don't know it. */
  lineDirections: { args: LineId; result: LineDirection[] }
  /** A line's stops from our files alone (no path, no Stride): at once. Empty when our files don't know the line. */
  lineStops: { args: { lineRef: number }; result: LineStop[] }
  /** A line's vehicles from Stride (~7 min behind, with speed). Merge with vehiclesLive: mergeVehicles. */
  vehicles: { args: LineId; result: Vehicle[] }
  /** A line's vehicles from MOT's live arrivals at a few of its stops (curlbus, about a minute old, no speed). */
  vehiclesLive: { args: { lineRef: number; stop?: number }; result: Vehicle[] }
  /** When a bus really left its first stop, from its GPS (Stride). `start`: its planned departure. Null: can't tell. */
  rideDeparted: { args: LineId & { vehicle: string; start: string }; result: string | null }
  /** A line's departures from one stop today (live estimates: the stop's stopLive, filtered by line). */
  timetable: { args: LineId & { stop: number }; result: TimetableResponse }
  /**
   * A ride's stops and road-snapped path. `at`: one of its calls (a planned leg's boarding), so the stops can come
   * from the line's stops in our files instead of Stride.
   */
  ride: { args: { id: number; at?: { line: number; stop: number; seq: number; time: string } }; result: RideResponse }
  /**
   * A train's platforms and delay at its stops, from Israel Railways. `codes`: every stop of the ride in order,
   * `start`: when it leaves the first (timetable). Empty when Israel Railways doesn't list that exact train.
   */
  train: { args: { codes: number[]; start: string }; result: TrainStop[] }
  /** Trip options; with `via` (the user's own route, line tokens in riding order), the best trip on those lines. */
  plan: { args: Trip & { via?: string[] }; result: Plan }
  /** The trip options with no transfer: quick, shown while `plan` still looks for routes with a transfer. */
  planDirect: { args: Trip; result: Plan }
  /** Lines that can come after `via` in the user's own route (the first line when `via` is empty). */
  nextLines: { args: Trip & { via: string[] }; result: LineOptions }
  /** History, replay and live estimate of one itinerary, over the last `n` comparable days. */
  /** `now`: the trip leaves now (not at a chosen time), so its first line's bus is the first one that can still be
   * reached, even a late one due before the planned ride. */
  insights: { args: { itinerary: Itinerary; basis: Basis; n: number; now?: boolean }; result: Insights }
  /** Live traffic along paths (the rides drawn on the map), cut into pieces. */
  trafficPath: { args: { paths: LngLat[][] }; result: PathTrafficResponse }
  /** Announced service changes that name lines or stops, now and coming (answered by the Edge). */
  alerts: { args: Record<string, never>; result: ServiceAlert[] }
  /** The address at a point (answered by the Edge). */
  reverse: { args: LatLon & { lang: string }; result: ReverseResponse }
  /** Sends the user's feedback (answered by the Edge). */
  feedback: { args: FeedbackArgs; result: { ok: true } }
}

export type Operation = keyof Operations
export type Args<O extends Operation> = Operations[O]['args']
export type Result<O extends Operation> = Operations[O]['result']

/** Operations the Edge answers; the Engine answers the rest. */
const EDGE_OPERATIONS = ['reverse', 'feedback', 'alerts'] as const satisfies readonly Operation[]
export type EdgeOperation = (typeof EDGE_OPERATIONS)[number]
export type EngineOperation = Exclude<Operation, EdgeOperation>
export const isEdgeOperation = (op: Operation): op is EdgeOperation =>
  (EDGE_OPERATIONS as readonly Operation[]).includes(op)

/**
 * Why an Operation failed, for the screens to translate:
 * `bad-input` the arguments break a rule (too many lines, an unreadable time); `not-found` no such stop;
 * `unavailable` the data behind the answer didn't come (the static files, the Edge); `stride` Stride didn't answer
 * (overloaded: it cancels slow queries after about a minute, with an answer the browser can't read);
 * `feedback-off` feedback isn't set up on this site; `rate-limit` too much feedback just now.
 */
export type ErrorCode = 'bad-input' | 'not-found' | 'unavailable' | 'stride' | 'feedback-off' | 'rate-limit'

export interface EngineErrorBody {
  code: ErrorCode
  message: string
}

/** A failed Operation. Crosses the Web Worker (and the e2e fake) as an EngineErrorBody. */
export class EngineError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'EngineError'
    this.code = code
  }
  toBody(): EngineErrorBody {
    return { code: this.code, message: this.message }
  }
  static from(body: EngineErrorBody) {
    return new EngineError(body.code, body.message)
  }
}

/** An Operation's answer, from whichever adapter: its result, or why it failed. */
export type EngineAnswer = { ok: true; result: unknown } | { ok: false; error: EngineErrorBody }

/** One Operation sent to the Engine's Web Worker, and its answer. */
export interface EngineRequest {
  id: number
  op: EngineOperation
  args: unknown
}
export type EngineReply = EngineAnswer & { id: number }

// ---- What the Engine is fetching, so the screens can say why an answer is slow.

/** Where the Engine gets its answers from. */
export type Source = 'stride' | 'curlbus' | 'rail' | 'files' | 'places'
/** What it's fetching there. */
export type Topic = 'timetable' | 'gps' | 'traffic' | 'stops' | 'rides' | 'live' | 'shapes' | 'places' | 'other'

/** One kind of fetch in flight: `running` are on the wire, `queued` wait for a free slot (Stride only). */
export interface Fetching {
  source: Source
  topic: Topic
  running: number
  queued: number
}

/** The Engine's Web Worker sends this whenever what it's fetching changes. */
export interface EngineActivity {
  activity: Fetching[]
}
