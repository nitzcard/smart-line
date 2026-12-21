import { describe, expect, it, vi } from 'vite-plus/test'
import { ask, EngineError } from './engine'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Answers every fetch with one response, and records what was asked. */
function serve(status: number, body: unknown) {
  const fetch = vi.fn<Fetch>(
    async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const failure = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  expect(e).toBeInstanceOf(EngineError)
  return e as EngineError
}

describe('ask, for Operations the Edge answers', () => {
  it('asks the Edge paths and returns their answers', async () => {
    const fetch = serve(200, { name: 'רימון 1' })
    expect(await ask('reverse', { lat: 32.06, lon: 34.85, lang: 'he' })).toEqual({ name: 'רימון 1' })
    expect(fetch.mock.calls[0]![0]).toBe('/api/reverse?lat=32.06&lon=34.85&lang=he')

    serve(200, []).mockClear()
    await ask('alerts', {})
    const post = serve(200, { ok: true })
    await ask('feedback', { message: 'hi' })
    expect(post.mock.calls[0]![0]).toBe('/api/feedback')
    expect(post.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: '{"message":"hi"}' })
  })

  it('turns the Edge’s error codes into the same EngineError codes', async () => {
    serve(503, { error: 'feedback is not set up', code: 'feedback-off' })
    expect((await failure(ask('feedback', { message: 'hi' }))).code).toBe('feedback-off')
    serve(429, { error: 'too much', code: 'rate-limit' })
    expect((await failure(ask('feedback', { message: 'hi' }))).code).toBe('rate-limit')
  })

  it('maps other HTTP failures by status: 4xx is bad input, the rest unavailable', async () => {
    serve(400, { error: 'bad or missing "message"', code: null })
    const bad = await failure(ask('feedback', { message: '' }))
    expect(bad.code).toBe('bad-input')
    expect(bad.message).toBe('bad or missing "message"')
    serve(502, 'Bad gateway')
    const down = await failure(ask('alerts', {}))
    expect(down.code).toBe('unavailable')
    expect(down.message).toBe('HTTP 502')
  })

  it('a dropped connection is unavailable too, not a raw browser error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect((await failure(ask('alerts', {}))).code).toBe('unavailable')
  })

  it('a cancelled question fails with its abort reason, not as unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(async (_url, init) => {
        init?.signal?.throwIfAborted()
        return new Response('[]')
      }),
    )
    const stop = new AbortController()
    stop.abort()
    await expect(ask('alerts', {}, stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('ask, when the Engine stops', () => {
  it('fails what was waiting, and the next question starts a new one', async () => {
    const started: FakeWorker[] = []
    class FakeWorker extends EventTarget {
      terminate = vi.fn<() => void>()
      constructor() {
        super()
        started.push(this)
      }
      postMessage({ id }: { id: number }) {
        // The first one never answers: its file could not be loaded.
        if (started.length > 1)
          queueMicrotask(() =>
            this.dispatchEvent(new MessageEvent('message', { data: { id, ok: true, result: ['a stop'] } })),
          )
      }
    }
    vi.stubGlobal('Worker', FakeWorker)
    const near = { lat: 32, lon: 34.8, radius: 500 }
    const waiting = failure(ask('nearStops', near))
    started[0]!.dispatchEvent(new Event('error'))
    expect((await waiting).code).toBe('unavailable')
    expect(started[0]!.terminate).toHaveBeenCalled()
    expect(await ask('nearStops', near)).toEqual(['a stop'])
    expect(started).toHaveLength(2)
  })
})
