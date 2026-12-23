// Live arrivals from the Ministry of Transport's own feed, SIRI-SM 2.8 (moran.mot.gov.il). The Ministry answers one
// fixed IP only, and a Worker has none, so our small server asks for us (siri-server/): GET <SIRI_URL>/stop/<code>
// gives the Ministry's answer as it comes. It is put here in the shape curlbus gives, so the app can't tell them apart.
// Off until the SIRI_SECRET Worker secret is set; then it is asked before curlbus.
import type { CurlbusVisit, EdgeAnswers } from '../shared/edge.ts'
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

function toVisit(v: SiriVisit): CurlbusVisit[] {
  const j = v.MonitoredVehicleJourney
  if (!j || j.LineRef == null || j.MonitoredCall?.ArrivalStatus === 'cancelled') return []
  const at = j.VehicleLocation
  return [
    {
      route_id: String(j.LineRef),
      line_name: String(j.PublishedLineName ?? ''),
      operator_id: String(j.OperatorRef ?? ''),
      vehicle_ref: String(j.VehicleRef ?? ''),
      eta: j.MonitoredCall?.ExpectedArrivalTime ?? null,
      timestamp: v.RecordedAtTime,
      departed: j.OriginAimedDepartureTime ?? null,
      destination_id: j.DestinationRef == null ? undefined : String(j.DestinationRef),
      location: at?.Latitude && at.Longitude ? { lat: String(at.Latitude), lon: String(at.Longitude) } : undefined,
    },
  ]
}

/** A stop's arrivals out of the Ministry's answer. An error in it is thrown: it is not "no bus". */
export function siriVisits(body: unknown, code: string): EdgeAnswers['curlbus'] {
  const service = (
    body as { Siri?: { ServiceDelivery?: { StopMonitoringDelivery?: SiriDelivery | SiriDelivery[] } } } | null
  )?.Siri?.ServiceDelivery
  const deliveries = list(service?.StopMonitoringDelivery)
  if (!deliveries.length) throw new HttpError(502, 'SIRI: unexpected answer')
  const error = deliveries.find((d) => d.ErrorCondition)?.ErrorCondition
  if (error) throw new HttpError(502, `SIRI: ${error.OtherError?.ErrorText ?? error.Description ?? 'error'}`)
  const visits = deliveries.flatMap((d) => list(d.MonitoredStopVisit))
  return { visits: { [code]: visits.filter((v) => String(v.MonitoringRef) === code).flatMap(toVisit) } }
}

/** A stop's arrivals from our server, or null while it isn't set up. */
export async function fetchSiri(code: string, env: SiriEnv): Promise<EdgeAnswers['curlbus'] | null> {
  if (!env.SIRI_URL || !env.SIRI_SECRET) return null
  const res = await fetch(`${env.SIRI_URL}/stop/${code}`, {
    headers: { 'X-Siri-Secret': env.SIRI_SECRET },
    // Short, so there is still time to ask curlbus before the app gives up (15 s).
    signal: AbortSignal.timeout(4_000),
  })
  if (!res.ok) throw new HttpError(502, `our SIRI server answered ${res.status}`)
  return siriVisits(await res.json(), code)
}
