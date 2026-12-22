// A stop's lines come from two sources that answer at different speeds: the timetable (our MOT files, at once) and
// live arrivals (curlbus, about a second). Each is its own Operation (stop, stopLive), and the stop screen merges
// whatever has come so far with this.
import { headsignStop } from './headsign.ts'
import type { Route, StopLine, StopLinesResponse } from './types.ts'

const MIN = 60_000

/**
 * The timetable's lines with the live arrivals put on them (matched by line_ref), plus the lines only live data
 * knows, each with its next arrival, soonest first. Either part may still be missing.
 */
export function mergeStopLines(
  schedule: StopLinesResponse | undefined,
  live: StopLinesResponse | undefined,
  now: number,
): StopLinesResponse | undefined {
  const stop = schedule?.stop ?? live?.stop
  if (!stop) return undefined
  const lines: StopLine[] = (schedule?.lines ?? []).map((l) => ({ ...l, live: [...l.live] }))
  for (const l of live?.lines ?? []) {
    const known = lines.find((s) => s.line_ref === l.line_ref)
    if (known) {
      known.live.push(...l.live)
      if (l.platform != null) known.platform = l.platform
    } else if (l.live.some((v) => v.eta)) lines.push({ ...l, live: [...l.live] })
  }
  for (const l of lines) {
    l.live.sort((a, b) => (a.eta ?? '').localeCompare(b.eta ?? ''))
    l.next = l.live.find((v) => v.eta)?.eta ?? l.scheduled.find((s) => +new Date(s.time) >= now - MIN)?.time ?? null
    l.sample_ride_id ??= l.scheduled[0]?.gtfs_ride_id ?? null
  }
  lines.sort((a, b) => (a.next ?? '9').localeCompare(b.next ?? '9'))
  return {
    stop,
    lines,
    live_available: live?.live_available ?? false,
    ...(live?.estimated ? { estimated: true } : {}),
  }
}

/**
 * What tells one line from another to a rider at a stop: operator, kind, number and last stop. MOT gives each route
 * variant of a line (one that skips a few stops, say) its own line_ref, so line_ref alone lists the line twice (#73).
 */
const lineSign = (l: Route) => [l.operator_ref, l.mode, l.short_name, headsignStop(l).trim()].join('|')

/** Whether two routes are the same line to a rider at a stop: see lineSign. */
export const sameSign = (a: Route, b: Route) => lineSign(a) === lineSign(b)

/** Each line once: the first of its route variants stands for them all. */
export function oncePerLine<R extends Route>(lines: R[]): R[] {
  const seen = new Set<string>()
  return lines.filter((l) => {
    const sign = lineSign(l)
    return !seen.has(sign) && !!seen.add(sign)
  })
}

/**
 * mergeStopLines' lines (soonest first), a line's route variants as one row: the variant coming first, with the times
 * of them all. Its live times stay out while the first to come has none, so a later live bus never hides a sooner one.
 * For showing only: live arrivals are matched by line_ref before this.
 */
export function joinVariants(lines: StopLine[]): StopLine[] {
  return oncePerLine(lines).map((first) => {
    const all = lines.filter((l) => sameSign(l, first))
    if (all.length === 1) return first
    return {
      ...first,
      scheduled: all.flatMap((l) => l.scheduled).toSorted((a, b) => a.time.localeCompare(b.time)),
      live: first.live.some((v) => v.eta)
        ? all.flatMap((l) => l.live).toSorted((a, b) => (a.eta ?? '').localeCompare(b.eta ?? ''))
        : first.live,
    }
  })
}

/** One coming arrival of a line at a stop. */
interface Arrival {
  time: string
  live: boolean
  /** A live one's timetable time, when its source says it (trains). */
  sched?: string
}

/** A live bus is taken for a timetable ride due up to this much after it: buses run late, seldom early. */
const EARLY_MS = 3 * MIN

/**
 * A line's coming arrivals at a stop, soonest first: the live ones, and the timetable's rides after the first of
 * them that no live one stands for. Each live arrival stands for the ride it names (trains), else for the last ride
 * due before it (or up to EARLY_MS after it), so one bus never shows as two.
 */
export function nextArrivals(line: Pick<StopLine, 'live' | 'scheduled'>, now = Date.now()): Arrival[] {
  const coming = (iso: string) => +new Date(iso) >= now - 1.5 * MIN
  const live = line.live
    .flatMap((v) => (v.eta && coming(v.eta) ? [{ time: v.eta, live: true, sched: v.sched }] : []))
    .toSorted((a, b) => a.time.localeCompare(b.time))
  const rides = line.scheduled
    .map((s) => s.time)
    .filter(coming)
    .toSorted()
  for (const v of live) {
    const i = v.sched
      ? rides.findIndex((t) => +new Date(t) === +new Date(v.sched!))
      : rides.findLastIndex((t) => +new Date(t) <= +new Date(v.time) + EARLY_MS)
    if (i >= 0) rides.splice(i, 1)
  }
  const first = live[0]
  return [
    ...live,
    ...rides.filter((t) => !first || +new Date(t) > +new Date(first.time)).map((time) => ({ time, live: false })),
  ].toSorted((a, b) => +new Date(a.time) - +new Date(b.time))
}
