// How routes are ranked and how a trip's time adds up: every weight in one place, and the equations that use them.
// The Engine (insights.ts) and the plan screen (lib/itinerary.ts) both rank with these, and the plan screen's
// calculator dialogs print the same equations, so what the rider reads is what was computed.
// To tune the ranking, change DEFAULT_WEIGHTS (riders can also adjust them in the list's calculator dialog).
import type { Mode } from './types.ts'

export interface Weights {
  /** Minutes added per minute a bad day (the 9th worst of 10) takes beyond a usual day. */
  badDay: number
  /** A change to a line that comes at least this often (minutes) counts as certain: missing it costs that little. */
  safeHeadwayMin: number
  /** Minutes added per minute of a longer, less direct trip, before the cap. */
  direct: number
  /** The most minutes a less direct trip loses: a route arriving more than this much earlier still wins. */
  directMaxMin: number
  /** Minutes added per minute of walking (on top of the walk's own time, already in the arrival). 0: walking costs nothing extra. */
  walk: number
  /** Minutes added per change of vehicle. */
  transfer: number
}

export const DEFAULT_WEIGHTS: Weights = {
  badDay: 0.25,
  safeHeadwayMin: 5,
  direct: 1,
  directMaxMin: 5,
  walk: 0,
  transfer: 0,
}

/** How often a line comes when the timetable gives no next ride (minutes): light rail far more often than a bus. */
export const USUAL_HEADWAY_MIN: Record<Mode, number> = {
  bus: 15,
  brt: 10,
  lrt: 6,
  train: 30,
  cable: 10,
  ondemand: 30,
}

/** Planner: a ride is replaced by walking when walking the same way takes at most this long (minutes). */
export const WALK_INSTEAD_MAX_MIN = 10

/** One change's share of the score: what missing it costs (the wait for the next ride), times the chance of missing. */
export interface TransferPart {
  /** Chance of making it, from past days' delays; null when unknown (then it counts as made). */
  successRate: number | null
  /** Minutes to the next ride of the line changed to (its frequency). */
  headwayMin: number
  /** True when the line comes so often (≤ safeHeadwayMin) that a miss costs nothing worth counting. */
  safe: boolean
  /** Minutes added: (1 − successRate) × headwayMin, or 0 when safe. */
  min: number
}

/** The Engine's facts behind a route's score, before the plan screen adds directness (it needs the other routes). */
export interface ScoreFacts {
  /** Expected arrival (ISO): live, else usual on past days, else the timetable's. */
  arrive: string
  source: 'live' | 'usual' | 'timetable'
  /** Bad-day minutes beyond a usual day (null: no measured days). */
  badDayExtraMin: number | null
  transfers: { successRate: number | null; headwayMin: number }[]
  /** Minutes walked in all. */
  walkMin: number
}

export function transferPart(t: ScoreFacts['transfers'][number], w: Weights = DEFAULT_WEIGHTS): TransferPart {
  const safe = t.headwayMin <= w.safeHeadwayMin
  const p = safe ? 1 : (t.successRate ?? 1)
  return { successRate: safe ? 1 : t.successRate, headwayMin: t.headwayMin, safe, min: (1 - p) * t.headwayMin }
}

/** The score's terms, in minutes added to the expected arrival. */
export interface ScoreParts {
  badDayMin: number
  transfers: TransferPart[]
  walkMin: number
  transferMin: number
  directMin: number
}

/**
 * score = expected arrival
 *       + badDay × (bad day − usual)
 *       + Σ (1 − chance of making the change) × minutes to the next ride   (0 when it comes every ≤ safeHeadwayMin)
 *       + walk × walking minutes + transfer × changes
 *       + min(directMaxMin, direct × extra minutes away from home)        (plan screen: against the other routes)
 * Lower is better: the score is an arrival time with the risks priced in, in epoch ms.
 */
export function scoreParts(f: ScoreFacts, directExtraMin = 0, w: Weights = DEFAULT_WEIGHTS): ScoreParts {
  return {
    badDayMin: w.badDay * Math.max(0, f.badDayExtraMin ?? 0),
    transfers: f.transfers.map((t) => transferPart(t, w)),
    walkMin: w.walk * f.walkMin,
    transferMin: w.transfer * f.transfers.length,
    directMin: Math.min(w.directMaxMin, Math.max(0, w.direct * directExtraMin)),
  }
}

export const partsTotalMin = (p: ScoreParts) =>
  p.badDayMin + p.transfers.reduce((a, t) => a + t.min, 0) + p.walkMin + p.transferMin + p.directMin

/** The score itself (epoch ms): expected arrival plus every term. */
export const scoreOf = (f: ScoreFacts, directExtraMin = 0, w: Weights = DEFAULT_WEIGHTS) =>
  Math.round(+new Date(f.arrive) + partsTotalMin(scoreParts(f, directExtraMin, w)) * 60_000)

/**
 * Whole minutes that add up to the rounded total: each part is rounded on the running sum, so a breakdown
 * "4 + 25 + 3 + 2 + 3 = 37" always adds up on screen.
 */
export function roundParts(parts: number[]): number[] {
  let acc = 0
  let shown = 0
  return parts.map((p) => {
    acc += p
    const r = Math.round(acc) - shown
    shown += r
    return r
  })
}

/** Weights as the rider adjusted them, kept in the browser (lib/weights.ts reads and writes this key). */
export const WEIGHTS_KEY = 'rank-weights'

/** Saved weights, each field checked; anything missing or unreadable falls back to its default. */
export function readWeights(raw: string | null): Weights {
  let o: Record<string, unknown> = {}
  try {
    o = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
  } catch {
    o = {}
  }
  const w = { ...DEFAULT_WEIGHTS }
  for (const k of Object.keys(w) as (keyof Weights)[]) {
    const v = o[k]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100) w[k] = v
  }
  return w
}
