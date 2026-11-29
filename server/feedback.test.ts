import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { feedbackIssue, sendFeedback } from './feedback.ts'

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
  beforeEach(() => {
    process.env.GITHUB_TOKEN = 'secret-token'
    process.env.FEEDBACK_REPO = 'me/app'
  })
  afterEach(() => {
    delete process.env.GITHUB_TOKEN
    delete process.env.FEEDBACK_REPO
    vi.unstubAllGlobals()
  })

  it('opens an issue in the configured repo', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(sendFeedback({ message: 'works' })).resolves.toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.github.com/repos/me/app/issues')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token')
  })

  it('says feedback is off without a token, and never leaks it when GitHub refuses', async () => {
    delete process.env.GITHUB_TOKEN
    await expect(sendFeedback({ message: 'x' })).rejects.toMatchObject({ status: 503, code: 'feedback-off' })
    process.env.GITHUB_TOKEN = 'secret-token'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('bad credentials secret-token', { status: 401 })),
    )
    const err = await sendFeedback({ message: 'x' }).catch((e: Error) => e)
    expect(err).toMatchObject({ status: 502 })
    expect((err as Error).message).not.toContain('secret-token')
  })
})
