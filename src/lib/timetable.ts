import { MIN, ms } from './format'
import type { BusDue } from './vehicles'

/** A live estimate this far from every scheduled departure belongs to none of them (a bus that is very late, or an extra trip). */
const MATCH_WITHIN = 25 * MIN

/**
 * Pairs each live estimate with the scheduled departure closest to it, each departure at most once.
 * Returns scheduled ISO → live ISO. Both lists are ISO instants.
 */
export function matchLive(scheduled: string[], live: string[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const l of live.toSorted()) {
    let best: string | null = null
    let bestGap = MATCH_WITHIN
    for (const s of scheduled) {
      if (out.has(s)) continue
      const gap = Math.abs(ms(s) - ms(l))
      if (gap <= bestGap) {
        best = s
        bestGap = gap
      }
    }
    if (best) out.set(best, l)
  }
  return out
}

/** One bus's live estimate at a stop (the stop's live arrivals). */
interface LiveAt {
  eta: string | null
  vehicle_ref: string
}

/**
 * `matchLive` for a stop's departures, with the ride on screen pinned to its own bus when that bus is known (its
 * vehicle, from the line's buses): a late bus would otherwise pair with the next departure, the closer one in time,
 * and the ride lost its live time though its bus was on the map (#48). Returns scheduled ISO → live ISO, and the
 * ride's own estimate (null when its bus has none here).
 */
export function matchStopLive(
  scheduled: string[],
  live: LiveAt[],
  ride?: { sched: string; vehicle?: string },
): { live: Map<string, string>; rideEta: string | null } {
  const own = ride?.vehicle ? live.find((v) => v.vehicle_ref === ride.vehicle && v.eta) : undefined
  const rideEta = own?.eta ?? null
  if (!ride || !rideEta) return { live: matchLive(scheduled, etas(live)), rideEta }
  const minute = (iso: string) => Math.floor(ms(iso) / MIN)
  const mine = scheduled.find((s) => minute(s) === minute(ride.sched))
  const out = matchLive(
    scheduled.filter((s) => s !== mine),
    etas(live.filter((v) => v !== own)),
  )
  if (mine) out.set(mine, rideEta)
  return { live: out, rideEta }
}

const etas = (live: LiveAt[]) => live.flatMap((v) => (v.eta ? [v.eta] : []))

/**
 * The buses on the map that the stop's live arrivals leave out (one standing at the stop is dropped from them): each
 * gives its time to its own departure, the timetable's nearest to its ride's planned time here that has no live
 * time yet (#59). The ride on screen keeps its own (RideTime).
 */
export function withBuses(
  times: string[],
  live: Map<string, string>,
  buses: BusDue[],
  listed: { eta: string | null; vehicle_ref: string }[],
  rideVehicle?: string,
): Map<string, string> {
  const known = new Set(listed.flatMap((l) => (l.eta ? [l.vehicle_ref] : [])))
  const out = new Map(live)
  for (const b of buses) {
    if (known.has(b.vehicle_ref) || b.vehicle_ref === rideVehicle) continue
    let best: string | undefined
    let bestGap = BUS_MATCH_MS
    for (const s of times) {
      const gap = Math.abs(ms(s) - ms(b.sched))
      if (!out.has(s) && gap <= bestGap) {
        best = s
        bestGap = gap
      }
    }
    if (best) out.set(best, b.eta)
  }
  return out
}

/** A bus's ride is the timetable's departure this close to its planned time here (rides keep slightly different
 * gaps between stops, so it can be off a little). */
const BUS_MATCH_MS = 5 * MIN
