// What the screens are waiting for: the Operations asked and not yet answered (Engine client), and what the
// Engine is fetching for them (its Worker reports it). The "still loading" notice reads this.
import { create } from 'zustand'
import type { Fetching, Operation } from '../../shared/engine'

/**
 * Never worth a "still loading" notice: refreshed behind the screen's back (map colours, a sent form), or with a cue
 * of its own where it shows (live times fill green, "locating vehicles" on the map).
 */
const QUIET: ReadonlySet<Operation> = new Set([
  'trafficPath',
  'feedback',
  'reverse',
  'vehicles',
  'vehiclesLive',
  'rideDeparted',
  'stopLive',
  'stopDayLines',
])

interface Waiting {
  op: Operation
  /** performance.now() when it was asked: elapsed time, unmoved by clock changes. */
  since: number
}

interface EngineStatus {
  /** Unanswered Operations a screen is waiting on, by ask. */
  waiting: Map<number, Waiting>
  /** What the Engine is fetching right now (empty in e2e UI specs, where no Worker runs). */
  activity: Fetching[]
  /** Records an ask; call the returned function when it's answered, failed or dropped. */
  asking: (op: Operation) => () => void
}

let seq = 0

export const useEngineStatus = create<EngineStatus>()((set) => ({
  waiting: new Map(),
  activity: [],
  asking: (op) => {
    if (QUIET.has(op)) return () => {}
    const id = ++seq
    set((s) => ({ waiting: new Map(s.waiting).set(id, { op, since: performance.now() }) }))
    return () =>
      set((s) => {
        const waiting = new Map(s.waiting)
        waiting.delete(id)
        return { waiting }
      })
  },
}))

/** The longest-waiting ask, if any. */
export const oldestWaiting = (waiting: Map<number, Waiting>): Waiting | null => {
  let oldest: Waiting | null = null
  for (const w of waiting.values()) if (!oldest || w.since < oldest.since) oldest = w
  return oldest
}
