import type { Messages } from '../i18n/messages'
import type { Insights, Itinerary, Plan, Route, StopLinesResponse } from '../types'
import {
  DEFAULT_WEIGHTS,
  partsTotalMin,
  roundParts,
  scoreOf,
  scoreParts,
  type ScoreFacts,
  type ScoreParts,
  type Weights,
} from '../../shared/ranking'
import { MIN, minsUntil, ms } from './format'
import { lineName } from './labels'

/** Door-to-door trip time by timetable: leaving home to arriving. Comparable with the replayed trip times. */
const tripMin = (it: Itinerary) => Math.round((ms(it.arrive) - ms(it.leave)) / MIN)

type TripSource = 'live' | 'usual' | 'timetable' | 'loading'

/** One term of the trip-time equation: walking, waiting at a stop (or a change), or a ride. */
interface TripPart {
  kind: 'walk' | 'wait' | 'ride'
  min: number
  /** The ride's leg (index into it.legs). */
  leg?: number
}

/**
 * The trip time as a sum: walk + (wait) + ride + walk + wait + ride + walk, in whole minutes that add up to the
 * card's number. Door to door: from leaving home just in time for the first ride to arriving. Live: the real ETAs and
 * ride times now. Usual: the past day closest to the usual time, scaled to it. Else the timetable.
 */
export function tripBreakdown(it: Itinerary, ins: Insights | null | undefined): { parts: TripPart[]; total: number } {
  const walks = it.walks.map((w) => (w ?? 0) * 1000)
  let rides: { board: number; alight: number }[]
  let arrive = ms(it.arrive)
  let start = ms(it.leave)
  let scale: number | null = null
  const live = ins?.liveEstimate
  const days = (ins?.replay ?? []).filter((d) => d.ok && d.totalMin != null && d.legs.length === it.legs.length)
  if (live && live.parts.length === it.legs.length) {
    rides = live.parts.map((p) => ({ board: ms(p.board), alight: ms(p.board) + p.rideMin * MIN }))
    arrive = ms(live.arrive)
    start = rides[0]!.board - walks[0]!
  } else if (ins?.summary.typicalMin != null && days.length) {
    const typical = ins.summary.typicalMin
    const day = days.reduce((a, b) => (Math.abs(b.totalMin! - typical) < Math.abs(a.totalMin! - typical) ? b : a))
    let clock = start + walks[0]!
    rides = day.legs.map((l, i) => {
      const board = clock + l.wait * 1000
      const alight = board + l.ride * 1000
      clock = alight + (walks[i + 1] ?? 0)
      return { board, alight }
    })
    arrive = clock
    // That day's waits and rides, stretched to the usual total (walks stay as they are).
    const walked = walks.reduce((a, b) => a + b, 0)
    const moving = arrive - start - walked
    scale = moving > 0 ? Math.max(0, typical * MIN - walked) / moving : 1
  } else {
    rides = it.legs.map((l) => ({ board: ms(l.board.time), alight: ms(l.alight.time) }))
  }
  const exact: TripPart[] = []
  let clock = start
  rides.forEach((r, i) => {
    exact.push({ kind: 'walk', min: (walks[i] ?? 0) / MIN })
    clock += walks[i] ?? 0
    exact.push({ kind: 'wait', min: Math.max(0, r.board - clock) / MIN })
    exact.push({ kind: 'ride', min: (r.alight - Math.max(clock, r.board)) / MIN, leg: i })
    clock = r.alight
  })
  exact.push({ kind: 'walk', min: Math.max(0, arrive - clock) / MIN })
  if (scale != null) for (const p of exact) if (p.kind !== 'walk') p.min *= scale
  const mins = roundParts(exact.map((p) => p.min))
  const parts = exact.map((p, i) => ({ ...p, min: mins[i]! }))
  return {
    // Zero-minute walks and waits say nothing; rides always show, so every line is named.
    parts: parts.filter((p) => p.kind === 'ride' || p.min > 0),
    total: mins.reduce((a, b) => a + b, 0),
  }
}

/**
 * The trip time to show, from what buses actually do: the live estimate (trips leaving now), else the
 * usual door-to-door time on past days. The timetable is used only when there is no measured data at all.
 */
export function measuredTrip(
  it: Itinerary,
  ins: Insights | null | undefined,
): { min: number | null; source: TripSource; arrive: string } {
  if (ins?.liveEstimate)
    return { min: Math.max(1, ins.liveEstimate.totalMin), source: 'live', arrive: ins.liveEstimate.arrive }
  if (ins?.summary.typicalMin != null) {
    const min = Math.round(ins.summary.typicalMin)
    return { min, source: 'usual', arrive: new Date(ms(it.leave) + min * MIN).toISOString() }
  }
  if (ins === undefined) return { min: null, source: 'loading', arrive: it.arrive }
  return { min: tripMin(it), source: 'timetable', arrive: it.arrive }
}

type TrafficLevel = 'heavy' | 'slow' | 'ok' | 'unknown'

interface TrafficPart {
  kind: 'walk' | 'ride'
  /** Minutes to show: a ride's real (measured) minutes, null when none were measured. */
  min: number | null
  /** Minutes for the bar's share of the line: the shown minutes, else the timetable's, for proportion only. */
  span: number
  route?: Pick<Route, 'mode' | 'short_name' | 'operator_ref'>
  level: TrafficLevel
  /** Live speed as a share of the usual speed. */
  ratio: number | null
}

/**
 * Leg i's ride time as buses really drive it, never the timetable's: the live estimate (the usual measured ride
 * × today's congestion), else the median of the rides measured on past days. Null when no ride was measured.
 */
function realRideMin(ins: Insights | null | undefined, i: number): number | null {
  const live = ins?.liveEstimate?.parts[i]
  if (live?.measured) return Math.max(1, live.rideMin)
  const p50 = ins?.legs[i]?.history.duration?.p50
  return p50 == null ? null : Math.max(1, Math.round(p50 / 60))
}

/** The trip as walk/ride parts with each ride's live traffic, for the "traffic on the way" bar. */
export function trafficLegs(it: Itinerary, ins: Insights | null | undefined): TrafficPart[] {
  const walk = (sec: number | undefined): TrafficPart[] =>
    (sec ?? 0) >= 60
      ? [
          {
            kind: 'walk',
            min: Math.round((sec ?? 0) / 60),
            span: Math.round((sec ?? 0) / 60),
            level: 'unknown',
            ratio: null,
          },
        ]
      : []
  const parts: TrafficPart[] = [...walk(it.walks[0])]
  it.legs.forEach((leg, i) => {
    if (i > 0) parts.push(...walk(it.walks[i])) // the walk of the change before ride i
    const live = ins?.legs[i]?.live
    const c = live?.congestion
    const rideMin = realRideMin(ins, i)
    parts.push({
      kind: 'ride',
      min: rideMin,
      span: rideMin ?? leg.scheduled_min,
      route: leg.route,
      level: c === 'heavy' ? 'heavy' : c === 'moderate' ? 'slow' : c === 'normal' || c === 'light' ? 'ok' : 'unknown',
      ratio: live?.speedRatio ?? null,
    })
  })
  parts.push(...walk(it.walks.at(-1)))
  return parts
}

/** Insights per itinerary id: the result, null when the server had nothing, undefined while loading. */
export type InsightsById = Record<string, Insights | null | undefined>

/** Why the recommended route beat the runner-up, in the terms the server score uses. */
export type RecoWhy =
  | { kind: 'earlier'; min: number; live: boolean }
  /** The winner arrives later than the runner-up (it won on risk): said first, so the badge never hides it. */
  | { kind: 'later'; min: number }
  /** The runner-up's transfer is often missed (pct of the time), and the winner's isn't. */
  | { kind: 'missRisk'; pct: number; other: Itinerary }
  | { kind: 'steadier'; extra: number; otherExtra: number }
  | { kind: 'noTransfer' }
  | { kind: 'fewerTransfers' }
  | { kind: 'transfer'; waitMin: number; otherWaitMin: number }
  /** A shorter, more direct trip (less time away, fewer stops, less distance); leaveLater: minutes later out the door. */
  | { kind: 'direct'; leaveLater: number | null }
  | { kind: 'overall' }
  /** The runner-up scored almost the same: say so, so the badge doesn't overstate the difference. */
  | { kind: 'close'; other: Itinerary }

interface Recommendation {
  id: string
  why: RecoWhy[]
}

type Scored = { it: Itinerary; ins: Insights }
const expectedArrive = (x: Scored) => ms(x.ins.liveEstimate?.arrive ?? x.it.arrive)
const badDayExtra = (ins: Insights) =>
  ins.summary.typicalMin != null && ins.summary.badDayMin != null
    ? ins.summary.badDayMin - ins.summary.typicalMin
    : null

/** Stops ridden, and kilometres ridden when every leg's shape distance (metres) is known. */
function rideSize(it: Itinerary) {
  const stops = it.legs.reduce((n, l) => n + Math.max(0, l.alight.seq - l.board.seq), 0)
  const km = it.legs.every((l) => l.alight.dist != null && l.board.dist != null)
    ? it.legs.reduce((n, l) => n + Math.max(0, l.alight.dist! - l.board.dist!), 0) / 1000
    : null
  return { stops, km }
}

/**
 * How much longer and less direct each trip is than the most direct option among `xs`, in minutes: a minute for
 * each minute more away from home (out the door to risk-adjusted arrival), plus stops and distance when far more than
 * the shortest ride's (30% and 6 stops: ¼ min a stop; 30% and 2 km: ½ min a km). The weights then cap it
 * (directMaxMin), so among routes arriving within a few minutes the shorter, more direct one wins, and a clearly
 * earlier one still does.
 */
function directExtra(xs: Scored[], w: Weights): Map<string, number> {
  // Away from home by the risk score before directness, so measured times count, not the timetable's.
  const trips = xs.map((x) => ({ x, away: scoreOf(x.ins.facts, 0, w) - ms(x.it.leave), ...rideSize(x.it) }))
  const minAway = Math.min(...trips.map((t) => t.away))
  const minStops = Math.min(...trips.map((t) => t.stops))
  const kms = trips.flatMap((t) => (t.km == null ? [] : [t.km]))
  const minKm = kms.length ? Math.min(...kms) : null
  const far = (v: number, min: number, abs: number) => v - min >= abs && v >= min * 1.3
  return new Map(
    trips.map((t) => {
      let p = (t.away - minAway) / MIN
      if (far(t.stops, minStops, 6)) p += (t.stops - minStops) * 0.25
      if (t.km != null && minKm != null && far(t.km, minKm, 2)) p += (t.km - minKm) * 0.5
      return [t.x.it.id, p]
    }),
  )
}

/** A route's score and what it is made of, by the given weights. */
export interface RankDetail {
  facts: ScoreFacts
  parts: ScoreParts
  /** Epoch ms: the expected arrival with every term added. Lower ranks first. */
  score: number
}

/**
 * Each option's score (shared/ranking.ts) and its terms: the Engine's facts, re-weighed by `w`, plus directness
 * against `among` (defaults to `its`: the options shown together). Options without insights are left out.
 */
export function rankDetails(
  its: Itinerary[],
  insights: InsightsById,
  among = its,
  w: Weights = DEFAULT_WEIGHTS,
): Map<string, RankDetail> {
  const scored = (xs: Itinerary[]) => xs.map((it) => ({ it, ins: insights[it.id] })).filter((x): x is Scored => !!x.ins)
  const extra = directExtra(scored(among), w)
  return new Map(
    scored(its).map((x) => {
      const facts = x.ins.facts
      const parts = scoreParts(facts, extra.get(x.it.id) ?? 0, w)
      return [x.it.id, { facts, parts, score: Math.round(ms(facts.arrive) + partsTotalMin(parts) * MIN) }]
    }),
  )
}

/** Scores to rank by, lower first (see rankDetails). */
function rankScores(
  its: Itinerary[],
  insights: InsightsById,
  among = its,
  w: Weights = DEFAULT_WEIGHTS,
): Map<string, number> {
  return new Map([...rankDetails(its, insights, among, w)].map(([id, d]) => [id, d.score]))
}

/** Reasons the winner scored better than the runner-up, strongest first (at most two), plus a close-call note. */
function reasons(w: Scored, r: Scored, score: Map<string, number>, weights: Weights): RecoWhy[] {
  const why: RecoWhy[] = []
  const earlier = Math.round((expectedArrive(r) - expectedArrive(w)) / MIN)
  if (earlier >= 1) why.push({ kind: 'earlier', min: earlier, live: !!w.ins.liveEstimate })
  // A missed transfer is usually what makes a slower route win, so it outranks a steadier ride.
  const missed = (x: Scored) => (x.it.transfers && x.ins.summary.transfer ? 1 - x.ins.summary.transfer.successRate : 0)
  const missR = missed(r)
  if (missR >= 0.1 && missR - missed(w) >= 0.1)
    why.push({ kind: 'missRisk', pct: Math.round(missR * 100), other: r.it })
  const ew = badDayExtra(w.ins)
  const er = badDayExtra(r.ins)
  if (ew != null && er != null && er - ew >= 1)
    why.push({ kind: 'steadier', extra: Math.round(ew), otherExtra: Math.round(er) })
  if (!w.it.transfers && r.it.transfers) why.push({ kind: 'noTransfer' })
  else if (w.it.transfers < r.it.transfers) why.unshift({ kind: 'fewerTransfers' })
  else {
    const tw = w.ins.summary.transferWaitMin
    const tr = r.ins.summary.transferWaitMin
    if (tw != null && tr != null && tr - tw >= 3) why.push({ kind: 'transfer', waitMin: tw, otherWaitMin: tr })
  }
  // Won on directness alone (the runner-up's risk score was better): that is the reason to give.
  const before = (x: Scored) => scoreOf(x.ins.facts, 0, weights)
  if (w.it.transfers === r.it.transfers && before(r) < before(w)) {
    const later = Math.round((ms(w.it.leave) - ms(r.it.leave)) / MIN)
    why.unshift({ kind: 'direct', leaveLater: later >= 1 ? later : null })
  }
  const out: RecoWhy[] = why.length ? why.slice(0, 2) : [{ kind: 'overall' }]
  if (earlier <= -1) out.unshift({ kind: 'later', min: -earlier })
  if (Math.abs(score.get(r.it.id)! - score.get(w.it.id)!) < 2 * MIN) out.push({ kind: 'close', other: r.it })
  return out
}

/** The recommended itinerary (fewest transfers, then lowest score) and why, once at least two options have insights. */
export function recommend(plan: Plan, insights: InsightsById, w: Weights = DEFAULT_WEIGHTS): Recommendation | null {
  const score = rankScores(plan.itineraries, insights, plan.itineraries, w)
  const scored = plan.itineraries
    .map((it) => ({ it, ins: insights[it.id] }))
    .filter((x): x is Scored => !!x.ins)
    .toSorted((a, b) => a.it.transfers - b.it.transfers || score.get(a.it.id)! - score.get(b.it.id)!)
  if (!scored.length || scored.length < Math.min(2, plan.itineraries.length)) return null
  const [best, next] = [scored[0]!, scored[1]]
  if (plan.itineraries.some((it) => it.transfers < best.it.transfers)) return null
  return { id: best.it.id, why: next ? reasons(best, next, score, w) : [{ kind: 'overall' }] }
}

/** Stable transfer groups keep the simplest trips first while scores load. */
export function rankSuggestions(its: Itinerary[], insights: InsightsById, among = its, w: Weights = DEFAULT_WEIGHTS) {
  return rankItineraries(its, insights, among, w).toSorted((a, b) => a.transfers - b.transfers)
}

/** Score order within each group. Keep timetable order until all scores settle. */
export function rankItineraries(
  its: Itinerary[],
  insights: InsightsById,
  among = its,
  w: Weights = DEFAULT_WEIGHTS,
): Itinerary[] {
  if (its.some((it) => insights[it.id] === undefined)) return its
  const score = rankScores(its, insights, among, w)
  return its.toSorted((a, b) => (score.get(a.id) ?? Infinity) - (score.get(b.id) ?? Infinity))
}

/** Minutes until the next three of these ETAs, a bus just past (up to a minute) as 0. */
const nextMins = (etas: string[]) =>
  etas
    .map((e) => minsUntil(e))
    .filter((n) => n >= -1)
    .toSorted((a, b) => a - b)
    .slice(0, 3)
    .map((n) => Math.max(0, n))

type Tone = 'good' | 'warn' | 'bad' | 'live'
interface KeyFact {
  tone: Tone
  text: string
}

/**
 * When the first line next reaches the boarding stop, live (the next three buses), or null without live data.
 * Always shown on a route card, beside any problem `keyFact` names: it is the first thing a rider looks for.
 * `board`: the boarding stop's own live answer (stopLive), which comes long before the insights (#68); the
 * insights' ETAs win once they are in, unless they have none.
 */
export function liveArrival(
  m: Messages,
  ins: Insights | null | undefined,
  it: Itinerary,
  board?: StopLinesResponse,
): KeyFact | null {
  const first = it.legs[0]!
  const known = nextMins(ins?.legs[0]?.live?.etas.map((e) => e.eta) ?? [])
  const atStop = board?.lines.find((l) => l.line_ref === first.route.line_ref)?.live ?? []
  const mins = known.length ? known : nextMins(atStop.flatMap((e) => (e.eta ? [e.eta] : [])))
  if (!mins.length) return null
  return { tone: 'live', text: m.keyFact.nextArrives(mins) }
}

/**
 * The one problem worth saying under a route card, or nothing: a line stuck in traffic, days when no bus
 * came, a long transfer, a line that runs late (unless its live arrival is known: that says it better).
 * When the next bus comes is `liveArrival`'s; everything else lives in the card's details dialog.
 */
export function keyFact(m: Messages, ins: Insights | null | undefined): KeyFact | null {
  if (!ins) return null
  const s = ins.summary
  const name = (l: Insights['legs'][number]) => lineName(m, l.mode, l.line)
  const jammed = ins.legs.find((l) => l.live?.congestion === 'heavy')
  if (jammed) return { tone: 'bad', text: m.keyFact.jam(name(jammed)) }
  if (s.reliability != null && s.reliability < 0.8 && s.daysWithData >= 3)
    return { tone: 'bad', text: m.keyFact.unreliable(Math.round((1 - s.reliability) * s.daysWithData), s.daysWithData) }
  const slow = ins.legs.find((l) => l.live?.congestion === 'moderate')
  if (slow) return { tone: 'warn', text: m.keyFact.slow(name(slow)) }
  if (s.transferWaitMin != null && s.transferWaitMin > 10)
    return { tone: 'warn', text: m.keyFact.longTransfer(Math.round(s.transferWaitMin)) }
  const l0 = ins.legs[0]
  const d = l0?.history.delay
  if (l0 && d && d.onTimeRate < 0.4 && d.p50 >= 180 && !nextMins(l0.live?.etas.map((e) => e.eta) ?? []).length)
    return { tone: 'warn', text: m.keyFact.late(name(l0), Math.round(d.p50 / 60)) }
  return null
}
