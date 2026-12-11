import { describe, expect, it } from 'vite-plus/test'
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
