import type { Vehicle } from '../types'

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
 * none from curlbus, Stride's. Undefined while neither can say yet: Stride's buses wait for curlbus's first answer
 * (or its failure), else a refresh shows each bus where it was minutes ago and then jumps it ahead; curlbus's "none"
 * waits for Stride.
 */
export function mergeVehicles(
  stride: Vehicle[] | undefined,
  live: Vehicle[] | undefined,
  failed: { stride?: boolean; live?: boolean } = {},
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
  if (stride) return stride
  return failed.stride ? (live ?? []) : undefined
}
