export function haversine(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000
  const toRad = (x: number) => (x * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

/** Walking time in seconds: 1.2 m/s with a 1.3 street-detour factor. */
export const walkSec = (meters: number) => Math.round((meters * 1.3) / 1.2)

/** Linear-interpolated quantile of an ascending, non-empty array. */
export function quantile(sorted: number[], q: number) {
  const pos = (sorted.length - 1) * q
  const lo = sorted[Math.floor(pos)]!
  const hi = sorted[Math.ceil(pos)]!
  return lo + (hi - lo) * (pos - Math.floor(pos))
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

/** An error that the HTTP layer turns into this status (and optional machine-readable code). */
export class HttpError extends Error {
  readonly status: number
  readonly code: string | null
  constructor(status: number, message: string, code: string | null = null) {
    super(message)
    this.status = status
    this.code = code
  }
}
