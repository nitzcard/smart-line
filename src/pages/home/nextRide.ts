import { haversine } from '../../../shared/geo'
import type { Destination } from '../../lib/history'
import type { LatLon, LegStop, Plan, Route } from '../../types'

/** A frequent destination closer than this, in metres, is where the user already is: home doesn't offer it. */
export const HERE_M = 1000
/** Most rows the next ride card shows. */
export const MAX_RIDES = 4

/**
 * Where the user is most likely going now: the most frequent destination that isn't where they are. At home that's
 * work, at work it's home, with nothing to set up. Null with no such destination.
 */
export function likelyDestination(destinations: Destination[], me: LatLon): Destination | null {
  return destinations.find((d) => haversine(me.lat, me.lon, d.lat, d.lon) >= HERE_M) ?? null
}

/** The line to catch first on the way, and where: one row of the next ride card. */
export interface FirstRide {
  route: Route
  board: LegStop
  /** Minutes on foot to the stop. */
  walkMin: number
  /** The lines after a change, in riding order (none on a direct route). */
  after: Route[]
}

/**
 * The first line of each route in the plan, at the stop it is boarded: the same line at the same stop once, in the
 * plan's order, at most `max`. Routes that are all walking are left out.
 */
export function firstRides(plan: Plan, max = MAX_RIDES): FirstRide[] {
  const out: FirstRide[] = []
  const seen = new Set<string>()
  for (const it of plan.itineraries) {
    const [first, ...rest] = it.legs
    if (!first) continue
    const key = `${first.route.line_ref}:${first.board.code}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      route: first.route,
      board: first.board,
      walkMin: Math.round((it.walks[0] ?? 0) / 60),
      after: rest.map((l) => l.route),
    })
    if (out.length === max) break
  }
  return out
}
