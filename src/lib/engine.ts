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
  type ErrorCode,
  type EngineRequest,
  isEdgeOperation,
  type Operation,
  type Result,
} from '../../shared/engine'
import { askEdge } from '../../shared/edge'
import { useEngineStatus } from './engineStatus'

// ---- Worker adapter
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, (a: EngineAnswer) => void>()

/** The Worker failed to load (offline, a new version replaced its file) or crashed: what waits on it fails, and the next question starts a new one. */
function dropWorker(w: Worker) {
  if (worker !== w) return
  w.terminate()
  worker = null
  useEngineStatus.setState({ activity: [] })
  const waiting = [...pending.values()]
  pending.clear()
  for (const reply of waiting) reply({ ok: false, error: { code: 'unavailable', message: 'the Engine stopped' } })
}

function startWorker() {
  const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module', name: 'engine' })
  w.addEventListener('message', (e: MessageEvent<EngineReply | EngineActivity>) => {
    if ('activity' in e.data) return useEngineStatus.setState({ activity: e.data.activity })
    pending.get(e.data.id)?.(e.data)
    pending.delete(e.data.id)
  })
  w.addEventListener('error', () => dropWorker(w))
  return w
}

function askWorker(op: EngineOperation, args: unknown, signal?: AbortSignal): Promise<EngineAnswer> {
  const w = (worker ??= startWorker())
  const id = nextId++
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error)
    // The Engine finishes the work anyway (and caches what it fetched); only this answer is dropped.
    signal?.addEventListener('abort', () => {
      pending.delete(id)
      reject(signal.reason as Error)
    })
    pending.set(id, resolve)
    w.postMessage({ id, op, args } satisfies EngineRequest, [])
  })
}

// ---- Edge adapter: the Edge is a real web server; askEdge turns its HTTP failures into EngineErrors.
async function askEdgeOperation(op: EdgeOperation, args: unknown, signal?: AbortSignal): Promise<EngineAnswer> {
  if (op === 'alerts') return { ok: true, result: await askEdge('alerts', [], { signal }) }
  if (op === 'reverse') {
    const { lang, ...at } = args as Args<'reverse'>
    return { ok: true, result: await askEdge('reverse', [at, lang], { signal }) }
  }
  const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal }
  return { ok: true, result: await askEdge('feedback', [], init) }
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
        ? await askEdgeOperation(op, args, signal)
        : await askWorker(op as EngineOperation, args, signal)
    if (!a.ok) throw EngineError.from(a.error)
    return a.result as Result<O>
  } finally {
    done()
  }
}

/** What a failed Operation says on screen: its cause, in the screen's language (`causes`: m.errorCause). */
export const errorText = (error: unknown, causes: Record<ErrorCode, string>) =>
  error instanceof EngineError ? causes[error.code] : error instanceof Error ? error.message : ''

export { EngineError }
