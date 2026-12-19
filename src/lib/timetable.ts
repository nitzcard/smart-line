import { MIN, ms } from './format'
import type { BusDue } from './vehicles'

/** A bus's live time at a stop, on the timetable departure that is its ride. */
export interface LiveDeparture {
  eta: string
  vehicle_ref: string
}

/**
 * The line's buses on the map that are on their way to a stop (lib/vehicles busesDue), each given to its own
 * departure: the timetable's nearest to its ride's planned time here, each departure at most once. At the open stop
 * the stop's own ETAs are among them (lib/vehicles withStopEtas), so its times match the stop list's. Returns
 * scheduled ISO → that bus's time here.
 */
export function withBuses(times: string[], buses: BusDue[]): Map<string, LiveDeparture> {
  const out = new Map<string, LiveDeparture>()
  for (const b of buses.toSorted((a, z) => ms(a.sched) - ms(z.sched))) {
    let best: string | undefined
    let bestGap = BUS_MATCH_MS
    for (const s of times) {
      const gap = Math.abs(ms(s) - ms(b.sched))
      if (!out.has(s) && gap <= bestGap) {
        best = s
        bestGap = gap
      }
    }
    if (best) out.set(best, { eta: b.eta, vehicle_ref: b.vehicle_ref })
  }
  return out
}

/** A bus's ride is the timetable's departure this close to its planned time here (rides keep slightly different
 * gaps between stops, so it can be off a little). */
const BUS_MATCH_MS = 5 * MIN
