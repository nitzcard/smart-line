// Where feedback screenshots are kept: a Durable Object with SQLite storage, declared in wrangler.jsonc. Unlike an R2
// bucket it needs no setup in the Cloudflare dashboard (`wrangler deploy` creates it) and fits the free plan.
// One object holds them all: feedback is rate-limited to a few an hour, and each picture is a few hundred kB.
import type { ImageBucket } from './feedback.ts'

/** The parts of the Durable Object runtime used here (the project carries no Workers type package). */
interface ObjectState {
  storage: {
    put(key: string, value: unknown): Promise<void>
    get<T>(key: string): Promise<T | undefined>
  }
}
export interface ObjectNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> }
}

interface Stored {
  type: string
  bytes: Uint8Array
}

/** The Durable Object: PUT /<key> stores a picture (its Content-Type kept), GET /<key> gives it back. */
export class FeedbackImages {
  private readonly state: ObjectState
  constructor(state: ObjectState) {
    this.state = state
  }

  async fetch(req: Request): Promise<Response> {
    const key = new URL(req.url).pathname.slice(1)
    if (req.method === 'PUT') {
      const type = req.headers.get('Content-Type') ?? 'application/octet-stream'
      await this.state.storage.put(key, { type, bytes: new Uint8Array(await req.arrayBuffer()) } satisfies Stored)
      return new Response(null, { status: 204 })
    }
    const shot = await this.state.storage.get<Stored>(key)
    return shot
      ? new Response(shot.bytes, { headers: { 'Content-Type': shot.type } })
      : new Response(null, { status: 404 })
  }
}

/** The Durable Object behind the same small interface as an R2 bucket, so sendFeedback doesn't care which it is. */
export function objectBucket(ns: ObjectNamespace): ImageBucket {
  const store = () => ns.get(ns.idFromName('feedback-images'))
  const at = (key: string) => `https://images/${key}`
  return {
    async put(key, value, options) {
      const res = await store().fetch(at(key), {
        method: 'PUT',
        headers: { 'Content-Type': options.httpMetadata.contentType },
        body: value,
      })
      if (!res.ok) throw new Error(`storing the screenshot answered ${res.status}`)
    },
    async get(key) {
      const res = await store().fetch(at(key))
      if (!res.ok || !res.body) return null
      return { body: res.body, httpMetadata: { contentType: res.headers.get('Content-Type') ?? undefined } }
    },
  }
}
