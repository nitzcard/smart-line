import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { compactTrains, fetchRail } from './rail.ts'

// As rail-api.rail.co.il answered on Dec 22 2026, cut to the fields we read.
const train = (over: object = {}) => ({
  trainNumber: 8,
  departureTime: '2026-12-22T03:21:00',
  routeStations: [
    { stationId: 400, arrivalTime: '02:50', platform: 3 },
    { stationId: 8600, arrivalTime: '03:04', platform: 2 },
    { stationId: 3700, arrivalTime: '03:21', platform: 0 },
  ],
  etaDiffTimes: [],
  trainPosition: null,
  ...over,
})
const body = (...travels: object[][]) => ({ result: { travels: travels.map((trains) => ({ trains })) } })

describe('compactTrains', () => {
  it('keeps the platforms; a train that is not running has no delay, and platform 0 is none', () => {
    expect(compactTrains(body([train()]))).toEqual([
      {
        n: 8,
        dep: '03:21',
        stops: [
          { id: 400, platform: 3, late: null },
          { id: 8600, platform: 2, late: null },
          { id: 3700, platform: null, late: null },
        ],
      },
    ])
  })

  it("a running train is late by a station's own estimate, else by how late it is now; never early", () => {
    const lates = (over: object) => compactTrains(body([train(over)]))[0]!.stops.map((s) => s.late)
    expect(lates({ trainPosition: { calcDiffMinutes: 2 }, etaDiffTimes: [{ stationId: 8600, difMin: 4 }] })).toEqual([
      2, 4, 2,
    ])
    expect(lates({ trainPosition: { calcDiffMinutes: -3 } })).toEqual([0, 0, 0])
  })

  it('leaves out trips with a change, and fails on an answer of another shape', () => {
    expect(compactTrains(body([train(), train()]))).toEqual([])
    expect(() => compactTrains({ result: null })).toThrow('unexpected')
  })
})

describe('fetchRail', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks nothing without the key', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchRail(3700, 2300, '2026-12-22', {})).rejects.toMatchObject({ status: 503 })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
