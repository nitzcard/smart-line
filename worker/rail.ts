// Israel Railways' own trip search (rail-api.rail.co.il), behind its site and app: the source of train platforms
// and delays (SIRI has only the trains' positions). Unofficial: it can change without notice, and then stations just show the
// timetable. It answers a whole day of trips between two stations (~400 KB); only what the app uses is kept.
// It needs the site's key, which every visitor of rail.co.il gets: RAIL_API_KEY, a Worker secret.
import type { RailTrain } from '../shared/edge.ts'
import { UA } from '../shared/ua.ts'
import { HttpError } from './httpError.ts'

const RAIL_URL = 'https://rail-api.rail.co.il/rjpa/api/v1/timetable/searchTrain'
/** How long every visitor shares one answer: delays come in whole minutes. */
export const RAIL_SEC = 30

export interface RailEnv {
  RAIL_API_KEY?: string
}

/** The parts of its answer we read. */
interface SourceTrain {
  trainNumber: number
  /** Israel's clock, no zone: "2026-12-22T08:04:00". */
  departureTime: string
  /** The whole ride, also before and after the stations asked. */
  routeStations: { stationId: number; platform?: number | null }[]
  /** Expected minutes late at some stations. */
  etaDiffTimes?: { stationId: number; difMin: number }[] | null
  /** Only while the train is running: how late it is now. */
  trainPosition?: { calcDiffMinutes?: number | null } | null
}

/** The direct trains of an answer, in the app's shape (a trip with a change is two trains: left out). */
export function compactTrains(body: unknown): RailTrain[] {
  const travels = (body as { result?: { travels?: unknown } } | null)?.result?.travels
  if (!Array.isArray(travels)) throw new HttpError(502, 'rail: unexpected answer')
  return (travels as { trains: SourceTrain[] }[]).flatMap(({ trains }) => {
    const [t] = trains
    if (!t || trains.length > 1) return []
    const now = t.trainPosition?.calcDiffMinutes ?? null
    const at = new Map((t.etaDiffTimes ?? []).map((e) => [e.stationId, e.difMin]))
    return [
      {
        n: t.trainNumber,
        dep: t.departureTime.slice(11, 16),
        stops: t.routeStations.map((s) => {
          const late = at.get(s.stationId) ?? now
          // A train doesn't leave before its time: early is on time.
          return { id: s.stationId, platform: s.platform || null, late: late == null ? null : Math.max(0, late) }
        }),
      },
    ]
  })
}

/** The day's (YYYY-MM-DD) direct trains between two stations. */
export async function fetchRail(from: number, to: number, date: string, env: RailEnv): Promise<RailTrain[]> {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new HttpError(400, 'bad or missing "date"')
  if (!env.RAIL_API_KEY) throw new HttpError(503, 'trains are not set up: RAIL_API_KEY is missing')
  const res = await fetch(RAIL_URL, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'ocp-apim-subscription-key': env.RAIL_API_KEY,
    },
    body: JSON.stringify({
      fromStation: from,
      toStation: to,
      date,
      hour: '00:00',
      scheduleType: 'ByDeparture',
      systemType: '2',
      languageId: 'Hebrew',
    }),
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) throw new HttpError(502, `rail answered ${res.status}`)
  return compactTrains(await res.json())
}
