import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { useI18n } from '../../i18n/useI18n'
import { cx } from '../../lib/cx'
import { ms } from '../../lib/format'
import { queries } from '../../lib/queries'
import { matchLive } from '../../lib/timetable'
import status from '../../ui/Status.module.css'
import textStyles from '../../styles/text.module.css'
import styles from './Timetable.module.css'

/** One line's departures from one stop over the day, as full times. Departures already gone are dimmed, the next one stands out. */
export function Timetable({
  line,
  stop,
  stopName,
}: {
  line: { line_ref: number; operator_ref: number }
  stop: number
  stopName: string
}) {
  const { m, time } = useI18n()
  const { data, error, dataUpdatedAt } = useQuery(
    queries.timetable({ lineRef: line.line_ref, operatorRef: line.operator_ref, stop }),
  )
  // Live estimates come from the stop's live arrivals, a separate (fast) source: the times don't wait for them,
  // and they're put on the times when they come.
  const { data: stopLive } = useQuery(queries.stopLive(stop))
  const liveTimes = useMemo(
    () =>
      (stopLive?.lines ?? [])
        .filter((l) => l.line_ref === line.line_ref)
        .flatMap((l) => l.live.flatMap((v) => (v.eta ? [v.eta] : [])))
        .toSorted(),
    [stopLive, line.line_ref],
  )
  const root = useRef<HTMLDivElement>(null)
  // "Now" is the moment of the last refresh (every 30s): render stays pure and the table moves on with the data.
  const now = dataUpdatedAt

  // A departure with a live estimate shows the real time; it counts as gone or next by that time, not the scheduled one.
  const rows = useMemo(() => {
    const live = matchLive(data?.times ?? [], liveTimes)
    return (data?.times ?? []).map((sched) => ({ sched, real: live.get(sched) ?? null, at: live.get(sched) ?? sched }))
  }, [data, liveTimes])
  const nextAt = rows.find((r) => ms(r.at) >= now - 30_000)?.at

  // Opening the table brings the next departure into view; the 30s refreshes leave the scroll alone.
  const opened = useRef(false)
  useEffect(() => {
    if (!data || opened.current) return
    opened.current = true
    root.current?.querySelector('[data-next]')?.scrollIntoView({ block: 'nearest' })
  }, [data])

  return (
    <div className={styles.table} ref={root} role="group" aria-label={m.timetableLabel(stopName)}>
      {error && !data ? (
        <p className={status.note}>{m.timetableFailed}</p>
      ) : !data ? (
        <div role="status">
          <span className="sr-only">{m.loading}</span>
          <div className={status.loadingLine} aria-hidden="true" />
        </div>
      ) : !data.times.length ? (
        <p className={status.note}>{m.timetableEmpty}</p>
      ) : (
        <>
          <ul className={styles.times}>
            {rows.map(({ sched, real, at }) => (
              <li
                key={sched}
                className={cx(
                  textStyles.num,
                  styles.time,
                  ms(at) < now - 30_000 && styles.past,
                  at === nextAt && styles.next,
                  real && styles.real,
                )}
                data-next={at === nextAt ? '' : undefined}
              >
                {time(at)}
                {real ? (
                  <>
                    <span className="sr-only">, {m.liveWord}</span>
                    {time(real) !== time(sched) ? <span className={styles.sched}>{time(sched)}</span> : null}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
