// Each line's stops in order and the ride times between them, read from MOT's stop_times.txt by the nightly data
// job (scripts/build-data.ts via gtfsImport.ts) into line-stops/*.json, so the planner knows where a ride goes
// without asking Stride for its stops. MOT gives every ride of a line the same times between stops, so one ride
// seen at one stop (a Stride timetable row) tells the whole ride.
//
// The MOT zip lists stop_times.txt before trips.txt, so the collector first groups rides by stop sequence and
// timing ("pattern" and "profile"), and gives them to their lines when trips.txt arrives.
import type { LinePattern } from './dataFormat.ts'

/** "HH:MM:SS" (hours past 24 for rides after midnight) → seconds. */
export const gtfsSeconds = (t: string) => {
  const [h, m, s] = t.split(':')
  return Number(h) * 3600 + Number(m) * 60 + Number(s)
}

export function linePatternCollector() {
  const patternOf = new Map<string, number>() // "stop,stop|seq,seq" → index
  const patterns: { ids: number[]; seqs: number[] | null }[] = []
  const profileOf: Map<string, number>[] = [] // per pattern: "0,140,90" → index
  const profiles: number[][][] = [] // per pattern, per profile: seconds from the previous stop
  /** trip → pattern, profile, first departure. */
  const trips = new Map<string, [number, number, number]>()
  /** route → pattern → profile → first departures. */
  const lines = new Map<string, Map<number, Map<number, Set<number>>>>()
  /** route → pattern → the rides in the timetable window: [first departure, days bitmask, profile]. */
  const windowRides = new Map<string, Map<number, [number, number, number][]>>()
  const codes = new Map<number, number>()

  let cur: string | null = null
  let rows: [seq: number, stop: number, time: number][] = []
  const flush = () => {
    if (cur == null || !rows.length) return
    rows.sort((a, b) => a[0] - b[0])
    const ids = rows.map((r) => r[1])
    const seqs = rows.every((r, i) => r[0] === i + 1) ? null : rows.map((r) => r[0])
    const key = `${ids.join(',')}|${seqs?.join(',') ?? ''}`
    let p = patternOf.get(key)
    if (p == null) {
      p = patterns.length
      patternOf.set(key, p)
      patterns.push({ ids, seqs })
      profileOf.push(new Map())
      profiles.push([])
    }
    const steps = rows.map((r, i) => (i ? r[2] - rows[i - 1]![2] : 0))
    const stepKey = steps.join(',')
    let f = profileOf[p]!.get(stepKey)
    if (f == null) {
      f = profiles[p]!.length
      profileOf[p]!.set(stepKey, f)
      profiles[p]!.push(steps)
    }
    trips.set(cur, [p, f, rows[0]![2]])
    rows = []
  }

  return {
    /** A row of stop_times.txt. Rows of one trip come together. */
    stopTime(trip: string, stopId: number, seq: number, time: string) {
      if (trip !== cur) {
        flush()
        cur = trip
      }
      rows.push([seq, stopId, gtfsSeconds(time)])
    },
    /** A row of trips.txt. `days`: the days of the timetable window it runs on, as a bitmask (bit 0: the first). */
    trip(trip: string, route: string, days = 0) {
      flush() // the last trip of stop_times.txt is still open
      cur = null
      const t = trips.get(trip)
      if (!t) return
      if (days) {
        let byPattern = windowRides.get(route)
        if (!byPattern) windowRides.set(route, (byPattern = new Map()))
        let rides = byPattern.get(t[0])
        if (!rides) byPattern.set(t[0], (rides = []))
        rides.push([t[2], days, t[1]])
      }
      let byPattern = lines.get(route)
      if (!byPattern) lines.set(route, (byPattern = new Map()))
      let byProfile = byPattern.get(t[0])
      if (!byProfile) byPattern.set(t[0], (byProfile = new Map()))
      let starts = byProfile.get(t[1])
      if (!starts) byProfile.set(t[1], (starts = new Set()))
      starts.add(t[2])
    },
    /** A row of stops.txt. */
    stop(stopId: number, code: number) {
      if (Number.isFinite(code)) codes.set(stopId, code)
    },
    /** route_id → its patterns, most rides first. A pattern with a stop that has no code is left out. */
    finish(): Record<string, LinePattern[]> {
      flush()
      const out: Record<string, LinePattern[]> = {}
      for (const [route, byPattern] of lines) {
        const list: (LinePattern & { rides: number })[] = []
        for (const [p, byProfile] of byPattern) {
          const c = patterns[p]!.ids.map((id) => codes.get(id))
          if (c.some((x) => x == null)) continue
          const used = [...byProfile].map(([f, starts]) => ({
            f,
            t: profiles[p]![f]!,
            s: [...starts].toSorted((a, b) => a - b),
          }))
          used.sort((a, b) => b.s.length - a.s.length)
          const seqs = patterns[p]!.seqs
          const profileAt = new Map(used.map((u, i) => [u.f, i]))
          const w = (windowRides.get(route)?.get(p) ?? [])
            .toSorted((a, b) => a[0] - b[0] || a[1] - b[1])
            .flatMap(([start, days, f]) => [start, days, profileAt.get(f)!])
          list.push({
            c: c as number[],
            ...(seqs ? { q: seqs } : {}),
            t: used.map((u) => u.t),
            ...(used.length > 1 ? { s: used.map((u) => u.s) } : {}),
            ...(w.length ? { w } : {}),
            rides: used.reduce((n, u) => n + u.s.length, 0),
          })
        }
        if (list.length)
          out[route] = list.toSorted((a, b) => b.rides - a.rides).map(({ rides: _rides, ...pattern }) => pattern)
      }
      return out
    },
  }
}

/** One stop of a ride worked out from its line's pattern. */
export interface PatternStop {
  seq: number
  code: number
  /** Seconds after the ride's call at the known stop (negative before it). */
  after: number
}

/**
 * A ride's stops from one of its calls: at stop `code`, number `seq`, `daySecs` seconds into the service day (two
 * readings after midnight: of this day, and past 24:00 of the day before).
 * Null when no pattern of the line calls at that stop with that number (the line changed since the feed).
 */
export function rideFromPatterns(
  patterns: LinePattern[],
  call: { code: number; seq: number; daySecs: number[] },
): PatternStop[] | null {
  for (const p of patterns) {
    const at = p.q ? p.q.indexOf(call.seq) : call.seq - 1
    if (at < 0 || p.c[at] !== call.code) continue
    const offsets = p.t.map((steps) => {
      let sum = 0
      return steps.map((s) => (sum += s))
    })
    // The profile whose rides leave the first stop when this one would have; else the most common.
    const f = p.s
      ? Math.max(
          0,
          offsets.findIndex((o, i) =>
            call.daySecs.some((sec) => p.s![i]!.some((start) => Math.abs(start - (sec - o[at]!)) <= 60)),
          ),
        )
      : 0
    const off = offsets[f]!
    return p.c.map((code, i) => ({ seq: p.q ? p.q[i]! : i + 1, code, after: off[i]! - off[at]! }))
  }
  return null
}
