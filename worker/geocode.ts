// Addresses: text → places (search) and point → address (map long-press, "my location").
// Both come from Nominatim (OpenStreetMap).
import type { Lang, Place } from '../shared/types.ts'
import { UA } from '../shared/ua.ts'

const langOf = (lang?: string): Lang => (lang === 'en' ? 'en' : 'he')

const DAY = 24 * 3600 * 1000

/** Share in-flight lookups. A failure or an empty search can be retried immediately. */
function dailyCache<T>(limit: number, keep: (value: T) => boolean = () => true) {
  const entries = new Map<string, { until: number; result: Promise<T> }>()
  return (key: string, load: () => Promise<T>) => {
    const hit = entries.get(key)
    if (hit && Date.now() < hit.until) return hit.result
    const result = load()
    entries.set(key, { until: Date.now() + DAY, result })
    if (entries.size > limit) entries.delete(entries.keys().next().value!)
    const forget = () => {
      if (entries.get(key)?.result === result) entries.delete(key)
    }
    void result.then((value) => {
      if (!keep(value)) forget()
    }, forget)
    return result
  }
}

const searchCache = dailyCache<Place[]>(2000, (places) => places.length > 0)
const reverseCache = dailyCache<string | null>(5000)

// ---- Search

async function nominatimSearch(q: string, lang: Lang): Promise<Place[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=il&accept-language=${lang}&limit=5&q=${encodeURIComponent(q)}`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`nominatim ${res.status}`)
  const rows = (await res.json()) as { display_name: string; lat: string; lon: string }[]
  return rows.map((r) => ({ name: r.display_name.split(',').slice(0, 3).join(','), lat: +r.lat, lon: +r.lon }))
}

/** Best effort by default. The search endpoint needs failures to reach the caller for retry. */
export function geocode(q: string, lang?: string, { throwOnError = false } = {}): Promise<Place[]> {
  const l = langOf(lang)
  const key = `${l}:${q.trim().replace(/\s+/g, ' ').toLowerCase()}`
  const result = searchCache(key, () => nominatimSearch(q, l))
  return throwOnError ? result : result.catch(() => [])
}

// ---- Reverse: by point, rounded to ~10 m (a phone's fix jitters, and Nominatim asks for low volume).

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
  return reverseCache(key, () => nominatimReverse(lat, lon, l))
}
