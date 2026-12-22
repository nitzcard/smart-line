// A line's destination as MOT writes it in the line's long name: the last stop and its city joined by a dash
// ("מסוף אור יהודה/הורדה-אור יהודה"). The app shows them on one line, the stop and then its city (destinationLine).
import type { Route } from './types.ts'

/**
 * The city at the end of a destination: the first split at a dash whose rest is a city `isCity` knows (city and
 * stop names both hold dashes, so the text alone can't tell). '' when it ends with no known city.
 */
export function headsignCity(headsign: string, isCity: (name: string) => boolean): string {
  for (let i = headsign.indexOf('-'); i > 0; i = headsign.indexOf('-', i + 1)) {
    const city = headsign.slice(i + 1).trim()
    if (headsign.slice(0, i).trim() && isCity(city)) return city
  }
  return ''
}

/** The destination's city when it is the line's last stop's: `to_city` where a list of a line's stops is at hand. */
export const lastStopCity = (headsign: string, city: string | undefined) =>
  city ? headsignCity(headsign, (c) => c === city) : ''

/** The destination without its city: the last stop alone (the whole destination when its city is unknown). */
export function headsignStop(r: Pick<Route, 'headsign' | 'to_city'>): string {
  const head = r.to_city && r.headsign.endsWith(r.to_city) ? r.headsign.slice(0, -r.to_city.length).trim() : ''
  return head.endsWith('-') ? head.slice(0, -1).trim() : r.headsign
}

/** MOT's mark on a last stop that only lets people off: true of every last stop, so it says nothing. */
const ALIGHT = /\s*\/\s*(הורדה|alight(ing)?|drop[- ]?off|disembark(ing)?)$/i

/**
 * A destination on one line, from its last stop and city as the screen names them: "stop, city", or the stop alone
 * when it already names the city ("מסוף אור יהודה") or the city is unknown.
 */
export function destinationLine(stop: string, city: string): string {
  const place = stop.replace(ALIGHT, '')
  return !city || place.includes(city) ? place : `${place}, ${city}`
}
