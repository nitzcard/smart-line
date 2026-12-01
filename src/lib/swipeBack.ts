import { useEffect } from 'react'
import { useStore } from '../store'

// A sideways two-finger swipe on a trackpad over the panel (sheet or search card) presses the panel's Back,
// the same `[data-back]` arrow Escape presses, instead of the browser going back a page.
//
// Keeping the browser out: Chromium hands a whole gesture to its own back/forward swipe on the first wheel
// event and makes the rest uncancelable, so preventDefault alone is unreliable. `overscroll-behavior-x: none`
// on the page (class `swipe-back` on <html>, see global.css) is what Chromium and Safari honor; it is set only
// on screens with a Back, so on home the swipe still goes to the browser.
//
// The search overlay (lines, places, stops) is a dialog over the page, not inside the sheet or the search card:
// a swipe over it closes the overlay, as its Back does, instead of doing nothing or pressing the page's Back.

const TRIGGER = 80 // px of sideways scroll that count as one swipe
const QUIET = 250 // ms without wheel events that end a gesture (trackpad momentum keeps sending events)

/** The element under the pointer can still scroll sideways that way, so the swipe is a scroll, not a Back. */
function scrollsSideways(from: Element | null, dx: number, stop: Element) {
  for (let el = from; el && el !== stop.parentElement; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth) continue
    const ox = getComputedStyle(el).overflowX
    if (ox !== 'auto' && ox !== 'scroll') continue
    // scrollLeft is 0 at the start edge and negative toward the end in RTL; Math.abs covers both.
    const pos = Math.abs(el.scrollLeft)
    const max = el.scrollWidth - el.clientWidth
    const towardEnd = getComputedStyle(el).direction === 'rtl' ? dx < 0 : dx > 0
    if (towardEnd ? pos < max - 1 : pos > 1) return true
  }
  return false
}

/** `hasBack`: the current screen has a Back (every screen but home). */
export function useSwipeBack(hasBack: boolean) {
  useEffect(() => {
    document.documentElement.classList.toggle('swipe-back', hasBack)
  }, [hasBack])

  useEffect(() => {
    let sx = 0
    let sy = 0
    let fired = false
    let last = -Infinity
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return // pinch zoom
      if (e.timeStamp - last > QUIET) {
        sx = 0
        sy = 0
        fired = false
      }
      last = e.timeStamp
      const panel = (e.target as Element | null)?.closest?.('#sheet, #search, [data-swipe-panel]')
      const back = document.querySelector<HTMLElement>('[data-back]')
      const searching = useStore.getState().searchFor !== null
      if (!panel || (!back && !searching) || fired) return // one swipe, one Back: the momentum tail must not go back again
      const k = e.deltaMode === 1 ? 16 : 1
      sx += e.deltaX * k
      sy += e.deltaY * k
      // Sideways, not a vertical scroll that drifts, and not a scroller in the panel that takes it.
      if (Math.abs(sx) <= Math.abs(sy) * 1.5 || scrollsSideways(e.target as Element, e.deltaX, panel)) return
      if (e.cancelable) e.preventDefault()
      // Fingers moving right (negative deltaX), as the browser's own back swipe.
      if (sx <= -TRIGGER) {
        fired = true
        if (searching) useStore.getState().closeSearch()
        else back?.click()
      }
    }
    document.addEventListener('wheel', onWheel, { passive: false })
    return () => document.removeEventListener('wheel', onWheel)
  }, [])
}
