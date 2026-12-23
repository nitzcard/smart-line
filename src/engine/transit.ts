// Schedule + live lookups: lines at a stop, a ride's stop sequence, live vehicles of a line. The timetable comes
// from our MOT files (mot.ts) at once; Stride gives the live vehicles (and the stops of its own rides, from older
// links).
import type {
  LineDirection,
  LineResponse,
  LineSketch,
  LineStop,
  LngLat,
  Mode,
  Route,
  RideStop,
  Shape,
  Stop,
  StopLine,
  StopLinesResponse,
  TimetableResponse,
  Vehicle,
} from '../../shared/types.ts'
import { EngineError } from '../../shared/engine.ts'
import { mergeStopLines, sameSign } from '../../shared/stopLines.ts'
import { haversine } from '../../shared/geo.ts'
import { isWeekendLine } from '../../shared/weekendLines.ts'
import { lineMatches, lineQuery, RED_LINE_AGENCY } from '../../shared/lineQuery.ts'
import { seqAt, type LinePattern } from './dataFormat.ts'
import { rideFromPatterns } from './linePatterns.ts'
import {
  type CallFilter,
  isMotRide,
  linePatterns,
  lineStop,
  motCallsAt,
  motLineRides,
  motRidePattern,
  motLines,
  motRideLine,
  motRideStops,
  rideStop,
} from './mot.ts'
import { isStation, stationTrains } from './rail.ts'
import { routeShapes } from './shapes.ts'
import { arrivalsAt, pingsNear } from './strideEta.ts'
import { cityCentroids, getStops, israelDate, stopByCode, withDestinationCity, type Index } from './stops.ts'
import {
  curlbusStopOrFail,
  iso,
  parseCurlbusTime,
  stride,
  type RideRow,
  type RideStopRow,
  type VehicleRow,
} from './stride.ts'
import type { CurlbusVisit } from '../../shared/edge.ts'

const MIN = 60_000

/**
 * Israeli GTFS marks BRT (Haifa "Metronit") as plain buses (route_type 3), so we detect it by name.
 * Other types in the feed today: 0 light rail, 2 rail, 3 bus, 5 cable car (Haifa), 715 on-demand.
 */
function modeOf(routeType: string | number, longName = ''): Mode {
  const rt = Number(routeType)
  if (rt === 2) return 'train'
  if (rt === 0) return 'lrt'
  if (rt === 5) return 'cable'
  if (rt === 715) return 'ondemand'
  if (/מטרונית|BRT|בי.?אר.?טי/i.test(longName)) return 'brt'
  return 'bus'
}

/** Where the line is heading: the destination half of GTFS long_name ("A-City<->B-City-1#"), without the direction suffix. */
function headsign(longName = '') {
  const parts = String(longName).split('<->')
  return (parts[1] ?? parts[0] ?? '').replace(/-\d+[#א-ת]?$/, '').trim()
}

const shortName = (s: string) => (s === 'NaN' || s === '' ? 'רכבת' : s)

/** The name riders see: Tel Aviv's Red Line branches are signed R1, R2, R3 (GTFS has just the number). */
export function lineShortName(gtfsShort: string, routeType: string | number, agency = '') {
  const s = shortName(gtfsShort)
  return Number(routeType) === 0 && agency === RED_LINE_AGENCY && /^\d+$/.test(s) ? `R${s}` : s
}

export const routeInfo = (r: RideStopRow): Route => ({
  mode: modeOf(r.gtfs_route__route_type, r.gtfs_route__route_long_name),
  // A ride from our files (mot.ts) has no Stride route: its line is enough.
  ...(isMotRide(r.gtfs_ride_id) ? {} : { gtfs_route_id: r.gtfs_ride__gtfs_route_id }),
  line_ref: r.gtfs_route__line_ref,
  operator_ref: r.gtfs_route__operator_ref,
  short_name: lineShortName(r.gtfs_route__route_short_name, r.gtfs_route__route_type, r.gtfs_route__agency_name),
  long_name: r.gtfs_route__route_long_name,
  headsign: headsign(r.gtfs_route__route_long_name),
  agency: r.gtfs_route__agency_name,
  route_type: Number(r.gtfs_route__route_type),
})

/**
 * Full ordered stop sequence of a ride: one from our files (mot.ts, a negative id) from the id alone; a Stride ride
 * (from an older link) from Stride, cached for hours.
 */
export async function rideStops(gtfsRideId: number): Promise<RideStop[]> {
  if (isMotRide(gtfsRideId)) {
    const stops = await motRideStops(gtfsRideId)
    if (!stops) throw new EngineError('not-found', 'ride not in the timetable')
    return stops
  }
  return rideStopsOf(await rideStopRows(gtfsRideId))
}

/** One call of a ride at a stop: what a timetable row (or a planned leg) tells about the ride. */
type RideCall = Pick<
  RideStopRow,
  'gtfs_ride_id' | 'gtfs_route__line_ref' | 'gtfs_stop__code' | 'stop_sequence' | 'departure_time'
>

/**
 * A ride's whole stop sequence from one of its calls: from our files (the line's stops and ride times, from MOT),
 * so planning needs no Stride query per line; from Stride only for a Stride ride our files don't know.
 * `idx`: the stops of the timetable's day.
 */
export async function rideStopsFrom(r: RideCall, idx?: Index): Promise<RideStop[]> {
  if (isMotRide(r.gtfs_ride_id)) {
    const stops = await motRideStops(r.gtfs_ride_id, idx)
    if (stops) return stops
  }
  const local = await rideStopsLocal(r, idx).catch(() => null)
  return local ?? rideStops(r.gtfs_ride_id)
}

async function rideStopsLocal(r: RideCall, idx?: Index): Promise<RideStop[] | null> {
  const lineRef = r.gtfs_route__line_ref
  const patterns = await linePatterns(lineRef)
  if (!patterns) return null
  const at = +new Date(r.departure_time)
  const daySec = Math.round((at - israelDayStart(at)) / 1000)
  // After midnight, a ride may belong to the day before, where its times run past 24:00.
  const found = rideFromPatterns(patterns, {
    code: r.gtfs_stop__code,
    seq: r.stop_sequence,
    daySecs: daySec < (SERVICE_DAY_END_H - 24) * 3600 ? [daySec, daySec + 86_400] : [daySec],
  })
  if (!found) return null
  const stops = idx ?? (await getStops())
  const out: RideStop[] = []
  for (const s of found) {
    // A stop the day's list doesn't have (Stride leaves out stops it can't place) can't be boarded or left at:
    // the rest of the ride still can.
    const stop = stops.byCode.get(s.code)
    if (stop) out.push(rideStop(stop, s.seq, new Date(at + s.after * 1000).toISOString()))
  }
  // Not even the stop the ride was seen at: something doesn't add up, let Stride say.
  return out.some((s) => s.seq === r.stop_sequence) ? out : null
}

const rideStopRows = (gtfsRideId: number) =>
  stride<RideStopRow>('/gtfs_ride_stops/list', { gtfs_ride_ids: gtfsRideId, limit: 500 }, 6 * 3600)

function rideStopsOf(rows: RideStopRow[]): RideStop[] {
  return rows
    .map((r) => ({
      seq: r.stop_sequence,
      stop_id: r.gtfs_stop_id,
      code: r.gtfs_stop__code,
      name: r.gtfs_stop__name,
      city: r.gtfs_stop__city,
      lat: r.gtfs_stop__lat,
      lon: r.gtfs_stop__lon,
      arrival: r.arrival_time,
      departure: r.departure_time,
      dist: r.shape_dist_traveled,
    }))
    .toSorted((a, b) => a.seq - b.seq)
}

/** A stop by its code (the number on the sign); `not-found` when there is none. */
async function stopOrThrow(code: number) {
  const stop = await stopByCode(code)
  if (!stop) throw new EngineError('not-found', 'stop not found')
  return stop
}

/** Calls at a stop over today's service day (rides after midnight included), of some lines only when `filter` says so, from MOT. */
async function callsToday(stopCode: number, filter: CallFilter = {}) {
  const stop = await stopOrThrow(stopCode)
  const from = israelDayStart(Date.now())
  return motCallsAt([stop.id], from, from + SERVICE_DAY_END_H * 3600_000, filter)
}

/** A stop's lines in the next ~2h from the timetable (our MOT files), without live data: see mergeStopLines. */
export async function stopSchedule(code: number): Promise<StopLinesResponse> {
  const stop = await stopOrThrow(code)
  const now = Date.now()
  const sched = await motCallsAt([stop.id], now - 2 * MIN, now + 120 * MIN)
  const lines = new Map<number, StopLine>()
  for (const r of sched) {
    if (r.pickup_type === 1) continue // drop-off only
    const key = r.gtfs_ride__gtfs_route_id
    let line = lines.get(key)
    if (!line) {
      line = { ...routeInfo(r), scheduled: [], live: [], next: null, sample_ride_id: r.gtfs_ride_id }
      lines.set(key, line)
    }
    line.scheduled.push({ time: r.departure_time, gtfs_ride_id: r.gtfs_ride_id, seq: r.stop_sequence })
  }
  for (const l of lines.values()) l.scheduled.sort((a, b) => a.time.localeCompare(b.time))
  // Each line's next departure, soonest first: as the stop screen merges them.
  const named = await withDestinationCity([...lines.values()])
  return mergeStopLines({ stop, lines: named, live_available: false }, undefined, now)!
}

/**
 * Every line that picks up at a stop over today's service day, without times: the stop screen lists the ones with no
 * ride in the next two hours (not running now) under the ones that are. From our MOT files.
 */
export async function stopDayLines(code: number): Promise<Route[]> {
  const rows = await callsToday(code)
  const lines = new Map<number, Route>()
  for (const r of rows)
    if (r.pickup_type !== 1 && !lines.has(r.gtfs_route__line_ref)) lines.set(r.gtfs_route__line_ref, routeInfo(r))
  return (await withDestinationCity([...lines.values()])).toSorted(
    (a, b) => a.short_name.localeCompare(b.short_name, 'he', { numeric: true }) || a.headsign.localeCompare(b.headsign),
  )
}

/** Each stop's last live answer, kept over a failed poll: see stopLive. */
const lastLive = new Map<number, { at: number; answer: StopLinesResponse }>()
/** How long one stop's last live answer stands in for failed polls before the stop says live is unavailable. */
const LIVE_GRACE_MS = 60_000

/**
 * A stop's lines from its live arrivals alone (curlbus), one per line_ref: see mergeStopLines. When curlbus fails
 * (it answers 500 for some stops, or times out), the stop's last answer stands for a minute, so one failed poll
 * doesn't wipe the live times; after that it fails, and the screen says live is unavailable rather than "no bus".
 */
export async function stopLive(code: number): Promise<StopLinesResponse> {
  const stop = await stopOrThrow(code)
  if (isStation(code)) return stationLive(stop)
  let visits: CurlbusVisit[]
  try {
    visits = await curlbusStopOrFail(stop.code)
  } catch (e) {
    const last = lastLive.get(code)
    if (last && Date.now() - last.at < LIVE_GRACE_MS) return last.answer
    // curlbus refusing us (it did from every Worker region, Dec 21): estimate from Stride's bus positions.
    const estimate = await stopLiveStride(stop).catch(() => null)
    if (estimate) return estimate
    throw new EngineError('unavailable', `curlbus: ${(e as Error).message}`)
  }
  const lines = new Map<number, StopLine>()
  for (const v of visits) {
    const lr = Number(v.route_id ?? v.line_id)
    const at = v.eta ? parseCurlbusTime(v.eta) : NaN
    const eta = Number.isFinite(at) ? new Date(at).toISOString() : null
    const entry = { eta, vehicle_ref: v.vehicle_ref, lat: Number(v.location?.lat), lon: Number(v.location?.lon) }
    const known = lines.get(lr)
    if (known) {
      known.live.push(entry)
      continue
    }
    const dest = v.static_info?.route?.destination?.name?.HE ?? (await stopByCode(Number(v.destination_id)))?.name ?? ''
    lines.set(lr, {
      line_ref: lr,
      operator_ref: Number(v.operator_id),
      short_name: v.line_name,
      long_name: dest,
      headsign: dest,
      agency: '',
      route_type: 3,
      mode: modeOf(3, dest),
      scheduled: [],
      live: [entry],
      next: null,
      sample_ride_id: null,
    })
  }
  const named = await withDestinationCity([...lines.values()])
  const answer = mergeStopLines(undefined, { stop, lines: named, live_available: visits.length > 0 }, Date.now())!
  lastLive.set(code, { at: Date.now(), answer })
  return answer
}

/**
 * A stop's live arrivals estimated from Stride's SIRI bus positions (see strideEta.ts), for when curlbus can't
 * answer. Null when Stride has no buses at all near the stop (its feed down): then live is unavailable, not "no bus".
 */
async function stopLiveStride(stop: Stop): Promise<StopLinesResponse | null> {
  const now = Date.now()
  const [pings, routes, idx] = await Promise.all([pingsNear(stop, now), stopDayLines(stop.code), getStops()])
  if (!pings.length) return null
  const refs = new Set(routes.map((r) => r.line_ref))
  const patterns = new Map<number, LinePattern[]>()
  await Promise.all(
    [...new Set(pings.map((r) => r.siri_route__line_ref))].map(async (ref) => {
      if (ref != null && refs.has(ref)) patterns.set(ref, (await linePatterns(ref)) ?? [])
    }),
  )
  const arrivals = arrivalsAt(
    stop,
    pings,
    (ref) => patterns.get(ref),
    (c) => idx.byCode.get(c),
    now,
  )
  const lines = routes.flatMap((r): StopLine[] => {
    const live = arrivals
      .filter((a) => a.line_ref === r.line_ref)
      .map(({ eta, vehicle_ref, lat, lon }) => ({ eta, vehicle_ref, lat, lon }))
    return live.length ? [{ ...r, scheduled: [], live, next: null, sample_ride_id: null }] : []
  })
  const answer = mergeStopLines(undefined, { stop, lines, live_available: true, estimated: true }, now)!
  lastLive.set(stop.code, { at: now, answer })
  return answer
}

/** A train this late still shows at its station: how far back its timetable time may be. */
const MAX_TRAIN_LATE_MS = 60 * MIN

/**
 * A train station's lines from Israel Railways (rail.ts): each line's next train's platform, and live times for its
 * trains already on their way (their timetable time here plus their delay). A train that hasn't set off has no live
 * time, so it stays on the timetable; one behind it on the same line isn't shown as live ahead of it.
 */
async function stationLive(stop: Stop): Promise<StopLinesResponse> {
  const now = Date.now()
  const calls = (await motCallsAt([stop.id], now - MAX_TRAIN_LATE_MS, now + 120 * MIN, { routeType: '2' })).filter(
    (r) => r.pickup_type !== 1,
  )
  const trains = await stationTrains(stop.code, calls)
  const lines = new Map<number, StopLine>()
  const waiting = new Set<number>()
  for (const r of calls.toSorted((a, b) => a.departure_time.localeCompare(b.departure_time))) {
    const at = trains.get(r.gtfs_ride_id)
    const sched = r.departure_time
    const eta = new Date(+new Date(sched) + (at?.late ?? 0) * MIN).toISOString()
    if (+new Date(eta) < now - MIN) continue // left
    const ref = r.gtfs_route__line_ref
    let line = lines.get(ref)
    if (!line) {
      line = { ...routeInfo(r), scheduled: [], live: [], next: null, sample_ride_id: null }
      if (at?.platform != null) line.platform = at.platform
      lines.set(ref, line)
    }
    if (at?.late == null) waiting.add(ref)
    // Where it is comes from Stride (its vehicle_ref is the train's number); Israel Railways says only how late.
    else if (!waiting.has(ref)) line.live.push({ eta, sched, vehicle_ref: String(at.n), lat: 0, lon: 0 })
  }
  const named = await withDestinationCity([...lines.values()])
  return { stop, lines: named, live_available: true }
}

/** Start of the Israel service day containing `at` (epoch ms). */
function israelDayStart(at: number) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jerusalem',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  )
  return at - ((Number(p.hour) * 60 + Number(p.minute)) * 60 + Number(p.second)) * 1000
}

/** The service day runs on past midnight: night buses still belong to it until this hour. */
const SERVICE_DAY_END_H = 28

/**
 * Every departure of a line from one stop today (rides after midnight included), its other route variants to the same
 * last stop too (each has its own line_ref: sameSign), as the stop's row counts them. Live estimates are the stop's stopLive: the
 * table doesn't wait for curlbus.
 */
export async function lineTimetable(lineRef: number, stopCode: number): Promise<TimetableResponse> {
  // Only the lines of its number are read: a busy stop has dozens of others.
  const number = (await motLines())?.routes[String(lineRef)]?.[1]
  const rows = (await callsToday(stopCode, { shortName: number })).filter((r) => r.pickup_type !== 1)
  // Each route's fields are the same on all its rows, so they are read once a line.
  const routes = new Map(rows.map((r) => [r.gtfs_route__line_ref, r]))
  const own = routes.get(lineRef)
  if (!own) return { times: [] }
  const [line, ...others] = await withDestinationCity([own, ...routes.values()].map(routeInfo))
  const refs = new Set([lineRef, ...others.filter((o) => sameSign(o, line!)).map((o) => o.line_ref)])
  return {
    times: [...new Set(rows.filter((r) => refs.has(r.gtfs_route__line_ref)).map((r) => r.departure_time))].toSorted(),
  }
}

/**
 * The line's ride at a stop nearest to now: the next to leave (or one that left in the last 10 minutes), else
 * the day's last. For a line opened from a stop with no ride id (known from live arrivals only): the ride surely
 * calls there.
 */
async function rideAtStop(lineRef: number, stopCode: number): Promise<number | null> {
  const rows = (await callsToday(stopCode, { lineRef }).catch(() => [])).toSorted((a, b) =>
    a.departure_time.localeCompare(b.departure_time),
  )
  const soon = Date.now() - 10 * MIN
  return (rows.find((r) => +new Date(r.departure_time) >= soon) ?? rows.at(-1))?.gtfs_ride_id ?? null
}

/**
 * Latest position of each active vehicle of a line (SIRI samples of the last `windowMin` minutes), plus the line's
 * mean speed. Stride publishes SIRI with a delay of several minutes, so a short window can come back empty.
 */
export async function liveVehicles(lineRef: number, operatorRef: number, windowMin = 6) {
  if (isWeekendLine(lineRef)) return { vehicles: [], avgSpeed: null }
  // Whole minutes, so every route on the line (and the map's buses) asks the same query in the same minute.
  const now = Math.floor(Date.now() / MIN) * MIN
  const rows = await stride<VehicleRow>(
    '/siri_vehicle_locations/list',
    {
      siri_routes__line_ref: lineRef,
      siri_routes__operator_ref: operatorRef,
      recorded_at_time_from: iso(now - windowMin * MIN),
      recorded_at_time_to: iso(now + 6 * MIN),
      limit: 3000,
    },
    30,
  )
  const byRide = new Map<number, VehicleRow>()
  for (const r of rows) {
    const prev = byRide.get(r.siri_ride__id)
    if (!prev || r.recorded_at_time > prev.recorded_at_time) byRide.set(r.siri_ride__id, r)
  }
  const vehicles: Vehicle[] = [...byRide.values()].map((r) => ({
    ride_id: r.siri_ride__id,
    vehicle_ref: r.siri_ride__vehicle_ref,
    lat: r.lat,
    lon: r.lon,
    bearing: r.bearing,
    velocity: r.velocity,
    recorded_at: r.recorded_at_time,
    scheduled_start: r.siri_ride__scheduled_start_time,
  }))
  return { vehicles, avgSpeed: progressKmh(progress(rows)) }
}

/** Gaps longer than this between two pings of a bus are not counted: the feed lost it, it didn't stand still. */
const MAX_PING_GAP_SEC = 5 * 60
/** Less driving than this, summed over every bus, says too little about the line's speed. */
const MIN_PROGRESS_SEC = 3 * 60

/**
 * How far the buses actually got along their routes, and in how long: consecutive pings of each ride, distance along
 * the route over time. Red lights, stops and traffic count for what they cost over the minutes, so one bus reading
 * 0 km/h at a light doesn't make the line look jammed (the speedometer readings, `velocity`, are each one instant).
 * Pings before a ride's scheduled start (waiting at the terminal) are left out.
 */
export function progress(rows: VehicleRow[]): { meters: number; seconds: number } {
  const byRide = new Map<number, VehicleRow[]>()
  for (const r of rows) {
    if (r.distance_from_journey_start == null || r.recorded_at_time < r.siri_ride__scheduled_start_time) continue
    const list = byRide.get(r.siri_ride__id)
    if (list) list.push(r)
    else byRide.set(r.siri_ride__id, [r])
  }
  let meters = 0
  let seconds = 0
  for (const list of byRide.values()) {
    const pts = list.toSorted((a, b) => a.recorded_at_time.localeCompare(b.recorded_at_time))
    for (let k = 1; k < pts.length; k++) {
      const dt = (+new Date(pts[k]!.recorded_at_time) - +new Date(pts[k - 1]!.recorded_at_time)) / 1000
      const dd = pts[k]!.distance_from_journey_start! - pts[k - 1]!.distance_from_journey_start!
      // a jump back along the route is a GPS glitch, not driving backwards
      if (dt <= 0 || dt > MAX_PING_GAP_SEC || dd < 0) continue
      meters += dd
      seconds += dt
    }
  }
  return { meters, seconds }
}

/** Average speed (km/h) over the measured driving, or null with too little of it to judge. */
export const progressKmh = (p: { meters: number; seconds: number }) =>
  p.seconds >= MIN_PROGRESS_SEC ? (p.meters / p.seconds) * 3.6 : null

/** How far back the line view looks for vehicles: Stride's feed runs ~7 min behind, so 6 min showed none. */
const LINE_VIEW_WINDOW_MIN = 20

/** How many stops along each of a line's stop sequences are asked for live positions (the last stop always). */
const LIVE_SAMPLES = 3
/** At most this many stops per line, however many stop sequences it has: each is one curlbus call. */
const LIVE_MAX_STOPS = 6

/** The stops whose live arrivals show a line's buses: a third, two thirds and the end of each stop sequence. */
export function liveSampleStops(patterns: { c: number[] }[]): number[] {
  const codes = new Set<number>()
  for (const p of patterns)
    for (let k = LIVE_SAMPLES; k >= 1; k--) {
      const code = p.c[Math.ceil((k * p.c.length) / LIVE_SAMPLES) - 1]
      if (code != null) codes.add(code)
    }
  return [...codes].slice(0, LIVE_MAX_STOPS)
}

/**
 * A bus MOT hasn't heard from in this long has stopped reporting: parked with its ride left open, or off duty. MOT
 * keeps predicting its arrivals, but a live bus pings about every minute (#65).
 */
const LIVE_MAX_AGE_MS = 5 * MIN

/**
 * One bus per vehicle from these stops' arrivals: the line's own, with a position, the newest prediction of each.
 * A bus whose newest position is older than LIVE_MAX_AGE_MS is left out.
 */
export function vehiclesFromVisits(lineRef: number, visits: CurlbusVisit[], now = Date.now()): Vehicle[] {
  const byVehicle = new Map<string, Vehicle>()
  for (const v of visits) {
    if (Number(v.route_id ?? v.line_id) !== lineRef || !v.vehicle_ref || !v.location) continue
    const lat = Number(v.location.lat)
    const lon = Number(v.location.lon)
    if (!lat || !lon || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const at = v.timestamp ? parseCurlbusTime(v.timestamp) : NaN
    const recorded_at = Number.isFinite(at) ? new Date(at).toISOString() : new Date().toISOString()
    const prev = byVehicle.get(v.vehicle_ref)
    if (prev && prev.recorded_at >= recorded_at) continue
    const start = v.departed ? parseCurlbusTime(v.departed) : NaN
    byVehicle.set(v.vehicle_ref, {
      ride_id: 0,
      vehicle_ref: v.vehicle_ref,
      lat,
      lon,
      bearing: null,
      velocity: null,
      recorded_at,
      scheduled_start: Number.isFinite(start) ? new Date(start).toISOString() : '',
    })
  }
  return [...byVehicle.values()].filter((v) => now - +new Date(v.recorded_at) <= LIVE_MAX_AGE_MS)
}

/**
 * A line's buses where they are now, from MOT's live arrivals (curlbus): each stop's arrivals carry the position of
 * every bus heading there. With `stop` (your stop, the closest station), only that stop is asked: the buses on their
 * way to you, one call (Emerald, Dec 16); buses past it are not shown. Without one, a few stops along the line.
 * About a minute old, where Stride's run ~7 minutes behind.
 * Empty when our files don't know the line or curlbus has nothing (light rail and trains, often). Throws when
 * curlbus answered for none of the stops: an outage is not "no buses", and the map keeps the last positions
 * rather than falling back to Stride's minutes-old ones (the bus would jump back along its path).
 */
export async function lineVehiclesLive(lineRef: number, stop?: number): Promise<Vehicle[]> {
  const patterns = await linePatterns(lineRef)
  if (!patterns?.length) return []
  const codes = stop != null ? [stop] : liveSampleStops(patterns)
  const answers = await Promise.allSettled(codes.map((code) => curlbusStopOrFail(code)))
  const visits = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []))
  if (answers.length && !visits.length) throw new Error('curlbus unavailable')
  return vehiclesFromVisits(lineRef, visits.flat())
}

/** This far along the route a bus has left its first stop; less is GPS noise or shuffling at the terminal. */
const LEFT_M = 100
/** A first ping further along than this says too little about when the bus left. */
const LEFT_MAX_M = 1500
/** How fast a bus gets away from its first stop (15 km/h), to go back from its first ping on the road. */
const LEAVE_M_PER_MIN = 250

/**
 * When a ride's bus really left its first stop, from its pings (about one a minute, so good to a minute or so): the
 * first ping on the road, less the time to drive that far, but not before the last ping at the stop. Null while it
 * hasn't left, or when its first ping is already far along.
 */
export function departedAt(
  rows: Pick<VehicleRow, 'recorded_at_time' | 'distance_from_journey_start'>[],
): string | null {
  const pts = rows
    .flatMap((r) =>
      r.distance_from_journey_start == null
        ? []
        : [{ at: Date.parse(r.recorded_at_time), d: r.distance_from_journey_start }],
    )
    .toSorted((a, b) => a.at - b.at)
  const k = pts.findIndex((p) => p.d > LEFT_M)
  if (k < 0 || pts[k]!.d > LEFT_MAX_M) return null
  const left = pts[k]!.at - (pts[k]!.d / LEAVE_M_PER_MIN) * MIN
  return new Date(Math.max(left, pts[k - 1]?.at ?? -Infinity)).toISOString()
}

/** When the bus `vehicle`, planned to start at `start`, really left (Stride's GPS). */
export async function rideDeparted(q: {
  lineRef: number
  operatorRef: number
  vehicle: string
  start: string
}): Promise<string | null> {
  const start = Date.parse(q.start)
  if (!Number.isFinite(start)) return null
  const rows = await stride<VehicleRow>(
    '/siri_vehicle_locations/list',
    {
      siri_routes__line_ref: q.lineRef,
      siri_routes__operator_ref: q.operatorRef,
      siri_rides__scheduled_start_time_from: iso(start),
      siri_rides__scheduled_start_time_to: iso(start),
      recorded_at_time_from: iso(start - 15 * MIN),
      recorded_at_time_to: iso(start + 60 * MIN),
      limit: 1000,
    },
    30,
  )
  return departedAt(rows.filter((r) => r.siri_ride__vehicle_ref === q.vehicle))
}

/** A line's live vehicles, as the line view and the plan map show them. */
export const lineVehicles = async (lineRef: number, operatorRef: number) =>
  (await liveVehicles(lineRef, operatorRef, LINE_VIEW_WINDOW_MIN)).vehicles

export async function lineDetails(q: {
  gtfs_ride_id?: number
  gtfs_route_id?: number
  line_ref?: number
  operator_ref?: number
  mode?: Mode
  stop_code?: number
  /** A stop sequence of the line (lineDirections): the ride is one of its. */
  dir?: number
}): Promise<LineResponse> {
  // A ride id picks the ride (ours from MOT, or Stride's from an older link). Without one: opened from a stop, the
  // line's ride there nearest to now; else the line's ride running now (our files). A Stride route id (older links)
  // asks Stride only when our files don't know the line.
  const byDir = !q.gtfs_ride_id && q.dir != null && q.line_ref ? await motCurrentRide(q.line_ref, q.dir) : null
  const atStop =
    !q.gtfs_ride_id && !byDir && q.dir == null && q.line_ref && q.operator_ref && q.stop_code
      ? await rideAtStop(q.line_ref, q.stop_code)
      : null
  const now = !q.gtfs_ride_id && !atStop && !byDir && q.line_ref ? await motCurrentRide(q.line_ref) : null
  const routeId = q.gtfs_ride_id || byDir || atStop || now ? null : (q.gtfs_route_id ?? null)
  const rideId = q.gtfs_ride_id ?? byDir ?? atStop ?? now ?? (routeId ? await currentRide(routeId) : null)
  // The vehicles are a separate Operation: Stride can take half a minute for either, and the stops shouldn't
  // wait for the vehicles (or the other way round).
  const [stops, shape] = await Promise.all([rideId ? rideStops(rideId) : [], rideId ? rideShape(rideId) : null])
  return { stops, shape }
}

/**
 * A line's stops and path from our files alone (see the lineLocal Operation): the line's stop sequence through
 * `stopCode` (else its most common one) and the MOT shape that fits it. No Stride query, so no times.
 */
export async function lineSketch(lineRef: number, stopCode?: number, dir?: number): Promise<LineSketch> {
  const stops = await lineStopsLocal(lineRef, stopCode, dir)
  if (stops.length < 2) return { stops, shape: null }
  return { stops, shape: await shapeAlong(stops, lineRef, `line ${lineRef}`) }
}

/** A line's stops from our files (MOT's line-stops); through `stopCode` when given. Empty when they don't know it. */
export async function lineStopsLocal(lineRef: number, stopCode?: number, dir?: number): Promise<LineStop[]> {
  const patterns = await linePatterns(lineRef)
  if (!patterns?.length) return []
  const pattern =
    (dir != null && patterns[dir]) || (stopCode != null && patterns.find((p) => p.c.includes(stopCode))) || patterns[0]!
  const idx = await getStops()
  const stops: LineStop[] = []
  pattern.c.forEach((code, i) => {
    const stop = idx.byCode.get(code)
    if (stop) stops.push(lineStop(stop, seqAt(pattern, i)))
  })
  return stops
}

/**
 * A line's directions from our files: one per different last stop, in the order of the stop sequences. Most lines
 * run each way as a route of its own (its own line_ref): that route is added too (`lineRef`), so the line screen
 * can always turn the line around (#51).
 */
export async function lineDirections(lineRef: number): Promise<LineDirection[]> {
  const patterns = await linePatterns(lineRef)
  if (!patterns?.length) return []
  const idx = await getStops()
  const out: LineDirection[] = []
  const add = (ref: number | undefined, pats: typeof patterns) =>
    pats.forEach((p, dir) => {
      const last = p.c.at(-1)
      const stop = last == null ? null : idx.byCode.get(last)
      if (last != null && stop && p.c.length > 1 && !out.some((d) => d.last === last))
        out.push({ dir, last, headsign: stop.name, ...(ref == null ? {} : { lineRef: ref }) })
    })
  add(undefined, patterns)
  if (out.length < 2) {
    const back = await returnRoute(lineRef)
    const pats = back == null ? null : await linePatterns(back)
    if (back != null && pats?.length) add(back, pats.slice(0, 1))
  }
  return out
}

/** "…<->…-1#", "…-20": the route's direction (a digit) and alternative, as MOT writes them at the end of its long name. */
const routeDir = (long: string) => /-(\d)([#א-ת\d]?)$/.exec(long)

/**
 * The route the same line runs back on: same operator and number, the other direction, between the same two cities
 * the other way round; the main alternative (#) first.
 */
async function returnRoute(lineRef: number): Promise<number | undefined> {
  const lines = await motLines()
  const me = lines?.routes[String(lineRef)]
  if (!lines || !me) return undefined
  const [op, short, long] = me
  const dir = routeDir(long)?.[1]
  const [from, to] = routeCities(long)
  let best: { ref: number; score: number } | undefined
  for (const [id, [o, sh, l]] of Object.entries(lines.routes)) {
    if (o !== op || sh !== short || Number(id) === lineRef) continue
    const m = routeDir(l)
    if (dir && m?.[1] === dir) continue
    // A weekend line is two routes, one each way, whose ends can be stops of different towns.
    if (isWeekendLine(lineRef)) return Number(id)
    const [f, t] = routeCities(l)
    const score = (f === to && t === from ? 2 : 0) + (!m?.[2] || m[2] === '#' || m[2] === '0' ? 1 : 0)
    if (score >= 2 && (!best || score > best.score)) best = { ref: Number(id), score }
  }
  return best?.ref
}

/**
 * A line's ride closest to now, from our files: running now, else the next to start, else today's last. `dir`:
 * only those of that stop sequence.
 */
async function motCurrentRide(lineRef: number, dir?: number): Promise<number | null> {
  const now = Date.now()
  const day = israelDate(new Date(now))
  const all = [
    ...(await motLineRides(lineRef, israelDate(new Date(israelDayStart(now) - 3600_000)))),
    ...(await motLineRides(lineRef, day)),
  ]
  const rides = all.filter((r) => dir == null || motRidePattern(r.id) === dir)
  const running = rides.filter((r) => r.start <= now && r.end >= now)
  return (running.at(-1) ?? rides.find((r) => r.start > now) ?? rides.at(-1))?.id ?? null
}

/** Origin and destination cities of a GTFS long name: "stop-city<->stop-city-1#". */
export function routeCities(longName = '') {
  return String(longName)
    .split('<->')
    .map(
      (p) =>
        p
          .replace(/-\d+[#א-ת]?$/, '')
          .split('-')
          .at(-1)
          ?.trim() ?? '',
    )
    .filter(Boolean)
}

/**
 * Lines matching a search, from our MOT files (every line with rides in the coming two weeks): by number ("172",
 * "קו 172", "line 172"), or light rail by name ("רכבת קלה", "אדום", "רק״ל"). A short number like "1" matches 100+
 * lines nationwide, so the ones nearest `near` (the map centre) come first: a line counts as near if either end
 * city is.
 */
/** How many of the lines found (nearest towns first) are put in order by their nearest stop. */
const NEAREST_BY_STOP = 12

export async function searchLines(q: string, near?: { lat: number; lon: number }): Promise<Route[]> {
  const filter = lineQuery(q)
  if (!filter) return []
  const lines = await motLines()
  if (!lines) return []
  let routes: Route[] = Object.entries(lines.routes).flatMap(([id, [op, short, long, type]]) => {
    const agency = lines.agencies[String(op)] ?? ''
    const route: Route = {
      line_ref: Number(id),
      operator_ref: op,
      short_name: lineShortName(short, type, agency),
      long_name: long,
      headsign: headsign(long),
      agency,
      route_type: type,
      mode: modeOf(type, long),
    }
    return lineMatches(filter, route) ? [route] : []
  })
  if (near) {
    const where = await cityCentroids()
    const dist = (r: Route) =>
      Math.min(
        Infinity,
        ...routeCities(r.long_name).map((c) => {
          const p = where.get(c)
          return p ? haversine(near.lat, near.lon, p.lat, p.lon) : Infinity
        }),
      )
    const d = new Map(routes.map((r) => [r, dist(r)]))
    routes = routes.toSorted((a, b) => d.get(a)! - d.get(b)!)
    // The nearest few by city, then by how close their nearest stop is (#51): of a line's two directions and the
    // same number in the next town, the one that stops by you comes first.
    const idx = await getStops()
    const head = routes.slice(0, NEAREST_BY_STOP)
    const byStop = new Map(
      await Promise.all(
        head.map(async (r) => {
          let best = Infinity
          for (const p of (await linePatterns(r.line_ref).catch(() => null)) ?? [])
            for (const code of p.c) {
              const st = idx.byCode.get(code)
              if (st) best = Math.min(best, haversine(near.lat, near.lon, st.lat, st.lon))
            }
          return [r, best] as const
        }),
      ),
    )
    routes = [...head.toSorted((a, b) => byStop.get(a)! - byStop.get(b)!), ...routes.slice(NEAREST_BY_STOP)]
  }
  return routes.slice(0, 40)
}

/** The GTFS ride of a route that is closest to "now" (running now, or next to start). */
async function currentRide(gtfsRouteId: number) {
  const now = Date.now()
  const rides = await stride<RideRow>(
    '/gtfs_rides/list',
    {
      gtfs_route_id: gtfsRouteId,
      start_time_from: iso(now - 3 * 3600_000),
      start_time_to: iso(now + 6 * 3600_000),
      limit: 100,
    },
    600,
  )
  const running = rides.filter((r) => +new Date(r.start_time) <= now && +new Date(r.end_time) >= now)
  const pick = running.at(-1) ?? rides.find((r) => +new Date(r.start_time) > now) ?? rides.at(-1)
  if (pick) return pick.id
  // Nothing around now (a route of an earlier service date, or one that runs only later
  // today): any of its rides gives the path.
  const window = { start_time_from: iso(now - 30 * 3600_000), start_time_to: iso(now + 30 * 3600_000) }
  const other = await stride<RideRow>('/gtfs_rides/list', { gtfs_route_id: gtfsRouteId, ...window, limit: 1 }, 3600)
  return other[0]?.id ?? null
}

// ---- Path for a ride. The Ministry of Transport's own shape (GTFS shapes.txt) is the source of truth.
// When MOT has no shape for the route (all trains, a few buses), the path is straight stop-to-stop lines:
// plainly schematic, rather than a road path invented by a router.
const shapeCache = new Map<number, Promise<Shape>>()

/** A stop further than this from every MOT shape of its route means the shape doesn't belong to this ride. */
const SHAPE_FIT_M = 250
/** How far from its shape_dist_traveled a stop may snap, so loops and out-and-back roads snap to the right pass. */
const SHAPE_WINDOW_M = 400

/** A stop as a shape is fitted to it: its distance along the route only when Stride gave one. */
type ShapeStop = Pick<RideStop, 'lat' | 'lon'> & { dist?: number | null }

/** Meters between two points; flat-earth is plenty at stop-to-shape distances. */
const flatM = (a: LngLat, b: LngLat) =>
  Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110_574)

/**
 * Snaps each stop to a vertex of `coords`, in order. With the stops' shape_dist_traveled the search stays near
 * that distance along the shape; without it, it takes the nearest vertex at or after the previous stop's.
 * Returns null when a stop is more than SHAPE_FIT_M from the shape.
 */
export function fitShape(coords: LngLat[], stops: ShapeStop[]) {
  if (coords.length < 2 || !stops.length) return null
  const cum = [0]
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1]! + flatM(coords[i - 1]!, coords[i]!))
  const total = cum.at(-1)!
  const lastDist = stops.at(-1)!.dist
  const scale = lastDist ? total / lastDist : null
  const stopIdx: number[] = []
  let worst = 0
  let from = 0
  for (const s of stops) {
    const p: LngLat = [s.lon, s.lat]
    const target = scale != null && s.dist != null ? s.dist * scale : null
    let best = -1
    let bestD = Infinity
    for (let m = from; m < coords.length; m++) {
      if (target != null && cum[m]! < target - SHAPE_WINDOW_M) continue
      if (target != null && cum[m]! > target + SHAPE_WINDOW_M) break
      const d = flatM(coords[m]!, p)
      if (d < bestD) {
        bestD = d
        best = m
      }
    }
    if (best < 0) return null
    worst = Math.max(worst, bestD)
    if (worst > SHAPE_FIT_M) return null
    stopIdx.push(best)
    from = best
  }
  return { shape: { coords, stopIdx }, worst }
}

/** Returns [[lon,lat], ...] along the ride's path, plus each stop's index into that line. */
export function rideShape(gtfsRideId: number): Promise<Shape> {
  const hit = shapeCache.get(gtfsRideId)
  if (hit) return hit
  const p = (async (): Promise<Shape> => {
    if (isMotRide(gtfsRideId))
      return shapeAlong(await rideStops(gtfsRideId), motRideLine(gtfsRideId), `ride ${gtfsRideId}`)
    const rows = await rideStopRows(gtfsRideId)
    return shapeAlong(rideStopsOf(rows), rows[0]?.gtfs_route__line_ref, `ride ${gtfsRideId}`)
  })()
  shapeCache.set(gtfsRideId, p)
  // A failure (a line-stops file or Stride that didn't answer) is asked again next time, not kept.
  p.catch(() => {
    if (shapeCache.get(gtfsRideId) === p) shapeCache.delete(gtfsRideId)
  })
  if (shapeCache.size > 3000) shapeCache.delete(shapeCache.keys().next().value!)
  return p
}

/**
 * A ride's stops and path from one of its calls (a planned leg's boarding): from our files when they know the
 * line (see rideStopsFrom), with no Stride query for the stops; the path is the line's MOT shape that fits them.
 */
export async function rideFrom(call: RideCall): Promise<{ stops: RideStop[]; shape: Shape }> {
  const stops = await rideStopsFrom(call)
  return { stops, shape: await shapeAlong(stops, call.gtfs_route__line_ref, `ride ${call.gtfs_ride_id}`) }
}

/** The line's MOT shape that fits the ride's stops, else straight from stop to stop. */
async function shapeAlong(stops: ShapeStop[], routeId: number | undefined, what: string): Promise<Shape> {
  const straight = stops.map((s): LngLat => [s.lon, s.lat])
  const asIs = { coords: straight, stopIdx: straight.map((_, i) => i) }
  if (stops.length < 2) return asIs
  if (routeId != null) {
    const candidates = await routeShapes(routeId)
    const fits = candidates.map((c) => fitShape(c, stops)).filter((f) => f != null)
    const best = fits.toSorted((a, b) => a.worst - b.worst)[0]
    if (best) return best.shape
    if (candidates.length) console.warn(`[shapes] no MOT shape fits route ${routeId} (${what}); drawing stop-to-stop`)
  }
  return asIs
}
