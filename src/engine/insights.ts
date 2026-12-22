// Real-world insights for an itinerary:
//  * history: what actually happened on the same line, same stops, same hour on past days (SIRI GPS)
//  * replay:  "if you had left at this time on each past day, when would you have arrived?"
//  * live:    live ETAs at the boarding stop + current line speed vs the usual speed at this hour
import type { Basis, Insights, Itinerary, Leg, LegHistory, LegLive, ReplayDay, ReplayLeg } from '../../shared/types.ts'
import { haversine, quantile } from '../../shared/geo.ts'
import { DEFAULT_WEIGHTS, scoreOf, USUAL_HEADWAY_MIN, type ScoreFacts } from '../../shared/ranking.ts'
import { isWeekendLine } from '../../shared/weekendLines.ts'
import { dayKind, weekdayKind } from './holidays.ts'
import { israelDate, sameClockShift } from './stops.ts'
import { iso, stride, type VehicleRow } from './stride.ts'
import { liveVehicles, progress, progressKmh, rideStopsFrom, stopLive } from './transit.ts'

const MIN = 60_000
const DAY = 24 * 3600 * 1000
const NEAR_M = 300
/** History windows start and end on this grid. */
const GRID = 30 * MIN

const t = (s: string) => +new Date(s)
/** Israel calendar date (YYYY-MM-DD) of a moment; UTC dates are wrong for trips around midnight. */
const dayOf = (ms: number) => israelDate(new Date(ms))

/** One observed pass of a ride past the board (and maybe alight) stop. Times are shifted to "today". */
export interface Pass {
  day: string
  shift: number
  boardTs: number
  alightTs: number | null
  durationSec: number | null
  delaySec: number | null
  alightDelaySec: number | null
}

/** `pinged`: the line reported GPS at all on those days (even if no ping was usable for our stops). */
export type History = LegHistory & { passes: Pass[]; pinged: boolean }

/**
 * Past days to sample: same weekday N weeks back, or the last N service days of the same kind. Either way only
 * days of the trip's service kind (src/engine/holidays.ts): a holiday on a usual Sunday is skipped, and a trip on a
 * holiday is compared with days that ran the same way (a chag with Saturdays and other chagim, and so on).
 */
export function pastDays(at: number, basis: Basis = 'weekday', n = 4) {
  const out: number[] = []
  const kind = dayKind(dayOf(at))
  const kindAt = (back: number) => dayKind(dayOf(at - back))
  // Only days that have happened can have GPS history: for a trip weeks ahead, the comparison days are the
  // matching days before today, not the future ones between.
  const happened = (back: number) => at - back < Date.now()
  // Same weekday works only while the trip's day is what its weekday usually is; a holiday looks day by day.
  if (basis === 'weekday' && kind === weekdayKind(dayOf(at))) {
    for (let k = 1; out.length < n && k < 200; k++) {
      const back = sameClockShift(at, k * 7 * DAY)
      if (happened(back) && kindAt(back) === kind) out.push(back)
    }
  } else {
    // A year and a bit: chol hamoed comes twice a year, so a break day still finds the last one.
    for (let k = 1; out.length < n && k < 400; k++) {
      const back = sameClockShift(at, k * DAY)
      if (happened(back) && kindAt(back) === kind) out.push(back)
    }
  }
  return out
}

/**
 * Fill in the ride's scheduled start and the stop offsets when the planner couldn't (Stride publishes a
 * ride's start time only after the day is over). Without them the history window lands in 1970: no GPS at all.
 */
async function withRideStart(leg: Leg): Promise<Leg> {
  if (leg.ride_start && leg.board_offset_sec != null) return leg
  const call = {
    gtfs_ride_id: leg.gtfs_ride_id,
    gtfs_route__line_ref: leg.route.line_ref,
    gtfs_stop__code: leg.board.code,
    stop_sequence: leg.board.seq,
    departure_time: leg.board.time,
  }
  const first = (await rideStopsFrom(call).catch(() => []))[0]
  const start = first?.departure ?? first?.arrival
  if (!start) return leg
  const offset = (time: string) => Math.round((t(time) - t(start)) / 1000)
  return {
    ...leg,
    ride_start: start,
    board_offset_sec: offset(leg.board.time),
    alight_offset_sec: offset(leg.alight.time),
  }
}

/** Observed passes of a line at board/alight points on past days. */
async function legHistory(leg: Leg, shifts: number[], laterLeg = false): Promise<History> {
  const dep = t(leg.board.time)
  const arr = t(leg.alight.time)
  // Filtering by the rides' *scheduled start* is ~100x faster on Stride than filtering by GPS timestamp
  // (0.3s vs 40s+), so we select rides that were scheduled to start within ±45 min of ours.
  const start = leg.ride_start ? t(leg.ride_start) : dep - (leg.board_offset_sec ?? 0) * 1000
  // Widened to whole half hours, so routes on the same line leaving a few minutes apart share one query per day
  // (and its cache) instead of each asking for an almost identical window.
  const days = isWeekendLine(leg.route.line_ref) ? [] : shifts
  const windows = days.map((shift) => ({
    shift,
    from: Math.floor((start - shift - 45 * MIN) / GRID) * GRID,
    to: Math.ceil((start - shift + (laterLeg ? 100 : 45) * MIN) / GRID) * GRID, // later legs: leave room for a late first leg
  }))
  const results = await Promise.all(
    windows.map((w) =>
      stride<VehicleRow>(
        '/siri_vehicle_locations/list',
        {
          siri_routes__line_ref: leg.route.line_ref,
          siri_routes__operator_ref: leg.route.operator_ref,
          siri_rides__scheduled_start_time_from: iso(w.from),
          siri_rides__scheduled_start_time_to: iso(w.to),
          limit: 15000,
        },
        24 * 3600,
        'soon', // past days: heavy, and the plan is already on screen without them
      ).catch(() => null),
    ),
  )

  const passes: Pass[] = []
  let pings = 0
  // The usual speed, measured as the live one is: distance along the route over time (transit.ts, progress).
  const moved = { meters: 0, seconds: 0 }
  windows.forEach((w, i) => {
    const rows = results[i]
    if (!rows) return
    const day = progress(rows)
    moved.meters += day.meters
    moved.seconds += day.seconds
    const byRide = new Map<number, VehicleRow[]>()
    for (const r of rows) {
      pings++
      const list = byRide.get(r.siri_ride__id)
      if (list) list.push(r)
      else byRide.set(r.siri_ride__id, [r])
    }
    for (const unsorted of byRide.values()) {
      const pts = unsorted.toSorted((a, b) => a.recorded_at_time.localeCompare(b.recorded_at_time))
      // Preferred: interpolate the moment the bus crossed the stop's distance-along-route.
      const cross = (D: number | null) => {
        if (D == null) return null
        for (let k = 0; k + 1 < pts.length; k++) {
          const p0 = pts[k]!
          const p1 = pts[k + 1]!
          const d0 = p0.distance_from_journey_start
          const d1 = p1.distance_from_journey_start
          if (d0 == null || d1 == null || d1 <= d0) continue
          if (d0 <= D && D <= d1) {
            const t0 = t(p0.recorded_at_time)
            const t1 = t(p1.recorded_at_time)
            if (t1 - t0 > 8 * MIN) return null // data gap
            return t0 + ((D - d0) / (d1 - d0)) * (t1 - t0)
          }
        }
        return null
      }
      // Fallback: nearest GPS point.
      const near = (lat: number, lon: number) => {
        let best: { d: number; ts: number } | null = null
        for (const p of pts) {
          const d = haversine(lat, lon, p.lat, p.lon)
          if (d < NEAR_M && (!best || d < best.d)) best = { d, ts: t(p.recorded_at_time) }
        }
        return best?.ts ?? null
      }
      const b = cross(leg.board.dist) ?? near(leg.board.lat, leg.board.lon)
      const a = cross(leg.alight.dist) ?? near(leg.alight.lat, leg.alight.lon)
      if (b == null) continue
      const schedStart = t(pts[0]!.siri_ride__scheduled_start_time)
      const boardTs = b + w.shift
      const sched = ((leg.alight_offset_sec ?? 0) - (leg.board_offset_sec ?? 0)) * 1000 || arr - dep
      // reject implausible segments (GPS / distance glitches)
      const alightTs = a != null && a - b > sched * 0.45 && a - b < sched * 4 + 20 * MIN ? a + w.shift : null
      passes.push({
        day: dayOf(b),
        shift: w.shift,
        boardTs,
        alightTs,
        durationSec: alightTs ? Math.round((alightTs - boardTs) / 1000) : null,
        delaySec:
          leg.board_offset_sec != null ? Math.round((b - (schedStart + leg.board_offset_sec * 1000)) / 1000) : null,
        alightDelaySec:
          alightTs && a != null && leg.alight_offset_sec != null
            ? Math.round((a - (schedStart + leg.alight_offset_sec * 1000)) / 1000)
            : null,
      })
    }
  })

  // Stats limited to rides around the planned boarding time (±40 min)
  const relevant = passes.filter((p) => Math.abs(p.boardTs - dep) <= 40 * MIN)
  const durs = relevant.flatMap((p) => (p.durationSec != null ? [p.durationSec] : [])).toSorted((x, y) => x - y)
  const delays = relevant.flatMap((p) => (p.delaySec != null ? [p.delaySec] : [])).toSorted((x, y) => x - y)
  return {
    passes,
    pinged: pings > 0,
    days: new Set(passes.map((p) => p.day)).size,
    samples: durs.length,
    duration: durs.length
      ? {
          p10: quantile(durs, 0.1),
          p50: quantile(durs, 0.5),
          p90: quantile(durs, 0.9),
          min: durs[0]!,
          max: durs.at(-1)!,
        }
      : null,
    delay: delays.length
      ? {
          p50: quantile(delays, 0.5),
          p90: quantile(delays, 0.9),
          onTimeRate: delays.filter((d) => d >= -90 && d <= 300).length / delays.length,
          earlyRate: delays.filter((d) => d < -90).length / delays.length,
        }
      : null,
    lineSpeed: progressKmh(moved),
    scheduledSec: (arr - dep) / 1000,
  }
}

async function legLive(leg: Leg, hist: History): Promise<LegLive> {
  const now = Date.now()
  const [atStop, live] = await Promise.all([
    // The stop screen's own live answer, with its fallbacks when curlbus fails: a card and the stop agree.
    stopLive(leg.board.code).catch(() => null),
    liveVehicles(leg.route.line_ref, leg.route.operator_ref).catch(() => ({ vehicles: [], avgSpeed: null })),
  ])
  const etas = (atStop?.lines ?? [])
    .filter((l) => l.line_ref === leg.route.line_ref)
    .flatMap((l) => l.live.flatMap((v) => (v.eta && t(v.eta) >= now - MIN ? [{ ...v, eta: v.eta }] : [])))
    .toSorted((a, b) => t(a.eta) - t(b.eta))
  const fresh = live.vehicles.filter((v) => now - t(v.recorded_at) < 4 * MIN)
  const liveSpeed = fresh.length ? live.avgSpeed : null
  const ratio = liveSpeed != null && hist.lineSpeed ? liveSpeed / hist.lineSpeed : null
  return {
    etas,
    ...(atStop?.estimated ? { estimated: true } : {}),
    activeVehicles: fresh.length,
    liveSpeed,
    usualSpeed: hist.lineSpeed,
    speedRatio: ratio,
    congestion:
      ratio == null ? 'unknown' : ratio < 0.6 ? 'heavy' : ratio < 0.85 ? 'moderate' : ratio > 1.15 ? 'light' : 'normal',
  }
}

/** Replay: for each past day, chain the actual observed rides. */
export function replay(itin: Itinerary, hists: History[], shifts: number[]): ReplayDay[] {
  const walks = itin.walks // seconds: [toFirstStop, (transfer), fromLastStop]
  const leave = t(itin.leave)
  return shifts.map((shift): ReplayDay => {
    const day = dayOf(leave - shift)
    let clock = leave + (walks[0] ?? 0) * 1000
    const legs: ReplayLeg[] = []
    let estimated = false
    for (const [i, leg] of itin.legs.entries()) {
      const H = hists[i]!
      const dayPasses = H.passes.filter((p) => p.shift === shift)
      const cand = dayPasses.filter((p) => p.boardTs >= clock - 30_000).toSorted((a, b) => a.boardTs - b.boardTs)[0]
      // SIRI coverage has gaps (rides that stop reporting, missing distance). Missing data != no bus.
      if (!cand && !H.pinged) {
        // No GPS feed for this line at all (light rail / rail): assume it runs to timetable.
        const board = Math.max(clock, t(leg.board.time))
        legs.push({
          wait: Math.round((board - clock) / 1000),
          ride: leg.scheduled_min * 60,
          estimated: true,
          timetable: true,
        })
        estimated = true
        clock = board + leg.scheduled_min * MIN + (walks[i + 1] ?? 0) * 1000
        continue
      }
      if (!cand) return { shift, day, ok: false, reason: dayPasses.length ? 'no-later-ride' : 'no-data', legs }
      let ride = cand.durationSec
      if (ride == null) {
        ride = H.duration?.p50 ?? leg.scheduled_min * 60
        estimated = true
      }
      legs.push({ wait: Math.round((cand.boardTs - clock) / 1000), ride, estimated: cand.durationSec == null })
      clock = cand.boardTs + ride * 1000 + (walks[i + 1] ?? 0) * 1000
    }
    return {
      shift,
      day,
      ok: true,
      estimated,
      legs,
      arrive: new Date(clock).toISOString(),
      totalMin: Math.round((clock - leave) / MIN),
    }
  })
}

/**
 * Minutes spent waiting at changes: per replayed day, the sum of the waits for every ride after the first,
 * averaged over the days whose replay reached the last ride. Null with no transfer or no such day.
 */
export function transferWait(rep: ReplayDay[], nLegs: number) {
  if (nLegs < 2) return null
  const totals = rep.flatMap((r) => (r.legs.length === nLegs ? [r.legs.slice(1).reduce((a, l) => a + l.wait, 0)] : []))
  return totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length / 60) : null
}

/** Chance of making transfer k (from leg k to leg k + 1), from observed delays. Null without enough data. */
export function transferRisk(h1: History, h2: History, itin: Itinerary, k = 0) {
  const l1 = itin.legs[k]
  const l2 = itin.legs[k + 1]
  if (!l1 || !l2) return null
  // Monte-Carlo over observed delays: leg-k arrival delay vs leg-(k+1) departure delay (same hour, past days).
  const walk = (itin.walks[k + 1] ?? 0) * 1000
  const plannedA = t(l1.alight.time)
  const plannedB = t(l2.board.time)
  const aDev = h1.passes.flatMap((p) =>
    p.alightDelaySec != null && Math.abs(p.boardTs - t(l1.board.time)) <= 30 * MIN ? [p.alightDelaySec * 1000] : [],
  )
  const bDev = h2.passes.flatMap((p) =>
    p.delaySec != null && Math.abs(p.boardTs - plannedB) <= 30 * MIN ? [p.delaySec * 1000] : [],
  )
  if (aDev.length < 2 || bDev.length < 2) return null
  let ok = 0
  let total = 0
  for (const da of aDev)
    for (const db of bDev) {
      total++
      if (plannedA + da + walk <= plannedB + db) ok++
    }
  return { successRate: ok / total, pairs: total }
}

/** Every transfer's risk, in order (null where data is missing). */
function transferRisks(hists: History[], itin: Itinerary) {
  return itin.legs.slice(1).map((_, k) => {
    const [a, b] = [hists[k], hists[k + 1]]
    return a && b ? transferRisk(a, b, itin, k) : null
  })
}

/** Chance of making all the measured transfers (assumed independent); pairs is the thinnest sample. */
export function combineTransfers(risks: ReturnType<typeof transferRisk>[]) {
  const known = risks.filter((r) => r != null)
  if (!known.length) return null
  return { successRate: known.reduce((p, r) => p * r.successRate, 1), pairs: Math.min(...known.map((r) => r.pairs)) }
}

/** Minutes to the next ride of the line changed to at change k: from the timetable, else how often that kind of line comes. */
function headwayMin(itin: Itinerary, k: number) {
  const next = itin.legs[k + 1]
  if (!next) return 0
  const gap = next.next_departure ? (t(next.next_departure) - t(next.board.time)) / MIN : 0
  return gap > 0 ? gap : USUAL_HEADWAY_MIN[next.route.mode]
}

/**
 * The facts the score is made of (shared/ranking.ts): the expected arrival (live, else the usual measured one, else
 * the timetable's), the bad-day spread, and each change's chance and frequency.
 */
function scoreFacts(
  itin: Itinerary,
  summary: Insights['summary'],
  liveEstimate: Insights['liveEstimate'],
  risks: ReturnType<typeof transferRisk>[] = [summary.transfer],
): ScoreFacts {
  // The live estimate already rides on measured ride times. Without it, what past days measured beats the
  // timetable: a route timetabled at 15 min that usually takes 30 must not win on paper.
  const [arrive, source]: [number, ScoreFacts['source']] = liveEstimate
    ? [t(liveEstimate.arrive), 'live']
    : summary.typicalMin != null
      ? [t(itin.leave) + summary.typicalMin * MIN, 'usual']
      : [t(itin.arrive), 'timetable']
  return {
    arrive: new Date(arrive).toISOString(),
    source,
    badDayExtraMin:
      summary.typicalMin != null && summary.badDayMin != null ? summary.badDayMin - summary.typicalMin : null,
    transfers: itin.legs
      .slice(1)
      .map((_, k) => ({ successRate: risks[k]?.successRate ?? null, headwayMin: headwayMin(itin, k) })),
    walkMin: itin.walks.reduce((a, b) => a + b, 0) / 60,
  }
}

/**
 * Risk-adjusted expected arrival (epoch ms) by the default weights: see scoreOf in shared/ranking.ts.
 * Lower is better; the plan screen adds directness against the other routes and recommends the lowest.
 */
export function riskScore(
  itin: Itinerary,
  summary: Insights['summary'],
  liveEstimate: Insights['liveEstimate'],
  risks: ReturnType<typeof transferRisk>[] = [summary.transfer],
) {
  return scoreOf(scoreFacts(itin, summary, liveEstimate, risks))
}

export async function insights(
  itin: Itinerary,
  /** `now`: leaving now, so the first bus that can still be reached from here counts, even a late one due before the
   * planned ride (#58, #59). Else from the planned leave. */
  opts: { basis?: Basis; n?: number; live?: boolean; now?: boolean } = {},
): Promise<Insights> {
  const { basis = 'weekday', n = 4 } = opts
  // Live ETAs and current speeds only describe a trip leaving around now, not one planned for another time.
  const live = opts.live !== false && Math.abs(t(itin.leave) - Date.now()) <= 60 * MIN
  const shifts = pastDays(t(itin.leave), basis, n)
  const legs = await Promise.all(itin.legs.map(withRideStart))
  const hists = await Promise.all(legs.map((leg, i) => legHistory(leg, shifts, i > 0)))
  const lives = live ? await Promise.all(itin.legs.map((leg, i) => legLive(leg, hists[i]!))) : []
  const rep = replay(itin, hists, shifts)
  // A day replayed purely from the timetable (no GPS on any leg) is the same every day: it says nothing about
  // usual vs. bad days, so it doesn't count towards those numbers.
  const okRuns = rep
    .flatMap((r) => (r.ok && r.totalMin != null && r.legs.some((l) => !l.timetable) ? [r.totalMin] : []))
    .toSorted((a, b) => a - b)

  // Live estimate: wait for the real ETA of leg 1, ride time = typical × congestion, then the transfer.
  let liveEstimate: Insights['liveEstimate'] = null
  if (live) {
    const now = Date.now()
    let clock = (opts.now ? now : Math.max(now, t(itin.leave))) + (itin.walks[0] ?? 0) * 1000
    const parts: NonNullable<Insights['liveEstimate']>['parts'] = []
    for (const [i, leg] of itin.legs.entries()) {
      const L = lives[i]!
      const H = hists[i]!
      const liveEta = L.etas.map((e) => t(e.eta)).find((e) => e >= clock - 30_000)
      const typicalDelay = (H.delay?.p50 ?? 0) * 1000
      const board = liveEta ?? Math.max(clock, t(leg.board.time) + typicalDelay)
      const baseRide = (H.duration?.p50 ?? leg.scheduled_min * 60) * 1000
      // Line-wide speed is only a proxy for our segment, so apply half of the deviation.
      const factor = L.speedRatio ? Math.min(1.6, Math.max(0.8, 1 + (1 / L.speedRatio - 1) * 0.5)) : 1
      const ride = baseRide * factor
      parts.push({
        board: new Date(board).toISOString(),
        source: liveEta ? 'live' : 'schedule',
        rideMin: Math.round(ride / MIN),
        measured: H.duration != null,
        factor,
      })
      clock = board + ride + (itin.walks[i + 1] ?? 0) * 1000
    }
    // Door to door: from leaving home just in time for the first ride, not from now (waiting at home is no trip time).
    const leftHome = t(parts[0]?.board ?? itin.leave) - (itin.walks[0] ?? 0) * 1000
    liveEstimate = { arrive: new Date(clock).toISOString(), parts, totalMin: Math.round((clock - leftHome) / MIN) }
  }

  // A change to a line that comes every few minutes is as good as made: missing it costs only that wait.
  const risks = transferRisks(hists, itin).map((r, k) =>
    r && headwayMin(itin, k) <= DEFAULT_WEIGHTS.safeHeadwayMin ? { ...r, successRate: 1 } : r,
  )
  const judged = rep.filter((r) => r.ok || r.reason === 'no-later-ride')
  const summary: Insights['summary'] = {
    typicalMin: okRuns.length ? quantile(okRuns, 0.5) : null,
    badDayMin: okRuns.length ? quantile(okRuns, 0.9) : null,
    bestMin: okRuns[0] ?? null,
    daysWithData: judged.length,
    reliability: judged.length ? judged.filter((r) => r.ok).length / judged.length : null,
    transfer: combineTransfers(risks),
    transferWaitMin: transferWait(rep, itin.legs.length),
  }

  const facts = scoreFacts(itin, summary, liveEstimate, risks)
  return {
    id: itin.id,
    basis,
    score: scoreOf(facts),
    facts,
    legs: itin.legs.map((leg, i) => {
      const { passes: _passes, pinged, ...history } = hists[i]!
      return { line: leg.route.short_name, mode: leg.route.mode, gps: pinged, history, live: lives[i] ?? null }
    }),
    replay: rep,
    summary,
    liveEstimate,
  }
}
