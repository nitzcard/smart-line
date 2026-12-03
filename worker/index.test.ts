import { describe, expect, it } from 'vite-plus/test'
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
