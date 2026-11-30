// The Engine's Web Worker: answers the screens' Operations off the main thread (the Engine client in
// src/lib/engine.ts sends them here).
import type { EngineReply, EngineRequest } from '../../shared/engine.ts'
import { answer } from './operations.ts'

const scope = self as unknown as {
  addEventListener: (type: 'message', listener: (e: MessageEvent<EngineRequest>) => void) => void
  postMessage: (reply: EngineReply, transfer: Transferable[]) => void
}

scope.addEventListener('message', (e) => {
  const { id, op, args } = e.data
  void answer(op, args as never).then((a) => scope.postMessage({ id, ...a }, []))
})
