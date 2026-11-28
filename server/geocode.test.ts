import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { addressLine, mergePlaces } from './geocode.ts'

describe('addressLine', () => {
  it('reads like the rest of the app: street and number, then the town', () => {
    const a = { streetName: 'רחוב הרצל', streetNumber: '120', municipality: 'ראשון לציון' }
    expect(addressLine(a, 'he')).toBe('הרצל 120, ראשון לציון')
    expect(addressLine({ ...a, streetName: 'Herzl Street', municipality: 'Rishon Letsiyon' }, 'en')).toBe(
      'Herzl Street 120, Rishon Letsiyon',
    )
    expect(addressLine({ municipality: 'חולון' }, 'he')).toBe('חולון')
  })
})

describe('mergePlaces', () => {
  it('lists exact house matches first and drops the same place from the other provider', () => {
    const house = { name: 'הרצל 120, ראשון לציון', lat: 31.9576, lon: 34.80178 }
    const sameBuilding = { name: 'הרצל 120', lat: 31.95765, lon: 34.80182 }
    const street = { name: 'הרצל, ראשון לציון', lat: 31.9676, lon: 34.8033 }
    expect(mergePlaces([house], [sameBuilding, street])).toEqual([house, street])
  })
})

describe('falls back to Nominatim when TomTom is unavailable', () => {
  const NOMINATIM_SEARCH = [{ display_name: 'הרצל, רמז, ראשון לציון', lat: '31.9676', lon: '34.8033' }]
  const NOMINATIM_REVERSE = { address: { road: 'הרצל', house_number: '120', city: 'ראשון לציון' } }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

  /** A fake network: Nominatim always answers; TomTom does whatever `tomtom` says. */
  function network(tomtom: () => Promise<Response>) {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      if (url.includes('api.tomtom.com')) return tomtom()
      return json(url.includes('/reverse') ? NOMINATIM_REVERSE : NOMINATIM_SEARCH)
    })
    return calls
  }

  let n = 0
  const fresh = async () => {
    // A new module per test: its caches, budget and pause start empty.
    vi.resetModules()
    process.env.TOMTOM_USAGE_FILE = path.join(os.tmpdir(), `tomtom-usage-test-${process.pid}-${n++}.json`)
    return import('./geocode.ts')
  }
  beforeEach(() => {
    process.env.TOMTOM_API_KEY = 'test-key'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.TOMTOM_API_KEY
  })

  it('without a key, never calls TomTom', async () => {
    delete process.env.TOMTOM_API_KEY
    const calls = network(async () => json({}))
    const g = await fresh()
    expect((await g.geocode('הרצל 120 ראשון לציון')).map((p) => p.name)).toEqual(['הרצל, רמז, ראשון לציון'])
    expect(await g.reverseGeocode(31.9576, 34.8017)).toBe('הרצל 120, ראשון לציון')
    expect(calls.some((u) => u.includes('tomtom'))).toBe(false)
  })

  it.each([
    ['a server error', async () => json({}, 500)],
    ['a refusal (quota or bad key)', async () => json({}, 403)],
    ['a network failure', async () => Promise.reject(new Error('offline'))],
  ])('on %s, answers from Nominatim', async (_, tomtom) => {
    network(tomtom)
    const g = await fresh()
    expect((await g.geocode('הרצל 120 ראשון לציון')).map((p) => p.name)).toEqual(['הרצל, רמז, ראשון לציון'])
    expect(await g.reverseGeocode(31.9576, 34.8017)).toBe('הרצל 120, ראשון לציון')
  })

  it('does not wait long for a slow TomTom', async () => {
    // TomTom never answers; only the timeout's abort ends the request
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!url.includes('api.tomtom.com')) return json(url.includes('/reverse') ? NOMINATIM_REVERSE : NOMINATIM_SEARCH)
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('timeout'))),
      )
    })
    const g = await fresh()
    const t = Date.now()
    expect(await g.reverseGeocode(31.9576, 34.8017)).toBe('הרצל 120, ראשון לציון')
    expect(Date.now() - t).toBeLessThan(4000)
  })

  it('asks TomTom again soon after it was unavailable, instead of keeping the fallback for a day', async () => {
    let up = false
    const calls = network(async () =>
      up
        ? json({
            results: [
              {
                type: 'Point Address',
                matchConfidence: { score: 0.99 },
                position: { lat: 31.9576, lon: 34.80178 },
                address: { streetName: 'רחוב הרצל', streetNumber: '120', municipality: 'ראשון לציון' },
              },
            ],
          })
        : json({}, 500),
    )
    const g = await fresh()
    await g.geocode('הרצל 120 ראשון לציון')
    up = true
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 6 * 60_000)
    const places = await g.geocode('הרצל 120 ראשון לציון')
    vi.useRealTimers()
    expect(places[0]!.name).toBe('הרצל 120, ראשון לציון')
    expect(calls.filter((u) => u.includes('tomtom'))).toHaveLength(2)
  })
})
