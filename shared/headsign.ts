// A line's destination as MOT writes it in the line's long name: the last stop and its city joined by a dash
// ("מסוף אור יהודה/הורדה-אור יהודה"). The stop screen shows the city as the row's title and the stop under it.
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
