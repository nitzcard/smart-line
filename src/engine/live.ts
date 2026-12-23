// Live arrivals at a stop, from the Ministry's SIRI-SM through the Worker's /api/live (worker/siri.ts): the app's one
// source of live times and of the buses on the map.
import { askEdge, type LiveVisit } from '../../shared/edge.ts'
import { haversine } from '../../shared/geo.ts'
import type { LatLon } from '../../shared/types.ts'
import { tracked } from './activity.ts'
import { stopByCode } from './stops.ts'
import { cached } from './stride.ts'

/**
 * A stop's live arrivals. Everyone asking within 4 s (the stop's times, the map's buses) shares one answer.
 * Throws when there is no answer: callers must tell "none" from "unknown".
 */
export const liveVisits = (stopCode: number): Promise<LiveVisit[]> =>
  cached(`live ${stopCode}`, 4, () => ({
    promise: tracked('siri', 'live', async () => {
      const [visits, stop] = await Promise.all([
        askEdge('live', [stopCode], { signal: AbortSignal.timeout(10_000) }),
        stopByCode(stopCode).catch(() => undefined),
      ])
      return stop ? visits.filter((v) => reachable(v, stop)) : visits
    }),
  }))

/**
 * Whether a visit's bus can be at the stop by its ETA. MOT sometimes keeps a bus's ETA at a stop it already passed
 * ("now", while it drives on away from it) or gives one far too soon for where the bus is (#63): a bus farther, in a
 * straight line, than it could drive by then is dropped. Generous on purpose: SLACK_M for a position a little old or
 * a road that winds, and MAX_M_PER_MIN (72 km/h as the crow flies) from when MOT recorded the prediction.
 */
export function reachable(v: Pick<LiveVisit, 'eta' | 'at' | 'recorded_at'>, stop: LatLon) {
  if (!v.eta || !v.at) return true
  const mins = Math.max(0, (Date.parse(v.eta) - Date.parse(v.recorded_at)) / 60_000)
  return haversine(v.at.lat, v.at.lon, stop.lat, stop.lon) <= SLACK_M + mins * MAX_M_PER_MIN
}
const SLACK_M = 1500
const MAX_M_PER_MIN = 1200
