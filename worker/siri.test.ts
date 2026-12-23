import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { edgeUrl } from '../shared/edge.ts'
import { handleEdge } from './index.ts'
import { siriVisits } from './siri.ts'

/** One arrival as the Ministry's spec (SIRI-SM 2.8) gives it. */
const visit = (stop: string, line: string, call: object = {}) => ({
  RecordedAtTime: '2026-12-23T23:29:40+02:00',
  ItemIdentifier: '1',
  MonitoringRef: stop,
  MonitoredVehicleJourney: {
    LineRef: line,
    DirectionRef: '1',
    PublishedLineName: '56',
    OperatorRef: '15',
    DestinationRef: '38115',
    OriginAimedDepartureTime: '2026-12-23T23:10:00+02:00',
    VehicleLocation: { Longitude: '34.86', Latitude: '32.05' },
    Bearing: '90',
    Velocity: '30',
    VehicleRef: '9030930',
    MonitoredCall: { StopPointRef: stop, ExpectedArrivalTime: '2026-12-23T23:35:00+02:00', ...call },
  },
})
const answer = (delivery: object) => ({ Siri: { ServiceDelivery: { StopMonitoringDelivery: [delivery] } } })

describe('siriVisits', () => {
  it("picks the stop's arrivals out of the answer", () => {
    expect(siriVisits(answer({ MonitoredStopVisit: [visit('21472', '100'), visit('5', '7')] }), '21472')).toEqual([
      {
        line_ref: 100,
        line_name: '56',
        operator_ref: 15,
        last_stop: 38115,
        vehicle_ref: '9030930',
        eta: '2026-12-23T23:35:00+02:00',
        recorded_at: '2026-12-23T23:29:40+02:00',
        scheduled_start: '2026-12-23T23:10:00+02:00',
        at: { lat: 32.05, lon: 34.86 },
        bearing: 90,
        velocity: 30,
      },
    ])
  })

  it('leaves out cancelled arrivals, and reads one arrival sent without its list', () => {
    const list = [visit('1', '7', { ArrivalStatus: 'cancelled' }), visit('1', '8')]
    expect(siriVisits(answer({ MonitoredStopVisit: list }), '1').map((v) => v.line_ref)).toEqual([8])
    expect(siriVisits(answer({ MonitoredStopVisit: visit('1', '8') }), '1')).toHaveLength(1)
  })

  it('tells "no bus" from an error', () => {
    expect(siriVisits(answer({ Status: 'true' }), '1')).toEqual([])
    const error = { ErrorCondition: { OtherError: { ErrorText: 'API key is not authorized' } } }
    expect(() => siriVisits(answer(error), '1')).toThrow('API key is not authorized')
    expect(() => siriVisits({}, '1')).toThrow('unexpected answer')
  })
})

describe('/api/live', () => {
  afterEach(() => vi.unstubAllGlobals())
  const env = { SIRI_URL: 'https://siri.test', SIRI_SECRET: 's3cret' }
  const ask = async (siri: () => Response | Promise<Response>, on: object = env) => {
    const asked = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => siri())
    vi.stubGlobal('fetch', asked)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const res = await handleEdge(new Request(`https://example.test${edgeUrl.live(1)}`), on)
    return { asked, status: res.status, body: await res.json() }
  }

  it('asks our server, with its secret', async () => {
    const { asked, body } = await ask(() => Response.json(answer({ MonitoredStopVisit: [visit('1', '8')] })))
    expect(asked.mock.calls[0]).toMatchObject(['https://siri.test/stop/1', { headers: { 'X-Siri-Secret': 's3cret' } }])
    expect(body).toMatchObject([{ line_ref: 8 }])
  })

  it('fails when our server does, so the app shows the timetable', async () => {
    expect((await ask(() => new Response('', { status: 503 }))).status).toBe(502)
    expect((await ask(() => Promise.reject(new Error('timeout')))).status).toBe(502)
    const off = await ask(() => Response.json({}), { SIRI_URL: env.SIRI_URL })
    expect(off.status).toBe(503)
    expect(off.asked).not.toHaveBeenCalled()
  })
})
