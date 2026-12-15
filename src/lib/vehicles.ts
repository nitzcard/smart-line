import type { Mode, Vehicle } from '../types'

/** A bus that moved at least this far since Stride last saw it gets its heading from that move. */
const MIN_MOVE_M = 40

/** Degrees clockwise from north, from one position to another (short distances). */
function heading(from: Vehicle, to: Vehicle) {
  const dx = (to.lon - from.lon) * Math.cos((to.lat * Math.PI) / 180) * 111_320
  const dy = (to.lat - from.lat) * 111_320
  return Math.hypot(dx, dy) < MIN_MOVE_M ? null : ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360
}

/**
 * A line's buses from both sources (vehicles, vehiclesLive). When curlbus has any, they are the picture (about a
 * minute old): each keeps Stride's ride when Stride knows the bus, and points the way it moved since (no speed: Stride's
 * reading is minutes old); buses
 * only Stride has are left out, as Stride runs ~7 minutes behind (a bus it still shows may have ended its ride). With
 * none from curlbus, Stride's, but not for a bus line: curlbus knows every bus on its way (the last stop is always
 * asked), so a bus only Stride has stopped reporting or ended its ride (#65). Undefined while neither can say yet: Stride's buses wait for curlbus's first answer
 * (or its failure), else a refresh shows each bus where it was minutes ago and then jumps it ahead; curlbus's "none"
 * waits for Stride.
 */
export function mergeVehicles(
  stride: Vehicle[] | undefined,
  live: Vehicle[] | undefined,
  failed: { stride?: boolean; live?: boolean } = {},
  mode?: Mode,
): Vehicle[] | undefined {
  if (live?.length) {
    const old = new Map((stride ?? []).map((v) => [v.vehicle_ref, v]))
    return live.map((v) => {
      const s = old.get(v.vehicle_ref)
      if (!s) return v
      return {
        ...v,
        ride_id: s.ride_id,
        scheduled_start: v.scheduled_start || s.scheduled_start,
        bearing: heading(s, v) ?? s.bearing,
      }
    })
  }
  if (live === undefined && !failed.live) return undefined
  if (live && mode === 'bus') return live
  if (stride) return stride
  return failed.stride ? (live ?? []) : undefined
}

/** A stop of the line's timetable: where it is, and how many minutes after the ride's start the bus is due there. */
export interface PlannedStop {
  lat: number
  lon: number
  min: number
}

/** A bus this close to a stop is "at" it, for comparing with the timetable. */
const AT_STOP_M = 300

/**
 * The line's timetable as minutes from the first stop, from one of its rides (the line view's ride). Other rides of
 * the line keep about the same gaps between stops, so this stands in for the tapped bus's own. Empty without times.
 */
export function plannedStops(stops: { lat: number; lon: number; departure?: string }[]): PlannedStop[] {
  const t0 = stops[0]?.departure ? +new Date(stops[0].departure) : NaN
  if (!Number.isFinite(t0)) return []
  return stops.flatMap((s) => {
    const t = s.departure ? +new Date(s.departure) : NaN
    return Number.isFinite(t) ? [{ lat: s.lat, lon: s.lon, min: (t - t0) / 60_000 }] : []
  })
}

export interface RideTimes {
  /** The ride's planned departure from its first stop (ISO). */
  start: string
  /** Whole minutes from that departure to the bus's last reported position; negative: not due to leave yet. */
  elapsedMin: number
  /** When the timetable has the bus at the stop it is at now (ISO), and how late it is there (minutes, negative:
   * early). Null when the bus is near no stop of `plan`. */
  here: { planned: string; lateMin: number } | null
}

/**
 * How long a bus has been on its ride (from its planned start to its last position), and, near a stop, how it stands
 * against the timetable there. Null when its planned start is unknown.
 */
export function rideTimes(v: Vehicle, plan: PlannedStop[] = []): RideTimes | null {
  const t0 = v.scheduled_start ? +new Date(v.scheduled_start) : NaN
  const at = +new Date(v.recorded_at)
  if (!Number.isFinite(t0) || !Number.isFinite(at)) return null
  const elapsed = (at - t0) / 60_000
  // Near a stop the line passes twice (a loop), the pass nearer in time is the one.
  let best: PlannedStop | null = null
  if (elapsed >= 0)
    for (const s of plan) {
      const d = Math.hypot((v.lat - s.lat) * 111_000, (v.lon - s.lon) * 111_000 * Math.cos((s.lat * Math.PI) / 180))
      if (d <= AT_STOP_M && (!best || Math.abs(s.min - elapsed) < Math.abs(best.min - elapsed))) best = s
    }
  return {
    start: new Date(t0).toISOString(),
    elapsedMin: Math.floor(elapsed),
    here: best
      ? { planned: new Date(t0 + best.min * 60_000).toISOString(), lateMin: Math.round(elapsed - best.min) }
      : null,
  }
}

/** Two stops of a ride this close are one spot passed twice (a loop): told apart by time. */
const SAME_SPOT_M = 20

/** Where a ride's own bus is on the ride's stops: the stop it is at, and how late it runs there. */
export interface RideProgress {
  /** The stop's sequence number (on a loop, the pass nearer the bus's time). */
  seq: number
  /** Whole minutes behind the timetable there; negative: early. */
  lateMin: number
}

/**
 * The ride's bus against the ride's own timetable: the nearest stop it stands at (within AT_STOP_M) and how late it is there.
 * The stops after it are due that much later (#53, #55). Null away from every stop, or without times.
 */
export function rideProgress(
  v: Vehicle,
  stops: { seq: number; lat: number; lon: number; departure?: string }[],
): RideProgress | null {
  const at = +new Date(v.recorded_at)
  if (!Number.isFinite(at)) return null
  const first = stops[0]?.departure ? +new Date(stops[0].departure) : NaN
  // The nearest stop; a stop passed twice (the same spot) by the pass nearer in time.
  let best: { seq: number; d: number; late: number } | null = null
  for (const s of stops) {
    const t = s.departure ? +new Date(s.departure) : NaN
    if (!Number.isFinite(t)) continue
    const d = Math.hypot((v.lat - s.lat) * 111_000, (v.lon - s.lon) * 111_000 * Math.cos((s.lat * Math.PI) / 180))
    const late = (at - t) / 60_000
    if (d > AT_STOP_M) continue
    if (!best || d < best.d - SAME_SPOT_M || (d <= best.d + SAME_SPOT_M && Math.abs(late) < Math.abs(best.late)))
      best = { seq: s.seq, d, late }
  }
  if (!best) return null
  // Waiting at the start before its time: it leaves on time, not early.
  const late = at < first ? Math.max(0, best.late) : best.late
  return { seq: best.seq, lateMin: Math.round(late) }
}

/** A line bus on its way to a stop (or at it), with when its own ride is due there and when it will really come. */
export interface BusDue {
  vehicle_ref: string
  /** Its ride's planned time at the stop (ISO). */
  sched: string
  /** That plus how late it runs where it is now (ISO). */
  eta: string
}

/**
 * The line's buses not yet past stop `seq` of `stops` (one ride's stop list, with times), each placed by `rideProgress`
 * on its own ride: the same stops and gaps, moved to its planned start. A stop's live arrivals drop a bus once it
 * reaches the stop, and leave out some on their way: this says when each one the map has will come (#59).
 */
export function busesDue(
  vehicles: Vehicle[],
  stops: { seq: number; lat: number; lon: number; departure?: string }[],
  seq: number,
): BusDue[] {
  const t0 = stops[0]?.departure ? +new Date(stops[0].departure) : NaN
  const target = stops.find((s) => s.seq === seq)
  const at = target?.departure ? +new Date(target.departure) : NaN
  if (!Number.isFinite(t0) || !Number.isFinite(at)) return []
  return vehicles.flatMap((v) => {
    const start = v.scheduled_start ? +new Date(v.scheduled_start) : NaN
    if (!Number.isFinite(start)) return []
    const shift = start - t0
    const own = stops.map((s) => ({
      ...s,
      departure: s.departure ? new Date(+new Date(s.departure) + shift).toISOString() : undefined,
    }))
    const p = rideProgress(v, own)
    if (!p || p.seq > seq) return []
    const sched = at + shift
    return [
      {
        vehicle_ref: v.vehicle_ref,
        sched: new Date(sched).toISOString(),
        eta: new Date(sched + p.lateMin * 60_000).toISOString(),
      },
    ]
  })
}
