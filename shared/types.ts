// Shapes the Operations (engine.ts) return. The Engine's functions are typed against these and the UI imports them,
// so a change on either side fails `tsc` instead of silently drifting apart.
// Keep this file free of Node and DOM imports: the browser, the Engine's Web Worker and Node all include it.

import type { ScoreFacts } from './ranking.ts'

export const MODES = ['bus', 'brt', 'train', 'lrt', 'cable', 'ondemand'] as const
export type Mode = (typeof MODES)[number]
export type LngLat = [lon: number, lat: number]
/** The app's languages: Hebrew (the default) and English. */
export type Lang = 'he' | 'en'

export interface LatLon {
  lat: number
  lon: number
}

export interface Route {
  mode: Mode
  line_ref: number
  operator_ref: number
  short_name: string
  long_name: string
  /** Destination, parsed from long_name. */
  headsign: string
  /** The destination's city, where the headsign ends with one (a stop's lines): see shared/headsign.ts. */
  to_city?: string
  agency: string
  route_type: number
  gtfs_route_id?: number
}

export interface Stop extends LatLon {
  id: number
  code: number
  name: string
  city: string
  /** Which way traffic faces at the stop, in degrees clockwise from north. Absent when unknown. */
  bearing?: number
}

/** A stop from nearStops, with its distance in metres. */
export interface NearStop extends Stop {
  dist: number
}

// ---- stop
interface LiveEta extends LatLon {
  eta: string | null
  vehicle_ref: string
  /** Its timetable time here, when the source says which ride it is (trains): the difference is its delay. */
  sched?: string
}

export interface StopLine extends Route {
  scheduled: { time: string; gtfs_ride_id: number; seq: number }[]
  live: LiveEta[]
  next: string | null
  sample_ride_id: number | null
  /** Trains: the platform of the line's next one (Israel Railways). */
  platform?: number
}

export interface StopLinesResponse {
  stop: Stop
  lines: StopLine[]
  live_available: boolean
  /** The live times are our estimate from Stride's bus positions: curlbus refused us. */
  estimated?: boolean
}

// ---- line, ride
export interface Vehicle extends LatLon {
  ride_id: number
  vehicle_ref: string
  bearing: number | null
  /** km/h; null from curlbus, whose positions carry no speed. */
  velocity: number | null
  recorded_at: string
  scheduled_start: string
}

export interface RideStop extends LatLon {
  seq: number
  stop_id: number
  code: number
  name: string
  city: string
  arrival: string
  departure: string
  /** Metres along the route (GTFS shape_dist_traveled). */
  dist: number | null
}

/** A train's stop as Israel Railways has it now; null: it doesn't say (yet). */
export interface TrainStop {
  code: number
  platform: number | null
  /** Minutes late there (0: on time); null while the train isn't running. */
  late: number | null
}

export interface Shape {
  coords: LngLat[]
  /** Index into `coords` of each stop of the ride. */
  stopIdx: number[]
}

export interface LineResponse {
  stops: RideStop[]
  shape: Shape | null
}

/** A stop of a line before its ride is known: where it calls, not when. */
export type LineStop = Omit<RideStop, 'arrival' | 'departure' | 'dist'>

/** lineLocal: a line's stops and path from our files (MOT), shown while `line` finds the ride and its times. */
export interface LineSketch {
  stops: LineStop[]
  shape: Shape | null
}

/** timetable: one line's departures from one stop over the service day. */
export interface TimetableResponse {
  /** Scheduled departures, ISO, ascending. Live estimates come separately (the stop's stopLive). */
  times: string[]
}

export interface RideResponse {
  stops: RideStop[]
  shape: Shape
}

// ---- plan
/** A walk along real streets (the Edge's /api/walk). */
export interface StreetWalk {
  meters: number
  path: LngLat[]
}

export interface LegStop extends LatLon {
  stop_id: number
  code: number
  name: string
  seq: number
  dist: number | null
  time: string
}

export interface Leg {
  route: Route
  gtfs_ride_id: number
  /** Null when the source hasn't published it yet (today's rides). */
  ride_start: string | null
  board: LegStop
  alight: LegStop
  /** Offsets from the ride's scheduled start, to compare historical rides of the same line. */
  board_offset_sec: number | null
  alight_offset_sec: number | null
  scheduled_min: number
  /** Second legs only: when the next ride of this line leaves the transfer stop. */
  next_departure?: string | null
}

export interface Itinerary {
  id: string
  legs: Leg[]
  /** Walking seconds: [to first stop, (transfer), from last stop]. */
  walks: number[]
  walkMeters: number[]
  /** The street path of each walk, same order as `walks` (null: no street route came, the walk is a straight line). */
  walkPaths?: (LngLat[] | null)[]
  leave: string
  arrive: string
  durationMin: number
  transfers: number
}

export interface Plan {
  t0: string
  itineraries: Itinerary[]
  errorCode?: 'no-origin-stops' | 'no-destination-stops' | ViaError
  /** Set when the requested day's timetable isn't published yet: the service date whose timetable was used, shifted to the requested day. */
  timetableDate?: string
}

/** Why the user's own route (`via` lines) couldn't be planned. */
export type ViaError = 'via-not-near-origin' | 'via-not-near-destination' | 'via-no-route'

// ---- nextLines: which lines can come next in the user's own route
export interface LineOption {
  name: string
  mode: Mode
  /** Stable id of the line in one direction: picks that direction (see shared/via.ts). */
  line_ref: number
  operator_ref: number
  headsign: string
  agency: string
  /** First departure you can catch, at `stop`. */
  depart: string
  stop: string
  /** This line alone takes you on to the destination. */
  reaches: boolean
}

export interface LineOptions {
  options: LineOption[]
  /** The lines chosen so far don't work (then there are no options). */
  errorCode?: ViaError
}

// ---- insights
export type Basis = 'weekday' | 'daily'
type Congestion = 'heavy' | 'moderate' | 'normal' | 'light' | 'unknown'

export interface LegHistory {
  days: number
  samples: number
  duration: { p10: number; p50: number; p90: number; min: number; max: number } | null
  delay: { p50: number; p90: number; onTimeRate: number; earlyRate: number } | null
  lineSpeed: number | null
  scheduledSec: number
}

export interface LegLive {
  etas: (LatLon & { eta: string; vehicle_ref: string })[]
  /** The ETAs are our estimate, as StopLinesResponse.estimated. */
  estimated?: boolean
  activeVehicles: number
  liveSpeed: number | null
  usualSpeed: number | null
  speedRatio: number | null
  congestion: Congestion
}

interface InsightLeg {
  line: string
  mode: Mode
  /** Whether any GPS history was found for this line. */
  gps: boolean
  history: LegHistory
  live: LegLive | null
}

export interface ReplayLeg {
  wait: number
  ride: number
  estimated: boolean
  timetable?: boolean
}

export interface ReplayDay {
  shift: number
  day: string
  ok: boolean
  reason?: 'no-data' | 'no-later-ride'
  estimated?: boolean
  legs: ReplayLeg[]
  arrive?: string
  totalMin?: number
}

export interface Insights {
  id: string
  basis: Basis
  /** Risk-adjusted expected arrival (epoch ms), by the default weights. Lower is better. */
  score: number
  /** What the score is made of (shared/ranking.ts), so the plan screen can re-weigh and explain it. */
  facts: ScoreFacts
  legs: InsightLeg[]
  replay: ReplayDay[]
  summary: {
    typicalMin: number | null
    badDayMin: number | null
    bestMin: number | null
    daysWithData: number
    reliability: number | null
    transfer: { successRate: number; pairs: number } | null
    /** Average minutes waited at the transfer stop on replayed past days (null: no transfer or no data). */
    transferWaitMin: number | null
  }
  liveEstimate: {
    arrive: string
    parts: {
      board: string
      source: 'live' | 'schedule'
      rideMin: number
      /** Whether rideMin rests on measured ride times (GPS history); false: the timetable's, only to keep the clock. */
      measured: boolean
      factor: number
    }[]
    /** Door to door: leaving home in time for the first ride (walk, rides, changes), to arriving. */
    totalMin: number
  } | null
}

// ---- search
export interface Place extends LatLon {
  name: string
}

/**
 * An announced service change (MOT service alerts, through bus-alerts.com): a detour, cancelled or moved stops,
 * changed times. Only alerts that name lines or stops; nationwide and city-wide notices are left out.
 */
export interface ServiceAlert {
  id: string
  /** One-line title and full text, per language (Hebrew always; English when MOT wrote one). */
  header: { he: string; en?: string }
  description: { he: string; en?: string }
  /** When it applies: [start, end] in epoch ms, null for open-ended. Empty: always. */
  periods: [number | null, number | null][]
  /** The lines it changes (GTFS route_id: a line in one direction, our line_ref). */
  routes: number[]
  /** Stop codes no longer served, and temporary stops added. */
  removedStops: number[]
  addedStops: number[]
}

/** reverse: the address at a point ("רימון 1, קרית אונו"), null when unknown. */
export interface ReverseResponse {
  name: string | null
}

export interface SearchResponse {
  lines: Route[]
  stops: Stop[]
  places: Place[]
}

// ---- trafficPath: live traffic along given paths (the rides drawn on the map)
export type TrafficLevel = 'heavy' | 'mod' | 'ok'

export interface PathTrafficPiece {
  coords: LngLat[]
  /** null: no source has a live reading here now. */
  level: TrafficLevel | null
  /** Speed now, km/h. */
  kmh: number | null
  /** Speed to compare with, km/h: buses here a week ago (`bus`), or free-flowing traffic (`roads`). */
  usual: number | null
  /** How many measured segments matched this stretch. */
  samples: number
  /** `bus`: live bus GPS. `roads`: a road-traffic feed (none wired in yet). */
  source: 'bus' | 'roads' | null
}

export interface PathTrafficResponse {
  generated: string
  /** Per requested path, in order: the path cut into consecutive pieces. */
  paths: PathTrafficPiece[][]
}

/** One direction of a line: `dir` is the stop sequence's index (the `dir` of line and lineLocal), `last` its last stop. */
export interface LineDirection {
  /** The stop sequence, of this route or of `lineRef`'s. */
  dir: number
  last: number
  headsign: string
  /** The line's route the other way (its own line_ref), when it isn't the route asked about. */
  lineRef?: number
}
