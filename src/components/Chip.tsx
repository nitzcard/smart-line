import type { CSSProperties, ReactNode } from 'react'
import { useI18n } from '../i18n/useI18n'
import type { Itinerary, Route } from '../types'
import { cx } from '../lib/cx'
import { lineColor } from '../lib/lineColor'
import styles from './Chip.module.css'
import { ArrowIcon, CableIcon, TrainIcon, TramIcon, WalkIcon } from '../ui/Icons'

/** Coloured line badge: the operator's colour for buses, the real systems' colours otherwise. Line numbers always read left-to-right. */
export function Chip({
  route,
  small,
}: {
  route: Pick<Route, 'mode' | 'short_name'> & { operator_ref?: number }
  small?: boolean
}) {
  const { m } = useI18n()
  const mode = route.mode ?? 'bus'
  let content: ReactNode = m.lineShort(route.short_name)
  if (mode === 'train')
    content = (
      <>
        <TrainIcon />
        <small>{m.modes.train}</small>
      </>
    )
  else if (mode === 'lrt')
    content = (
      <>
        <TramIcon />
        <span className="sr-only">{m.modes.lrt} </span>
        {route.short_name}
      </>
    )
  else if (mode === 'cable')
    content = (
      <>
        <CableIcon />
        <span className="sr-only">{m.modes.cable}</span>
      </>
    )
  return (
    <span
      className={cx(styles.chip, small && styles.small)}
      style={{ '--mode-color': lineColor(route) } as CSSProperties}
      title={m.modeTitles[mode]}
    >
      {content}
    </span>
  )
}

/** Walk → line → line, in reading order. */
export function Chain({ it, withWalk = true, centered }: { it: Itinerary; withWalk?: boolean; centered?: boolean }) {
  const { m } = useI18n()
  const parts: ReactNode[] = []
  if (withWalk && (it.walkMeters[0] ?? 0) > 40)
    parts.push(
      <span className={styles.walk} key="walk">
        <WalkIcon />
        <span className="sr-only">{m.rows.walk}</span>
        {m.minutesN(Math.max(1, Math.round((it.walks[0] ?? 0) / 60)))}
      </span>,
    )
  it.legs.forEach((l, i) => {
    if (parts.length) parts.push(<ArrowIcon key={`a${i}`} size={14} />)
    parts.push(<Chip route={l.route} key={`l${i}`} />)
  })
  return (
    <span className={styles.chain} style={centered ? { justifyContent: 'center' } : undefined}>
      {parts}
    </span>
  )
}
