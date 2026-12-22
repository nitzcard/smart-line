import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { AWAY_MAX_MIN, MIN, minsUntil, ms } from '../lib/format'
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
 * When a line next comes to a stop, at the end of its row: minutes until the next live arrival (green, with its
 * clock time), or else until the next timetable ones. An hour or more away, the clock time instead (AWAY_MAX_MIN).
 * A train running late says by how much, in place of "live" (only trains' source names the ride: LiveEta.sched).
 * `checking`: live hasn't answered yet, so the timetable minutes fill green like an hourglass, bottom to top, again and again
 * (status.liveFill, the app's one live-loading cue) until it does (or fails).
 */
export function Eta({ line, checking }: { line: Pick<StopLine, 'live' | 'scheduled'>; checking?: boolean }) {
  const { m, time } = useI18n()
  const live = line.live.find((v) => v.eta && minsUntil(v.eta) >= -1)
  if (live?.eta) {
    const mins = Math.max(0, minsUntil(live.eta))
    const late = live.sched ? Math.round((ms(live.eta) - ms(live.sched)) / MIN) : 0
    return (
      <span className={cx(styles.eta, styles.live)}>
        <span>
          {mins === 0 ? (
            <span className={cx(textStyles.num, styles.minutes)}>{m.now}</span>
          ) : mins >= AWAY_MAX_MIN ? (
            <span className={cx(textStyles.num, styles.minutes)}>{time(live.eta)}</span>
          ) : (
            <>
              <span className={cx(textStyles.num, styles.minutes)}>{mins}</span>
              <span className={styles.unit}>{m.minutes}</span>
            </>
          )}
        </span>
        <span className={styles.at}>
          <span className={status.liveDot} />
          {late > 0 ? (
            <>
              {time(live.eta)} · <span className={styles.late}>{m.train.late(late)}</span>
            </>
          ) : (
            m.liveAt(time(live.eta))
          )}
        </span>
      </span>
    )
  }
  const sched = line.scheduled.filter((s) => minsUntil(s.time) >= -1).slice(0, 3)
  if (!sched[0]) return <NoEta />
  const mins = Math.max(0, minsUntil(sched[0].time))
  return (
    <span className={cx(styles.eta, !checking && styles.sched)}>
      <span>
        {checking ? <span className="sr-only">{m.liveChecking}</span> : null}
        {mins >= AWAY_MAX_MIN ? (
          <span
            className={cx(textStyles.num, styles.minutes, checking && status.liveFill)}
            data-fill={checking ? time(sched[0].time) : undefined}
          >
            {time(sched[0].time)}
          </span>
        ) : (
          <>
            <span
              className={cx(textStyles.num, styles.minutes, checking && status.liveFill)}
              data-fill={checking ? mins : undefined}
            >
              {mins}
            </span>
            <span className={styles.unit}>{m.minutes}</span>
          </>
        )}
      </span>
      <span className={styles.at}>{m.scheduledAt(sched.map((s) => time(s.time)).join(', '))}</span>
    </span>
  )
}
