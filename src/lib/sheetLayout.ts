import { useEffect, useSyncExternalStore } from 'react'
import { DESKTOP_MQ } from '../map/mapApi'
import { runsAsApp } from './install'
import { useStore, type Snap } from '../store'

const desktopMq = window.matchMedia(DESKTOP_MQ)

/**
 * The sheet's snap heights. On phones the lowest one folds the sheet down to its grip and the trip bar at its foot, so
 * nearly the whole map shows; on desktop there is no bar and the sheet is a side panel anyway.
 */
export function sheetHeights(): Record<Snap, number> {
  const searchBottom = document.getElementById('search')?.getBoundingClientRect().bottom ?? 0
  const screen = window.innerHeight - hiddenBottom()
  const avail = Math.max(160, screen - searchBottom - 10)
  // The bar sits at the foot of the sheet; folded, the sheet is its grip (the first child) over the bar.
  const bar = document.getElementById('trip-bar')
  const grip = document.getElementById('sheet')?.firstElementChild as HTMLElement | null | undefined
  const min = bar ? (grip?.offsetHeight ?? 15) + bar.offsetHeight : 132
  const half = Math.min(Math.round(screen * 0.55), avail)
  return { min: Math.min(min, avail), half: Math.min(peekHeight(bar) ?? half, half), full: avail }
}

/**
 * A screen can mark one row `data-sheet-peek` (the line opened from a stop: that stop and its times): then the middle
 * height is just enough for the sheet's title and that row, and the map keeps the rest. The row sits at the top of
 * the list (under the pinned alert note, if any).
 */
function peekHeight(bar: HTMLElement | null) {
  const sheet = document.getElementById('sheet')
  const row = sheet?.querySelector<HTMLElement>('[data-sheet-peek]')
  const list = row?.closest<HTMLElement>('[data-sheet-body]')
  if (!sheet || !row || !list || desktopMq.matches) return undefined
  const note = list.querySelector<HTMLElement>('[data-alert-note]')?.offsetHeight ?? 0
  const top = list.getBoundingClientRect().top - sheet.getBoundingClientRect().top
  return Math.round(top + note + row.offsetHeight + (bar?.offsetHeight ?? 0) + 6)
}

/** Settle the sheet at its current snap's height again, after what it is measured from changed size. */
export const resettleSheet = () => setSheetHeight(sheetHeights()[useStore.getState().snap])

let full = { width: window.innerWidth, height: window.innerHeight }
/**
 * How much shorter the page is while the on-screen keyboard is up for a field over the app (the search list, the
 * feedback form). Android shrinks the page for it; the map and the sheet behind that field stay as they were, since
 * redrawing the map and sliding the sheet at that moment made the whole app stutter. A field in the sheet itself does
 * need the sheet to fit above the keyboard.
 */
function keyboardOverApp() {
  const { innerWidth: width, innerHeight: height } = window
  const el = document.activeElement
  const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
  const shrunk = width === full.width && height < full.height
  // Once up, it counts until the page is resized again: the field can be gone before the keyboard is.
  const up = shrunk && (height === keyboardHeight || (typing && !document.getElementById('sheet')?.contains(el)))
  keyboardHeight = up ? height : undefined
  if (!up) full = { width, height }
  return full.height - height
}
/** The page's height with that keyboard up. */
let keyboardHeight: number | undefined

/**
 * How much of the bottom of the page the browser's own bar covers: Edge on Android draws its bottom address bar over
 * the page instead of shrinking it, so a sheet anchored to the bottom had its last row (the trip bar) hidden under it.
 * The visual viewport ends where the bar starts, or (Edge) the small viewport does. 0 while a field has focus (that gap is the keyboard, handled by
 * keyboardInset.ts) or the page is pinch-zoomed. Below 0 while the keyboard shortens the page: what is anchored to its
 * bottom then stays where it was.
 */
function hiddenBottom() {
  const keyboard = desktopMq.matches ? 0 : keyboardOverApp()
  if (keyboard) return -keyboard
  const vv = window.visualViewport
  // The installed app has no browser bar. There the visual viewport can still end above the page's bottom (the
  // system's navigation bar), and lifting the sheet by that opened a strip of the window's light background under it.
  if (!vv || vv.scale > 1.01 || desktopMq.matches || runsAsApp()) return 0
  const el = document.activeElement
  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  )
    return 0
  // Edge leaves the visual viewport full height under its bar, but its small viewport (100svh: the page with the
  // browser's bars shown) still ends where the bar starts.
  return Math.max(0, Math.round(window.innerHeight - Math.min(vv.height + vv.offsetTop, smallViewport())))
}

let probe: HTMLDivElement | undefined
/** The height of 100svh in px; innerHeight where the browser has no such unit. */
function smallViewport() {
  if (typeof CSS === 'undefined' || !CSS.supports('height', '100svh')) return window.innerHeight
  if (!probe) {
    probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none'
    document.body.append(probe)
  }
  return probe.offsetHeight || window.innerHeight
}

const onDesktopChange = (fn: () => void) => {
  desktopMq.addEventListener('change', fn)
  return () => desktopMq.removeEventListener('change', fn)
}
/** True from 900px: the side-panel layout. */
export const useIsDesktop = () => useSyncExternalStore(onDesktopChange, () => desktopMq.matches)
/** Elements that follow the sheet's edge (the sheet and the map buttons): they read `--sheet-drag`, else `--sheet-h`. */
const FOLLOWERS = '#sheet, [data-sheet-follow]'

/** Settle the sheet at `px`: one change on <html>, and every follower drops its own copy from a drag. */
export function setSheetHeight(px: number) {
  const root = document.documentElement.style
  root.setProperty('--sheet-h', `${px}px`)
  root.setProperty('--hidden-bottom', `${hiddenBottom()}px`)
  for (const el of document.querySelectorAll<HTMLElement>(FOLLOWERS)) el.style.removeProperty('--sheet-drag')
}

/**
 * Move the sheet under a finger, every frame. The height goes in `--sheet-drag` on the followers themselves, a
 * property that is not inherited (global.css): `--sheet-h` changed on <html> restyles the whole page, the sheet's
 * list included, which cost a phone a dropped frame on most moves. Call `followers()` once when the drag starts.
 */
export const followers = () => [...document.querySelectorAll<HTMLElement>(FOLLOWERS)]
export function dragSheetHeight(els: readonly HTMLElement[], px: number) {
  for (const el of els) el.style.setProperty('--sheet-drag', `${px}px`)
}

/** Keep `--sheet-h` right when the desktop/mobile breakpoint is crossed. */
export function useBreakpointSync() {
  useEffect(() => onDesktopChange(resettleSheet), [])
}
