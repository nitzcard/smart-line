import { MIN, ms } from './format'

/** A live estimate this far from every scheduled departure belongs to none of them (a bus that is very late, or an extra trip). */
const MATCH_WITHIN = 25 * MIN

/**
 * Pairs each live estimate with the scheduled departure closest to it, each departure at most once.
 * Returns scheduled ISO → live ISO. Both lists are ISO instants.
 */
export function matchLive(scheduled: string[], live: string[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const l of live.toSorted()) {
    let best: string | null = null
    let bestGap = MATCH_WITHIN
    for (const s of scheduled) {
      if (out.has(s)) continue
      const gap = Math.abs(ms(s) - ms(l))
      if (gap <= bestGap) {
        best = s
        bestGap = gap
      }
    }
    if (best) out.set(best, l)
  }
  return out
}
