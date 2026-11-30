import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const SEARCH = [{ display_name: 'הרצל, רמז, ראשון לציון, ישראל', lat: '31.9676', lon: '34.8033' }]
const REVERSE = { address: { road: 'הרצל', house_number: '120', city: 'ראשון לציון' } }
const json = (body: unknown) => new Response(JSON.stringify(body))

afterEach(() => vi.unstubAllGlobals())

describe('geocode', () => {
  it('searches Nominatim and shortens the names', async () => {
    vi.stubGlobal('fetch', async () => json(SEARCH))
    vi.resetModules()
    const g = await import('./geocode.ts')
    expect(await g.geocode('הרצל 120 ראשון לציון')).toEqual([
      { name: 'הרצל, רמז, ראשון לציון', lat: 31.9676, lon: 34.8033 },
    ])
  })

  it('names a point as street and number, then the town', async () => {
    vi.stubGlobal('fetch', async () => json(REVERSE))
    vi.resetModules()
    const g = await import('./geocode.ts')
    expect(await g.reverseGeocode(31.9576, 34.8017)).toBe('הרצל 120, ראשון לציון')
  })

  it('returns no places when Nominatim fails', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')))
    vi.resetModules()
    const g = await import('./geocode.ts')
    expect(await g.geocode('x')).toEqual([])
  })
})
