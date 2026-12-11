// Which announced service changes (ServiceAlert, from the Edge) concern what a screen shows: a line, a stop, or a
// planned route at the time of each of its rides.
import type { Itinerary, ServiceAlert } from '../types'

const HOUR = 3600_000
/** A line or stop screen also shows what starts soon: a detour from this evening matters this afternoon. */
export const SOON = 12 * HOUR

/** Whether one of its periods overlaps [from, to] (no periods: always). */
export function activeBetween(a: ServiceAlert, from: number, to = from) {
  if (!a.periods.length) return true
  return a.periods.some(([start, end]) => (start == null || start <= to) && (end == null || end >= from))
}

/** Alerts that change a line (one direction: its line_ref), on now or starting within SOON. */
export const alertsForLine = (alerts: ServiceAlert[], lineRef: number, now: number) =>
  alerts.filter((a) => a.routes.includes(lineRef) && activeBetween(a, now, now + SOON))

/** Alerts that cancel a stop or add a temporary one there, on now or starting within SOON. */
export const alertsForStop = (alerts: ServiceAlert[], code: number, now: number) =>
  alerts.filter(
    (a) => (a.removedStops.includes(code) || a.addedStops.includes(code)) && activeBetween(a, now, now + SOON),
  )

/**
 * Alerts that touch a planned route when it runs: a ride's line is changed during that ride, or the stop it
 * boards or gets off at is cancelled then.
 */
export function alertsForItinerary(alerts: ServiceAlert[], it: Itinerary) {
  return alerts.filter((a) =>
    it.legs.some((l) => {
      if (!activeBetween(a, Date.parse(l.board.time), Date.parse(l.alight.time))) return false
      return (
        a.routes.includes(l.route.line_ref) ||
        a.removedStops.includes(l.board.code) ||
        a.removedStops.includes(l.alight.code)
      )
    }),
  )
}

/** The alert's text in the screen's language, Hebrew when MOT wrote no other. */
export const alertText = (t: { he: string; en?: string }, lang: string) => (lang === 'en' && t.en ? t.en : t.he)
