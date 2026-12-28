// Distances and small statistics, for the Engine and the screens alike.

import type { LatLon } from './types.ts'

/** A lat,lon pair from a trip link or walking request. Empty coordinates must not become zero. */
export function parseLl(value: string): LatLon | null {
  const parts = value.split(',')
  if (parts.length !== 2 || parts.some((part) => !part.trim())) return null
  const lat = Number(parts[0])
  const lon = Number(parts[1])
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null
}

/** Metres between two points on the globe. */
export function haversine(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000
  const toRad = (x: number) => (x * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

/** Walking speed, m/s. */
const WALK_SPEED = 1.2

/** Walking time in seconds for a straight-line distance: 1.3 stands in for the street detour. Used to pick and rank candidates; the shown walks are street-routed (streetSec). */
export const walkSec = (meters: number) => Math.round((meters * 1.3) / WALK_SPEED)

/** Walking time in seconds for a distance already measured along streets. */
export const streetSec = (meters: number) => Math.round(meters / WALK_SPEED)

/** Linear-interpolated quantile of an ascending, non-empty array. */
export function quantile(sorted: number[], q: number) {
  const pos = (sorted.length - 1) * q
  const lo = sorted[Math.floor(pos)]!
  const hi = sorted[Math.ceil(pos)]!
  return lo + (hi - lo) * (pos - Math.floor(pos))
}
