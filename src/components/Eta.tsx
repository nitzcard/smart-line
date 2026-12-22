import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { AWAY_MAX_MIN, MIN, minsUntil, ms } from '../lib/format'
import { nextArrivals } from '../../shared/stopLines'
import textStyles from '../styles/text.module.css'
import type { StopLine } from '../types'
import status from '../ui/Status.module.css'
import styles from './Eta.module.css'

/** No time to show: the row's trailing column keeps its place. */
export function NoEta() {
  return (
    <span className={styles.eta}>
      <span>—</span>
    </span>
  )
}

/**
 * When a line next comes to a stop, at the end of its row: big, the minutes until its next vehicle, and small under
 * them the minutes until the two after it within the hour (else the next one's clock time). Each is green when live and grey when it's the timetable's. An hour or
 * more away, the clock time instead (AWAY_MAX_MIN). A train running late says by how much in place of the next ones
 * (only trains' source names the ride: LiveEta.sched).
 * `checking`: live hasn't answered yet, so the timetable minutes fill green like an hourglass, bottom to top, again and again
 * (status.liveFill, the app's one live-loading cue) until it does (or fails).
 */
export function Eta({ line, checking }: { line: Pick<StopLine, 'live' | 'scheduled'>; checking?: boolean }) {
  const { m, time } = useI18n()
  const [first, ...rest] = nextArrivals(line)
  if (!first) return <NoEta />
  const away = (iso: string) => {
    const mins = Math.max(0, minsUntil(iso))
    return mins >= AWAY_MAX_MIN ? time(iso) : mins
  }
  const shown = away(first.time) || m.now
  const filling = checking && !first.live
  const late = first.live && first.sched ? Math.round((ms(first.time) - ms(first.sched)) / MIN) : 0
  // Minutes and clock times don't mix in one short list: a clock time shows only when nothing comes within the hour.
  const soon = rest.filter((a) => minsUntil(a.time) < AWAY_MAX_MIN)
  const next = soon.length ? soon.slice(0, 2) : rest.slice(0, 1)
  return (
    <span className={cx(styles.eta, first.live ? styles.live : !checking && styles.sched)}>
      <span>
        <span
          className={cx(textStyles.num, styles.minutes, shown === m.now && styles.now, filling && status.liveFill)}
          data-fill={filling ? shown : undefined}
        >
          {shown}
        </span>
        {typeof shown === 'number' ? (
          <span className={styles.unit}>{m.minutes}</span>
        ) : null}
        {/* The colour says it to the eye; this says it to a screen reader. */}
        <span className="sr-only"> {first.live ? m.live : m.scheduled}</span>
        {filling ? <span className="sr-only"> {m.liveChecking}</span> : null}
      </span>
      {late > 0 ? (
        <span className={cx(styles.next, styles.late)}>{m.train.late(late)}</span>
      ) : next.length ? (
        <span className={styles.next}>
          {m.nextArrivals}{' '}
          {next.map((a, i) => (
            <span key={a.time}>
              {i ? ', ' : null}
              <span className={cx(a.live && styles.nextLive)}>{away(a.time)}</span>
            </span>
          ))}
        </span>
      ) : null}
    </span>
  )
}
