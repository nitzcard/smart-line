// Itinerary search: direct rides and one-transfer combinations (bus+bus, train+bus, LRT+bus ...),
// built only from Stride's GTFS ride-stops (no third-party trip planner needed).
import type { Itinerary, LatLon, LineOptions, NearStop, Plan, RideStop } from '../../shared/types.ts'
import { EngineError, MAX_VIA } from '../../shared/engine.ts'
import { haversine, walkSec } from './geo.ts'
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
import { israelDate, nearbyStops, sameClockShift, stopsForDate, type Index } from './stops.ts'
import { stride, type RideStopRow } from './stride.ts'
import { rideStopsAt, rideStopsFrom } from './transit.ts'

const MAX_ROUTES_EACH_SIDE = 18

const HOUR = 60 * MIN
const WEEK = 7 * 24 * HOUR

/**
 * Which timetable to plan against. Stride only publishes the GTFS of a service day once it starts (and stop ids
 * change every day), so a trip on a later day is planned on the same weekday a week or more back, at the same local
 * clock time, and shifted forward. Only days that have started can have a timetable, so the search starts at the
 * first week back whose day is not after today (Israel time), then tries four weeks from there. Rides after
 * midnight belong to the previous service day, hence the 3h offset.
 */
export async function timetableFor(t0: number): Promise<{ idx: Index | null; shift: number }> {
  const today = israelDate()
  const dayOf = (back: number) => israelDate(new Date(t0 - sameClockShift(t0, back) - 3 * HOUR))
  let k = 0
  while (k < 200 && dayOf(k * WEEK) > today) k++
  for (let tries = 0; tries <= 4; tries++, k++) {
    const shift = sameClockShift(t0, k * WEEK)
    try {
      return { idx: await stopsForDate(israelDate(new Date(t0 - shift - 3 * HOUR))), shift }
    } catch {
      // not published (yet): try a week earlier
    }
  }
  return { idx: null, shift: 0 }
}

const shiftIso = (s: string, by: number) => new Date(t(s) + by).toISOString()

/**
 * True when Stride has rides of these lines (line_ref) on `date` but none of their stops: such a ride has no start
 * time either, so a few rides tell. Asked once per day and set of lines.
 */
const unstopped = new Map<string, Promise<boolean>>()
function ridesWithoutStops(date: string, lineRefs: number[]): Promise<boolean> {
  const key = `${date}|${lineRefs.toSorted((a, b) => a - b).join(',')}`
  let hit = unstopped.get(key)
  if (!hit) {
    hit = stride<{ start_time: string | null }>(
      '/gtfs_rides/list',
      { gtfs_route__line_refs: lineRefs, gtfs_route__date_from: date, gtfs_route__date_to: date, limit: 20 },
      3600,
    ).then((rides) => rides.length > 0 && rides.every((r) => !r.start_time))
    hit.catch(() => unstopped.delete(key))
    unstopped.set(key, hit)
  }
  return hit
}

/**
 * Rail / light-rail calls at `near` (stops of `idx`'s day) whose arrival is in [from, to], of one route type.
 * Stride sometimes publishes a day's rides of a line without their stops (2 Dec 2026: every Tel Aviv light-rail
 * ride), and then the line seems not to run at all. So when nothing comes back, the same stops are asked a week
 * earlier at the same clock time, and if this day has those lines' rides but without stops, last week's calls stand
 * in, moved to this day (the way a later day is planned, see timetableFor). A line whose rides have their stops this
 * day, or that has no rides this day, really doesn't run now.
 */
export async function railCallsAt(
  near: NearStop[],
  from: number,
  to: number,
  routeType: string,
  idx?: Index,
): Promise<RideStopRow[]> {
  const rows = await rideStopsAt(
    near.map((s) => s.id),
    from,
    to,
    120,
    routeType,
  )
  if (rows.length || !idx || !near.length) return rows
  const back = sameClockShift(from, WEEK)
  const prev = await stopsForDate(israelDate(new Date(from - back - 3 * HOUR))).catch(() => null)
  if (!prev) return rows
  const idOf = new Map(near.map((s) => [s.code, s.id]))
  const prevIds = near.flatMap((s) => prev.byCode.get(s.code)?.id ?? [])
  const old = await rideStopsAt(prevIds, from - back, to - back, 120, routeType)
  if (!old.length) return rows
  if (!(await ridesWithoutStops(idx.date, [...new Set(old.map((r) => r.gtfs_route__line_ref))]))) return rows
  return old.flatMap((r) => {
    const id = idOf.get(r.gtfs_stop__code)
    if (id == null) return []
    return [
      {
        ...r,
        gtfs_stop_id: id,
        arrival_time: shiftIso(r.arrival_time, back),
        departure_time: shiftIso(r.departure_time, back),
        gtfs_ride__start_time: r.gtfs_ride__start_time && shiftIso(r.gtfs_ride__start_time, back),
      },
    ]
  })
}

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

/**
 * `via`: the user's own route, as line names in riding order (1 to MAX_VIA lines). Then the best trip on exactly
 * those lines is returned (see myroute.ts) instead of the suggestions.
 * `direct`: only the rides with no transfer. They come from the first few timetable queries, while finding
 * transfers then asks Stride for every candidate line's stops (up to 2 × MAX_ROUTES_EACH_SIDE more queries), so
 * the plan screen asks for these first and shows them meanwhile. The queries are shared through the cache.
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
  const t0 = time ? new Date(time) : new Date()
  // An unreadable time must not silently become "now".
  if (Number.isNaN(+t0)) throw new EngineError('bad-input', 'bad "time"')
  const { idx, shift } = await timetableFor(+t0)
  const at = new Date(+t0 - shift)
  const res = via
    ? await planVia(from, to, at, idx ?? undefined, via.map(normLine))
    : await planOn({ from, to, t0: at, idx: idx ?? undefined, direct })
  return {
    ...res,
    t0: t0.toISOString(),
    itineraries: res.itineraries.map((it) => shiftItinerary(it, shift)),
    ...(shift && idx ? { timetableDate: idx.date } : {}),
  }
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
  const t0 = time ? new Date(time) : new Date()
  if (Number.isNaN(+t0)) throw new EngineError('bad-input', 'bad "time"')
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
  const oStops = oAll.filter((s) => s.dist <= BUS_RADIUS).slice(0, 25)
  const dStops = dAll.filter((s) => s.dist <= BUS_RADIUS).slice(0, 25)

  const oDistMap = new Map(oAll.map((s) => [s.id, s.dist]))
  const dDistMap = new Map(dAll.map((s) => [s.id, s.dist]))
  // Every ride-stop we get back is at one of these stops, so the distance is always known.
  const oDist = (id: number) => oDistMap.get(id) ?? Infinity
  const dDist = (id: number) => dDistMap.get(id) ?? Infinity
  const logErr = (e: Error): RideStopRow[] => (console.error('[plan] rail query failed:', e.message), [])

  const dep0 = +t0
  const dep1 = +t0 + 75 * MIN
  const arr1 = +t0 + 200 * MIN
  const [oBus, dBus, oLrt, dLrt, oTrain, dTrain] = await Promise.all([
    rideStopsAt(
      oStops.map((s) => s.id),
      dep0,
      dep1,
    ),
    rideStopsAt(
      dStops.map((s) => s.id),
      dep0,
      arr1,
    ),
    // the rail queries cover every stop within 1.2km
    railCallsAt(oAll, dep0, dep1, '0', idx).catch(logErr),
    railCallsAt(dAll, dep0, arr1, '0', idx).catch(logErr),
    railCallsAt(oAll, dep0, dep1, '2', idx).catch(logErr),
    railCallsAt(dAll, dep0, arr1, '2', idx).catch(logErr),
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
      const rides = g.rides.toSorted((a, b) => t(a.arrival_time) - t(b.arrival_time))
      return { stopId: g.stopId, rides, first: rides[0]! }
    })
    .toSorted((a, b) => railFirst(a.first, b.first) || t(a.first.arrival_time) - t(b.first.arrival_time))
    .slice(0, MAX_ROUTES_EACH_SIDE)

  const [oSeqs, dSeqs] = await Promise.all([
    Promise.all(originRoutes.map((r) => rideStopsFrom(r, idx).catch((): RideStop[] => []))),
    Promise.all(destRoutes.map((g) => rideStopsFrom(g.first, idx).catch((): RideStop[] => []))),
  ])

  const distToDest = (s: LatLon) => haversine(s.lat, s.lon, to.lat, to.lon)

  originRoutes.forEach((A, i) => {
    const downstream = (oSeqs[i] ?? []).filter((s) => s.seq > A.stop_sequence)
    if (!downstream.length) return
    // Only consider rides that actually bring us closer to the destination.
    const startD = distToDest({ lat: A.gtfs_stop__lat, lon: A.gtfs_stop__lon })
    if (Math.min(...downstream.map(distToDest)) > startD * 0.8) return

    destRoutes.forEach((G, j) => {
      const seqB = dSeqs[j] ?? []
      if (G.first.gtfs_route__line_ref === A.gtfs_route__line_ref) return
      const alightB = seqB.find((s) => s.stop_id === G.stopId)
      if (!alightB) return
      const upstream = seqB.filter((s) => s.seq < alightB.seq)
      let best: { a: RideStop; b: RideStop; dm: number; ride: RideStopRow; offset: number; arrive: number } | null =
        null
      for (const a of downstream) {
        for (const b of upstream) {
          const dm = haversine(a.lat, a.lon, b.lat, b.lon)
          if (dm > TRANSFER_RADIUS) continue
          const ready = t(a.arrival) + (walkSec(dm) + TRANSFER_BUFFER_SEC) * 1000
          const offset = t(alightB.arrival) - t(b.departure) // ride time b -> dest stop on route B
          const ride = G.rides.find((r) => t(r.arrival_time) - offset >= ready)
          if (!ride) continue
          const arrive = t(ride.arrival_time) + walkSec(dDist(G.stopId)) * 1000
          if (!best || arrive < best.arrive || (arrive === best.arrive && dm < best.dm))
            best = { a, b, dm, ride, offset, arrive }
        }
      }
      if (!best) return
      const bDeparture = new Date(t(best.ride.arrival_time) - best.offset).toISOString()
      const next = G.rides[G.rides.indexOf(best.ride) + 1]
      const walkIn = walkSec(oDist(A.gtfs_stop_id))
      const walkOut = walkSec(dDist(G.stopId))
      itineraries.push({
        legs: [
          makeLeg(A, fromRow(A, A.departure_time), fromSeq(best.a, best.a.arrival)),
          {
            ...makeLeg(best.ride, fromSeq(best.b, bDeparture), fromRow(best.ride, best.ride.arrival_time)),
            next_departure: next ? new Date(t(next.arrival_time) - best.offset).toISOString() : null,
          },
        ],
        walks: [walkIn, walkSec(best.dm), walkOut],
        walkMeters: [oDist(A.gtfs_stop_id), Math.round(best.dm), dDist(G.stopId)],
        leave: t(A.departure_time) - walkIn * 1000,
        arrive: best.arrive,
      })
    })
  })

  return finish(t0, itineraries)
}

/** Rank, diversify and number the drafts. The user's own route: just the fastest. */
function finish(t0: Date, itineraries: Draft[], via?: string[]): Plan {
  itineraries.sort((x, y) => x.arrive - y.arrive || x.legs.length - y.legs.length)
  const sigOf = (it: Draft) => it.legs.map((l) => l.route.line_ref).join('>')
  const picked: (Draft & { sig: string })[] = []
  if (via) {
    if (!itineraries.length) return { t0: t0.toISOString(), itineraries: [], errorCode: 'via-no-route' }
    picked.push({ ...itineraries[0]!, sig: sigOf(itineraries[0]!) })
  }
  const firstLegCount = new Map<number, number>()
  for (const it of via ? [] : itineraries) {
    const sig = sigOf(it)
    if (picked.some((p) => p.sig === sig)) continue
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
