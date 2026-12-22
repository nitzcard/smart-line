import { useEffect, useLayoutEffect, useRef } from 'react'
import { cx } from '../lib/cx'
import styles from './SheetGrip.module.css'

/** Phones: dialogs are sheets from the bottom edge. */
const PHONE_MQ = '(max-width: 899.98px)'
const SLOP = 6 // px a finger moves before the gesture counts as a pull or a scroll
const FLICK = 0.5 // px/ms: a faster release goes that way, however far the sheet was pulled

/** Something under the finger, up to the sheet itself, still has content above to scroll to: the swipe is its scroll. */
function scrollsUp(from: Element, sheet: Element) {
  for (let el: Element | null = from; el; el = el === sheet ? null : el.parentElement) {
    const room = el.scrollHeight - el.clientHeight
    if (room < 1) continue
    const { overflowY, flexDirection } = getComputedStyle(el)
    if (overflowY !== 'auto' && overflowY !== 'scroll') continue
    // A reversed column (the search results) counts from 0 at its bottom down to -room at its top.
    if ((flexDirection === 'column-reverse' ? room + el.scrollTop : el.scrollTop) > 1) return true
  }
  return false
}

/**
 * The handle of a react-aria modal shown as a bottom sheet: put it first inside the Dialog. On a phone, pulling the
 * sheet down closes it, as a native one does: past a quarter of its height, or flicked. Short of that it springs back
 * (give the sheet a `transition` on `transform`). A finger can pull from anywhere on the sheet, except where the
 * swipe scrolls a list or moves the caret of the field being typed in; a mouse from the handle or a
 * `data-sheet-grip` part.
 */
export function SheetGrip({ close, className }: { close: () => void; className?: string }) {
  const grip = useRef<HTMLDivElement>(null)
  const latest = useRef(close)
  useLayoutEffect(() => {
    latest.current = close
  })

  useEffect(() => {
    const sheet = grip.current!.closest('[role="dialog"]')!.parentElement!
    const phone = window.matchMedia(PHONE_MQ)
    let start: { x: number; y: number; target: Element } | null = null
    let pull: { y0: number; dy: number; y: number; t: number; speed: number } | null = null

    const begin = (target: Element, x: number, y: number) => {
      start = phone.matches ? { x, y, target } : null
    }
    /** True while the finger is pulling the sheet. */
    const move = (x: number, y: number, t: number) => {
      if (!pull) {
        if (!start) return false
        const dx = x - start.x
        const dy = y - start.y
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return false
        const { target } = start
        start = null
        if (dy <= Math.abs(dx)) return false
        if (!target.closest('[data-sheet-grip]') && (target === document.activeElement || scrollsUp(target, sheet)))
          return false
        // Not a press on what the finger landed on: end that press the way react-aria ends its own.
        target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))
        // From where the finger is now, so the sheet does not jump by the slop.
        pull = { y0: y, dy: 0, y, t, speed: 0 }
        sheet.style.transition = 'none'
      }
      if (t > pull.t) pull.speed = 0.8 * ((y - pull.y) / (t - pull.t)) + 0.2 * pull.speed
      pull.y = y
      pull.t = t
      pull.dy = Math.max(0, y - pull.y0)
      sheet.style.transform = `translateY(${pull.dy}px)`
      return true
    }
    const end = (t: number, cancelled = false) => {
      const p = pull
      start = null
      pull = null
      if (!p) return
      sheet.style.transition = ''
      const speed = t - p.t > 100 ? 0 : p.speed // held still before letting go
      // A closing animation starts from where the finger left the sheet.
      if (!cancelled && (speed > FLICK || (p.dy > sheet.offsetHeight / 4 && speed > -FLICK))) latest.current()
      else sheet.style.transform = ''
    }

    // Touch events, not pointer events: the browser takes a pointer away for scrolling, while a touchmove can say no.
    const onTouchStart = (e: TouchEvent) => {
      if (pull) return
      const t = e.touches[0]!
      if (e.touches.length === 1) begin(e.target as Element, t.clientX, t.clientY)
      else start = null // a pinch
    }
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0]!
      if (move(t.clientX, t.clientY, e.timeStamp) && e.cancelable) e.preventDefault()
    }
    const onTouchEnd = (e: TouchEvent) => end(e.timeStamp)
    const onTouchCancel = (e: TouchEvent) => end(e.timeStamp, true)

    const onMouseMove = (e: MouseEvent) => void move(e.clientX, e.clientY, e.timeStamp)
    const onMouseUp = (e: MouseEvent) => {
      window.removeEventListener('pointermove', onMouseMove)
      end(e.timeStamp)
    }
    const onMouseDown = (e: PointerEvent) => {
      const target = e.target as Element
      if (e.pointerType !== 'mouse' || e.button !== 0 || !target.closest('[data-sheet-grip]')) return
      begin(target, e.clientX, e.clientY)
      window.addEventListener('pointermove', onMouseMove)
      window.addEventListener('pointerup', onMouseUp, { once: true })
    }

    sheet.addEventListener('touchstart', onTouchStart, { passive: true })
    sheet.addEventListener('touchmove', onTouchMove, { passive: false })
    sheet.addEventListener('touchend', onTouchEnd)
    sheet.addEventListener('touchcancel', onTouchCancel)
    sheet.addEventListener('pointerdown', onMouseDown)
    return () => {
      sheet.removeEventListener('touchstart', onTouchStart)
      sheet.removeEventListener('touchmove', onTouchMove)
      sheet.removeEventListener('touchend', onTouchEnd)
      sheet.removeEventListener('touchcancel', onTouchCancel)
      sheet.removeEventListener('pointerdown', onMouseDown)
      window.removeEventListener('pointermove', onMouseMove)
      window.removeEventListener('pointerup', onMouseUp)
    }
  }, [])

  return (
    <div className={cx(styles.grip, className)} ref={grip} data-sheet-grip="" aria-hidden>
      <span />
    </div>
  )
}
