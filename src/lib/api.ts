import { EDGE_PATHS } from '../engine/data.ts'
import type { EngineReply, EngineRequest } from '../engine/worker.ts'

export class ApiError extends Error {
  readonly status: number
  /** Machine-readable reason from the server (e.g. `zoom-in`), translated by the UI. */
  readonly code: string | null
  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.status = status
    this.code = code
  }
}

// ---- The engine: the app's API runs in a Web Worker in the browser (src/engine/), not on a server.
let engine: Worker | null = null
let nextId = 1
const pending = new Map<number, (r: EngineReply) => void>()

function startEngine() {
  const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module', name: 'engine' })
  w.addEventListener('message', (e: MessageEvent<EngineReply>) => {
    pending.get(e.data.id)?.(e.data)
    pending.delete(e.data.id)
  })
  return w
}

function askEngine(req: Omit<EngineRequest, 'id'>, signal?: AbortSignal | null): Promise<EngineReply> {
  engine ??= startEngine()
  const id = nextId++
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error)
    // The engine finishes the work anyway (and caches what it fetched); only this answer is dropped.
    signal?.addEventListener('abort', () => {
      pending.delete(id)
      reject(signal.reason as Error)
    })
    pending.set(id, resolve)
    engine!.postMessage({ id, ...req } satisfies EngineRequest, [])
  })
}

/** End-to-end tests answer the API with recorded responses over the network (e2e/mock-api.ts). */
const overNetwork = () => (globalThis as { __apiOverNetwork?: boolean }).__apiOverNetwork === true

function toResult<T>(status: number, data: unknown): T {
  if (status < 200 || status >= 300) {
    const body = (data ?? {}) as { error?: string; code?: string | null }
    throw new ApiError(body.error ?? `HTTP ${status}`, status, body.code ?? null)
  }
  return data as T
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const pathname = path.split('?')[0]!
  if (overNetwork() || EDGE_PATHS.has(pathname)) {
    const res = await fetch(path, init)
    return toResult<T>(res.status, await res.json().catch(() => ({})))
  }
  const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
  const reply = await askEngine({ method: init?.method ?? 'GET', url: path, body }, init?.signal)
  return toResult<T>(reply.status, reply.body)
}

export const postJson = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  api<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
