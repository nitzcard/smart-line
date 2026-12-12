import { describe, expect, it } from 'vite-plus/test'
import { FeedbackImages, type ObjectNamespace, objectBucket } from './feedbackImages.ts'

/** One FeedbackImages object over an in-memory storage, reached the way the Worker reaches it. */
function fakeNamespace(): ObjectNamespace {
  const data = new Map<string, unknown>()
  const object = new FeedbackImages({
    storage: {
      put: async (k, v) => void data.set(k, v),
      get: async <T>(k: string) => data.get(k) as T | undefined,
    },
  })
  return {
    idFromName: (name) => name,
    get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }),
  }
}

describe('feedback screenshot store', () => {
  it('gives back a stored picture with its type, and nothing for an unknown key', async () => {
    const bucket = objectBucket(fakeNamespace())
    await bucket.put('a.jpg', new TextEncoder().encode('jpeg-bytes'), { httpMetadata: { contentType: 'image/jpeg' } })
    const got = await bucket.get('a.jpg')
    expect(got?.httpMetadata?.contentType).toBe('image/jpeg')
    expect(await new Response(got!.body).text()).toBe('jpeg-bytes')
    expect(await bucket.get('b.jpg')).toBeNull()
  })
})
