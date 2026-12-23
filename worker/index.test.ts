import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { edgeUrl } from '../shared/edge.ts'
import { handleEdge } from './index.ts'

describe('handleEdge', () => {
  const env = { GITHUB_TOKEN: 'secret-token', FEEDBACK_REPO: 'me/app' }
  const post = (body: string) =>
    handleEdge(new Request('https://example.test/api/feedback', { method: 'POST', body }), env)

  it('answers 400, not 502, to a feedback body that is valid JSON but no form', async () => {
    for (const body of ['null', '[]', '"hi"', '3']) {
      const res = await post(body)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: 'invalid JSON body' })
    }
    expect((await post('{oops')).status).toBe(400)
  })
})

describe('the Edge answers every URL the app builds (shared/edge.ts)', () => {
  const env = {}
  const at = { lat: 32.06, lon: 34.85 }
  const ask = (url: string, init?: RequestInit) => handleEdge(new Request(`https://example.test${url}`, init), env)

  it('routes each endpoint: none answers "no route"', async () => {
    // Bad arguments where possible, so no outside service is called: a 400 still proves the route exists.
    const urls = [
      edgeUrl.geocode('', 'he'),
      edgeUrl.reverse({ lat: Number.NaN, lon: 1 }, 'he'),
      edgeUrl.walk(at, { lat: 33, lon: 35 }),
      edgeUrl.curlbus('not-a-code'),
      edgeUrl.rail(3700, 2300, 'not-a-date'),
    ]
    const unrouted = []
    for (const url of urls) if ((await ask(url)).status === 404) unrouted.push(url)
    expect(unrouted).toEqual([])
    expect((await ask(edgeUrl.alerts(), { method: 'POST' })).status).toBe(404) // GET only, as the client asks it
  })

  it('sends its own codes in the error body the client reads', async () => {
    const res = await ask(edgeUrl.feedback(), { method: 'POST', body: '{"message":"hi"}' })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: expect.any(String), code: 'feedback-off' })
  })
})

describe('what the browser may keep', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })
  const get = (handle: typeof handleEdge, url: string) => handle(new Request(`https://example.test${url}`), {})

  it('an address search that found nothing (or failed) is not kept', async () => {
    vi.stubGlobal('fetch', async () => Response.json([]))
    expect((await get(handleEdge, edgeUrl.geocode('nowhere', 'he'))).headers.get('Cache-Control')).toBe('no-store')
    vi.stubGlobal('fetch', async () => Response.json([{ display_name: 'a', lat: '32', lon: '34' }]))
    expect((await get(handleEdge, edgeUrl.geocode('here', 'he'))).headers.get('Cache-Control')).toContain('3600')
  })

  it("a stop's older copy stands in when curlbus fails or sends garbage, and is not kept", async () => {
    const kept = new Map<string, Response>()
    const cache = {
      match: async (key: string) => kept.get(key)?.clone(),
      put: async (key: string, res: Response) => void kept.set(key, res),
    }
    vi.stubGlobal('caches', { default: cache })
    vi.resetModules()
    const { handleEdge: handle } = await import('./index.ts')
    vi.stubGlobal('fetch', async () => Response.json({ visits: {} }))
    await get(handle, edgeUrl.curlbus(1))
    kept.delete('https://smart-line.internal/api/curlbus/1') // the 10 s copy has run out
    for (const down of [new Response('', { status: 403 }), new Response('<html>')]) {
      vi.stubGlobal('fetch', async () => down)
      const res = await get(handle, edgeUrl.curlbus(1))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ visits: {} })
      expect(res.headers.get('Cache-Control')).toBe('no-store')
    }
  })
})
