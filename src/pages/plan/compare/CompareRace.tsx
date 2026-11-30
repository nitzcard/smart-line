import { Timeline } from '../../../components/Timeline'
import { useI18n } from '../../../i18n/useI18n'
import type { CSSProperties } from 'react'
import { cx } from '../../../lib/cx'
import { CMP_COLORS } from '../../../lib/lineColor'
import { MIN, ms } from '../../../lib/format'
import { measuredTrip } from '../../../lib/itinerary'
import { itinLabel } from '../../../lib/labels'
import type { Insights, Itinerary } from '../../../types'
import styles from './CompareRace.module.css'

/**
 * Both routes, each drawn like its card in the search results (walk and line parts as long as their minutes),
 * with the arrival time at the end; the recommended one's on the yellow plate. Below the arrival, how late it
 * can get on a busy day. A bar at the start in each route's map colour ties the lane to its path.
 */
export function CompareRace({
  A,
  B,
  ia,
  ib,
  best,
}: {
  A: Itinerary
  B: Itinerary
  ia: Insights | null | undefined
  ib: Insights | null | undefined
  best?: 'a' | 'b'
}) {
  const { m, time } = useI18n()
  const lane = (it: Itinerary, ins: Insights | null | undefined, isBest: boolean, color: string) => {
    // Same order as the server's score: live, else what past days usually measured, else the timetable.
    const arrive = ms(measuredTrip(it, ins).arrive)
    const busyAt = ins?.summary.badDayMin != null ? ms(it.leave) + ins.summary.badDayMin * MIN : null
    const hhmm = (t: number) => time(new Date(t).toISOString())
    const busy = busyAt != null && busyAt - arrive >= MIN ? hhmm(busyAt) : null
    return (
      <li key={it.id} className={cx(styles.lane, isBest && styles.best)} style={{ '--cmp': color } as CSSProperties}>
        <span className="sr-only">{m.raceLane(itinLabel(m, it), hhmm(arrive), busy)}</span>
        <Timeline it={it} ins={ins} />
        <span className={styles.end} aria-hidden="true">
          <span className={styles.arrive}>{hhmm(arrive)}</span>
          {busy ? <span className={styles.busy}>{m.raceBusyAt(busy)}</span> : null}
        </span>
      </li>
    )
  }
  return (
    <ul className={styles.race}>
      {lane(A, ia, best === 'a', CMP_COLORS[0])}
      {lane(B, ib, best === 'b', CMP_COLORS[1])}
    </ul>
  )
}
