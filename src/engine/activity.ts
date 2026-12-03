// What the Engine is fetching right now, from where. The Worker passes every change to the screens
// (EngineActivity), so a slow answer can say what it's waiting for.
import type { Fetching, Source, Topic } from '../../shared/engine.ts'
import { MOT_LINES, MOT_STOPS, STOP_BEARINGS } from './dataFormat.ts'

interface Entry {
  source: Source
  topic: Topic
  queued: boolean
}

const entries = new Map<number, Entry>()
let nextId = 1
let listener: ((now: Fetching[]) => void) | null = null
let pending: ReturnType<typeof setTimeout> | null = null

/** Everything in flight, grouped by source and topic. */
export function snapshot(): Fetching[] {
  const groups = new Map<string, Fetching>()
  for (const e of entries.values()) {
    const key = `${e.source}:${e.topic}`
    const g = groups.get(key) ?? { source: e.source, topic: e.topic, running: 0, queued: 0 }
    if (e.queued) g.queued++
    else g.running++
    groups.set(key, g)
  }
  return [...groups.values()]
}

// Changes come in bursts (a plan starts dozens of fetches at once): tell the listener once per burst.
function changed() {
  if (!listener || pending) return
  pending = setTimeout(() => {
    pending = null
    listener?.(snapshot())
  }, 100)
}

/** Calls `fn` with what's in flight after each burst of changes. */
export function onActivity(fn: (now: Fetching[]) => void) {
  listener = fn
}

/** Records one fetch. Call `started` when a queued fetch goes on the wire, `done` when it ends either way. */
export function track(source: Source, topic: Topic, queued = false) {
  const id = nextId++
  entries.set(id, { source, topic, queued })
  changed()
  return {
    started() {
      const e = entries.get(id)
      if (e?.queued) {
        e.queued = false
        changed()
      }
    },
    done() {
      if (entries.delete(id)) changed()
    },
  }
}

/** Runs a fetch while recording it. */
export async function tracked<T>(source: Source, topic: Topic, run: () => Promise<T>): Promise<T> {
  const t = track(source, topic)
  try {
    return await run()
  } finally {
    t.done()
  }
}

/** What a Stride endpoint holds. */
export function strideTopic(path: string): Topic {
  if (path.startsWith('/gtfs_ride_stops')) return 'timetable'
  if (path.startsWith('/siri_vehicle_locations')) return 'gps'
  if (path.startsWith('/gtfs_stops')) return 'stops'
  if (path.startsWith('/gtfs_routes')) return 'routes'
  if (path.startsWith('/gtfs_rides')) return 'rides'
  return 'other'
}

/** What one of our /data/ files holds. */
export const fileTopic = (path: string): Topic =>
  path === MOT_STOPS
    ? 'stops'
    : path.startsWith('shapes/') || path === STOP_BEARINGS
      ? 'shapes'
      : path.startsWith('line-stops/') || path === MOT_LINES
        ? 'timetable'
        : 'other'
