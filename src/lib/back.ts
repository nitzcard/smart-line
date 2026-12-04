import { useRouter, type RouterHistory } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { DESKTOP_MQ } from '../map/mapApi'
import { useStore } from '../store'

// One Back for the whole app, the same whether it comes from the phone's back button (or the browser's), the
// arrow at the start of the title row, or a sideways trackpad swipe:
//
//   1. Something open over the screen closes first, the last-opened kind first: a dialog, the search list, a popup
//      on the map, picking a point on the map, the trip panel, a mode of the screen itself (the own-route builder, picking routes to compare),
//      then a sheet pulled up to full height on a phone, which goes back to half; and on the home screen the app
//      opened on, the sheet folds down to the search card before Back leaves the app, so the last Back before
//      leaving shows the whole map.
//   2. With nothing open, Back goes to the screen the person came from, as the browser's Back does. The arrow
//      goes there too, so the two never disagree; on a screen opened from a link (nothing to go back to) the arrow
//      goes up to its parent screen instead, in place of the link's entry.
//
// The phone's Back only ever moves through the browser's history, so whatever is open has an entry of its own:
// the moment the first thing opens, a "layer" entry with the same address goes on top of the screen's entry, and
// Back from it closes the top thing instead of leaving (pushing the entry again while more stay open). When
// things close some other way (their own button, a drag), the entry stays, since taking it off is an asynchronous
// browser step that would race the navigation that often comes with the close; a layer entry with nothing open is
// stepped over on the way back, so Back never seems to do nothing. Changing a screen in place (`replace`: a new
// time or own route for the same trip) takes the layer entry off first, so the address under it is the new one.

const LAYER_KEY = 'backLayer'

interface Layer {
  /** Higher closes first. */
  rank: number
  open: () => boolean
  close: () => void
}

const desktop = window.matchMedia(DESKTOP_MQ)
const store = () => useStore.getState()

/** What lives in the store: search list, picking on the map, trip panel, a full-height sheet on a phone. */
const storeLayers: Layer[] = [
  { rank: 40, open: () => store().searchFor !== null, close: () => store().closeSearch() },
  { rank: 30, open: () => store().pickFor !== null, close: () => useStore.setState({ pickFor: null }) },
  { rank: 30, open: () => store().tripOpen, close: () => store().setTripOpen(false) },
  {
    rank: 10,
    // The compare screen is full height by design: its Back leaves it.
    open: () => store().snap === 'full' && !desktop.matches && hist?.location.pathname !== '/plan/compare',
    close: () => store().setSnap('half'),
  },
  {
    rank: 5,
    // Home, first screen of the visit (nothing before it to go back to), sheet not folded: fold it first.
    open: () =>
      store().snap !== 'min' &&
      !desktop.matches &&
      hist?.location.pathname === '/' &&
      index() - (onLayerEntry() ? 1 : 0) === 0,
    close: () => store().setSnap('min'),
  },
]
/** A screen's own modes, registered with useBackLayer. */
const screenLayers = new Set<Layer>()
const SCREEN_RANK = 20

/**
 * Things open outside the store and the screens: a dialog (ui/Dialog.tsx) and a popup on the map (map/MapView.tsx).
 * Each is a layer for as long as it is registered.
 */
const otherLayers = new Set<Layer>()
export const DIALOG_RANK = 50
export const MAP_POPUP_RANK = 35

/** Registers something open that Back (and Escape) closes; call the result when it has closed. */
export function addBackLayer(rank: number, close: () => void): () => void {
  const layer: Layer = { rank, open: () => true, close }
  otherLayers.add(layer)
  scheduleSync()
  return () => void otherLayers.delete(layer)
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

const topLayer = () =>
  [...storeLayers, ...screenLayers, ...otherLayers]
    .filter((l) => l.open())
    .reduce<Layer | null>((top, l) => (!top || l.rank > top.rank ? l : top), null)

let hist: RouterHistory | null = null
let lastIndex = 0
let wasLayer = false
/** A history step this module started, and what to do once it lands. */
let pending: { after?: () => void; skipEmpty?: boolean } | null = null
let pendingTimer: ReturnType<typeof setTimeout> | undefined
let syncQueued = false

const index = () => hist?.location.state.__TSR_index ?? 0
const onLayerEntry = () => !!(hist?.location.state as Record<string, unknown> | undefined)?.[LAYER_KEY]

function go(delta: number, next: NonNullable<typeof pending>) {
  pending = next
  // Going back from the first entry leaves the app: no landing comes, so don't wait for it forever.
  clearTimeout(pendingTimer)
  pendingTimer = setTimeout(() => (pending = null), 1500)
  hist!.go(delta)
}

/** Something is open and the current entry isn't a layer entry: put one on top. */
function sync() {
  syncQueued = false
  if (!hist || pending || !topLayer() || onLayerEntry()) return
  // The router writes the address a microtask after it navigates, and a second write in that window would be
  // merged into it: write its entry first, so the layer entry is always one of its own.
  hist.flush()
  hist.push(hist.location.href, { [LAYER_KEY]: true } as never)
}
function scheduleSync() {
  if (syncQueued) return
  syncQueued = true
  queueMicrotask(sync)
}

function onHistory({ action }: { action: { type: string } }) {
  const i = index()
  const from = lastIndex
  const fromLayer = wasLayer
  const layer = onLayerEntry()
  lastIndex = i
  wasLayer = layer
  if (action.type === 'PUSH' || action.type === 'REPLACE') return scheduleSync()
  if (pending) {
    const p = pending
    pending = null
    clearTimeout(pendingTimer)
    if (p.after) p.after()
    else if (p.skipEmpty && layer && !topLayer()) return go(-1, { skipEmpty: true })
    return scheduleSync()
  }
  if (i < from) {
    const top = topLayer()
    // Back from a layer entry: close what's on top and stay on the screen.
    if (fromLayer && top) top.close()
    // Back from, or onto, a layer entry with nothing open: it looks like the screen under it, so keep going.
    else if (!top && (fromLayer || layer)) return go(-1, { skipEmpty: true })
  }
  scheduleSync()
}

/** Wires Back to the router's history. Call once, in the app shell. */
export function useBack() {
  const router = useRouter()
  useEffect(() => {
    hist = router.history
    lastIndex = index()
    wasLayer = onLayerEntry()
    const unsubHistory = hist.subscribe(onHistory)
    const unsubStore = useStore.subscribe(scheduleSync)
    return () => {
      unsubHistory()
      unsubStore()
      hist = null
    }
  }, [router])
}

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
    const layer: Layer = {
      rank: SCREEN_RANK,
      open: () => state.current.open,
      close: () => {
        state.current.open = false
        state.current.close()
      },
    }
    screenLayers.add(layer)
    return () => void screenLayers.delete(layer)
  }, [])
}

/**
 * Back from a trackpad swipe or the like: closes the top thing open, if any. True when it did. `minRank`: only
 * something at least that high (Escape closes what is open over the screen, not a sheet pulled up to full).
 */
export function closeTopLayer(minRank = 0) {
  const top = topLayer()
  if (!top || top.rank < minRank) return false
  top.close()
  return true
}

export const anyLayerOpen = () => !!topLayer()

/**
 * The arrow's Back: leave this screen for the one before it, closing anything open over it. `up` opens the
 * parent screen in this entry's place when there is no screen before it (opened from a link).
 */
export function backToPreviousScreen(up: () => void) {
  if (!hist) return up()
  for (let top = topLayer(), n = 0; top && n < 10; top = topLayer(), n++) top.close()
  const steps = onLayerEntry() ? 2 : 1
  if (index() - steps >= 0) go(-steps, { skipEmpty: true })
  else replaceScreen(up)
}

/**
 * Change the screen in place (`navigate({ replace: true })` inside `go`). On a layer entry, that entry comes off
 * first, so the screen's own entry is the one replaced; the layer entry goes back on if something is still open.
 */
export function replaceScreen(change: () => void) {
  if (!hist || !onLayerEntry()) return change()
  go(-1, { after: change })
}
