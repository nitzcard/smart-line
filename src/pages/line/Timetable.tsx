import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useI18n } from '../../i18n/useI18n'
import { cx } from '../../lib/cx'
import { ms } from '../../lib/format'
import { queries } from '../../lib/queries'
import { matchLive } from '../../lib/timetable'
import { Button } from '../../ui/Button'
import buttons from '../../ui/Buttons.module.css'
import { DialogTrigger, Modal } from '../../ui/Dialog'
import status from '../../ui/Status.module.css'
import textStyles from '../../styles/text.module.css'
import styles from './Timetable.module.css'

/**
 * One line's departures from one stop: the next few, and the whole day (full times) in a dialog. There, departures
 * already gone are dimmed and the next one stands out.
 */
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
  // "Now" is the moment of the last refresh (every 30s): render stays pure and the table moves on with the data.
  const now = dataUpdatedAt

  // A departure with a live estimate shows the real time; it counts as gone or next by that time, not the scheduled one.
  const rows = useMemo(() => {
    const live = matchLive(data?.times ?? [], liveTimes)
    return (data?.times ?? []).map((sched) => ({ sched, real: live.get(sched) ?? null, at: live.get(sched) ?? sched }))
  }, [data, liveTimes])
  const nextAt = rows.find((r) => ms(r.at) >= now - 30_000)?.at
  // Only the next few show at the stop (#31); the whole day opens in a dialog.
  const next = nextAt ? rows.slice(rows.findIndex((r) => r.at === nextAt)).slice(0, NEXT_N) : []

  const list = (shown: Row[]) => (
    <ul className={styles.times}>
      {shown.map(({ sched, real, at }) => (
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
  )

  return (
    <div className={styles.table} role="group" aria-label={m.timetableLabel(stopName)}>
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
        <div className={styles.nextRow}>
          {next.length ? list(next) : <p className={status.note}>{m.timetableDone}</p>}
          <DialogTrigger>
            <Button className={buttons.pill}>{m.timetableAll}</Button>
            <Modal title={m.timetableLabel(stopName)}>
              <FullDay>{list(rows)}</FullDay>
            </Modal>
          </DialogTrigger>
        </div>
      )}
    </div>
  )
}

/** How many departures show at the stop before "all times". */
const NEXT_N = 4

type Row = { sched: string; real: string | null; at: string }

/** The day's whole list, in the dialog: opens with the next departure in view. */
function FullDay({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current?.querySelector('[data-next]')?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <div className={styles.full} ref={root}>
      {children}
    </div>
  )
}
