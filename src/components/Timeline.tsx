import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { trafficLegs } from '../lib/itinerary'
import { lineName } from '../lib/labels'
import { lineColor } from '../lib/lineColor'
import textStyles from '../styles/text.module.css'
import type { Insights, Itinerary } from '../types'
import { Chip } from './Chip'
import { WalkIcon } from '../ui/Icons'
import styles from './Timeline.module.css'

/**
 * The trip on a time line: each part as long as the minutes it takes. Above, the walk's minutes or the ride's
 * line badge and real minutes (measured, never the timetable's; none until measured); below, a thin bar (dotted grey for walks, the line's colour for rides). A ride that is
 * slow right now has its minutes in the traffic colour; the bar keeps the line's colour.
 */
const LABEL_GAP = 10 // .labels column gap, px

export function Timeline({ it, ins }: { it: Itinerary; ins: Insights | null | undefined }) {
  const { m } = useI18n()
  const parts = trafficLegs(it, ins)
  const spoken = parts
    .map((p) =>
      p.kind === 'walk'
        ? m.timeline.walk(p.span)
        : m.timeline.ride(lineName(m, p.route!.mode ?? 'bus', p.route!.short_name), p.min),
    )
    .join(m.legArrow)
  // Bars are strictly as wide as their minutes; labels sit in their own row (each as wide as its text plus a
  // share of the spare room by minutes), so a short walk's label never stretches its bar.
  const attrs = (p: (typeof parts)[number]) =>
    p.kind === 'walk'
      ? { className: styles.walkPart }
      : {
          className: styles.ridePart,
          'data-level': p.level,
        }
  // When the labels don't fit on one line, drop walk labels, shortest walk first (the dotted bar still shows the
  // walk, and the aria-label keeps every part). Only if that's not enough does the row wrap. Dropped labels stay
  // in the DOM out of the flow, so every label can be measured whenever the row or a label changes size.
  const walksByLength = parts
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.kind === 'walk')
    .toSorted((a, b) => a.p.span - b.p.span)
    .map(({ i }) => i)
  const [hiddenN, setHiddenN] = useState(0)
  const hidden = new Set(walksByLength.slice(0, hiddenN))
  const labelsRef = useRef<HTMLSpanElement>(null)
  const order = walksByLength.join()
  useLayoutEffect(() => {
    const el = labelsRef.current
    if (!el) return
    const byLength = order ? order.split(',').map(Number) : []
    const fit = () => {
      const widths = ([...el.children] as HTMLElement[]).map((k) => k.getBoundingClientRect().width + 3)
      const room = el.clientWidth
      const need = (n: number) => {
        const shown = widths.filter((_, i) => !byLength.slice(0, n).includes(i))
        return shown.reduce((a, b) => a + b, 0) + LABEL_GAP * (shown.length - 1)
      }
      let n = 0
      while (n < byLength.length && need(n) > room) n++
      setHiddenN(n)
    }
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    for (const k of el.children) ro.observe(k)
    return () => ro.disconnect()
  }, [order, labelsRef])
  return (
    <span className={styles.timeline} role="img" aria-label={spoken}>
      <span className={styles.labels} ref={labelsRef}>
        {parts.map((p, i) => (
          <span key={i} {...attrs(p)} data-gone={hidden.has(i) || undefined} style={{ flexGrow: p.span }}>
            {p.kind === 'walk' ? <WalkIcon /> : <Chip route={p.route!} small />}
            {p.min != null && (
              <span className={cx(textStyles.num, styles.partMin)}>
                {p.min}
                <small>{m.minutes}</small>
              </span>
            )}
          </span>
        ))}
      </span>
      <span className={styles.bars}>
        {parts.map((p, i) => (
          <span
            key={i}
            {...attrs(p)}
            style={{ flexGrow: p.span, ...(p.route && { '--c': lineColor(p.route) }) } as CSSProperties}
          />
        ))}
      </span>
    </span>
  )
}
