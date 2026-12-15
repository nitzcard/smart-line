import { useRouter, type RouterHistory } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { DESKTOP_MQ } from '../map/mapApi'
import { useStore, type State } from '../store'

// Back is the browser's own: every step the person takes is an entry in the browser's history, and each entry
// carries what the screen showed at that step, so Back (the phone's button, the browser's, a trackpad swipe)
// just shows the entry before. Nothing is kept on the side.
//
// An entry holds, besides its address (the screen; a plan's ends and time are in it too):
//   - the trip as typed: start, destination, time. Changing one is a step, so Back undoes it, down to the empty
//     fields the app opened with;
//   - what is open over the screen, in the order it opened: the trip panel, the search list, picking a point on
//     the map, a dialog, a popup on the map, a mode of the screen (the own-route builder, picking routes to
//     compare). Opening one is a step; Back closes it.
//   - whether the sheet was pulled up to full height on a phone. Not a step: scrolling a long list pulls it up on
//     the way, and Back then has to leave the screen at once, not fold the sheet first (#45). Back to an entry
//     brings back its height.
//
// The rules that keep the history to the person's steps:
//   - Something closed by its own button (or by a drag) takes its entry back off, so Back never seems to do nothing.
//   - Opening a screen from something open over the old one (a line chosen in the search list) takes that entry's
//     place, as does the plan that a trip change opens: one Back undoes one step.
//   - The first entry of the visit has a guard below it: Back onto it folds the sheet and says that one more Back
//     leaves, instead of closing the app unannounced.

type Inputs = Pick<State, 'from' | 'to' | 'when'>

interface Entry extends Inputs {
  /** What is open over the screen, in the order it opened. */
  o: string[]
  /** The sheet was at full height (phones). */
  full?: boolean
  /** This entry was added only to open this; closing it goes back. */
  opened?: string
  /** Entries in a row, ending here, that each opened one thing: the last `chain` of `o`, one per entry. */
  chain: number
  /** Made by a change to the trip: the screen that change opens takes its place. */
  input?: boolean
  /** The screens of the visit up to here, bottom first, with how many entries in a row each has. */
  runs: [screen: string, entries: number][]
  /** The entry below the first screen: Back onto it warns before leaving. */
  guard?: boolean
}

interface Layer {
  /** Higher closes first (Escape and a trackpad swipe close the top one). */
  rank: number
  open: () => boolean
  close: () => void
}

const COMPARE = '/plan/compare'
const GUARDED = 'backGuard'
const desktop = window.matchMedia(DESKTOP_MQ)
const store = () => useStore.getState()

let hist: RouterHistory | null = null
let cur: Entry | null = null
/** The trip-change count already seen: a change with a new count is the person's (see `planReq`). */
let seenN = 0
/** A history step this module started: until it lands, nothing else is written. */
let pending: { restore?: boolean; after?: () => void } | null = null
let pendingTimer: ReturnType<typeof setTimeout> | undefined
let selfPush = false
let syncQueued = false
let rearmTimer: ReturnType<typeof setTimeout> | undefined
/** The entry on show, to tell a landing from a go() just asked for. */
let lastKey: string | undefined

const path = () => hist?.location.pathname ?? '/'
/** A plan keeps its screen while its ends and time change; elsewhere the address is the screen. */
const screen = () => (path().startsWith('/plan') ? path() : (hist?.location.href ?? '/'))
const entryKey = () => (hist?.location.state as { key?: string } | undefined)?.key

// What can be open. Each has a key in an entry's `o`.

const STORE_RANK: Record<string, number> = { search: 40, pick: 30, trip: 30 }
const showsFull = () => !desktop.matches && path() !== COMPARE

function storeKeys(): string[] {
  const s = store()
  const keys: string[] = []
  if (s.tripOpen) keys.push('trip')
  if (s.searchFor) keys.push(`search:${s.searchFor}`)
  if (s.pickFor) keys.push(`pick:${s.pickFor}`)
  return keys
}
// The compare screen is full height by design: its entries don't keep the height.
const isFull = () => store().snap === 'full' && showsFull()

/** Open outside the store: dialogs, a popup on the map, a screen's own modes. */
const layers = new Map<string, Layer>()
let layerSeq = 0
const DIALOG_RANK = 50
export const MAP_POPUP_RANK = 35
const SCREEN_RANK = 20

function openKeys() {
  const keys = new Set(storeKeys())
  for (const [k, l] of layers) if (l.open()) keys.add(k)
  return keys
}

const inputsOf = (s: Inputs): Inputs => ({ from: s.from, to: s.to, when: s.when })
const sameInputs = (a: Inputs, b: Inputs) => JSON.stringify(inputsOf(a)) === JSON.stringify(inputsOf(b))

const pushRuns = (runs: Entry['runs'], at: string): Entry['runs'] => {
  const last = runs.at(-1)
  const next: Entry['runs'] = last?.[0] === at ? [...runs.slice(0, -1), [at, last[1] + 1]] : [...runs, [at, 1]]
  return next.slice(-50)
}
const replaceRuns = (runs: Entry['runs'], at: string) => {
  const last = runs.at(-1)
  return pushRuns(last && last[1] > 1 ? [...runs.slice(0, -1), [last[0], last[1] - 1]] : runs.slice(0, -1), at)
}

// Writing entries.

/** The current entry's own record, written into the browser's entry (the router's next write drops it: rewritten). */
function write(e: Entry) {
  cur = e
  if (!hist) return
  hist.flush()
  const state = window.history.state as Record<string, unknown> | null
  // The browser's own replaceState: the router wraps window.history's to hear of writes, and this one is not news.
  if (state?.key === entryKey()) History.prototype.replaceState.call(window.history, { ...state, app: e }, '')
}

function push(e: Entry) {
  if (!hist) return
  hist.flush()
  selfPush = true
  try {
    hist.push(hist.location.href, { app: e } as never)
  } finally {
    selfPush = false
  }
  cur = e
  lastKey = entryKey()
}

function go(delta: number, next: NonNullable<typeof pending>) {
  if (!hist) return
  pending = next
  // Going back past the first entry leaves the app: no landing comes, so don't wait for it forever.
  clearTimeout(pendingTimer)
  pendingTimer = setTimeout(() => (pending = null), 1500)
  hist.go(delta)
}

const fresh = (runs: Entry['runs']): Entry => ({
  ...inputsOf(store()),
  o: [...openKeys()],
  full: isFull(),
  chain: 0,
  runs,
})

/** Make the history match what is on show now: a step for each change the person made. */
function sync() {
  syncQueued = false
  if (!hist || !cur || pending) return
  const s = store()
  const byPerson = s.planReq.n !== seenN
  seenN = s.planReq.n
  const open = openKeys()
  const o = [...cur.o.filter((k) => open.has(k)), ...[...open].filter((k) => !cur!.o.includes(k))]
  const inputs = inputsOf(s)
  const inputsChanged = !sameInputs(cur, inputs)

  // A trip change is a step. Made in something open over the screen (the search list, the trip panel), it takes
  // that entry's place: what was opened to make it is done.
  if (inputsChanged && byPerson) {
    const e: Entry = { ...cur, ...inputs, o, opened: undefined, chain: 0, input: true }
    if (!cur.guard && (cur.opened || cur.input || cur.o.length)) return write(e)
    return push({ ...e, guard: undefined, runs: pushRuns(cur.runs, screen()) })
  }
  // Other trip changes follow the address (a plan link opened), and the sheet's height: this entry just records them.
  const full = isFull()
  const recorded = inputsChanged || full !== !!cur.full
  const c = recorded ? { ...cur, ...inputs, full } : cur
  const added = o.filter((k) => !c.o.includes(k))
  const removed = c.o.filter((k) => !o.includes(k))
  if (!added.length && !removed.length) return recorded ? write(c) : undefined
  if (!removed.length)
    return push({
      ...c,
      o,
      opened: added.at(-1),
      chain: c.opened ? c.chain + 1 : 1,
      input: undefined,
      guard: undefined,
      runs: pushRuns(c.runs, screen()),
    })
  if (!added.length) {
    // Closed: take off the entries that only opened what closed.
    let k = 0
    while (k < c.chain && removed.includes(c.o[c.o.length - 1 - k]!)) k++
    if (k) {
      if (recorded) write(c)
      return go(-k, {})
    }
    return write({ ...c, o })
  }
  // One thing in place of another (the search list gives way to picking on the map): the same step.
  write({ ...c, o, opened: c.opened && removed.includes(c.opened) ? added.at(-1) : c.opened })
}

function scheduleSync() {
  if (syncQueued) return
  syncQueued = true
  queueMicrotask(sync)
}

/** Show an entry the person went back (or forward) to. */
function restore(e: Entry) {
  cur = e
  const o = new Set(e.o)
  const s = store()
  const pick = (kind: string) => e.o.find((k) => k.startsWith(`${kind}:`))?.slice(kind.length + 1) ?? null
  const patch: Partial<State> = {
    ...inputsOf(e),
    tripOpen: o.has('trip'),
    searchFor: pick('search') as State['searchFor'],
    pickFor: pick('pick') as State['pickFor'],
  }
  if (showsFull() && !!e.full !== (s.snap === 'full')) patch.snap = e.full ? 'full' : 'half'
  useStore.setState(patch)
  for (const [k, l] of layers) if (!o.has(k) && l.open()) l.close()
  if (e.guard) onGuard()
}

/** On the guard: fold the sheet, say one more Back leaves, and stand guard again if the person stays. */
function onGuard() {
  if (!desktop.matches) store().setSnap('min')
  store().showToast((m) => m.backAgainToLeave)
  clearTimeout(rearmTimer)
  rearmTimer = setTimeout(() => {
    if (cur?.guard && !pending) push({ ...cur, guard: undefined, runs: pushRuns([], screen()) })
  }, 3500)
}

/** How the screen on show was reached: opened (a link, a replace) or went back or forward to (its height kept). */
let arrival: 'opened' | 'returned' = 'opened'
export const openedAfresh = () => arrival === 'opened'

function onHistory({ action }: { action: { type: string } }) {
  if (!hist || selfPush) return
  arrival = action.type === 'PUSH' || action.type === 'REPLACE' ? 'opened' : 'returned'
  if (action.type === 'PUSH' || action.type === 'REPLACE') {
    // The router opened a screen (or changed this one): record it.
    lastKey = entryKey()
    const base = cur ?? fresh([])
    const at = screen()
    write(
      action.type === 'PUSH'
        ? { ...fresh(pushRuns(base.guard ? [] : base.runs, at)) }
        : { ...fresh(replaceRuns(base.runs, at)), o: base.o, guard: base.guard },
    )
    return scheduleSync()
  }
  // A go() is announced twice: when asked (nothing moved yet) and when it lands.
  const landed = (hist.location.state as { app?: Entry } | undefined)?.app
  const key = entryKey()
  if (key === lastKey) return
  lastKey = key
  clearTimeout(rearmTimer)
  const p = pending
  pending = null
  clearTimeout(pendingTimer)
  const e = landed ?? fresh([[screen(), 1]])
  if (!landed) write(e)
  // A step this module took lands where it meant to: what is on show already matches.
  if (p && !p.restore) cur = e
  else restore(e)
  p?.after?.()
  scheduleSync()
}

/**
 * A screen opened from something open over the old one, or from a trip change, takes that entry's place. Call once,
 * on the router's history (router.tsx).
 */
export function replaceStepsWithScreens(h: RouterHistory) {
  const historyPush = h.push
  h.push = (...args) => (!selfPush && (cur?.opened || cur?.input) ? h.replace(...args) : historyPush(...args))
}

/** Wires Back to the router's history. Call once, in the app shell. */
export function useBack() {
  const router = useRouter()
  useEffect(() => {
    const h = router.history
    hist = h
    lastKey = entryKey()
    seenN = store().planReq.n
    const unsubHistory = h.subscribe(onHistory)
    const unsubStore = useStore.subscribe(scheduleSync)

    const here = (h.location.state as { app?: Entry } | undefined)?.app
    if (here) restore(here)
    else {
      let guarded = false
      try {
        guarded = sessionStorage.getItem(GUARDED) === '1'
        sessionStorage.setItem(GUARDED, '1')
      } catch {
        guarded = true // no storage: no way to tell a first visit, so no guard
      }
      if (guarded) write(fresh([[screen(), 1]]))
      else {
        write({ ...fresh([]), o: [], guard: true })
        push({ ...fresh([[screen(), 1]]), o: [] })
        lastKey = entryKey()
      }
      scheduleSync()
    }
    return () => {
      unsubHistory()
      unsubStore()
      hist = null
      cur = null
    }
  }, [router])
}

/** Registers something open that Back (and Escape) closes; call the result when it has closed. */
export function addBackLayer(rank: number, close: () => void): () => void {
  const key = `l${++layerSeq}`
  layers.set(key, { rank, open: () => true, close })
  scheduleSync()
  return () => {
    layers.delete(key)
    scheduleSync()
  }
}

// ui/ may not import this module, so its dialogs announce themselves with a DOM event: `detail.close` when one
// opens, then the same event with `detail.closed` when it is gone (see ui/Dialog.tsx).
const dialogs = new Map<unknown, () => void>()
window.addEventListener('app:overlay', (e) => {
  const d = (e as CustomEvent<{ id: unknown; close?: () => void }>).detail
  dialogs.get(d.id)?.()
  dialogs.delete(d.id)
  if (d.close) dialogs.set(d.id, addBackLayer(DIALOG_RANK, d.close))
})

/**
 * A mode of a screen that Back closes before leaving the screen (picking routes to compare, the own-route
 * builder). `close` must make `open` false.
 */
export function useBackLayer(open: boolean, close: () => void) {
  const state = useRef({ open, close })
  useLayoutEffect(() => {
    state.current.close = close
  })
  useLayoutEffect(() => {
    state.current.open = open
    scheduleSync()
  }, [open])
  useEffect(() => {
    const key = `l${++layerSeq}`
    layers.set(key, {
      rank: SCREEN_RANK,
      open: () => state.current.open,
      close: () => {
        state.current.open = false
        state.current.close()
      },
    })
    scheduleSync()
    return () => {
      layers.delete(key)
      scheduleSync()
    }
  }, [])
}

function topLayer(): Layer | null {
  const s = store()
  const all: Layer[] = [...layers.values()].filter((l) => l.open())
  for (const k of storeKeys()) {
    const kind = k.split(':')[0]!
    const close =
      kind === 'search'
        ? () => s.closeSearch()
        : kind === 'pick'
          ? () => useStore.setState({ pickFor: null })
          : () => s.setTripOpen(false)
    all.push({ rank: STORE_RANK[kind]!, open: () => true, close })
  }
  return all.reduce<Layer | null>((top, l) => (!top || l.rank > top.rank ? l : top), null)
}

/**
 * Back from a trackpad swipe or the like: closes the top thing open, if any. True when it did. `minRank`: only
 * something at least that high.
 */
export function closeTopLayer(minRank = 0) {
  const top = topLayer()
  if (!top || top.rank < minRank) return false
  top.close()
  return true
}

export const anyLayerOpen = () => !!topLayer()

/**
 * The arrow's Back: leave this screen for the one before it, as the entries of this screen were never there.
 * `up` opens the parent screen in this screen's place when the visit has no screen before it (opened from a link).
 */
export function backToPreviousScreen(up: () => void) {
  if (!hist || !cur) return up()
  const n = cur.runs.at(-1)?.[1] ?? 1
  if (cur.runs.length > 1) go(-n, { restore: true })
  else if (n > 1) go(-(n - 1), { restore: true, after: up })
  else up()
}
