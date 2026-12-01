import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { type ImageBucket, feedbackIssue, parseScreenshot, sendFeedback } from './feedback.ts'

describe('feedbackIssue', () => {
  it('puts everything the visitor typed inside code fences, so nobody gets pinged', () => {
    const issue = feedbackIssue({ message: 'hi @someone, see ![x](http://evil)', contact: '@me', page: '/line?x=1' })
    expect(issue.body).toBe(
      ['```', 'hi @someone, see ![x](http://evil)', '```', '', '```', 'Page: /line?x=1', 'Contact: @me', '```'].join(
        '\n',
      ),
    )
    expect(issue.title).toBe('Feedback: hi someone, see ![x](http://evil)')
    expect(issue.labels).toEqual(['feedback'])
  })

  it('uses a longer fence when the message contains backticks', () => {
    const issue = feedbackIssue({ message: 'a ``` b' })
    expect(issue.body).toBe('````\na ``` b\n````')
  })

  it('shortens the title to the first line and rejects an empty message', () => {
    expect(feedbackIssue({ message: `${'x'.repeat(100)}\nsecond line` }).title).toBe(`Feedback: ${'x'.repeat(69)}…`)
    expect(() => feedbackIssue({ message: '   ' })).toThrow('message')
    expect(() => feedbackIssue({})).toThrow('message')
  })
})

describe('sendFeedback', () => {
  const env = { GITHUB_TOKEN: 'secret-token', FEEDBACK_REPO: 'me/app' }
  afterEach(() => vi.unstubAllGlobals())

  it('opens an issue in the configured repo', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(sendFeedback({ message: 'works' }, env)).resolves.toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.github.com/repos/me/app/issues')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token')
  })

  it('says feedback is off without a token, and never leaks it when GitHub refuses', async () => {
    await expect(sendFeedback({ message: 'x' }, { FEEDBACK_REPO: 'me/app' })).rejects.toMatchObject({
      status: 503,
      code: 'feedback-off',
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('bad credentials secret-token', { status: 401 })),
    )
    const err = await sendFeedback({ message: 'x' }, env).catch((e: Error) => e)
    expect(err).toMatchObject({ status: 502 })
    expect((err as Error).message).not.toContain('secret-token')
  })
})

describe('screenshots', () => {
  const env = { GITHUB_TOKEN: 'secret-token', FEEDBACK_REPO: 'me/app' }
  const shot = `data:image/png;base64,${btoa('png-bytes')}`
  afterEach(() => vi.unstubAllGlobals())

  it('decodes a JPEG, PNG or WebP data URL and refuses anything else', () => {
    expect(parseScreenshot(shot)).toMatchObject({ type: 'image/png', ext: 'png' })
    expect(parseScreenshot(undefined)).toBeNull()
    expect(() => parseScreenshot('https://example.com/a.png')).toThrow('screenshot')
    expect(() => parseScreenshot('data:image/gif;base64,AAAA')).toThrow('screenshot')
    expect(() => parseScreenshot(`data:image/png;base64,${'A'.repeat(500_000)}`)).toThrow('screenshot')
  })

  it('stores the image and links it from the issue, outside the fences', async () => {
    const put = vi.fn<ImageBucket['put']>(async () => ({}))
    const bucket: ImageBucket = { put, get: vi.fn<ImageBucket['get']>(async () => null) }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 201 })),
    )
    await sendFeedback(
      { message: 'look', screenshot: shot },
      { ...env, FEEDBACK_IMAGES: bucket },
      'https://smart.example',
    )
    const [key, bytes, opts] = put.mock.calls[0] as unknown as [
      string,
      Uint8Array,
      { httpMetadata: { contentType: string } },
    ]
    expect(key).toMatch(/\.png$/)
    expect(new TextDecoder().decode(bytes)).toBe('png-bytes')
    expect(opts.httpMetadata.contentType).toBe('image/png')
    const issue = JSON.parse((vi.mocked(fetch).mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(issue.body).toContain(`Screenshot: ![screenshot](https://smart.example/api/feedback-image/${key})`)
    expect(issue.body).toContain('```\nlook\n```')
  })

  it('says so when no bucket is set up, instead of dropping the image silently', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 201 })),
    )
    await sendFeedback({ message: 'look', screenshot: shot }, env)
    const issue = JSON.parse((vi.mocked(fetch).mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(issue.body).toContain('not stored')
  })
})
