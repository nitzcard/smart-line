// "Bus coming": before a planned ride, the boarding stop's live arrivals (curlbus, polled every 5 s while the page is
// open) are watched for the ride's line, and the phone buzzes, beeps and notifies when that bus is NEAR_MIN away, and
// again when it is at the stop. The bus is the line's live arrival nearest the planned boarding time; once picked it
// is followed by its vehicle, so a later bus of the line doesn't take its place. Like "get off soon" (lib/getOff.ts)
// the page has to stay open: the screen is kept on (Wake Lock) while it watches.
import { create } from 'zustand'
import type { StopLine } from '../../shared/types'
import { keepScreenOn, prepareAlarm } from './alarm'

export interface BoardSoonTarget {
  code: number
  name: string
  lineRef: number
  /** The line's short name, for the notice. */
  line: string
  /** Planned boarding time, ms. */
  time: number
}

/** "Your bus is coming" this many minutes before it reaches the stop. */
export const NEAR_MIN = 3
/** Within this of its arrival, the bus is at the stop. */
const HERE_MIN = 0.5
/** A live arrival this long gone is no longer coming. */
const PAST_MIN = 1
/** Stops watching this long after the bus came, or after the planned time with no bus. */
const AFTER_MS = 15 * 60_000

type BoardPhase = 'watching' | 'near' | 'here'

export interface BoardWatch {
  phase: BoardPhase
  /** The followed bus. */
  vehicle: string | null
  /** Minutes until it reaches the stop at the last answer; null while there's no live bus. */
  min: number | null
}

export const BOARD_START: BoardWatch = { phase: 'watching', vehicle: null, min: null }

const ORDER: Record<BoardPhase, number> = { watching: 0, near: 1, here: 2 }

/** The next state, from the stop's live lines at `now`. A phase never goes back: each alarm sounds once. */
export function boardStep(w: BoardWatch, t: BoardSoonTarget, lines: StopLine[], now: number): BoardWatch {
  const live = lines
    .filter((l) => l.line_ref === t.lineRef)
    .flatMap((l) => l.live)
    .flatMap((v) => (v.eta ? [{ ref: v.vehicle_ref, at: +new Date(v.eta) }] : []))
    .filter((v) => v.at >= now - PAST_MIN * 60_000)
  let bus = w.vehicle ? live.find((v) => v.ref === w.vehicle) : undefined
  // The followed bus left the stop's arrivals once near: it has reached the stop.
  if (!bus && w.phase !== 'watching') return { ...w, phase: 'here', min: 0 }
  bus ??= live.toSorted((a, b) => Math.abs(a.at - t.time) - Math.abs(b.at - t.time))[0]
  if (!bus) return { ...w, vehicle: null, min: null }
  const min = (bus.at - now) / 60_000
  const p: BoardPhase = min <= HERE_MIN ? 'here' : min <= NEAR_MIN ? 'near' : 'watching'
  return { phase: ORDER[p] > ORDER[w.phase] ? p : w.phase, vehicle: bus.ref, min: Math.max(0, Math.round(min)) }
}

interface BoardSoonState extends BoardWatch {
  target: BoardSoonTarget | null
  start: (t: BoardSoonTarget) => void
  /** Feeds the stop's live lines (components/BoardSoonNotice.tsx polls them). */
  update: (lines: StopLine[], now: number) => void
  stop: () => void
}

let stopTimer: ReturnType<typeof setTimeout> | null = null

function release() {
  keepScreenOn('board-soon', false)
  if (stopTimer) clearTimeout(stopTimer)
  stopTimer = null
}

export const useBoardSoon = create<BoardSoonState>()((set, get) => ({
  target: null,
  ...BOARD_START,
  start: (t) => {
    release()
    set({ target: t, ...BOARD_START })
    prepareAlarm()
    keepScreenOn('board-soon', true)
    // Gives up if no bus has come by long after the planned time.
    stopTimer = setTimeout(() => get().stop(), Math.max(0, t.time - Date.now()) + 2 * AFTER_MS)
  },
  update: (lines, now) => {
    const s = get()
    if (!s.target) return
    const next = boardStep(s, s.target, lines, now)
    if (next.phase === 'here' && s.phase !== 'here') {
      if (stopTimer) clearTimeout(stopTimer)
      stopTimer = setTimeout(() => get().stop(), AFTER_MS)
    }
    set(next)
  },
  stop: () => {
    release()
    set({ target: null, ...BOARD_START })
  },
}))
