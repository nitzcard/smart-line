// The user's own route: they name the lines, in riding order (any number up to MAX_VIA), and we find the
// earliest trip on exactly those lines. Also: which lines make sense as the next one (lineOptions), so the
// route builder can suggest only lines that actually connect, instead of a free-text guess.
//
// Both work the same way, one leg at a time over a "frontier" of stops you can be at, and from when:
//   frontier₀ = stops near the origin (ready after walking there)
//   leg i     = the first catchable ride of line i at a frontier stop → every later stop on that ride
//   transfer  = from each of those stops, nearby stops within 350 m (ready after the walk + 90 s)
//   last leg  = keep the stops near the destination, add the walk, take the earliest arrival.
import type { LatLon, LineOption, LineOptions, RideStop, ViaError } from '../../shared/types.ts'
import { parseViaLine, type ViaLine } from '../../shared/via.ts'
import { haversine, walkSec } from '../../shared/geo.ts'
import { gtfsShortName } from '../../shared/lineQuery.ts'
import {
  BUS_RADIUS,
  fromRow,
  fromSeq,
  isRail,
  makeLeg,
  MIN,
  normLine,
  RAIL_RADIUS,
  t,
  TRANSFER_BUFFER_SEC,
  TRANSFER_RADIUS,
  type Draft,
} from './legs.ts'
import { motCallsAt } from './mot.ts'
import { nearbyStops, type Index } from './stops.ts'
import type { RideStopRow } from './stride.ts'
import { rideStopsFrom, routeInfo } from './transit.ts'

/** How long after you can be at a stop we still look for the line's next ride there. */
const LEG_WINDOW = 90 * MIN
/** Per leg, at most this many routes (a line number = several routes: directions, operators) are followed. */
const MAX_ROUTES_PER_LEG = 8
/** How many next-line suggestions to return (plus the other directions of the lines among them). */
const MAX_OPTIONS = 80

interface Path {
  legs: Draft['legs']
  walks: number[]
  walkMeters: number[]
  leave: number
}

/** A stop you can be at, from `at` (epoch ms), and how you got there. */
interface Reach {
  stopId: number
  lat: number
  lon: number
  at: number
  path: Path
  /** Origin stops between 700 m and 1.2 km: only worth it for a train or light-rail station. */
  railOnly?: boolean
}

type Frontier = Map<number, Reach>

/** The timetable filters by GTFS short name exactly ("5", "5א", "1" for R1); anything else is matched locally. */
const strideName = (line: ViaLine | null) => {
  const name = line && gtfsShortName(line.name)
  return name && /^\d+[א-ת]?$/.test(name) ? name : undefined
}
/**
 * A picked direction (line_ref) is the line itself (it also tells light rail 1 from bus 1, and keeps links
 * from before light rail was named "R1" working); without one, the name as riders see it.
 */
const isLine = (line: ViaLine | null) => (r: RideStopRow) =>
  !line || (line.lineRef ? r.gtfs_route__line_ref === line.lineRef : normLine(routeInfo(r).short_name) === line.name)

async function origin(from: LatLon, t0: number, idx?: Index): Promise<Frontier> {
  const near = await nearbyStops(from.lat, from.lon, RAIL_RADIUS, 400, idx)
  const f: Frontier = new Map()
  for (const s of near) {
    const walk = walkSec(s.dist)
    f.set(s.id, {
      stopId: s.id,
      lat: s.lat,
      lon: s.lon,
      at: t0 + walk * 1000,
      path: { legs: [], walks: [walk], walkMeters: [s.dist], leave: t0 },
      railOnly: s.dist > BUS_RADIUS,
    })
  }
  return f
}

/** Ride-stops at the frontier stops, of `line` (any line when null), that you can still catch. */
async function boardings(
  f: Frontier,
  line: ViaLine | null,
  idx: Index | undefined,
  window = LEG_WINDOW,
): Promise<RideStopRow[]> {
  const ids = [...f.keys()]
  if (!ids.length) return []
  const from = Math.min(...[...f.values()].map((r) => r.at))
  const rows = await motCallsAt(ids, from, from + window, { shortName: strideName(line) }, idx)
  return rows.filter((r) => {
    const reach = f.get(r.gtfs_stop_id)
    return (
      !!reach &&
      r.pickup_type !== 1 &&
      t(r.departure_time) >= reach.at &&
      (!reach.railOnly || isRail(r)) &&
      isLine(line)(r)
    )
  })
}

/**
 * The rides to follow: per route, the first ride you can catch, boarding at its earliest catchable stop
 * (rides of one route don't overtake each other, so the first catchable one arrives first everywhere).
 */
function firstRides(rows: RideStopRow[]): RideStopRow[] {
  const boardOf = new Map<number, RideStopRow>() // ride -> earliest catchable stop on it
  for (const r of rows) {
    const prev = boardOf.get(r.gtfs_ride_id)
    if (!prev || r.stop_sequence < prev.stop_sequence) boardOf.set(r.gtfs_ride_id, r)
  }
  const byRoute = new Map<number, RideStopRow>()
  for (const r of boardOf.values()) {
    const prev = byRoute.get(r.gtfs_ride__gtfs_route_id)
    // Today's rides have no start time yet: then compare when they leave the boarding stop.
    const start = (x: RideStopRow) => t(x.gtfs_ride__start_time ?? x.departure_time)
    if (!prev || start(r) < start(prev)) byRoute.set(r.gtfs_ride__gtfs_route_id, r)
  }
  return [...byRoute.values()]
    .toSorted((a, b) => t(a.departure_time) - t(b.departure_time))
    .slice(0, MAX_ROUTES_PER_LEG)
}

interface Arrival {
  stop: RideStop
  at: number
  path: Path
  rail: boolean
}

/** Ride one leg of `line` from the frontier: the earliest arrival at every stop it can take you to. */
async function rideLeg(f: Frontier, line: ViaLine, idx?: Index): Promise<Map<number, Arrival> | null> {
  return ride(f, firstRides(await boardings(f, line, idx)), idx)
}

/** Board `rides` (each at its boarding stop in the frontier): the earliest arrival at every stop after it. */
async function ride(f: Frontier, rides: RideStopRow[], idx?: Index): Promise<Map<number, Arrival> | null> {
  if (!rides.length) return null
  const seqs = await Promise.all(rides.map((r) => rideStopsFrom(r, idx).catch((): RideStop[] => [])))
  const out = new Map<number, Arrival>()
  rides.forEach((board, i) => {
    const reach = f.get(board.gtfs_stop_id)!
    for (const s of seqs[i] ?? []) {
      if (s.seq <= board.stop_sequence) continue
      const at = t(s.arrival)
      const prev = out.get(s.stop_id)
      if (prev && prev.at <= at) continue
      const leg = makeLeg(board, fromRow(board, board.departure_time), fromSeq(s, s.arrival))
      const first = !reach.path.legs.length
      out.set(s.stop_id, {
        stop: s,
        at,
        rail: isRail(board),
        path: {
          ...reach.path,
          legs: [...reach.path.legs, leg],
          // The trip starts when you leave home for the first bus, not at the requested time.
          leave: first ? t(board.departure_time) - reach.path.walks[0]! * 1000 : reach.path.leave,
        },
      })
    }
  })
  return out
}

/** Walk from where the leg left you to the stops nearby, ready to board the next line. */
async function transfer(
  arrivals: Map<number, Arrival>,
  idx?: Index,
  radius = TRANSFER_RADIUS,
  perStop = 12,
): Promise<Frontier> {
  const f: Frontier = new Map()
  for (const a of arrivals.values()) {
    for (const q of await nearbyStops(a.stop.lat, a.stop.lon, radius, perStop, idx)) {
      const walk = walkSec(q.dist)
      const at = a.at + (walk + TRANSFER_BUFFER_SEC) * 1000
      const prev = f.get(q.id)
      if (prev && prev.at <= at) continue
      f.set(q.id, {
        stopId: q.id,
        lat: q.lat,
        lon: q.lon,
        at,
        path: { ...a.path, walks: [...a.path.walks, walk], walkMeters: [...a.path.walkMeters, q.dist] },
      })
    }
  }
  return f
}

/** Ride `lines` in order from the frontier. Returns the arrivals after the last one, or why it failed. */
async function chain(f: Frontier, lines: string[], idx?: Index): Promise<Map<number, Arrival> | ViaError> {
  let frontier = f
  let arrivals: Map<number, Arrival> | null = null
  for (const [i, line] of lines.entries()) {
    arrivals = await rideLeg(frontier, parseViaLine(line), idx)
    if (!arrivals?.size) return i === 0 ? 'via-not-near-origin' : 'via-no-route'
    if (i < lines.length - 1) frontier = await transfer(arrivals, idx)
  }
  return arrivals!
}

/** The best trip on exactly these lines, in this order, or why there is none. */
export async function viaDrafts(q: {
  from: LatLon
  to: LatLon
  t0: Date
  idx?: Index
  via: string[]
}): Promise<Draft[] | ViaError> {
  const arrivals = await chain(await origin(q.from, +q.t0, q.idx), q.via, q.idx)
  if (typeof arrivals === 'string') return arrivals
  // The last line named doesn't get there (someone already on a bus names only that one, #41): one more line,
  // the first that does, finishes the trip from where it leaves you.
  const best = bestAt(arrivals, q.to) ?? bestAt((await finish(arrivals, q.to, q.idx)) ?? new Map(), q.to)
  return best ? [best] : 'via-not-near-destination'
}

/** The earliest trip among the arrivals that ends near `to` (with the walk there), if any does. */
function bestAt(arrivals: Map<number, Arrival>, to: LatLon): Draft | null {
  let best: Draft | null = null
  for (const a of arrivals.values()) {
    const dm = Math.round(haversine(a.stop.lat, a.stop.lon, to.lat, to.lon))
    if (dm > (a.rail ? RAIL_RADIUS : BUS_RADIUS)) continue
    const walk = walkSec(dm)
    const arrive = a.at + walk * 1000
    if (best && best.arrive <= arrive) continue
    best = { ...a.path, walks: [...a.path.walks, walk], walkMeters: [...a.path.walkMeters, dm], arrive }
  }
  return best
}

/** The rides that, by a later stop, call near `to`: ride id → that stop's highest sequence. */
async function reachingRides(to: LatLon, from: number, idx?: Index): Promise<Map<number, number>> {
  const near = await nearbyStops(to.lat, to.lon, RAIL_RADIUS, 400, idx)
  const dist = new Map(near.map((s) => [s.id, s.dist]))
  const rows = await motCallsAt(
    near.map((s) => s.id),
    from,
    from + 200 * MIN,
    {},
    idx,
  )
  const out = new Map<number, number>()
  for (const r of rows) {
    const d = dist.get(r.gtfs_stop_id) ?? Infinity
    if (r.drop_off_type === 1 || d > (isRail(r) ? RAIL_RADIUS : BUS_RADIUS)) continue
    out.set(r.gtfs_ride_id, Math.max(out.get(r.gtfs_ride_id) ?? 0, r.stop_sequence))
  }
  return out
}

/** One more leg, on any line that reaches `to`, from where the arrivals leave you. */
async function finish(arrivals: Map<number, Arrival>, to: LatLon, idx?: Index) {
  const frontier = await transfer(arrivals, idx)
  if (!frontier.size) return null
  const from = Math.min(...[...frontier.values()].map((r) => r.at))
  const [rows, reaches] = await Promise.all([boardings(frontier, null, idx), reachingRides(to, from, idx)])
  return ride(frontier, firstRides(rows.filter((r) => (reaches.get(r.gtfs_ride_id) ?? -1) > r.stop_sequence)), idx)
}

/**
 * Which lines can come next after `via` (or first, when `via` is empty): the lines you can board from where
 * those lines leave you, earliest first, with the ones that reach the destination on their own marked.
 */
export async function lineOptions(q: {
  from: LatLon
  to: LatLon
  t0: Date
  idx?: Index
  via: string[]
}): Promise<LineOptions> {
  const start = await origin(q.from, +q.t0, q.idx)
  let frontier = start
  if (q.via.length) {
    const arrivals = await chain(start, q.via, q.idx)
    if (typeof arrivals === 'string') return { options: [], errorCode: arrivals }
    // Suggestions only need the stops right where you get off (same stop, or across the street).
    frontier = await transfer(arrivals, q.idx, 150, 4)
  }
  const rows = await boardings(frontier, null, q.idx, 60 * MIN)
  const last = q.via.length ? parseViaLine(q.via.at(-1)!).name : undefined
  // Rides that also stop near the destination, later on: those lines finish the trip.
  const from = Math.min(...[...frontier.values()].map((r) => r.at))
  const reachesAfter = await reachingRides(q.to, from, q.idx)

  const byLine = new Map<string, LineOption & { at: number }>()
  for (const r of rows) {
    const route = routeInfo(r)
    const name = normLine(route.short_name)
    if (name === last) continue
    const reaches = (reachesAfter.get(r.gtfs_ride_id) ?? -1) > r.stop_sequence
    // One entry per line and direction (light rail 1 and bus 1 are different lines).
    const key = `${route.mode}:${name}:${route.line_ref}`
    const at = t(r.departure_time)
    const prev = byLine.get(key)
    // Prefer a ride that reaches the destination, then the earliest.
    if (prev && ((prev.reaches && !reaches) || (prev.reaches === reaches && prev.at <= at))) continue
    byLine.set(key, {
      name: route.short_name,
      mode: route.mode,
      line_ref: route.line_ref,
      operator_ref: route.operator_ref,
      headsign: route.headsign,
      agency: route.agency,
      depart: r.departure_time,
      stop: r.gtfs_stop__name,
      reaches,
      at,
    })
  }
  const sorted = [...byLine.values()].toSorted((a, b) => Number(b.reaches) - Number(a.reaches) || a.at - b.at)
  // Cap the list, but a line that makes it keeps all its directions (light rail to Bat Yam can leave
  // later than the 80th option while the same line to Petah Tikva is in). Rail lines always stay: their station
  // can be a 15-minute walk away, so in a busy centre 80 buses leave sooner, and the picker could never find
  // the light rail by name (the picker filters this list).
  const kept = new Set(sorted.slice(0, MAX_OPTIONS).map((o) => `${o.mode}:${normLine(o.name)}`))
  const options = sorted
    .filter(
      (o, i) =>
        i < MAX_OPTIONS || kept.has(`${o.mode}:${normLine(o.name)}`) || o.mode === 'lrt' || o.mode === 'train',
    )
    .map(({ at: _at, ...o }) => o)
  return { options }
}
