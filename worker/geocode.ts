// Addresses: text → places (search) and point → address (map long-press, "my location").
// Both come from Nominatim (OpenStreetMap).
import type { Place } from '../shared/types.ts'
import { UA } from '../src/engine/stride.ts'

type Lang = 'he' | 'en'
const langOf = (lang?: string): Lang => (lang === 'en' ? 'en' : 'he')

const DAY = 24 * 3600 * 1000

// ---- Search

async function nominatimSearch(q: string, lang: Lang): Promise<Place[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=il&accept-language=${lang}&limit=5&q=${encodeURIComponent(q)}`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) return []
  const rows = (await res.json()) as { display_name: string; lat: string; lon: string }[]
  return rows.map((r) => ({ name: r.display_name.split(',').slice(0, 3).join(','), lat: +r.lat, lon: +r.lon }))
}

const searchCache = new Map<string, { until: number; places: Promise<Place[]> }>()

export function geocode(q: string, lang?: string): Promise<Place[]> {
  const l = langOf(lang)
  const key = `${l}:${q.trim().replace(/\s+/g, ' ').toLowerCase()}`
  const hit = searchCache.get(key)
  if (hit && Date.now() < hit.until) return hit.places
  const places = nominatimSearch(q, l).catch((): Place[] => [])
  places.then((p) => {
    if (!p.length) searchCache.delete(key) // nothing found (or it failed): ask again next time
  })
  searchCache.set(key, { until: Date.now() + DAY, places })
  if (searchCache.size > 2000) searchCache.delete(searchCache.keys().next().value!)
  return places
}

// ---- Reverse: by point, rounded to ~10 m (a phone's fix jitters, and Nominatim asks for low volume).

const reverseCache = new Map<string, { until: number; name: Promise<string | null> }>()

async function nominatimReverse(lat: number, lon: number, lang: Lang): Promise<string | null> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=${lang}&lat=${lat}&lon=${lon}`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`nominatim ${res.status}`)
  const a = ((await res.json()) as { address?: Record<string, string> }).address ?? {}
  const street = a.road ?? a.pedestrian ?? a.footway ?? a.square
  const place = a.city ?? a.town ?? a.village ?? a.suburb
  if (!street) return place ?? null
  const line = a.house_number ? `${street} ${a.house_number}` : street
  return place ? `${line}, ${place}` : line
}

/** "רימון 1, קרית אונו": street and number, then the town. Null when the point has no street. */
export function reverseGeocode(lat: number, lon: number, lang?: string): Promise<string | null> {
  const l = langOf(lang)
  const key = `${lat.toFixed(4)},${lon.toFixed(4)},${l}`
  const hit = reverseCache.get(key)
  if (hit && Date.now() < hit.until) return hit.name
  const name = nominatimReverse(lat, lon, l)
  reverseCache.set(key, { until: Date.now() + DAY, name })
  name.catch(() => reverseCache.delete(key)) // a failure is retried next time
  if (reverseCache.size > 5000) reverseCache.delete(reverseCache.keys().next().value!)
  return name
}
