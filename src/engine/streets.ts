// Walks along real streets. The planner picks and ranks with straight-line distances (thousands of stop pairs);
// the itineraries it returns are then re-timed here with the street route of each of their few walks.
import type { Itinerary, LatLon, Plan, StreetWalk } from '../../shared/types.ts'
import { streetSec } from '../../shared/geo.ts'
import { tracked } from './activity.ts'
import { edgeUrl } from './data.ts'
import { MIN, t, TRANSFER_BUFFER_SEC } from './legs.ts'

/** How long a street route may take before the straight-line estimate stands in. */
const TIMEOUT_MS = 3000

const ll = (p: LatLon) => `${p.lat},${p.lon}`

/** The street route between two points; null when the router can't say (offline, no route, too far). */
export const streetWalk = (a: LatLon, b: LatLon): Promise<StreetWalk | null> =>
  tracked('places', 'other', async () => {
    try {
      const res = await fetch(edgeUrl(`walk?${new URLSearchParams({ from: ll(a), to: ll(b) })}`), {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      return res.ok ? ((await res.json()) as StreetWalk) : null
    } catch {
      return null
    }
  })

/** The two points of each walk of an itinerary: start → first stop, each change, last stop → end. */
export const walkEnds = (it: Itinerary, from: LatLon, to: LatLon): [LatLon, LatLon][] => {
  const first = it.legs[0]!.board
  const last = it.legs.at(-1)!.alight
  return [[from, first], ...it.legs.slice(1).map((l, i): [LatLon, LatLon] => [it.legs[i]!.alight, l.board]), [last, to]]
}

/**
 * The itinerary with every walk it has a street route for (`routes`, in walkEnds order; null keeps the straight-line
 * estimate) re-timed: the rides stay as the timetable has them, you leave earlier or later and arrive accordingly.
 * Null when the longer walks make it impossible: a change missed, or a start before now.
 */
export function withStreetWalks(it: Itinerary, routes: (StreetWalk | null)[], t0: number): Itinerary | null {
  if (routes.every((r) => !r)) return it
  const walkMeters = it.walkMeters.map((m, i) => routes[i]?.meters ?? m)
  const walks = it.walks.map((w, i) => (routes[i] ? streetSec(routes[i]!.meters) : w))
  const first = it.legs[0]!
  const last = it.legs.at(-1)!
  const leave = t(first.board.time) - walks[0]! * 1000
  if (leave < t0) return null
  for (const [i, next] of it.legs.slice(1).entries()) {
    const ready = t(it.legs[i]!.alight.time) + (walks[i + 1]! + TRANSFER_BUFFER_SEC) * 1000
    if (ready > t(next.board.time)) return null
  }
  const arrive = t(last.alight.time) + walks.at(-1)! * 1000
  return {
    ...it,
    walks,
    walkMeters,
    walkPaths: routes.map((r) => r?.path ?? null),
    leave: new Date(leave).toISOString(),
    arrive: new Date(arrive).toISOString(),
    durationMin: Math.round((arrive - t0) / MIN),
  }
}

/** The plan with its itineraries' walks along streets, all routes asked at once. */
export async function withStreets(plan: Plan, from: LatLon, to: LatLon): Promise<Plan> {
  const t0 = +new Date(plan.t0)
  const itineraries = await Promise.all(
    plan.itineraries.map(async (it) => {
      const routes = await Promise.all(walkEnds(it, from, to).map(([a, b]) => streetWalk(a, b)))
      return withStreetWalks(it, routes, t0)
    }),
  )
  return { ...plan, itineraries: itineraries.filter((it): it is Itinerary => !!it) }
}
