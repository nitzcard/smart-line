import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useI18n } from '../../i18n/useI18n'
import { cx } from '../../lib/cx'
import { minsUntil, ms } from '../../lib/format'
import { queries } from '../../lib/queries'
import { withBuses } from '../../lib/timetable'
import type { BusDue } from '../../lib/vehicles'
import { Button } from '../../ui/Button'
import buttons from '../../ui/Buttons.module.css'
import { DialogTrigger, Modal } from '../../ui/Dialog'
import status from '../../ui/Status.module.css'
import textStyles from '../../styles/text.module.css'
import styles from './Timetable.module.css'

/**
 * One line's departures from one stop, as a second line of the stop's row: "show all" first (where the thumb is), then
 * "also at" and the next few, as many as fit on that one line, live ones with the live dot. The row's own ride
 * (`rideTime`) is left out of those, so no time shows twice: on the open row it leads them instead (`rideReal`), the row
 * saying only how many minutes away it is. The whole day (full times) opens in a dialog, gone ones
 * dimmed and the next one standing out.
 */
export function Timetable({
  line,
  stop,
  stopName,
  rideTime,
  rideVehicle,
  rideReal,
  buses,
  lead,
}: {
  line: { line_ref: number; operator_ref: number }
  stop: number
  stopName: string
  /** The departure the stop's row shows, left out of the next few. */
  rideTime?: string
  /**
   * Show the row's ride first, before "also at": its live time (null: planned only). Left out: the row shows its time.
   */
  rideReal?: string | null
  /** The bus the stop list follows: the departure it took is the row's, left out too. */
  rideVehicle?: string
  /** The line's buses on the map on their way here, with when each comes (lib/vehicles busesDue): the only live times. */
  buses?: BusDue[]
  /** An action at the strip's start, before "show all" (the get-off bell). */
  lead?: ReactNode
}) {
  const { m, time } = useI18n()
  const { data, error, rows, now } = useStopTimes(line, stop, buses)
  const nextAt = rows.find((r) => ms(r.at) >= now - 30_000)?.at
  // Only the next few show at the stop (#31), without the one the row already shows; the whole day opens in a dialog.
  const upcoming = nextAt ? rows.slice(rows.findIndex((r) => r.at === nextAt)) : []
  const own = rows.find((r) => r.vehicle && r.vehicle === rideVehicle)?.sched ?? rideTime
  const next = upcoming.filter((r) => !sameMinute(r.sched, own)).slice(0, NEXT_N)

  // The row's own ride, first: always there, whatever the timetable does.
  const ride =
    rideTime && rideReal !== undefined ? (
      <span className={cx(textStyles.num, styles.ride, rideReal && styles.real)} data-ride="">
        {time(rideReal ?? rideTime)}
        {rideReal ? (
          <>
            <span className="sr-only">, {m.liveWord}</span>
            {time(rideReal) !== time(rideTime) ? <s className={styles.was}>{time(rideTime)}</s> : null}
          </>
        ) : null}
      </span>
    ) : null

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
    <div className={styles.strip} role="group" aria-label={m.timetableLabel(stopName)}>
      {lead}
      {error && !data ? (
        <>
          {ride}
          <p className={styles.note}>{m.timetableFailed}</p>
        </>
      ) : !data ? (
        <>
          {ride}
          <div role="status" className={styles.loading}>
            <span className="sr-only">{m.loading}</span>
            <div className={status.loadingLine} aria-hidden="true" />
          </div>
        </>
      ) : !data.times.length ? (
        <>
          {ride}
          <p className={styles.note}>{m.timetableEmpty}</p>
        </>
      ) : (
        <>
          <DialogTrigger>
            <Button className={buttons.text}>{m.timetableAll}</Button>
            <Modal title={m.timetableLabel(stopName)}>
              <FullDay>{list(rows)}</FullDay>
            </Modal>
          </DialogTrigger>
          {ride}
          {next.length ? (
            // One line: a time that doesn't fit wraps onto the hidden second line, so none is ever cut in half.
            // "Also at" says these are the line's other departures, not this ride's.
            <>
              <span className={styles.label}>{m.timetableAlso}</span>
              <ul className={styles.inline}>
                {next.map(({ sched, real, at }) => (
                  <li
                    key={sched}
                    className={cx(textStyles.num, at === nextAt && styles.first, real && styles.real)}
                    data-next={at === nextAt ? '' : undefined}
                  >
                    {real ? <span className={status.liveDot} aria-hidden="true" /> : null}
                    {time(at)}
                    {real ? (
                      <>
                        <span className="sr-only">, {m.liveWord}</span>
                        {time(real) !== time(sched) ? <s className={styles.was}>{time(sched)}</s> : null}
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className={styles.note}>{upcoming.length ? m.timetableNoOther : m.timetableDone}</p>
          )}
        </>
      )}
    </div>
  )
}

/**
 * A line's departures from a stop, each with the live time of the map's bus that is its ride (lib/timetable
 * withBuses). A departure with one counts as gone or next by that time, not the scheduled one.
 */
function useStopTimes(line: { line_ref: number; operator_ref: number }, stop: number, buses?: BusDue[]) {
  const { data, error, dataUpdatedAt } = useQuery(
    queries.timetable({ lineRef: line.line_ref, operatorRef: line.operator_ref, stop }),
  )
  const rows = useMemo(() => {
    const live = withBuses(data?.times ?? [], buses ?? [])
    return (data?.times ?? []).map((sched) => {
      const l = live.get(sched)
      return { sched, real: l?.eta ?? null, at: l?.eta ?? sched, vehicle: l?.vehicle_ref }
    })
  }, [data, buses])
  // "Now" is the moment of the last refresh (every 30s): render stays pure and the table moves on with the data.
  return { data, error, rows, now: dataUpdatedAt }
}

/**
 * A stop's time on the stop list: the followed bus's time there, green, once it is at this stop or before it (the
 * live dot where it is, the planned time struck out); the planned time otherwise. The open row says how many minutes
 * away that is instead, while it is still ahead: its clock time leads the departures under it (Timetable `rideReal`).
 */
export function StopTime({
  sched,
  real,
  here,
  strike,
  away,
}: {
  sched: string
  real?: string
  /** The bus is at this stop. */
  here?: boolean
  /** Show the planned time struck out beside a different live one. */
  strike?: boolean
  /** Say how many minutes away it is instead of the clock time (the open row, its time shown under it). */
  away?: boolean
}) {
  const { m, time } = useI18n()
  const shown = away ? m.boardSoon.inMin(minsUntil(real ?? sched)) : time(real ?? sched)
  if (!real) return <>{shown}</>
  return (
    <span className={styles.real}>
      {here ? <span className={status.liveDot} aria-hidden="true" /> : null}
      {shown}
      <span className="sr-only">, {m.liveWord}</span>
      {strike && !away && time(real) !== time(sched) ? <s className={styles.was}>{time(sched)}</s> : null}
    </span>
  )
}

/** Two ISO instants in the same minute: the row's departure and a timetable one are the same ride. */
const sameMinute = (a: string, b: string | undefined) =>
  b !== undefined && Math.floor(ms(a) / 60_000) === Math.floor(ms(b) / 60_000)

/** How many departures show at the stop before "all times". */
const NEXT_N = 4

type Row = { sched: string; real: string | null; at: string; vehicle?: string }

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
