import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import { useI18n } from '../i18n/useI18n'
import { titleRef } from '../lib/screenFocus'
import { sheetHeights as heights, setSheetHeight } from '../lib/sheetLayout'
import { useStore, type Snap } from '../store'
import styles from './Sheet.module.css'

// The results panel. On phones it is a bottom sheet with three snap heights; from 900px it is a
// side panel at the inline start: the right edge in Hebrew, the left edge in English.
// `body.sheet-full` (set here) lets the map buttons hide behind a full sheet.

export function Sheet({ children }: { children: ReactNode }) {
  const { m } = useI18n()
  const snap = useStore((s) => s.snap)
  const setSnap = useStore((s) => s.setSnap)
  const sheet = useRef<HTMLElement>(null)
  const drag = useRef<{ y: number; h: number; moved: boolean } | null>(null)

  useLayoutEffect(() => {
    const apply = () => setSheetHeight(heights()[useStore.getState().snap])
    apply()
    document.body.classList.toggle('sheet-full', snap === 'full')
    const search = document.getElementById('search')
    const ro = new ResizeObserver(() => {
      if (search) document.documentElement.style.setProperty('--search-h', `${search.offsetHeight}px`)
      apply()
    })
    if (search) ro.observe(search)
    window.addEventListener('resize', apply)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', apply)
    }
  }, [snap])

  const cycle = () => setSnap(snap === 'full' ? 'min' : snap === 'min' ? 'half' : 'full')

  return (
    <section className={styles.sheet} id="sheet" ref={sheet} aria-labelledby="sheet-title">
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
          drag.current = { y: e.clientY, h: sheet.current!.offsetHeight, moved: false }
          e.currentTarget.setPointerCapture(e.pointerId)
          sheet.current!.classList.add(styles.dragging!)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const dy = d.y - e.clientY
          if (Math.abs(dy) > 4) d.moved = true
          const hs = heights()
          // Transient height during the drag goes straight to CSS, not through React state.
          setSheetHeight(Math.max(hs.min, Math.min(hs.full, d.h + dy)))
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = null
          e.currentTarget.releasePointerCapture(e.pointerId)
          sheet.current!.classList.remove(styles.dragging!)
          if (!d?.moved) return cycle()
          const h = sheet.current!.offsetHeight
          const hs = heights()
          const nearest = (Object.keys(hs) as Snap[]).reduce((a, b) =>
            Math.abs(hs[a] - h) <= Math.abs(hs[b] - h) ? a : b,
          )
          if (nearest === snap) setSheetHeight(hs[snap])
          else setSnap(nearest)
        }}
      >
        <span />
      </div>
      {children}
    </section>
  )
}

/** `brand`: the title is the app's name, which the side panel shows above the search fields instead (desktop). */
export const SheetHead = ({ children, brand }: { children: ReactNode; brand?: boolean }) => (
  <div className={brand ? `${styles.head} ${styles.headBrand}` : styles.head}>{children}</div>
)

export function SheetBody({ children, ref }: { children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return (
    <div className={styles.body} ref={ref}>
      {children}
    </div>
  )
}

export const SheetFoot = ({ children }: { children: ReactNode }) => <div className={styles.foot}>{children}</div>

/** Title row shared by every view: title + subtitle on one side, actions on the other. */
export function HeadRow({
  title,
  subtitle,
  lead,
  back,
  actions,
}: {
  title: ReactNode
  subtitle?: ReactNode
  lead?: ReactNode
  /** A `<BackLink>`: it always comes first in the row, ahead of `lead`. */
  back?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className={styles.headRow}>
      <div className={styles.headLine}>
        {back}
        {lead}
        <div className={styles.headText}>
          <h2 className={styles.title} id="sheet-title" tabIndex={-1} ref={titleRef}>
            {title}
          </h2>
          {/* A div, not a p: subtitles may hold an info button with its dialog. */}
          {subtitle ? <div className={styles.subtitle}>{subtitle}</div> : null}
        </div>
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </div>
  )
}
