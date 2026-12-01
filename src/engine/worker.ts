// The Engine's Web Worker: answers the screens' Operations off the main thread (the Engine client in
// src/lib/engine.ts sends them here).
import type { EngineActivity, EngineReply, EngineRequest } from '../../shared/engine.ts'
import { onActivity } from './activity.ts'
import { answer } from './operations.ts'
import { loadBearings } from './shapes.ts'
import { getStops } from './stops.ts'

const scope = self as unknown as {
  addEventListener: (type: 'message', listener: (e: MessageEvent<EngineRequest>) => void) => void
  postMessage: (reply: EngineReply | EngineActivity, transfer: Transferable[]) => void
}

scope.addEventListener('message', (e) => {
  const { id, op, args } = e.data
  void answer(op, args as never).then((a) => scope.postMessage({ id, ...a }, []))
})

// What's being fetched, for the screens' "still loading" notice.
onActivity((activity) => scope.postMessage({ activity }, []))

// Load the country's stops and their directions as soon as the app opens (the Engine client starts this Worker
// at once), so the map, a tapped stop and search don't each wait for them first.
getStops().catch(() => {}) // the first Operation that needs them tries again
void loadBearings()
