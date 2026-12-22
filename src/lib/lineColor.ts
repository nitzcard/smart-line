import type { Route } from '../types'

/**
 * Bus operators' brand colours, by MOT operator_ref (stable across days, and present on live vehicles even when
 * the agency name isn't). Darkened just enough that white line numbers stay readable. Trains, light rail, BRT and
 * cable keep their system colours.
 */
const OPERATOR_COLORS: Record<number, string> = {
  3: '#0b8a3e', // Egged (green)
  135: '#0b8a3e', // Derech Egged
  5: '#1659b8', // Dan (blue)
  31: '#1659b8', // Dan BaDarom
  32: '#1659b8', // Dan Be'er Sheva
  15: '#e06a00', // Metropoline (orange)
  16: '#2b3d8f', // Superbus
  18: '#6a3d9a', // Kavim
  25: '#4d7a1c', // Electra Afikim
  4: '#4d7a1c', // Electra Afikim Tahbura
  6: '#7a5a1e', // S.A.M
  23: '#1878a8', // Galim
  37: '#8e2b7d', // Extra
  38: '#8e2b7d', // Extra Jerusalem
  14: '#2e6b4f', // Nateev Express
  34: '#3a5f8a', // Tnufa
  35: '#1f6e8c', // Beit Shemesh Express
  24: '#5a6b2e', // Golan Regional Council
  1000001: '#0b7fa8', // Sababus (weekendFeeds.ts)
  1000002: '#0f7f63', // Na'im
  7: '#5b4a8a', // Nazareth Travel & Tourism
}

type Colored = Pick<Route, 'mode'> & { operator_ref?: number }

/** The line's colour as CSS: its operator's for buses, else its mode's. */
export function lineColor(route: Colored): string {
  const op = route.mode === 'bus' && route.operator_ref != null ? OPERATOR_COLORS[route.operator_ref] : undefined
  return op ?? `var(--m-${route.mode ?? 'bus'})`
}

/** A CSS colour resolved to a value, for the map and SVG attributes (which can't read CSS variables). */
export function cssColor(c: string): string {
  const v = /^var\((--[\w-]+)\)$/.exec(c)?.[1]
  return v ? getComputedStyle(document.documentElement).getPropertyValue(v).trim() : c
}

/** The line's colour resolved to a value, for the map. */
export const lineColorValue = (route: Colored) => cssColor(lineColor(route))

/**
 * The two compared routes' own colours (A, B), the same on the map and in the sheet. Lines often share an
 * operator's colour, so comparing by line colour could show two identical routes.
 */
export const CMP_COLORS = ['var(--cmp-a)', 'var(--cmp-b)'] as const
