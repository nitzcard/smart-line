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
    VehicleRef: '9030930',
    MonitoredCall: { StopPointRef: stop, ExpectedArrivalTime: '2026-12-23T23:35:00+02:00', ...call },
  },
})
const answer = (delivery: object) => ({ Siri: { ServiceDelivery: { StopMonitoringDelivery: [delivery] } } })

describe('siriVisits', () => {
  it("puts the stop's arrivals in curlbus's shape", () => {
    expect(siriVisits(answer({ MonitoredStopVisit: [visit('21472', '100'), visit('5', '7')] }), '21472')).toEqual({
      visits: {
        21472: [
          {
            route_id: '100',
            line_name: '56',
            operator_id: '15',
            vehicle_ref: '9030930',
            eta: '2026-12-23T23:35:00+02:00',
            timestamp: '2026-12-23T23:29:40+02:00',
            departed: '2026-12-23T23:10:00+02:00',
            destination_id: '38115',
            location: { lat: '32.05', lon: '34.86' },
          },
        ],
      },
    })
  })

  it('leaves out cancelled arrivals, and reads one arrival sent without its list', () => {
    const list = [visit('1', '7', { ArrivalStatus: 'cancelled' }), visit('1', '8')]
    expect(siriVisits(answer({ MonitoredStopVisit: list }), '1').visits?.['1']?.map((v) => v.route_id)).toEqual(['8'])
    expect(siriVisits(answer({ MonitoredStopVisit: visit('1', '8') }), '1').visits?.['1']).toHaveLength(1)
  })

  it('tells "no bus" from an error', () => {
    expect(siriVisits(answer({ Status: 'true' }), '1')).toEqual({ visits: { 1: [] } })
    const error = { ErrorCondition: { OtherError: { ErrorText: 'API key is not authorized' } } }
    expect(() => siriVisits(answer(error), '1')).toThrow('API key is not authorized')
    expect(() => siriVisits({}, '1')).toThrow('unexpected answer')
  })
})

describe('/api/curlbus asks our SIRI server first', () => {
  afterEach(() => vi.unstubAllGlobals())
  const env = { SIRI_URL: 'https://siri.test', SIRI_SECRET: 's3cret' }
  const ask = async (siri: () => Response | Promise<Response>, on: object = env) => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      asked.push(url)
      if (!url.startsWith('https://siri.test')) return Response.json({ visits: { 1: [] }, from: 'curlbus' })
      expect(init.headers).toEqual({ 'X-Siri-Secret': 's3cret' })
      return siri()
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const res = await handleEdge(new Request(`https://example.test${edgeUrl.curlbus(1)}`), on)
    return { asked, status: res.status, body: await res.json() }
  }

  it('and curlbus only when it fails', async () => {
    const good = await ask(() => Response.json(answer({ MonitoredStopVisit: [visit('1', '8')] })))
    expect(good.asked).toEqual(['https://siri.test/stop/1'])
    expect(good.body).toMatchObject({ visits: { 1: [{ route_id: '8' }] } })
    for (const down of [
      () => new Response('', { status: 530 }),
      () => new Response('<html>'),
      () => Promise.reject(new Error('timeout')),
    ]) {
      const res = await ask(down)
      expect(res.asked).toEqual(['https://siri.test/stop/1', 'https://curlbus.app/1'])
      expect(res).toMatchObject({ status: 200, body: { from: 'curlbus' } })
    }
  })

  it('is not asked until its secret is set', async () => {
    const res = await ask(() => Response.json({}), { SIRI_URL: env.SIRI_URL })
    expect(res.asked).toEqual(['https://curlbus.app/1'])
  })
})
