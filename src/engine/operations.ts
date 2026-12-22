// The Engine's Operations (shared/engine.ts), answered in the browser, in the Engine's Web Worker (worker.ts).
// Arguments arrive typed from the Engine client (src/lib/engine.ts); the rules about what they may be (how many
// lines, a readable time, how big a path) live in the functions behind each Operation.
// Address search still needs the Edge (worker/index.ts), so `search` asks it for places.
import {
  type Args,
  type EngineAnswer,
  EngineError,
  type EngineOperation,
  MAX_TRAFFIC_PATHS,
  MAX_TRAFFIC_POINTS,
  type Result,
  STOP_CAP,
} from '../../shared/engine.ts'
import type { Place } from '../../shared/types.ts'
import { tracked } from './activity.ts'
import { askEdge } from '../../shared/edge.ts'
import { insights } from './insights.ts'
import { nextLines, plan } from './planner.ts'
import { nearbyStops, searchStops, stopsInBbox } from './stops.ts'
import { trainStops } from './rail.ts'
import { pathTraffic } from './traffic.ts'
import {
  lineDetails,
  lineDirections,
  lineSketch,
  lineStopsLocal,
  lineTimetable,
  lineVehicles,
  lineVehiclesLive,
  rideDeparted,
  rideFrom,
  rideShape,
  rideStops,
  searchLines,
  stopDayLines,
  stopLive,
  stopSchedule,
} from './transit.ts'

const geocode = (text: string, lang: string): Promise<Place[]> =>
  tracked('places', 'places', () => askEdge('geocode', [text, lang]))

const isPoint = (p: unknown) =>
  Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x))

type Answers = { [O in EngineOperation]: (args: Args<O>) => Result<O> | Promise<Result<O>> }

const answers: Answers = {
  nearStops: ({ lat, lon, radius }) => nearbyStops(lat, lon, radius, 20),
  stopsInArea: ({ s, w, n, e }) => stopsInBbox(s, w, n, e, STOP_CAP),
  // Each part on its own: our stops file answers at once, address search and Stride can take seconds.
  // kind=place: a start or destination (lines only when the text names one). kind=line: a line or stop (no addresses; the app no longer asks it).
  search: async ({ text, kind, part, lang, near }) => ({
    stops: part === 'stops' ? await searchStops(text) : [],
    places:
      part === 'places' && kind === 'place' && text.length > 2 && !/^\d+$/.test(text)
        ? await geocode(text, lang).catch(() => [])
        : [],
    lines: part === 'lines' ? await searchLines(text, near).catch(() => []) : [],
  }),
  stop: ({ code }) => stopSchedule(code),
  stopDayLines: ({ code }) => stopDayLines(code),
  stopLive: ({ code }) => stopLive(code),
  line: ({ lineRef, operatorRef, mode, ride, route, stop, dir }) =>
    lineDetails({
      gtfs_ride_id: ride,
      gtfs_route_id: ride ? undefined : route,
      line_ref: lineRef,
      operator_ref: operatorRef,
      mode,
      stop_code: stop,
      dir,
    }),
  lineLocal: ({ lineRef, stop, dir }) => lineSketch(lineRef, stop, dir),
  lineDirections: ({ lineRef }) => lineDirections(lineRef),
  lineStops: ({ lineRef }) => lineStopsLocal(lineRef),
  vehicles: ({ lineRef, operatorRef }) => lineVehicles(lineRef, operatorRef),
  vehiclesLive: ({ lineRef, stop }) => lineVehiclesLive(lineRef, stop),
  rideDeparted: (args) => rideDeparted(args),
  timetable: ({ lineRef, stop }) => lineTimetable(lineRef, stop),
  ride: async ({ id, at }) => {
    if (at)
      return rideFrom({
        gtfs_ride_id: id,
        gtfs_route__line_ref: at.line,
        gtfs_stop__code: at.stop,
        stop_sequence: at.seq,
        departure_time: at.time,
      })
    const [stops, shape] = await Promise.all([rideStops(id), rideShape(id)])
    return { stops, shape }
  },
  train: ({ codes, start }) => trainStops(codes, start),
  plan: (args) => plan(args),
  planDirect: (args) => plan({ ...args, direct: true }),
  nextLines: (args) => nextLines(args),
  insights: ({ itinerary, basis, n, now }) => insights(itinerary, { basis, n, now }),
  trafficPath: ({ paths }) => {
    if (paths.length > MAX_TRAFFIC_PATHS || !paths.every((p) => p.length <= MAX_TRAFFIC_POINTS && p.every(isPoint)))
      throw new EngineError('bad-input', `up to ${MAX_TRAFFIC_PATHS} paths of ${MAX_TRAFFIC_POINTS} points`)
    return pathTraffic(paths)
  },
}

/** Runs one Operation. Never throws: a failure comes back as its EngineErrorBody. */
export async function answer<O extends EngineOperation>(op: O, args: Args<O>): Promise<EngineAnswer> {
  const run = answers[op] as ((a: Args<O>) => Result<O> | Promise<Result<O>>) | undefined
  if (!run) return { ok: false, error: { code: 'bad-input', message: `no operation ${op}` } }
  try {
    return { ok: true, result: await run(args) }
  } catch (e) {
    if (e instanceof EngineError) return { ok: false, error: e.toBody() }
    console.error(`[engine] ${op}`, (e as Error).message)
    return { ok: false, error: { code: 'unavailable', message: (e as Error).message } }
  }
}
