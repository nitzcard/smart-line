import { describe, expect, it, vi } from 'vite-plus/test'
import type { CurlbusVisit } from '../../shared/edge.ts'
import type * as MotModule from './mot.ts'
import { linePatterns } from './mot.ts'
import type * as StrideModule from './stride.ts'
import { curlbusStopOrFail } from './stride.ts'
import { lineVehiclesLive } from './transit.ts'

vi.mock('./stride.ts', async (orig) => ({
  ...(await orig<typeof StrideModule>()),
  curlbusStopOrFail: vi.fn<typeof curlbusStopOrFail>(),
}))
vi.mock('./mot.ts', async (orig) => ({
  ...(await orig<typeof MotModule>()),
  linePatterns: vi.fn<typeof linePatterns>(),
}))

const visit = (stop: number) =>
  ({
    route_id: 116,
    vehicle_ref: 'A',
    location: { lat: 32 + stop / 1000, lon: 34.8 },
    timestamp: `2026-12-12 23:40:0${stop}+02:00`,
  }) as unknown as CurlbusVisit

describe('lineVehiclesLive', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime('2026-12-12T21:41:00Z')
  vi.mocked(linePatterns).mockResolvedValue([{ c: [1, 2, 3] }] as Awaited<ReturnType<typeof linePatterns>>)

  it("fails when curlbus answered for none of the stops, so the map keeps the last positions, not Stride's", async () => {
    vi.mocked(curlbusStopOrFail).mockReset().mockRejectedValue(new Error('down'))
    await expect(lineVehiclesLive(116)).rejects.toThrow('curlbus unavailable')
  })
  it('uses the stops that answered when only some failed', async () => {
    vi.mocked(curlbusStopOrFail)
      .mockReset()
      .mockImplementation((code) => (code === 3 ? Promise.resolve([visit(3)]) : Promise.reject(new Error('down'))))
    expect(await lineVehiclesLive(116)).toMatchObject([{ vehicle_ref: 'A', lat: 32.003 }])
  })
  it("leaves out a bus MOT hasn't heard from in over five minutes, though it still predicts its arrivals (#65)", async () => {
    const parked = { ...visit(1), vehicle_ref: 'B', timestamp: '2026-12-12 23:35:05+02:00' } as CurlbusVisit
    vi.mocked(curlbusStopOrFail)
      .mockReset()
      .mockResolvedValue([visit(3), parked])
    expect((await lineVehiclesLive(116)).map((v) => v.vehicle_ref)).toEqual(['A'])
  })
  it('asks only your stop when it is given', async () => {
    vi.mocked(curlbusStopOrFail)
      .mockReset()
      .mockResolvedValue([visit(2)])
    expect(await lineVehiclesLive(116, 2)).toMatchObject([{ vehicle_ref: 'A' }])
    expect(vi.mocked(curlbusStopOrFail).mock.calls).toEqual([[2]])
  })
})
