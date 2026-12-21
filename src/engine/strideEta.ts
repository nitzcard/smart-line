// Live arrivals at a stop estimated from Stride's SIRI bus positions, for when curlbus refuses us (Dec 21: it
// answers our Worker 429/403 from every region). Each bus near the stop, on a line that calls there, is placed on
// its line's stop sequence (our MOT files), and the timetable's ride time from there to the stop is added to the
// moment of its last ping.

import { haversine } from '../../shared/geo.ts'
import type { LatLon, Stop } from '../../shared/types.ts'
import type { LinePattern } from './dataFormat.ts'
import { iso, stride, type VehicleRow } from './stride.ts'

const MIN = 60_000
/** Pings older than this say too little about where the bus is now. */
const MAX_PING_AGE_MS = 4 * MIN
/**
 * Going by the bus is this much longer than the segment it is nearest to: it is off its route (a detour, a depot
 * run, another branch of the line), so no estimate. About 400 m off a 1 km segment.
 */
const MAX_OFF_ROUTE_M = 300
/** GPS strays about this much: the segment after the stop must fit better by more for the bus to count as past it. */
const PASSED_M = 50
/** Arrivals later than this aren't shown as live: too much can change on the way. */
const MAX_AHEAD_MS = 60 * MIN
/** The area asked around the stop, in degrees: about 5 km each way, a bus 10–20 minutes off. */
const BOX_LAT = 0.045
const BOX_LON = 0.055

/** Seconds from the ride's first stop to each of its stops, on the pattern's first timing profile. */
function offsets(p: LinePattern) {
  let sum = 0
  return (p.t[0] ?? []).map((s) => (sum += s))
}

/**
 * When the bus whose last ping is `row` reaches the stop at `target` (an index in `p.c`), or null when it has
 * passed it, is off its route, or is too far off. The bus is placed on the segment between two of the line's stops
 * that it is nearest to (before the target; nearest to the one after it, it has passed), part way along it by distance; its ride time from there
 * comes from the timetable. A bus waiting at its first stop before its start time leaves at that time.
 */
export function etaAt(
  row: Pick<VehicleRow, 'lat' | 'lon' | 'recorded_at_time' | 'siri_ride__scheduled_start_time'>,
  p: LinePattern,
  target: number,
  stopAt: (code: number) => LatLon | undefined,
  now: number,
): number | null {
  const off = offsets(p)
  if (off.length !== p.c.length || target <= 0) return null
  const d = p.c.slice(0, target + 2).map((code) => {
    const s = stopAt(code)
    return s ? haversine(row.lat, row.lon, s.lat, s.lon) : Infinity
  })
  let best = -1
  let bestExcess = Infinity
  // How much longer going by the bus is than segment k itself: 0 on the segment, more the further off.
  const excessAt = (k: number) => {
    const a = stopAt(p.c[k]!)
    const b = stopAt(p.c[k + 1]!)
    return a && b ? d[k]! + d[k + 1]! - haversine(a.lat, a.lon, b.lat, b.lon) : Infinity
  }
  for (let k = 0; k < target; k++) {
    const excess = excessAt(k)
    if (excess < bestExcess) {
      bestExcess = excess
      best = k
    }
  }
  if (best < 0 || bestExcess > MAX_OFF_ROUTE_M) return null
  if (target + 1 < p.c.length && excessAt(target) < bestExcess - PASSED_M) return null
  const f = d[best]! / (d[best]! + d[best + 1]! || 1)
  const at = off[best]! + f * (off[best + 1]! - off[best]!)
  const left = off[target]! - at
  if (left < 0) return null
  const pinged = Date.parse(row.recorded_at_time)
  const start = Date.parse(row.siri_ride__scheduled_start_time)
  const from = best === 0 && f < 0.1 && start > pinged ? start : pinged
  const eta = Math.max(now, from + left * 1000)
  return eta - now > MAX_AHEAD_MS ? null : eta
}

/** Each ride's newest ping in the last few minutes, of buses in the area around `stop`. */
export async function pingsNear(stop: LatLon, now: number): Promise<VehicleRow[]> {
  // Whole minutes, so the stop's polls in the same minute share one query; a closed time range keeps Stride fast
  // (without `to` the same query takes a minute or times out).
  const t = Math.floor(now / MIN) * MIN
  const rows = await stride<VehicleRow>(
    '/siri_vehicle_locations/list',
    {
      recorded_at_time_from: iso(t - MAX_PING_AGE_MS),
      recorded_at_time_to: iso(t + 2 * MIN),
      lat__greater_or_equal: (stop.lat - BOX_LAT).toFixed(4),
      lat__lower_or_equal: (stop.lat + BOX_LAT).toFixed(4),
      lon__greater_or_equal: (stop.lon - BOX_LON).toFixed(4),
      lon__lower_or_equal: (stop.lon + BOX_LON).toFixed(4),
      limit: 5000,
    },
    20,
  )
  const byRide = new Map<number, VehicleRow>()
  for (const r of rows) {
    const prev = byRide.get(r.siri_ride__id)
    if (!prev || r.recorded_at_time > prev.recorded_at_time) byRide.set(r.siri_ride__id, r)
  }
  return [...byRide.values()].filter((r) => now - Date.parse(r.recorded_at_time) < MAX_PING_AGE_MS)
}

export interface StrideArrival extends LatLon {
  line_ref: number
  eta: string
  vehicle_ref: string
}

/**
 * The arrivals at `stop` of the buses in `pings`, on the lines whose stop sequences `patternsOf` gives. Each bus
 * counts once, on the first pattern of its line through the stop that places it before the stop.
 */
export function arrivalsAt(
  stop: Stop,
  pings: VehicleRow[],
  patternsOf: (lineRef: number) => LinePattern[] | undefined,
  stopAt: (code: number) => LatLon | undefined,
  now: number,
): StrideArrival[] {
  const out: StrideArrival[] = []
  for (const r of pings) {
    const lineRef = r.siri_route__line_ref
    if (lineRef == null) continue
    for (const p of patternsOf(lineRef) ?? []) {
      const target = p.c.indexOf(stop.code)
      if (target < 0) continue
      const eta = etaAt(r, p, target, stopAt, now)
      if (eta == null) continue
      out.push({
        line_ref: lineRef,
        eta: new Date(eta).toISOString(),
        vehicle_ref: r.siri_ride__vehicle_ref,
        lat: r.lat,
        lon: r.lon,
      })
      break
    }
  }
  return out
}
