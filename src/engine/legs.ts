// Building blocks shared by the planner (suggested routes) and the user's own route (myroute.ts).
import type { Leg, LegStop, RideStop } from '../../shared/types.ts'
import type { RideStopRow } from './stride.ts'
import { routeInfo } from './transit.ts'

export const MIN = 60_000
export const BUS_RADIUS = 700 // walking distance to a bus stop
export const RAIL_RADIUS = 1200 // people walk further to rail / light-rail stations
export const TRANSFER_RADIUS = 350
export const TRANSFER_BUFFER_SEC = 90

export const isRail = (r: RideStopRow) => r.gtfs_route__route_type === '0' || r.gtfs_route__route_type === '2'
export const t = (s: string) => +new Date(s)

/** A leg end from a ride-stop row (a stop near the origin or destination). */
export const fromRow = (r: RideStopRow, time: string): LegStop => ({
  stop_id: r.gtfs_stop_id,
  code: r.gtfs_stop__code,
  name: r.gtfs_stop__name,
  lat: r.gtfs_stop__lat,
  lon: r.gtfs_stop__lon,
  seq: r.stop_sequence,
  dist: r.shape_dist_traveled,
  time,
})

/** A leg end from a ride's stop sequence (a transfer stop). */
export const fromSeq = (s: RideStop, time: string): LegStop => ({
  stop_id: s.stop_id,
  code: s.code,
  name: s.name,
  lat: s.lat,
  lon: s.lon,
  seq: s.seq,
  dist: s.dist,
  time,
})

export function makeLeg(ride: RideStopRow, board: LegStop, alight: LegStop): Leg {
  // Stride fills a ride's start time only after the day is over: for today's rides it's null.
  // Then the offsets stay null and insights look the start up from the ride's first stop.
  const start = ride.gtfs_ride__start_time
  const offset = (time: string) => (start ? Math.round((t(time) - t(start)) / 1000) : null)
  return {
    route: routeInfo(ride),
    gtfs_ride_id: ride.gtfs_ride_id,
    ride_start: start,
    board,
    alight,
    board_offset_sec: offset(board.time),
    alight_offset_sec: offset(alight.time),
    scheduled_min: Math.round((t(alight.time) - t(board.time)) / MIN),
  }
}

/** An itinerary before ranking: times in epoch ms. `walks` = [to first stop, ...transfers, from last stop]. */
export interface Draft {
  legs: Leg[]
  walks: number[]
  walkMeters: number[]
  leave: number
  arrive: number
}

/** Line names as people type them ("18", " 5א ", "R1"), for matching against a route's short name. */
export const normLine = (s: string) => s.trim().toLowerCase()
