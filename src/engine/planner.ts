// Itinerary search: direct rides and up to three transfers (bus+bus, train+bus, LRT+bus ...),
// built only from MOT's timetable in our own files (mot.ts): no Stride query, no third-party trip planner.
import type { Itinerary, LatLon, LineOptions, Plan, RideStop } from '../../shared/types.ts'
import { EngineError, MAX_VIA } from '../../shared/engine.ts'
import { haversine, walkSec } from '../../shared/geo.ts'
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
import { lineOptions, viaDrafts } from './myroute.ts'
import { WALK_INSTEAD_MAX_MIN } from '../../shared/ranking.ts'
import { motCallsAt, motLines, motRidePattern } from './mot.ts'
import { getStops, israelDate, nearbyStops, sameClockShift, type Index } from './stops.ts'
import type { RideStopRow } from './stride.ts'
import { rideStopsFrom } from './transit.ts'
import { withStreets } from './streets.ts'

/**
 * Candidate lines on each side of a transfer. Their stops come from our files, so this costs no query. Scaled with
 * MAX_STOPS_EACH_END: at 40, the 80-stop search crowded out transfers (Petah Tikva → Herzliya lost 2 of 6 routes).
 */
const MAX_ROUTES_EACH_SIDE = 80
/** Bus stops searched at each end, nearest first (within BUS_RADIUS). */
const MAX_STOPS_EACH_END = 80
/**
 * A single bus whose nearest stop to the destination is this far (past BUS_RADIUS) is still offered, with the
 * longer walk: one ride and ~14 minutes on foot often beats two rides and a change (#52).
 */
const DIRECT_WALK_RADIUS = 1000
const MAX_RIDES = 4

const HOUR = 60 * MIN
const WEEK = 7 * 24 * HOUR

/**
 * Which timetable to plan against: MOT's, in our files, covers about two weeks from yesterday (mot.ts), so a day in
 * it is planned on its own timetable. A later day is planned on the same weekday a week or more back, at the same
 * local clock time, and shifted forward (`date`: the service day used then). Rides after midnight belong to the
 * previous service day, hence the 3h offset. The stops are today's.
 */
async function timetableFor(t0: number): Promise<{ idx: Index | null; shift: number; date?: string }> {
  const [idx, lines] = await Promise.all([getStops().catch(() => null), motLines()])
  if (!lines) return { idx, shift: 0 }
  const last = israelDate(new Date(Date.parse(`${lines.from}T12:00:00Z`) + (lines.days - 1) * 24 * HOUR))
  const dayOf = (back: number) => israelDate(new Date(t0 - sameClockShift(t0, back) - 3 * HOUR))
  let k = 0
  while (k < 200 && dayOf(k * WEEK) > last) k++
  return k ? { idx, shift: sameClockShift(t0, k * WEEK), date: dayOf(k * WEEK) } : { idx, shift: 0 }
}

const shiftIso = (s: string, by: number) => new Date(t(s) + by).toISOString()

/** Move every time in an itinerary planned on another day's timetable to the requested day. */
function shiftItinerary(it: Itinerary, by: number): Itinerary {
  if (!by) return it
  return {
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
  }
}

/** Both ends must be real points (a broken /plan link gives NaN). */
function checkEnds(from: LatLon, to: LatLon) {
  if (![from.lat, from.lon, to.lat, to.lon].every(Number.isFinite))
    throw new EngineError('bad-input', 'bad "from" or "to"')
}

/** When the trip leaves: `time`, else now. An unreadable time must not silently become "now". */
function departure(time: string | undefined) {
  const t0 = time ? new Date(time) : new Date()
  if (Number.isNaN(+t0)) throw new EngineError('bad-input', 'bad "time"')
  return t0
}

/**
 * `via`: the user's own route, as line names in riding order (1 to MAX_VIA lines). Then the best trip on exactly
 * those lines is returned (see myroute.ts) instead of the suggestions.
 * `direct`: only the rides with no transfer, which need no line's whole stop list; the plan screen asks for these
 * first and shows them while the transfers are worked out.
 */
export async function plan({
  from,
  to,
  time,
  via,
  direct,
}: {
  from: LatLon
  to: LatLon
  time?: string
  via?: string[]
  direct?: boolean
}): Promise<Plan> {
  checkEnds(from, to)
  if (via && (via.length < 1 || via.length > MAX_VIA || via.some((v) => !normLine(v))))
    throw new EngineError('bad-input', `bad "via": 1 to ${MAX_VIA} line names`)
  const t0 = departure(time)
  const { idx, shift, date } = await timetableFor(+t0)
  const at = new Date(+t0 - shift)
  const res = via
    ? await planVia(from, to, at, idx ?? undefined, via.map(normLine))
    : await planOn({ from, to, t0: at, idx: idx ?? undefined, direct })
  const shifted: Plan = {
    ...res,
    t0: t0.toISOString(),
    itineraries: res.itineraries.map((it) => shiftItinerary(it, shift)),
    ...(shift && date ? { timetableDate: date } : {}),
  }
  return withStreets(shifted, from, to)
}

/** Lines that can come after `via` in the user's own route (the first line when `via` is empty). */
export async function nextLines({
  from,
  to,
  time,
  via,
}: {
  from: LatLon
  to: LatLon
  time?: string
  via: string[]
}): Promise<LineOptions> {
  checkEnds(from, to)
  if (via.length >= MAX_VIA || via.some((v) => !normLine(v)))
    throw new EngineError('bad-input', `bad "via": up to ${MAX_VIA - 1} line names`)
  const t0 = departure(time)
  const { idx, shift } = await timetableFor(+t0)
  const res = await lineOptions({ from, to, t0: new Date(+t0 - shift), idx: idx ?? undefined, via: via.map(normLine) })
  return { ...res, options: res.options.map((o) => ({ ...o, depart: shiftIso(o.depart, shift) })) }
}

async function planVia(from: LatLon, to: LatLon, t0: Date, idx: Index | undefined, via: string[]): Promise<Plan> {
  const res = await viaDrafts({ from, to, t0, idx, via })
  if (typeof res === 'string') return { t0: t0.toISOString(), itineraries: [], errorCode: res }
  return finish(t0, res, via)
}

async function planOn({
  from,
  to,
  t0,
  idx,
  direct,
}: {
  from: LatLon
  to: LatLon
  t0: Date
  idx?: Index
  direct?: boolean
}): Promise<Plan> {
  // Bus stops: nearest 25 within 700m. Rail / light-rail: any station within 1.2km (queried by route type,
  // because in dense areas the nearest ~40 stops are all bus stops and stations would never be reached).
  const [oAll, dAll] = await Promise.all([
    nearbyStops(from.lat, from.lon, RAIL_RADIUS, 400, idx),
    nearbyStops(to.lat, to.lon, RAIL_RADIUS, 400, idx),
  ])
  if (!oAll.length || !dAll.length)
    return {
      t0: t0.toISOString(),
      itineraries: [],
      errorCode: !oAll.length ? 'no-origin-stops' : 'no-destination-stops',
    }
  // In a dense centre the nearest 25 stops lie within ~300m: lines stopping farther in the walking radius were missed
  // (#29). 80 reaches the whole radius there and costs no more time.
  const oStops = oAll.filter((s) => s.dist <= BUS_RADIUS).slice(0, MAX_STOPS_EACH_END)
  const dStops = dAll.filter((s) => s.dist <= BUS_RADIUS).slice(0, MAX_STOPS_EACH_END)

  const oDistMap = new Map(oAll.map((s) => [s.id, s.dist]))
  const dDistMap = new Map(dAll.map((s) => [s.id, s.dist]))
  // Every ride-stop we get back is at one of these stops, so the distance is always known.
  const oDist = (id: number) => oDistMap.get(id) ?? Infinity
  const dDist = (id: number) => dDistMap.get(id) ?? Infinity
  const calls = (near: { id: number }[], since: number, until: number, routeType?: string) =>
    motCallsAt(
      near.map((s) => s.id),
      since,
      until,
      { routeType },
      idx,
    )

  const dep0 = +t0
  const dep1 = +t0 + 75 * MIN
  const arr1 = +t0 + 200 * MIN
  const [oBus, dBus, oLrt, dLrt, oTrain, dTrain] = await Promise.all([
    calls(oStops, dep0, dep1),
    calls(dStops, dep0, arr1),
    // the rail queries cover every stop within 1.2km
    calls(oAll, dep0, dep1, '0'),
    calls(dAll, dep0, arr1, '0'),
    calls(oAll, dep0, dep1, '2'),
    calls(dAll, dep0, arr1, '2'),
  ])
  const deps = [oBus, oLrt, oTrain].flat().filter((r) => oDist(r.gtfs_stop_id) <= BUS_RADIUS || isRail(r))
  const arrs = [dBus, dLrt, dTrain].flat().filter((r) => dDist(r.gtfs_stop_id) <= BUS_RADIUS || isRail(r))

  // Earliest catchable departure per ride at the origin side.
  const depsByRide = new Map<number, RideStopRow>()
  for (const r of deps) {
    if (r.pickup_type === 1 || t(r.departure_time) < +t0 + walkSec(oDist(r.gtfs_stop_id)) * 1000) continue
    const prev = depsByRide.get(r.gtfs_ride_id)
    // if the ride passes several nearby stops, prefer the one closest to the user
    if (!prev || oDist(r.gtfs_stop_id) < oDist(prev.gtfs_stop_id)) depsByRide.set(r.gtfs_ride_id, r)
  }

  const itineraries: Draft[] = []

  // ---- Direct rides
  const bestDirect = new Map<number, Draft>() // route -> itinerary
  for (const a of arrs) {
    if (a.drop_off_type === 1) continue
    const d = depsByRide.get(a.gtfs_ride_id)
    if (!d || a.stop_sequence <= d.stop_sequence) continue
    const walkIn = walkSec(oDist(d.gtfs_stop_id))
    const walkOut = walkSec(dDist(a.gtfs_stop_id))
    const arrive = t(a.arrival_time) + walkOut * 1000
    const prev = bestDirect.get(a.gtfs_ride__gtfs_route_id)
    if (prev && prev.arrive <= arrive) continue
    bestDirect.set(a.gtfs_ride__gtfs_route_id, {
      legs: [makeLeg(d, fromRow(d, d.departure_time), fromRow(a, a.arrival_time))],
      walks: [walkIn, walkOut],
      walkMeters: [oDist(d.gtfs_stop_id), dDist(a.gtfs_stop_id)],
      leave: t(d.departure_time) - walkIn * 1000,
      arrive,
    })
  }
  itineraries.push(...bestDirect.values())
  if (direct) return finish(t0, itineraries)

  // ---- One transfer
  // Origin-side candidates: earliest feasible ride per route.
  const firstByRoute = new Map<number, RideStopRow>()
  for (const r of depsByRide.values()) {
    const k = r.gtfs_ride__gtfs_route_id
    if (bestDirect.has(k)) continue
    const prev = firstByRoute.get(k)
    if (!prev || t(r.departure_time) < t(prev.departure_time)) firstByRoute.set(k, r)
  }
  // Dest-side candidates: all rides per route arriving at a dest stop (choose the stop closest to the target).
  const destByRoute = new Map<number, { stopId: number; rides: RideStopRow[] }>()
  for (const a of arrs) {
    if (a.drop_off_type === 1) continue
    const k = a.gtfs_ride__gtfs_route_id
    if (bestDirect.has(k)) continue
    let g = destByRoute.get(k)
    if (!g) {
      g = { stopId: a.gtfs_stop_id, rides: [] }
      destByRoute.set(k, g)
    }
    if (dDist(a.gtfs_stop_id) < dDist(g.stopId)) {
      g.stopId = a.gtfs_stop_id
      g.rides = []
    }
    if (a.gtfs_stop_id === g.stopId) g.rides.push(a)
  }

  // Rail / light-rail lines are always kept as candidates; buses fill the rest by earliest departure.
  const railFirst = (a: RideStopRow, b: RideStopRow) => Number(isRail(b)) - Number(isRail(a))
  const originRoutes = [...firstByRoute.values()]
    .toSorted((a, b) => railFirst(a, b) || t(a.departure_time) - t(b.departure_time))
    .slice(0, MAX_ROUTES_EACH_SIDE)
  const destRoutes = [...destByRoute.values()]
    .map((g) => {
      // MOT emits UTC ISO timestamps, so lexical order is chronological.
      const rides = g.rides.toSorted((a, b) =>
        a.arrival_time < b.arrival_time ? -1 : a.arrival_time > b.arrival_time ? 1 : 0,
      )
      return { stopId: g.stopId, rides, times: rides.map((r) => t(r.arrival_time)), first: rides[0]! }
    })
    .toSorted((a, b) => railFirst(a.first, b.first) || t(a.first.arrival_time) - t(b.first.arrival_time))
    .slice(0, MAX_ROUTES_EACH_SIDE)

  const stopsOf = (r: RideStopRow) => rideStopsFrom(r, idx)
  const [oSeqs, dSeqs] = await Promise.all([
    Promise.all(originRoutes.map((r) => stopsOf(r).catch((): RideStop[] => []))),
    Promise.all(destRoutes.map((g) => stopsOf(g.first).catch((): RideStop[] => []))),
  ])

  const distToDest = (s: LatLon) => haversine(s.lat, s.lon, to.lat, to.lon)

  // Index the last ride by every stop within walking distance of its boarding stops.
  // All transfer rounds can then look up connections without scanning every pair of routes.
  const nearby = new Map<number, ReturnType<typeof nearbyStops>>()
  function changes(s: RideStop) {
    let hit = nearby.get(s.stop_id)
    if (!hit) {
      hit = nearbyStops(s.lat, s.lon, TRANSFER_RADIUS, Infinity, idx)
      nearby.set(s.stop_id, hit)
    }
    return hit
  }
  type Connection = { group: (typeof destRoutes)[number]; board: RideStop; offset: number; meters: number }
  const last = new Map<number, Connection[]>()
  const incoming = new Set<number>()
  const directCutoff = Math.min(...itineraries.map((d) => d.arrive))
  const network = await motLines()
  const linesAt = (code: number) => network?.stops[String(code)] ?? []
  for (const [i, group] of destRoutes.entries()) {
    const seq = dSeqs[i]!
    const end = seq.find((s) => s.stop_id === group.stopId)
    if (!end) continue
    for (const board of seq) {
      if (board.seq >= end.seq) break
      const offset = t(end.arrival) - t(board.departure)
      for (const stop of await changes(board)) {
        const list = last.get(stop.id) ?? []
        list.push({ group, board, offset, meters: stop.dist })
        last.set(stop.id, list)
        if (group.times[0]! + walkSec(dDist(group.stopId)) * 1000 < directCutoff)
          for (const line of linesAt(stop.code)) incoming.add(line)
      }
    }
  }

  // Keep only the best connection per line sequence, including the shortest change on a tie.
  const best = new Map<string, Draft>()
  function connect(prefix: Draft) {
    const end = prefix.legs.at(-1)!.alight
    for (const { group, board, offset, meters } of last.get(end.stop_id) ?? []) {
      const line = group.first.gtfs_route__line_ref
      if (prefix.legs.some((l) => l.route.line_ref === line)) continue
      const ready = prefix.arrive + (walkSec(meters) + TRANSFER_BUFFER_SEC) * 1000
      const i = group.times.findIndex((time) => time >= ready + offset)
      if (i < 0) continue
      const ride = group.rides[i]!
      const next = group.rides[i + 1]
      const out = dDist(group.stopId)
      const arrive = group.times[i]! + walkSec(out) * 1000
      const key = [...prefix.legs.map((l) => l.route.line_ref), line].join('>')
      const prev = best.get(key)
      if (prev && (arrive > prev.arrive || (arrive === prev.arrive && meters >= prev.walkMeters.at(-2)!))) continue
      const departureAt = (r: RideStopRow) => new Date(t(r.arrival_time) - offset).toISOString()
      best.set(key, {
        legs: [
          ...prefix.legs,
          {
            ...makeLeg(ride, fromSeq(board, departureAt(ride)), fromRow(ride, ride.arrival_time)),
            next_departure: next ? departureAt(next) : null,
          },
        ],
        walks: [...prefix.walks, walkSec(meters), walkSec(out)],
        walkMeters: [...prefix.walkMeters, meters, out],
        leave: prefix.leave,
        arrive,
      })
    }
  }

  const firstStops = new Map<number, { stop: RideStop; prefix: Draft }>()
  originRoutes.forEach((A, i) => {
    const downstream = (oSeqs[i] ?? []).filter((s) => s.seq > A.stop_sequence)
    if (!downstream.length) return
    // One ride and a longer walk (#52): a line whose nearest stop is past the walking radius but within
    // DIRECT_WALK_RADIUS of the destination is a route of its own, often better than two rides.
    if (!isRail(A)) {
      const out = downstream.reduce((a, b) => (distToDest(b) < distToDest(a) ? b : a))
      const outM = Math.round(distToDest(out))
      if (outM > BUS_RADIUS && outM <= DIRECT_WALK_RADIUS) {
        const walkIn = walkSec(oDist(A.gtfs_stop_id))
        const walkOut = walkSec(outM)
        itineraries.push({
          legs: [makeLeg(A, fromRow(A, A.departure_time), fromSeq(out, out.arrival))],
          walks: [walkIn, walkOut],
          walkMeters: [oDist(A.gtfs_stop_id), outM],
          leave: t(A.departure_time) - walkIn * 1000,
          arrive: t(out.arrival) + walkOut * 1000,
        })
      }
    }
    const meters = oDist(A.gtfs_stop_id)
    for (const stop of downstream) {
      const arrive = t(stop.arrival)
      if (arrive >= arr1) continue
      const prefix = {
        legs: [makeLeg(A, fromRow(A, A.departure_time), fromSeq(stop, stop.arrival))],
        walks: [walkSec(meters)],
        walkMeters: [meters],
        leave: t(A.departure_time) - walkSec(meters) * 1000,
        arrive,
      }
      connect(prefix)
      if (arrive < (firstStops.get(stop.stop_id)?.prefix.arrive ?? Infinity))
        firstStops.set(stop.stop_id, { stop, prefix })
    }
  })

  // RAPTOR-style rounds: the first ride seeded the marked stops. Each round
  // scans reachable patterns once and joins to the indexed final ride.
  // Only an earlier arrival can unlock a connection in the following round.
  let marked = firstStops
  const earliest = new Map(Array.from(marked, ([id, x]) => [id, x.prefix.arrive]))
  itineraries.push(...best.values())
  for (let rides = 3; rides <= MAX_RIDES && marked.size && incoming.size; rides++) {
    const simplerArrival = Math.min(...itineraries.map((d) => d.arrive))
    const cutoff = Math.min(arr1, simplerArrival)
    const finalRound = rides === MAX_RIDES
    const readyAt = new Map<number, { prefix: Draft; ready: number; meters: number }>()
    const bridges = new Set<number>()
    const feeders = new Set<number>()
    for (const { stop, prefix } of [...marked.values()].toSorted((a, b) => a.prefix.arrive - b.prefix.arrive)) {
      if (prefix.arrive + 2 * TRANSFER_BUFFER_SEC * 1000 >= cutoff) break
      for (const near of await changes(stop)) {
        const ready = prefix.arrive + (walkSec(near.dist) + TRANSFER_BUFFER_SEC) * 1000
        if (ready >= (readyAt.get(near.id)?.ready ?? cutoff)) continue
        let usable = false
        for (const line of linesAt(near.code)) {
          if (prefix.legs.some((l) => l.route.line_ref === line)) continue
          if (incoming.has(line)) bridges.add(line)
          else if (!finalRound) feeders.add(line)
          else continue
          usable = true
        }
        if (usable) readyAt.set(near.id, { prefix, ready, meters: near.dist })
      }
      if (readyAt.size >= MAX_STOPS_EACH_END * 2) break
    }
    if (!readyAt.size) break
    // Give priority to lines that can finish with just one further change.
    const lineRefs = new Set([...bridges, ...feeders].slice(0, MAX_ROUTES_EACH_SIDE))
    const rows = await motCallsAt([...readyAt.keys()], dep0, cutoff, { lineRefs }, idx)
    const patterns = new Map<string, RideStopRow>()
    for (const r of rows) {
      const entry = readyAt.get(r.gtfs_stop_id)
      const line = r.gtfs_route__line_ref
      if (
        !entry ||
        !lineRefs.has(line) ||
        r.pickup_type === 1 ||
        t(r.departure_time) < entry.ready ||
        entry.prefix.legs.some((l) => l.route.line_ref === line)
      )
        continue
      const key = line + ':' + motRidePattern(r.gtfs_ride_id)
      const prev = patterns.get(key)
      if (!prev || t(r.departure_time) < t(prev.departure_time)) patterns.set(key, r)
    }
    const boardings = [...patterns.values()]
      .toSorted(
        (a, b) =>
          Number(bridges.has(b.gtfs_route__line_ref)) - Number(bridges.has(a.gtfs_route__line_ref)) ||
          railFirst(a, b) ||
          t(a.departure_time) - t(b.departure_time),
      )
      .slice(0, MAX_ROUTES_EACH_SIDE)
    const sequences = await Promise.all(boardings.map((r) => stopsOf(r).catch((): RideStop[] => [])))
    marked = new Map()
    best.clear()
    boardings.forEach((r, i) => {
      const { prefix, meters } = readyAt.get(r.gtfs_stop_id)!
      for (const stop of sequences[i]!) {
        if (stop.seq <= r.stop_sequence || (finalRound && !last.has(stop.stop_id))) continue
        const arrive = t(stop.arrival)
        if (arrive >= cutoff || arrive >= (earliest.get(stop.stop_id) ?? Infinity)) continue
        earliest.set(stop.stop_id, arrive)
        const extended = {
          legs: [...prefix.legs, makeLeg(r, fromRow(r, r.departure_time), fromSeq(stop, stop.arrival))],
          walks: [...prefix.walks, walkSec(meters)],
          walkMeters: [...prefix.walkMeters, meters],
          leave: prefix.leave,
          arrive,
        }
        marked.set(stop.stop_id, { stop, prefix: extended })
      }
    })
    for (const { prefix } of marked.values()) connect(prefix)
    for (const draft of best.values()) if (draft.arrive < simplerArrival) itineraries.push(draft)
  }

  return finish(
    t0,
    itineraries.map((d) => walkInstead(d, from, to, +t0)),
  )
}

/**
 * A change for a ride you could walk: when walking from the first ride's stop to the destination (or from the start to
 * the second ride's stop) takes at most WALK_INSTEAD_MAX_MIN, the other ride is dropped and walked instead. Bus 56
 * then a 2-minute hop on 347 becomes 56 and a short walk: one vehicle, no change to miss.
 */
export function walkInstead(d: Draft, from: LatLon, to: LatLon, t0: number): Draft {
  if (d.legs.length !== 2) return d
  const [a, b] = d.legs as [Draft['legs'][0], Draft['legs'][0]]
  const max = WALK_INSTEAD_MAX_MIN * 60
  const outM = Math.round(haversine(a.alight.lat, a.alight.lon, to.lat, to.lon))
  const out = walkSec(outM)
  if (out <= max) {
    const arrive = t(a.alight.time) + out * 1000
    return { legs: [a], walks: [d.walks[0]!, out], walkMeters: [d.walkMeters[0]!, outM], leave: d.leave, arrive }
  }
  const inM = Math.round(haversine(from.lat, from.lon, b.board.lat, b.board.lon))
  const walkIn = walkSec(inM)
  const leave = t(b.board.time) - walkIn * 1000
  if (walkIn <= max && leave >= t0)
    return { legs: [b], walks: [walkIn, d.walks[2]!], walkMeters: [inM, d.walkMeters[2]!], leave, arrive: d.arrive }
  return d
}

/** Rank, diversify and number the drafts. The user's own route: just the fastest. */
function finish(t0: Date, itineraries: Draft[], via?: string[]): Plan {
  itineraries.sort((x, y) => x.arrive - y.arrive || x.legs.length - y.legs.length)
  const sigOf = (it: Draft) => it.legs.map((l) => l.route.line_ref).join('>')
  // The same first line, then the same stretch on another line (R1 or R3 between the same two light-rail stations):
  // one option to the rider, not two. The earlier one stays.
  const stretchOf = (it: Draft) =>
    [it.legs[0]!.route.line_ref, ...it.legs.slice(1).map((l) => `${l.board.stop_id}-${l.alight.stop_id}`)].join('>')
  const picked: (Draft & { sig: string })[] = []
  if (via) {
    if (!itineraries.length) return { t0: t0.toISOString(), itineraries: [], errorCode: 'via-no-route' }
    picked.push({ ...itineraries[0]!, sig: sigOf(itineraries[0]!) })
  }
  const firstLegCount = new Map<number, number>()
  for (const it of via ? [] : itineraries) {
    const sig = sigOf(it)
    if (picked.some((p) => p.sig === sig || (p.legs.length > 1 && stretchOf(p) === stretchOf(it)))) continue
    const f = it.legs[0]!.route.line_ref
    if ((firstLegCount.get(f) ?? 0) >= 2) continue
    // drop transfers that are much worse than the best option
    if (picked[0] && it.arrive - picked[0].arrive > 50 * MIN) continue
    firstLegCount.set(f, (firstLegCount.get(f) ?? 0) + 1)
    picked.push({ ...it, sig })
    if (picked.length >= 6) break
  }
  // Diversity: always show the best rail / light-rail option if it's within 30 min of the fastest,
  // so it can be compared even when buses look faster on paper.
  const hasRail = (it: Draft) => it.legs.some((l) => l.route.mode === 'train' || l.route.mode === 'lrt')
  if (!via && !picked.some(hasRail)) {
    const rail = itineraries.find((it) => hasRail(it) && (!picked[0] || it.arrive - picked[0].arrive <= 30 * MIN))
    if (rail) picked.push({ ...rail, sig: sigOf(rail) })
  }

  // Arrival-based diversity limits must never remove the simplest option.
  const simplest = itineraries.reduce<Draft | undefined>(
    (x, y) => (!x || y.legs.length < x.legs.length ? y : x),
    undefined,
  )
  if (!via && simplest && !picked.some((it) => it.legs.length === simplest.legs.length))
    picked.push({ ...simplest, sig: sigOf(simplest) })

  return {
    t0: t0.toISOString(),
    itineraries: picked.map((it, i): Itinerary => ({
      id: via ? `my-${it.sig}` : `${i}-${it.sig}`,
      legs: it.legs,
      walks: it.walks,
      walkMeters: it.walkMeters,
      leave: new Date(it.leave).toISOString(),
      arrive: new Date(it.arrive).toISOString(),
      durationMin: Math.round((it.arrive - +t0) / MIN),
      transfers: it.legs.length - 1,
    })),
  }
}
