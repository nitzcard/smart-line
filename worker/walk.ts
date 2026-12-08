// Walking routes along real streets: two points → metres and path, from OpenStreetMap's public foot router (OSRM).
import type { LngLat, StreetWalk } from '../shared/types.ts'
import { UA } from '../shared/ua.ts'

const DAY = 24 * 3600 * 1000
/** Farther than this is no walk to a stop: refused rather than routed. */
export const MAX_WALK_M = 3000

const cache = new Map<string, { until: number; walk: Promise<StreetWalk> }>()

async function route(a: LngLat, b: LngLat): Promise<StreetWalk> {
  const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${a[0]},${a[1]};${b[0]},${b[1]}?overview=full&geometries=geojson`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) })
  if (!res.ok) throw new Error(`foot router ${res.status}`)
  const body = (await res.json()) as {
    code?: string
    routes?: { distance: number; geometry: { coordinates: LngLat[] } }[]
  }
  const r = body.routes?.[0]
  if (body.code !== 'Ok' || !r?.geometry.coordinates.length) throw new Error('no foot route')
  return { meters: Math.round(r.distance), path: r.geometry.coordinates }
}

/** Points are rounded to ~1 m: the same stop pair is asked for by every visitor, so most answers are cached. */
export function streetWalk(a: LngLat, b: LngLat): Promise<StreetWalk> {
  const r = (p: LngLat): LngLat => [+p[0].toFixed(5), +p[1].toFixed(5)]
  const [from, to] = [r(a), r(b)]
  const key = `${from}>${to}`
  const hit = cache.get(key)
  if (hit && Date.now() < hit.until) return hit.walk
  const walk = route(from, to)
  cache.set(key, { until: Date.now() + DAY, walk })
  walk.catch(() => cache.delete(key)) // a failure is retried next time
  if (cache.size > 5000) cache.delete(cache.keys().next().value!)
  return walk
}
