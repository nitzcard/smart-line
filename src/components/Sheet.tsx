import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import { useI18n } from '../i18n/useI18n'
import { DESKTOP_MQ } from '../map/mapApi'
import { titleRef } from '../lib/screenFocus'
import { dragSheetHeight, followers, sheetHeights as heights, setSheetHeight } from '../lib/sheetLayout'
import { useStore, type Snap } from '../store'
import styles from './Sheet.module.css'
import { SlowLoading } from './SlowLoading'

// The results panel. On phones it is a bottom sheet with three snap heights; from 900px it is a
// side panel at the inline start: the right edge in Hebrew, the left edge in English.
// `body.sheet-full` (set here) lets the map buttons hide behind a full sheet; `body.sheet-dragging`
// turns their easing off while a finger moves the sheet, so they stay glued to its edge.
//
// Dragging works from anywhere on the sheet, as on iOS: the grip, the title, the footer, and the list
// itself when the list cannot take the gesture (a sheet below full grows on a swipe up; a list at its
// top shrinks the sheet on a swipe down). Otherwise the list scrolls as usual.

const SNAPS: Snap[] = ['min', 'half', 'full']
const FLICK = 0.5 // px/ms: a faster release goes to the next height that way, not the nearest one
// A deliberate drag should reach the next snap without having to cross half a tall phone.
const SNAP_DISTANCE = 80
const SLOP = 6 // px a finger moves before the gesture counts as a drag or a scroll

/** A flick follows its velocity. A slower drag settles nearest, with a cap on the distance to leave a snap. */
function settle(current: Snap, h: number, velocity: number, hs: Record<Snap, number>): Snap {
  if (Math.abs(velocity) > FLICK) {
    const up = velocity > 0
    const next = up ? SNAPS.find((s) => hs[s] > h + 1) : SNAPS.findLast((s) => hs[s] < h - 1)
    if (next) return next
  }
  const nearest = SNAPS.reduce((a, b) => (Math.abs(hs[a] - h) <= Math.abs(hs[b] - h) ? a : b))
  const distance = h - hs[current]
  if (nearest !== current || Math.abs(distance) < SNAP_DISTANCE) return nearest
  return SNAPS[SNAPS.indexOf(current) + Math.sign(distance)] ?? current
}

/**
 * `bottom`: pinned to the foot of the sheet on every screen, under the screen's own content (the trip bar on
 * phones). It stays at the bottom edge of the screen whatever the sheet's height, within reach of the thumb.
 */
export function Sheet({ children, bottom }: { children: ReactNode; bottom?: ReactNode }) {
  const { m } = useI18n()
  const snap = useStore((s) => s.snap)
  const setSnap = useStore((s) => s.setSnap)
  const sheet = useRef<HTMLElement>(null)
  const drag = useRef<{ y: number; h: number; moved: boolean; vy: number; t: number; ly: number } | null>(null)
  // Measured once when a drag starts: reading layout on every move, right after the last move changed it, would
  // force the browser to lay the page out again before each frame.
  const live = useRef<{ hs: Record<Snap, number>; els: HTMLElement[] } | null>(null)

  const startDrag = () => {
    live.current = { hs: heights(), els: followers() }
    sheet.current!.classList.add(styles.dragging!)
    document.body.classList.add('sheet-dragging')
  }
  /** Height under the finger; `dy` is how far it moved up. Also tracks speed (px/ms, up positive). */
  const moveDrag = (clientY: number, timeStamp: number) => {
    const d = drag.current!
    const dt = timeStamp - d.t
    if (dt > 0) d.vy = 0.8 * ((d.ly - clientY) / dt) + 0.2 * d.vy
    d.t = timeStamp
    d.ly = clientY
    const { hs, els } = live.current ?? { hs: heights(), els: followers() }
    // Transient height during the drag goes straight to CSS, not through React state.
    dragSheetHeight(els, Math.max(hs.min, Math.min(hs.full, d.h + d.y - clientY)))
  }
  const endDrag = () => {
    const d = drag.current
    drag.current = null
    live.current = null
    sheet.current!.classList.remove(styles.dragging!)
    document.body.classList.remove('sheet-dragging')
    if (!d) return
    const current = useStore.getState().snap
    const hs = heights()
    const next = settle(current, sheet.current!.offsetHeight, d.vy, hs)
    if (next === current) setSheetHeight(hs[current])
    else setSnap(next)
  }

  // Touches outside the grip: a native, non-passive listener, so a drag can stop the list from scrolling.
  useEffect(() => {
    const el = sheet.current!
    const desktop = window.matchMedia(DESKTOP_MQ)
    let start: { x: number; y: number; scroller: HTMLElement | null; target: Element } | null = null
    let mode: 'undecided' | 'drag' | 'scroll' = 'scroll'

    const onStart = (e: TouchEvent) => {
      const target = e.target as Element
      if (e.touches.length !== 1 || desktop.matches || target.closest(`.${styles.grip}`)) {
        mode = 'scroll'
        return
      }
      const t = e.touches[0]!
      start = { x: t.clientX, y: t.clientY, scroller: target.closest<HTMLElement>(`.${styles.body}`), target }
      mode = 'undecided'
    }
    const onMove = (e: TouchEvent) => {
      if (mode === 'scroll' || !start) return
      const t = e.touches[0]!
      if (mode === 'undecided') {
        const dx = t.clientX - start.x
        const dy = start.y - t.clientY // up positive
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return
        const vertical = Math.abs(dy) > Math.abs(dx)
        const s = start.scroller
        const listTakesIt = s && (dy > 0 ? useStore.getState().snap === 'full' : s.scrollTop > 0)
        if (!vertical || listTakesIt) {
          mode = 'scroll'
          return
        }
        mode = 'drag'
        // The finger is moving the sheet, not pressing what it landed on, which moves along under it: end that
        // press the way react-aria ends its own (a card would otherwise stay pressed for the whole drag).
        start.target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))
        // Start from where the finger is now, so the sheet does not jump by the slop.
        drag.current = { y: t.clientY, h: el.offsetHeight, moved: true, vy: 0, t: e.timeStamp, ly: t.clientY }
        startDrag()
      }
      if (e.cancelable) e.preventDefault()
      moveDrag(t.clientY, e.timeStamp)
    }
    const onEnd = () => {
      if (mode === 'drag') endDrag()
      mode = 'scroll'
      start = null
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
    // Handlers read the snap from the store, so they never go stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [])

  useLayoutEffect(() => {
    const apply = () => setSheetHeight(heights()[useStore.getState().snap])
    apply()
    document.body.classList.toggle('sheet-full', snap === 'full')
    const search = document.getElementById('search')
    const bar = document.getElementById('trip-bar')
    const ro = new ResizeObserver(() => {
      if (search) document.documentElement.style.setProperty('--search-h', `${search.offsetHeight}px`)
      apply()
    })
    if (search) ro.observe(search)
    if (bar) ro.observe(bar)
    window.addEventListener('resize', apply)
    // The browser's bottom bar showing or hiding changes only the visual viewport (sheetLayout.ts, hiddenBottom).
    window.visualViewport?.addEventListener('resize', apply)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', apply)
      window.visualViewport?.removeEventListener('resize', apply)
    }
    // `bottom` isn't read: it puts #trip-bar on the screen, which is then observed.
    // eslint-disable-next-line react/exhaustive-effect-dependencies
  }, [snap, bottom])

  const cycle = () => setSnap(snap === 'full' ? 'min' : snap === 'min' ? 'half' : 'full')

  return (
    <section
      className={bottom ? `${styles.sheet} ${styles.withBottom}` : styles.sheet}
      id="sheet"
      ref={sheet}
      aria-labelledby="sheet-title"
    >
      <div
        className={styles.grip}
        role="button"
        tabIndex={0}
        aria-label={m.resizeSheet}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            cycle()
          }
        }}
        onPointerDown={(e) => {
          drag.current = {
            y: e.clientY,
            h: sheet.current!.offsetHeight,
            moved: false,
            vy: 0,
            t: e.timeStamp,
            ly: e.clientY,
          }
          e.currentTarget.setPointerCapture(e.pointerId)
          startDrag()
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          if (Math.abs(d.y - e.clientY) > 4) d.moved = true
          moveDrag(e.clientY, e.timeStamp)
        }}
        onPointerUp={(e) => {
          const moved = drag.current?.moved
          e.currentTarget.releasePointerCapture(e.pointerId)
          if (moved) return endDrag()
          drag.current = null
          sheet.current!.classList.remove(styles.dragging!)
          document.body.classList.remove('sheet-dragging')
          cycle()
        }}
        onPointerCancel={endDrag}
      >
        <span />
      </div>
      {/* The screen gives way first when the sheet is low: the bar under it always shows in full. */}
      <div className={styles.content}>
        {/* "Still loading…" sits under the screen's title (CSS order), over the part that is loading. */}
        <SlowLoading />
        {children}
      </div>
      {bottom}
    </section>
  )
}

/** `brand`: the title is the app's name, which the side panel shows above the search fields instead (desktop). */
export const SheetHead = ({ children, brand }: { children: ReactNode; brand?: boolean }) => (
  <div className={brand ? `${styles.head} ${styles.headBrand}` : styles.head}>{children}</div>
)

export function SheetBody({ children, ref }: { children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return (
    <div className={styles.body} ref={ref} data-sheet-body="">
      {children}
    </div>
  )
}

export const SheetFoot = ({ children }: { children: ReactNode }) => <div className={styles.foot}>{children}</div>

/** Title row shared by every view: Back, a lead, then the title and subtitle. */
export function HeadRow({
  title,
  titleInfo,
  subtitle,
  lead,
  back,
  actions,
}: {
  title: ReactNode
  /** An info button (`<InfoDialog>`) on the title's own line, so it costs no height of its own. */
  titleInfo?: ReactNode
  subtitle?: ReactNode
  lead?: ReactNode
  /** A `<BackLink>`: it always comes first in the row, ahead of `lead`. */
  back?: ReactNode
  /**
   * Small actions (`buttons.pill`) at the start of the row, right after Back: they take no line of their own, and
   * sit where the thumb of the hand holding the phone reaches (#33).
   */
  actions?: ReactNode
}) {
  const heading = (
    <h2 className={styles.title} id="sheet-title" tabIndex={-1} ref={titleRef}>
      {title}
    </h2>
  )
  return (
    <div className={styles.headRow}>
      <div className={styles.headLine}>
        {/* Back and the row's controls keep their spot when a long title wraps: the thumb finds them by heart. */}
        {back || lead || actions ? (
          <div className={styles.headTools}>
            {back}
            {lead}
            {actions ? <div className={styles.headActions}>{actions}</div> : null}
          </div>
        ) : null}
        <div className={styles.headText}>
          {titleInfo ? (
            <div className={styles.titleLine}>
              {heading}
              {titleInfo}
            </div>
          ) : (
            heading
          )}
          {/* A div, not a p: subtitles may hold an info button with its dialog. */}
          {subtitle ? <div className={styles.subtitle}>{subtitle}</div> : null}
        </div>
      </div>
    </div>
  )
}
