// Addresses: text → places (search) and point → address (map long-press, "my location").
// TomTom is best at Israeli house numbers; Nominatim (OpenStreetMap) knows places and landmarks.
// Search asks both and lists TomTom's exact house matches first; reverse asks TomTom first.
// TomTom is used only when TOMTOM_API_KEY is set, within its free plan (no card): a persisted monthly
// counter per API stops short of the 20,000 free requests, and Nominatim then covers alone.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Place } from '../shared/types.ts'
import { haversine } from './geo.ts'
import { UA } from './stride.ts'

type Lang = 'he' | 'en'
const langOf = (lang?: string): Lang => (lang === 'en' ? 'en' : 'he')

// ---- TomTom free-plan budget, persisted so restarts don't reset it.
const USAGE_FILE = process.env.TOMTOM_USAGE_FILE ?? path.join(import.meta.dirname, '..', 'data', 'tomtom-usage.json')
type Api = 'geocode' | 'reverse'
let usage = (() => {
  try {
    return JSON.parse(readFileSync(USAGE_FILE, 'utf8')) as { month: string; geocode: number; reverse: number }
  } catch {
    return { month: '', geocode: 0, reverse: 0 }
  }
})()
const LIMIT = () => Number(process.env.TOMTOM_MONTHLY_LIMIT ?? 19_000)
let pausedUntil = 0 // after a refusal (quota, rate limit, bad key), leave TomTom alone for a while

function spend(api: Api): boolean {
  if (!process.env.TOMTOM_API_KEY || Date.now() < pausedUntil) return false
  const month = new Date().toISOString().slice(0, 7)
  if (usage.month !== month) usage = { month, geocode: 0, reverse: 0 }
  if ((usage[api] ?? 0) >= LIMIT()) return false
  usage[api] = (usage[api] ?? 0) + 1
  try {
    mkdirSync(path.dirname(USAGE_FILE), { recursive: true })
    writeFileSync(USAGE_FILE, JSON.stringify(usage))
  } catch {
    // counting in memory still protects this run
  }
  return true
}

const TOMTOM_WAIT_MS = 2500 // past this, answer from Nominatim instead of keeping the user waiting

/** TomTom's answer, or undefined when TomTom is unavailable: no key, over budget, refused, failed or slow. */
async function tomtom<T>(api: Api, pathAndQuery: string): Promise<T | undefined> {
  if (!spend(api)) return undefined
  const sep = pathAndQuery.includes('?') ? '&' : '?'
  try {
    const res = await fetch(
      `https://api.tomtom.com/search/2/${pathAndQuery}${sep}key=${encodeURIComponent(process.env.TOMTOM_API_KEY!)}`,
      { signal: AbortSignal.timeout(TOMTOM_WAIT_MS) },
    )
    if (res.status === 403 || res.status === 429) pausedUntil = Date.now() + 15 * 60_000
    if (!res.ok) return undefined
    return (await res.json()) as T
  } catch {
    return undefined
  }
}

// Answers are cached; one given while TomTom was unavailable only briefly, so TomTom gets asked again soon.
const DAY = 24 * 3600 * 1000
const FALLBACK_TTL = 5 * 60_000

export interface TomTomAddress {
  streetName?: string
  streetNumber?: string
  municipality?: string
  municipalitySubdivision?: string
}

/** "הרצל 120, ראשון לציון" / "Herzl Street 120, Rishon Letsiyon". Null without a street. */
export function addressLine(a: TomTomAddress, lang: Lang): string | null {
  const street = lang === 'he' ? a.streetName?.replace(/^רחוב\s+/, '') : a.streetName
  const town = a.municipality ?? a.municipalitySubdivision
  if (!street) return town ?? null
  const line = a.streetNumber ? `${street} ${a.streetNumber}` : street
  return town ? `${line}, ${town}` : line
}

// ---- Search

interface TomTomGeocode {
  results?: {
    type: string
    matchConfidence?: { score: number }
    position: { lat: number; lon: number }
    address: TomTomAddress
  }[]
}

/**
 * TomTom's exact house matches only: for a street or a landmark it guesses, and Nominatim does better.
 * Undefined when TomTom is unavailable.
 */
async function tomtomSearch(q: string, lang: Lang): Promise<Place[] | undefined> {
  const d = await tomtom<TomTomGeocode>(
    'geocode',
    `geocode/${encodeURIComponent(q)}.json?countrySet=IL&limit=3&language=${lang === 'en' ? 'en-US' : 'he-IL'}`,
  )
  if (!d) return undefined
  return (d.results ?? [])
    .filter((r) => (r.type === 'Point Address' || r.type === 'Address Range') && (r.matchConfidence?.score ?? 0) >= 0.8)
    .flatMap((r) => {
      const name = addressLine(r.address, lang)
      return name ? [{ name, lat: r.position.lat, lon: r.position.lon }] : []
    })
}

async function nominatimSearch(q: string, lang: Lang): Promise<Place[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=il&accept-language=${lang}&limit=5&q=${encodeURIComponent(q)}`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) return []
  const rows = (await res.json()) as { display_name: string; lat: string; lon: string }[]
  return rows.map((r) => ({ name: r.display_name.split(',').slice(0, 3).join(','), lat: +r.lat, lon: +r.lon }))
}

/** Exact house matches first, then the rest; a place within 60 m of one already listed is the same place. */
export function mergePlaces(first: Place[], rest: Place[], limit = 5): Place[] {
  const out: Place[] = []
  for (const p of [...first, ...rest]) if (!out.some((o) => haversine(o.lat, o.lon, p.lat, p.lon) < 60)) out.push(p)
  return out.slice(0, limit)
}

const searchCache = new Map<string, { until: number; places: Promise<Place[]> }>()

export function geocode(q: string, lang?: string): Promise<Place[]> {
  const l = langOf(lang)
  const key = `${l}:${q.trim().replace(/\s+/g, ' ').toLowerCase()}`
  const hit = searchCache.get(key)
  if (hit && Date.now() < hit.until) return hit.places
  // A house number in the text: an address, where TomTom shines. Otherwise skip it and save the quota.
  const askTomTom = /\p{L}.*\d|\d.*\p{L}/u.test(q)
  const entry = { until: Date.now() + DAY, places: Promise.resolve<Place[]>([]) }
  entry.places = Promise.all([
    askTomTom ? tomtomSearch(q, l) : Promise.resolve([]),
    nominatimSearch(q, l).catch((): Place[] => []),
  ]).then(([houses, places]) => {
    if (houses === undefined) entry.until = Date.now() + FALLBACK_TTL
    const merged = mergePlaces(houses ?? [], places)
    if (!merged.length) searchCache.delete(key) // nothing found (or both failed): ask again next time
    return merged
  })
  searchCache.set(key, entry)
  if (searchCache.size > 2000) searchCache.delete(searchCache.keys().next().value!)
  return entry.places
}

// ---- Reverse: by point, rounded to ~10 m (a phone's fix jitters, and both providers ask for low volume).

const reverseCache = new Map<string, { until: number; name: Promise<string | null> }>()

/** The street address TomTom has here; null when it has no street there, undefined when TomTom is unavailable. */
async function tomtomReverse(lat: number, lon: number, lang: Lang): Promise<string | null | undefined> {
  const d = await tomtom<{ addresses?: { address: TomTomAddress }[] }>(
    'reverse',
    `reverseGeocode/${lat.toFixed(6)},${lon.toFixed(6)}.json?radius=60&language=${lang === 'en' ? 'en-US' : 'he-IL'}`,
  )
  if (!d) return undefined
  const a = d.addresses?.[0]?.address
  // Only a street address counts; a bare town falls through to Nominatim, which may know the street.
  return a?.streetName ? addressLine(a, lang) : null
}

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
  const entry = { until: Date.now() + DAY, name: Promise.resolve<string | null>(null) }
  entry.name = (async () => {
    const tt = await tomtomReverse(lat, lon, l)
    if (tt) return tt
    if (tt === undefined) entry.until = Date.now() + FALLBACK_TTL
    return nominatimReverse(lat, lon, l)
  })()
  reverseCache.set(key, entry)
  entry.name.catch(() => reverseCache.delete(key)) // a failure is retried next time
  if (reverseCache.size > 5000) reverseCache.delete(reverseCache.keys().next().value!)
  return entry.name
}
