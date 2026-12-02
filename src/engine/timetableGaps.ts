// Stride sometimes publishes a day's rides without their stops: on 2 Dec 2026 most lines' rides (Dan 116, the Tel
// Aviv light rail…) had none, while others (Dan 55) were whole. A query for what calls at a stop then misses those
// lines, and plans lose most of their routes. Such a day is filled in from the same weekday a week earlier, at the
// same clock time, the way a later day is planned (planner.ts, timetableFor).
import type { NearStop } from '../../shared/types.ts'
import { MIN } from './legs.ts'
import { israelDate, sameClockShift, stopsForDate, type Index } from './stops.ts'
import { stride, type RideStopRow } from './stride.ts'
import { rideStopsAt } from './transit.ts'

const HOUR = 60 * MIN
const WEEK = 7 * 24 * HOUR

/** Rides taken from a week before, and how far they were moved (for their stops, see rideStopsFrom). */
export const shifted = new Map<number, number>()

/** Each day's verdict once known: true when some of its rides have no stops. */
const verdicts = new Map<string, boolean>()
const checks = new Map<string, Promise<boolean>>()

/**
 * Whether Stride's `date` has rides without stops, asked once per day about a few lines that run then (a ride with
 * no stops has no start time either). On a whole day almost no ride lacks them; on a broken one, most do.
 */
function hasRidesWithoutStops(date: string, lineRefs: number[]): Promise<boolean> {
  const known = verdicts.get(date)
  if (known != null) return Promise.resolve(known)
  let check = checks.get(date)
  if (!check) {
    check = stride<{ start_time: string | null }>(
      '/gtfs_rides/list',
      {
        gtfs_route__line_refs: lineRefs.slice(0, 10),
        gtfs_route__date_from: date,
        gtfs_route__date_to: date,
        limit: 100,
      },
      3600,
    ).then((rides) => {
      const broken = rides.some((r) => !r.start_time)
      verdicts.set(date, broken)
      return broken
    })
    check.catch(() => checks.delete(date))
    checks.set(date, check)
  }
  return check
}

/** Calls at `near` a week before [from, to], their stops and times moved to `near`'s day. */
async function weekBefore(near: NearStop[], from: number, to: number, routeType?: string): Promise<RideStopRow[]> {
  const back = sameClockShift(from, WEEK)
  const prev = await stopsForDate(israelDate(new Date(from - back - 3 * HOUR)))
  const idOf = new Map(near.map((s) => [s.code, s.id]))
  const prevIds = near.flatMap((s) => prev.byCode.get(s.code)?.id ?? [])
  const rows = await rideStopsAt(prevIds, from - back, to - back, 120, routeType)
  const shift = (s: string) => new Date(+new Date(s) + back).toISOString()
  return rows.flatMap((r) => {
    const id = idOf.get(r.gtfs_stop__code)
    if (id == null) return []
    shifted.set(r.gtfs_ride_id, back)
    return [
      {
        ...r,
        gtfs_stop_id: id,
        arrival_time: shift(r.arrival_time),
        departure_time: shift(r.departure_time),
        gtfs_ride__start_time: r.gtfs_ride__start_time && shift(r.gtfs_ride__start_time),
      },
    ]
  })
}

/**
 * Scheduled calls at `near` (stops of `idx`'s day) whose arrival is in [from, to], optionally of one route type:
 * Stride's, plus, on a day whose rides partly lack their stops, the lines that called there a week before at the
 * same clock time and are missing now. Without `idx` (no timetable day known) only Stride's.
 */
export async function callsAt(
  near: NearStop[],
  from: number,
  to: number,
  idx: Index | undefined,
  routeType?: string,
): Promise<RideStopRow[]> {
  const now = rideStopsAt(
    near.map((s) => s.id),
    from,
    to,
    120,
    routeType,
  )
  if (!idx || !near.length || verdicts.get(idx.date) === false) return now
  const [rows, old] = await Promise.all([now, weekBefore(near, from, to, routeType).catch((): RideStopRow[] => [])])
  if (!old.length) return rows
  if (!(await hasRidesWithoutStops(idx.date, [...new Set(old.map((r) => r.gtfs_route__line_ref))]).catch(() => false)))
    return rows
  const seen = new Set(rows.map((r) => r.gtfs_route__line_ref))
  return [...rows, ...old.filter((r) => !seen.has(r.gtfs_route__line_ref))]
}

/** For tests: forget the days' verdicts. */
export function resetTimetableGaps() {
  verdicts.clear()
  checks.clear()
  shifted.clear()
}
