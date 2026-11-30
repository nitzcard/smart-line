// Which way traffic faces at each stop, so the map can draw an arrow on the stop sign.
// A stop has no direction of its own in GTFS, but its trips do: each trip has a shape, and the shape near the stop
// points the way the bus leaves it. Looking at the stop's own trips (not at whatever road is nearby) tells the two
// stops of a street apart, and the two stops of a light-rail station, which sit at identical coordinates.
//
// The MOT zip lists stop_times.txt before trips.txt, so no trip's shape is known while its stops are read. Trips of
// one line mostly make the same stop sequence, so the collector keeps one entry per distinct sequence ("pattern")
// plus a few of its trips, and learns the pattern's shape when trips.txt arrives.

const E6 = 1e6
const M_PER_DEG = 111_195
/** Metres of shape taken on each side of the stop to read the direction (a single short segment can be a kink). */
const REACH = 25
/** A stop further than this from its trip's shape wasn't on that road (shapes can skip a terminal's loop). */
const MAX_OFF = 50
/** Once the shape is this much further from the stop than its closest approach, the scan stops (it has moved on). */
const SCAN_PAST = 300
/** Trips remembered per pattern, in case the first has no shape. */
const TRIPS_PER_PATTERN = 3

const BINS = 36

/** The direction most trips of a stop agree on, averaged over the trips near it. */
export function dominantBearing(bearings: number[]): number | null {
  if (!bearings.length) return null
  const count = Array.from({ length: BINS }, () => 0)
  for (const b of bearings) count[Math.floor(b / (360 / BINS)) % BINS]!++
  let best = 0
  let bestScore = -1
  for (let i = 0; i < BINS; i++) {
    const score = count[(i + BINS - 1) % BINS]! + 2 * count[i]! + count[(i + 1) % BINS]!
    if (score > bestScore) {
      bestScore = score
      best = i
    }
  }
  const centre = (best + 0.5) * (360 / BINS)
  let sx = 0
  let sy = 0
  for (const b of bearings) {
    const off = Math.abs(((b - centre + 540) % 360) - 180)
    if (off > 2 * (360 / BINS)) continue
    sx += Math.sin((b * Math.PI) / 180)
    sy += Math.cos((b * Math.PI) / 180)
  }
  return Math.round(((Math.atan2(sx, sy) * 180) / Math.PI + 360) % 360) % 360
}

/** Where a stop sits along a shape, and which way the shape runs there. Null when the shape never passes the stop. */
export function bearingAlong(
  pts: Int32Array,
  from: number,
  stopLon: number,
  stopLat: number,
): { bearing: number; at: number } | null {
  const n = pts.length / 2
  const slon = Math.round(stopLon * E6)
  const slat = Math.round(stopLat * E6)
  const kx = (M_PER_DEG * Math.cos((stopLat * Math.PI) / 180)) / E6
  const ky = M_PER_DEG / E6
  // Vertex i in metres east and north of the stop.
  const x = (i: number) => (pts[i * 2]! - slon) * kx
  const y = (i: number) => (pts[i * 2 + 1]! - slat) * ky
  let best = Infinity
  let at = -1
  let bestT = 0
  let ax = x(from)
  let ay = y(from)
  for (let j = from; j < n - 1; j++) {
    const bx = x(j + 1)
    const by = y(j + 1)
    const sx = bx - ax
    const sy = by - ay
    const len2 = sx * sx + sy * sy
    const t = len2 ? Math.max(0, Math.min(1, -(ax * sx + ay * sy) / len2)) : 0
    const d = Math.hypot(ax + sx * t, ay + sy * t)
    if (d < best) {
      best = d
      at = j
      bestT = t
    } else if (best <= MAX_OFF && Math.hypot(bx, by) > best + SCAN_PAST) break
    ax = bx
    ay = by
  }
  if (at < 0 || best > MAX_OFF) return null
  // The shape REACH metres before and after the closest point; their chord is the way it runs there.
  const walk = (dir: 1 | -1): [number, number] => {
    // Position along the segment at+(dir<0 ? 0 : 1) .. the walk starts at the closest point and moves to the next vertex.
    let px = x(at) + (x(at + 1) - x(at)) * bestT
    let py = y(at) + (y(at + 1) - y(at)) * bestT
    let v = dir > 0 ? at + 1 : at
    for (let left = REACH; v >= 0 && v < n; v += dir) {
      const d = Math.hypot(x(v) - px, y(v) - py)
      if (d >= left || v + dir < 0 || v + dir >= n) {
        const f = d ? Math.min(1, left / d) : 0
        return [px + (x(v) - px) * f, py + (y(v) - py) * f]
      }
      left -= d
      px = x(v)
      py = y(v)
    }
    return [px, py]
  }
  const [bx, by] = walk(-1)
  const [fx, fy] = walk(1)
  const deg = (Math.atan2(fx - bx, fy - by) * 180) / Math.PI
  return { bearing: (deg + 360) % 360, at }
}

export function stopBearingCollector() {
  const patternOf = new Map<string, number>() // "stop,stop,stop" → index
  const patternStops: number[][] = []
  const patternShape: (string | undefined)[] = []
  const patternTrips: number[] = []
  const tripPattern = new Map<string, number>()
  const stops = new Map<number, { code: number; lat: number; lon: number }>()

  let curTrip: string | null = null
  let seqs: number[] = []
  let ids: number[] = []
  const flush = () => {
    if (curTrip == null || !ids.length) return
    let order = ids
    if (seqs.some((s, i) => i && s < seqs[i - 1]!))
      order = Array.from(seqs.keys())
        .toSorted((a, b) => seqs[a]! - seqs[b]!)
        .map((i) => ids[i]!)
    const key = order.join(',')
    let p = patternOf.get(key)
    if (p == null) {
      p = patternStops.length
      patternOf.set(key, p)
      patternStops.push(order)
      patternShape.push(undefined)
      patternTrips.push(0)
    }
    if (patternTrips[p]! < TRIPS_PER_PATTERN && !tripPattern.has(curTrip)) {
      patternTrips[p]!++
      tripPattern.set(curTrip, p)
    }
    seqs = []
    ids = []
  }

  return {
    /** A row of stop_times.txt. Rows of one trip come together. */
    stopTime(trip: string, stopId: number, seq: number) {
      if (trip !== curTrip) {
        flush()
        curTrip = trip
      }
      ids.push(stopId)
      seqs.push(seq)
    },
    /** A row of trips.txt. */
    trip(trip: string, shape: string) {
      flush() // the last trip of stop_times.txt is still open
      curTrip = null
      const p = tripPattern.get(trip)
      if (p != null) patternShape[p] ??= shape
    },
    /** A row of stops.txt. */
    stop(stopId: number, code: number, lat: number, lon: number) {
      if (Number.isFinite(code) && Number.isFinite(lat) && Number.isFinite(lon)) stops.set(stopId, { code, lat, lon })
    },
    /** Stop code → bearing in whole degrees, for every stop that has a trip with a shape. */
    finish(shapePoints: (shapeId: string) => Int32Array | undefined): Record<string, number> {
      flush()
      const votes = new Map<number, number[]>()
      for (let p = 0; p < patternStops.length; p++) {
        const pts = patternShape[p] == null ? undefined : shapePoints(patternShape[p]!)
        if (!pts || pts.length < 4) continue
        let from = 0
        for (const id of patternStops[p]!) {
          const s = stops.get(id)
          if (!s) continue
          const hit = bearingAlong(pts, from, s.lon, s.lat)
          if (!hit) continue
          from = hit.at
          const list = votes.get(id)
          if (list) list.push(hit.bearing)
          else votes.set(id, [hit.bearing])
        }
      }
      const out: Record<string, number> = {}
      for (const [id, list] of votes) {
        const b = dominantBearing(list)
        if (b != null) out[stops.get(id)!.code] = b
      }
      return out
    },
  }
}
