// Announced service changes (MOT's GTFS-RT service alerts). MOT gives its feed only to registered servers with a
// fixed address, which a Worker doesn't have, so they come from bus-alerts.com (public domain, github.com/dvorakroth/
// bus-alerts), which reads that feed and resolves its selectors into route ids and stop codes. Only what the app
// uses is kept: alerts that name lines or stops, with their text and periods.
import type { ServiceAlert } from '../shared/types.ts'
import { UA } from '../shared/ua.ts'
import { HttpError } from './httpError.ts'

export const ALERTS_URL = 'https://bus-alerts.com/api/all_alerts'

/** The parts of a bus-alerts.com alert we read (src_node/apiTypes.ts AlertForApi there). */
interface SourceAlert {
  id?: unknown
  header?: { he?: unknown; en?: unknown }
  description?: { he?: unknown; en?: unknown }
  active_periods?: { raw?: unknown }
  relevant_route_ids?: unknown
  removed_stops?: unknown
  added_stops?: unknown
  is_deleted?: unknown
  is_expired?: unknown
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const ints = (v: unknown) =>
  Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : ([] as number[])
/** GTFS-RT times are POSIX seconds; take ms too, in case the source changes. */
const stamp = (v: unknown) => {
  const n = typeof v === 'number' ? v : null
  return n == null || !Number.isFinite(n) ? null : n < 1e12 ? n * 1000 : n
}
/** `[[stop_code, stop_name], …]` → codes. */
const stopCodes = (v: unknown) => ints(Array.isArray(v) ? v.map((s) => (Array.isArray(s) ? s[0] : s)) : [])

/** The alerts that name lines or stops and are still on, in the app's shape. */
export function compactAlerts(body: unknown, now = Date.now()): ServiceAlert[] {
  const list = (body as { alerts?: unknown })?.alerts
  if (!Array.isArray(list)) throw new HttpError(502, 'alerts: unexpected answer')
  const out: ServiceAlert[] = []
  for (const a of list as SourceAlert[]) {
    if (a.is_deleted === true || a.is_expired === true) continue
    const he = text(a.header?.he)
    if (!he || a.id == null) continue
    const routes = ints(a.relevant_route_ids)
    const removedStops = stopCodes(a.removed_stops)
    const addedStops = stopCodes(a.added_stops)
    if (!routes.length && !removedStops.length && !addedStops.length) continue
    const raw = Array.isArray(a.active_periods?.raw) ? (a.active_periods.raw as unknown[]) : []
    const periods = raw
      .filter(Array.isArray)
      .map((p): [number | null, number | null] => [stamp(p[0]), stamp(p[1])])
      .filter(([, end]) => end == null || end > now)
    if (raw.length && !periods.length) continue // every period is over
    out.push({
      id: String(a.id),
      header: { he, en: text(a.header?.en) },
      description: { he: text(a.description?.he) ?? '', en: text(a.description?.en) },
      periods,
      routes,
      removedStops,
      addedStops,
    })
  }
  return out
}

/** The alerts now, fetched from the source (the caller caches the answer at the edge). */
export async function fetchAlerts(): Promise<ServiceAlert[]> {
  const res = await fetch(ALERTS_URL, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new HttpError(502, `alerts source answered ${res.status}`)
  return compactAlerts(await res.json())
}
