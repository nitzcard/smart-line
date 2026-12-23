// Live arrivals from the Ministry of Transport's own feed, SIRI-SM 2.8 (moran.mot.gov.il). The Ministry answers one
// fixed IP only, and a Worker has none, so our small server asks for us (siri-server/): GET <SIRI_URL>/stop/<code>
// gives the Ministry's answer as it comes, and what the app uses of it is picked out here.
import type { LiveVisit } from '../shared/edge.ts'
import { HttpError } from './httpError.ts'

export interface SiriEnv {
  /** Our server's address (wrangler.jsonc). */
  SIRI_URL?: string
  /** What our server wants to hear before it answers, so only this Worker can use the Ministry's key. */
  SIRI_SECRET?: string
}

/** The parts of a visit we read. Codes come as strings or numbers. */
interface SiriVisit {
  RecordedAtTime?: string
  MonitoringRef?: string | number
  MonitoredVehicleJourney?: {
    LineRef?: string | number
    PublishedLineName?: string | number
    OperatorRef?: string | number
    DestinationRef?: string | number
    OriginAimedDepartureTime?: string
    /** Missing until the bus is on its way. */
    VehicleLocation?: { Longitude?: string | number; Latitude?: string | number }
    Bearing?: string | number
    Velocity?: string | number
    VehicleRef?: string | number
    MonitoredCall?: { ExpectedArrivalTime?: string; ArrivalStatus?: string }
  }
}
interface SiriDelivery {
  MonitoredStopVisit?: SiriVisit | SiriVisit[]
  ErrorCondition?: { Description?: string; OtherError?: { ErrorText?: string } }
}

/** SIRI's JSON is made from XML: a list of one may come without its list. */
const list = <T>(x: T | T[] | undefined): T[] => (x == null ? [] : Array.isArray(x) ? x : [x])

const num = (x: string | number | undefined) =>
  x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x)

function toVisit(v: SiriVisit): LiveVisit[] {
  const j = v.MonitoredVehicleJourney
  const line_ref = num(j?.LineRef)
  if (!j || line_ref == null || !v.RecordedAtTime || j.MonitoredCall?.ArrivalStatus === 'cancelled') return []
  const [lat, lon] = [num(j.VehicleLocation?.Latitude), num(j.VehicleLocation?.Longitude)]
  return [
    {
      line_ref,
      line_name: String(j.PublishedLineName ?? ''),
      operator_ref: num(j.OperatorRef) ?? 0,
      last_stop: num(j.DestinationRef),
      vehicle_ref: String(j.VehicleRef ?? ''),
      eta: j.MonitoredCall?.ExpectedArrivalTime ?? null,
      recorded_at: v.RecordedAtTime,
      scheduled_start: j.OriginAimedDepartureTime ?? null,
      at: lat && lon ? { lat, lon } : null,
      bearing: num(j.Bearing),
      velocity: num(j.Velocity),
    },
  ]
}

/** A stop's arrivals out of the Ministry's answer. An error in it is thrown: it is not "no bus". */
export function siriVisits(body: unknown, code: string): LiveVisit[] {
  const service = (
    body as { Siri?: { ServiceDelivery?: { StopMonitoringDelivery?: SiriDelivery | SiriDelivery[] } } } | null
  )?.Siri?.ServiceDelivery
  const deliveries = list(service?.StopMonitoringDelivery)
  if (!deliveries.length) throw new HttpError(502, 'SIRI: unexpected answer')
  const error = deliveries.find((d) => d.ErrorCondition)?.ErrorCondition
  if (error) throw new HttpError(502, `SIRI: ${error.OtherError?.ErrorText ?? error.Description ?? 'error'}`)
  const visits = deliveries.flatMap((d) => list(d.MonitoredStopVisit))
  return visits.filter((v) => String(v.MonitoringRef) === code).flatMap(toVisit)
}

/** A stop's arrivals, asked of our server. */
export async function fetchSiri(code: string, env: SiriEnv): Promise<LiveVisit[]> {
  if (!env.SIRI_URL || !env.SIRI_SECRET) throw new HttpError(503, 'live times are not set up: SIRI_SECRET is missing')
  const res = await fetch(`${env.SIRI_URL}/stop/${code}`, {
    headers: { 'X-Siri-Secret': env.SIRI_SECRET },
    // Our server gives the Ministry 4 s; the app waits 10.
    signal: AbortSignal.timeout(6_000),
  })
  if (!res.ok) throw new HttpError(502, `our SIRI server answered ${res.status}`)
  return siriVisits(await res.json(), code)
}
