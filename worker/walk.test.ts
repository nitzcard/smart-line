import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import { streetWalk } from './walk.ts'

afterEach(() => vi.unstubAllGlobals())

describe('streetWalk', () => {
  test('returns metres and the street path, and caches the pair', async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(async () =>
      Response.json({
        code: 'Ok',
        routes: [
          {
            distance: 412.4,
            geometry: {
              coordinates: [
                [34.78, 32.08],
                [34.79, 32.09],
              ],
            },
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const a = await streetWalk([34.78, 32.08], [34.79, 32.09])
    expect(a).toEqual({
      meters: 412,
      path: [
        [34.78, 32.08],
        [34.79, 32.09],
      ],
    })
    await streetWalk([34.78, 32.08], [34.79, 32.09])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  test('fails when there is no route, and retries next time', async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(async () => Response.json({ code: 'NoRoute', routes: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(streetWalk([35, 33], [35.01, 33.01])).rejects.toThrow(/foot router|no foot route/)
    await expect(streetWalk([35, 33], [35.01, 33.01])).rejects.toThrow(/foot router|no foot route/)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
