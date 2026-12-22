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
 * them the minutes until the two after it, always in minutes. Each is green when live and grey when it's the
 * timetable's. A next vehicle an hour or more away shows its clock time instead (AWAY_MAX_MIN). A train running late says by how much in place of the next ones
 * (only trains' source names the ride: LiveEta.sched).
 * `checking`: live hasn't answered yet, so the minutes flicker green
 * (status.liveFlicker, the app's one live-loading cue) until it does, or is given up on
 * (lib/queries liveAsking). A live time flickers too while it waits for the other stops' (useAskingTogether).
 */
export function Eta({ line, checking }: { line: Pick<StopLine, 'live' | 'scheduled'>; checking?: boolean }) {
  const { m, time } = useI18n()
  const [first, ...rest] = nextArrivals(line)
  if (!first) return <NoEta />
  const away = (iso: string) => Math.max(0, minsUntil(iso))
  const mins = away(first.time)
  const shown = mins >= AWAY_MAX_MIN ? time(first.time) : mins || m.now
  const late = first.live && first.sched ? Math.round((ms(first.time) - ms(first.sched)) / MIN) : 0
  const next = rest.slice(0, 2)
  return (
    <span className={cx(styles.eta, first.live ? styles.live : !checking && styles.sched)}>
      <span>
        <span
          className={cx(textStyles.num, styles.minutes, shown === m.now && styles.now, checking && status.liveFlicker)}
        >
          {shown}
        </span>
        {typeof shown === 'number' ? <span className={styles.unit}>{m.minutes}</span> : null}
        {/* The colour says it to the eye; this says it to a screen reader. */}
        <span className="sr-only"> {first.live ? m.live : m.scheduled}</span>
        {checking ? <span className="sr-only"> {m.liveChecking}</span> : null}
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
          {/* The unit is on the row once: here only when the big time isn't in minutes. */}
          {typeof shown === 'number' ? null : ` ${m.minutes}`}
        </span>
      ) : null}
    </span>
  )
}
