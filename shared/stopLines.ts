// A stop's lines come from two sources that answer at different speeds: the timetable (our MOT files, at once) and
// live arrivals (curlbus, about a second). Each is its own Operation (stop, stopLive), and the stop screen merges
// whatever has come so far with this.
import type { StopLine, StopLinesResponse } from './types.ts'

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
