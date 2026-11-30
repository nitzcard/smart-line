// The engine's Web Worker: answers the app's API calls off the main thread (src/lib/api.ts sends them here).
import { handle } from './api.ts'

export interface EngineRequest {
  id: number
  method: string
  url: string
  body?: Record<string, unknown>
}

export interface EngineReply {
  id: number
  status: number
  body: unknown
}

const scope = self as unknown as {
  addEventListener: (type: 'message', listener: (e: MessageEvent<EngineRequest>) => void) => void
  postMessage: (reply: EngineReply, transfer: Transferable[]) => void
}

scope.addEventListener('message', (e) => {
  const { id, method, url, body } = e.data
  void handle(method, url, body).then((answer) => scope.postMessage({ id, ...answer }, []))
})
