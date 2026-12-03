import type { Messages } from '../i18n/messages'
import type { Insights, Itinerary, Plan, Route } from '../types'
import { MIN, minsUntil, ms } from './format'
import { lineName } from './labels'

/** Door-to-door trip time by timetable: leaving home to arriving. Comparable with the replayed trip times. */
export const tripMin = (it: Itinerary) => Math.round((ms(it.arrive) - ms(it.leave)) / MIN)

export type TripSource = 'live' | 'usual' | 'timetable' | 'loading'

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

export type TrafficLevel = 'heavy' | 'slow' | 'ok' | 'unknown'

export interface TrafficPart {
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
export function realRideMin(ins: Insights | null | undefined, i: number): number | null {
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
  | { kind: 'transfer'; waitMin: number; otherWaitMin: number }
  /** A shorter, more direct trip (less time away, fewer stops, less distance); leaveLater: minutes later out the door. */
  | { kind: 'direct'; leaveLater: number | null }
  | { kind: 'overall' }
  /** The runner-up scored almost the same: say so, so the badge doesn't overstate the difference. */
  | { kind: 'close'; other: Itinerary }

export interface Recommendation {
  id: string
  why: RecoWhy[]
}

type Scored = { it: Itinerary; ins: Insights }
const expectedArrive = (x: Scored) => ms(x.ins.liveEstimate?.arrive ?? x.it.arrive)
const badDayExtra = (ins: Insights) =>
  ins.summary.typicalMin != null && ins.summary.badDayMin != null
    ? ins.summary.badDayMin - ins.summary.typicalMin
    : null

/** At most this much earlier arrival is given up for a shorter, more direct trip: a bigger gap always wins. */
const DIRECT_MAX = 5 * MIN

/** Stops ridden, and kilometres ridden when every leg's shape distance (metres) is known. */
function rideSize(it: Itinerary) {
  const stops = it.legs.reduce((n, l) => n + Math.max(0, l.alight.seq - l.board.seq), 0)
  const km = it.legs.every((l) => l.alight.dist != null && l.board.dist != null)
    ? it.legs.reduce((n, l) => n + Math.max(0, l.alight.dist! - l.board.dist!), 0) / 1000
    : null
  return { stops, km }
}

/**
 * What each trip costs beyond when it gets there, against the most direct option among `xs`: a minute
 * for each minute more away from home (out the door to risk-adjusted arrival), plus stops and distance when far more
 * than the shortest ride's (30% and 6 stops, or 30% and 2 km). Capped at DIRECT_MAX, so among routes
 * arriving within a few minutes the shorter, more direct one wins, and a clearly earlier one still does.
 */
function directPenalty(xs: Scored[]): Map<string, number> {
  // Away from home by the risk score (a risk-adjusted arrival), so measured times count, not the timetable's.
  const trips = xs.map((x) => ({ x, away: x.ins.score - ms(x.it.leave), ...rideSize(x.it) }))
  const minAway = Math.min(...trips.map((t) => t.away))
  const minStops = Math.min(...trips.map((t) => t.stops))
  const kms = trips.flatMap((t) => (t.km == null ? [] : [t.km]))
  const minKm = kms.length ? Math.min(...kms) : null
  const far = (v: number, min: number, abs: number) => v - min >= abs && v >= min * 1.3
  return new Map(
    trips.map((t) => {
      let p = t.away - minAway
      if (far(t.stops, minStops, 6)) p += (t.stops - minStops) * 0.25 * MIN
      if (t.km != null && minKm != null && far(t.km, minKm, 2)) p += (t.km - minKm) * 0.5 * MIN
      return [t.x.it.id, Math.min(DIRECT_MAX, Math.max(0, p))]
    }),
  )
}

/**
 * Scores to rank by, lower first: the server risk score plus the directness penalty, weighed against
 * `among` (defaults to `its`: the options shown together). Options without insights are left out.
 */
export function rankScores(its: Itinerary[], insights: InsightsById, among = its): Map<string, number> {
  const scored = (xs: Itinerary[]) => xs.map((it) => ({ it, ins: insights[it.id] })).filter((x): x is Scored => !!x.ins)
  const pen = directPenalty(scored(among))
  return new Map(scored(its).map((x) => [x.it.id, x.ins.score + (pen.get(x.it.id) ?? 0)]))
}

/** Reasons the winner scored better than the runner-up, strongest first (at most two), plus a close-call note. */
function reasons(w: Scored, r: Scored, score: Map<string, number>): RecoWhy[] {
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
  else {
    const tw = w.ins.summary.transferWaitMin
    const tr = r.ins.summary.transferWaitMin
    if (tw != null && tr != null && tr - tw >= 3) why.push({ kind: 'transfer', waitMin: tw, otherWaitMin: tr })
  }
  // Won on directness alone (the runner-up's risk score was better): that is the reason to give.
  if (r.ins.score < w.ins.score) {
    const later = Math.round((ms(w.it.leave) - ms(r.it.leave)) / MIN)
    why.unshift({ kind: 'direct', leaveLater: later >= 1 ? later : null })
  }
  const out: RecoWhy[] = why.length ? why.slice(0, 2) : [{ kind: 'overall' }]
  if (earlier <= -1) out.unshift({ kind: 'later', min: -earlier })
  if (score.get(r.it.id)! - score.get(w.it.id)! < 2 * MIN) out.push({ kind: 'close', other: r.it })
  return out
}

/** The recommended itinerary (lowest rank score) and why, once at least two options have insights. */
export function recommend(plan: Plan, insights: InsightsById): Recommendation | null {
  const score = rankScores(plan.itineraries, insights)
  const scored = plan.itineraries
    .map((it) => ({ it, ins: insights[it.id] }))
    .filter((x): x is Scored => !!x.ins)
    .toSorted((a, b) => score.get(a.it.id)! - score.get(b.it.id)!)
  if (!scored.length || scored.length < Math.min(2, plan.itineraries.length)) return null
  const [w, r] = scored
  return { id: w!.it.id, why: r ? reasons(w!, r, score) : [{ kind: 'overall' }] }
}

/**
 * Itineraries best first, by the same rank score the recommendation uses (weighed against `among`, the
 * options shown together), so the recommended route always heads the list. Keeps the given order while
 * any insights are still loading (so cards don't jump around as answers trickle in); options whose
 * insights failed go last, in their given order.
 */
export function rankItineraries(its: Itinerary[], insights: InsightsById, among = its): Itinerary[] {
  if (its.some((it) => insights[it.id] === undefined)) return its
  const score = rankScores(its, insights, among)
  return its.toSorted((a, b) => (score.get(a.id) ?? Infinity) - (score.get(b.id) ?? Infinity))
}

export type Tone = 'good' | 'warn' | 'bad' | 'live'
export interface KeyFact {
  tone: Tone
  text: string
}

/**
 * The one thing worth saying under a route card, or nothing: a problem first (a line stuck in traffic,
 * days when no bus came, a long transfer, a line that runs late), else when the next bus arrives.
 * Everything else lives in the card's details dialog, so a card never repeats itself.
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
  if (l0 && d && d.onTimeRate < 0.4 && d.p50 >= 180)
    return { tone: 'warn', text: m.keyFact.late(name(l0), Math.round(d.p50 / 60)) }
  const eta = l0?.live?.etas[0]
  if (l0 && eta) return { tone: 'live', text: m.keyFact.nextArrives(name(l0), Math.max(0, minsUntil(eta.eta))) }
  return null
}
