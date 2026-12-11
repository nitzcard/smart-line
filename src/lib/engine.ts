// The Engine client: the one place the screens ask the app's Operations through (shared/engine.ts).
// Callers name an Operation and its typed arguments; which adapter answers is decided here:
//   Engine Operations → the Engine's Web Worker (src/engine/worker.ts), off the main thread
//   Edge Operations   → the Cloudflare Worker over HTTP (worker/index.ts)
//   e2e tests         → every Operation goes to /__engine/<op>, which the test answers (e2e/mock-api.ts)
import {
  type Args,
  type EdgeOperation,
  EngineError,
  type EngineActivity,
  type EngineAnswer,
  type EngineOperation,
  type EngineReply,
  type EngineRequest,
  isEdgeOperation,
  type Operation,
  type Result,
} from '../../shared/engine'
import { useEngineStatus } from './engineStatus'

// ---- Worker adapter
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, (a: EngineAnswer) => void>()

function startWorker() {
  const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module', name: 'engine' })
  w.addEventListener('message', (e: MessageEvent<EngineReply | EngineActivity>) => {
    if ('activity' in e.data) return useEngineStatus.setState({ activity: e.data.activity })
    pending.get(e.data.id)?.(e.data)
    pending.delete(e.data.id)
  })
  return w
}

function askWorker(op: EngineOperation, args: unknown, signal?: AbortSignal): Promise<EngineAnswer> {
  worker ??= startWorker()
  const id = nextId++
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error)
    // The Engine finishes the work anyway (and caches what it fetched); only this answer is dropped.
    signal?.addEventListener('abort', () => {
      pending.delete(id)
      reject(signal.reason as Error)
    })
    pending.set(id, resolve)
    worker!.postMessage({ id, op, args } satisfies EngineRequest, [])
  })
}

// ---- Edge adapter: the Edge is a real web server, so its HTTP errors become error codes here.
async function askEdge(op: EdgeOperation, args: unknown, signal?: AbortSignal): Promise<EngineAnswer> {
  let res: Response
  if (op === 'alerts') {
    res = await fetch('/api/alerts', { signal })
  } else if (op === 'reverse') {
    const { lat, lon, lang } = args as Args<'reverse'>
    res = await fetch(`/api/reverse?${new URLSearchParams({ lat: String(lat), lon: String(lon), lang })}`, { signal })
  } else {
    res = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal,
    })
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string | null }
  if (res.ok) return { ok: true, result: body }
  const code =
    body.code === 'feedback-off' || body.code === 'rate-limit'
      ? body.code
      : res.status >= 400 && res.status < 500
        ? 'bad-input'
        : 'unavailable'
  return { ok: false, error: { code, message: body.error ?? `HTTP ${res.status}` } }
}

// ---- Network adapter: e2e tests answer every Operation themselves.
const overNetwork = () => (globalThis as { __engineOverNetwork?: boolean }).__engineOverNetwork === true

async function askNetwork(op: Operation, args: unknown, signal?: AbortSignal): Promise<EngineAnswer> {
  const res = await fetch(`/__engine/${op}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal,
  })
  return (await res.json()) as EngineAnswer
}

/**
 * Starts the Engine's Worker before the first question, so it loads the stops while the app and map start. In
 * e2e UI specs the Operations go over the network and no Worker is started.
 */
export function warmEngine() {
  if (!overNetwork()) worker ??= startWorker()
}

/**
 * Asks one Operation. Fails with an EngineError (or the signal's abort reason). `quiet`: a refresh of something
 * already on screen, which never brings up the "still loading" notice.
 */
export async function ask<O extends Operation>(
  op: O,
  args: Args<O>,
  signal?: AbortSignal,
  { quiet = false } = {},
): Promise<Result<O>> {
  const done = quiet ? () => {} : useEngineStatus.getState().asking(op)
  try {
    const a = overNetwork()
      ? await askNetwork(op, args, signal)
      : isEdgeOperation(op)
        ? await askEdge(op, args, signal)
        : await askWorker(op as EngineOperation, args, signal)
    if (!a.ok) throw EngineError.from(a.error)
    return a.result as Result<O>
  } finally {
    done()
  }
}

export { EngineError }
