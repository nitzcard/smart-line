import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useI18n } from '../../i18n/useI18n'
import { cx } from '../../lib/cx'
import { ms } from '../../lib/format'
import { queries } from '../../lib/queries'
import { matchStopLive, withBuses } from '../../lib/timetable'
import type { BusDue } from '../../lib/vehicles'
import { Button } from '../../ui/Button'
import buttons from '../../ui/Buttons.module.css'
import { DialogTrigger, Modal } from '../../ui/Dialog'
import status from '../../ui/Status.module.css'
import textStyles from '../../styles/text.module.css'
import styles from './Timetable.module.css'

/**
 * One line's departures from one stop, as a second line of the stop's row: "show all" first (where the thumb is), then
 * "also at" and the next few, as many as fit on that one line, live ones with the live dot. The ride the row already
 * shows (`rideTime`) is left out, so no time shows twice. The whole day (full times) opens in a dialog, gone ones
 * dimmed and the next one standing out.
 */
export function Timetable({
  line,
  stop,
  stopName,
  rideTime,
  rideVehicle,
  buses,
  lead,
}: {
  line: { line_ref: number; operator_ref: number }
  stop: number
  stopName: string
  /** The departure the stop's row shows (the ride on screen), left out of the next few. */
  rideTime?: string
  /** The ride's bus, when the map knows it: its live estimate is the ride's, whatever its delay (#48). */
  rideVehicle?: string
  /** The line's buses on the map on their way here, with when each comes (lib/vehicles busesDue). */
  buses?: BusDue[]
  /** An action at the strip's start, before "show all" (the get-off bell). */
  lead?: ReactNode
}) {
  const { m, time } = useI18n()
  const { data, error, rows, now } = useStopTimes(line, stop, rideTime, rideVehicle, buses)
  const nextAt = rows.find((r) => ms(r.at) >= now - 30_000)?.at
  // Only the next few show at the stop (#31), without the one the row already shows; the whole day opens in a dialog.
  const upcoming = nextAt ? rows.slice(rows.findIndex((r) => r.at === nextAt)) : []
  const next = upcoming.filter((r) => !sameMinute(r.sched, rideTime)).slice(0, NEXT_N)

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
        <p className={styles.note}>{m.timetableFailed}</p>
      ) : !data ? (
        <div role="status" className={styles.loading}>
          <span className="sr-only">{m.loading}</span>
          <div className={status.loadingLine} aria-hidden="true" />
        </div>
      ) : !data.times.length ? (
        <p className={styles.note}>{m.timetableEmpty}</p>
      ) : (
        <>
          <DialogTrigger>
            <Button className={buttons.text}>{m.timetableAll}</Button>
            <Modal title={m.timetableLabel(stopName)}>
              <FullDay>{list(rows)}</FullDay>
            </Modal>
          </DialogTrigger>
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
 * A line's departures from a stop, each with its live estimate when the stop's live arrivals have one. Shared by
 * the timetable strip and the ride's own time on the stop's row (the same two queries: nothing asked twice).
 */
function useStopTimes(
  line: { line_ref: number; operator_ref: number },
  stop: number,
  rideTime?: string,
  rideVehicle?: string,
  buses?: BusDue[],
) {
  const { data, error, dataUpdatedAt } = useQuery(
    queries.timetable({ lineRef: line.line_ref, operatorRef: line.operator_ref, stop }),
  )
  // Live estimates come from the stop's live arrivals, a separate (fast) source: the times don't wait for them,
  // and they're put on the times when they come.
  const { data: stopLive } = useQuery(queries.stopLive(stop))
  // A departure with a live estimate shows the real time; it counts as gone or next by that time, not the scheduled one.
  // The ride on screen takes its own bus's estimate when the bus is known.
  const { rows, rideEta } = useMemo(() => {
    const lineLive = (stopLive?.lines ?? []).filter((l) => l.line_ref === line.line_ref).flatMap((l) => l.live)
    const ride = rideTime ? { sched: rideTime, vehicle: rideVehicle } : undefined
    const matched = matchStopLive(data?.times ?? [], lineLive, ride)
    const live = withBuses(data?.times ?? [], matched.live, buses ?? [], lineLive, rideVehicle)
    return {
      rideEta: matched.rideEta,
      rows: (data?.times ?? []).map((sched) => ({
        sched,
        real: live.get(sched) ?? null,
        at: live.get(sched) ?? sched,
      })),
    }
  }, [data, stopLive, line.line_ref, rideTime, rideVehicle, buses])
  // "Now" is the moment of the last refresh (every 30s): render stays pure and the table moves on with the data.
  return { data, error, rows, rideEta, now: dataUpdatedAt }
}

/**
 * The ride's own time at the open stop (its row's time): live, green with the live dot, once the stop's live
 * arrivals have the ride; the timetable's otherwise. The strip under it leaves this ride out, so without this a bus
 * standing at the stop never showed live anywhere (#43).
 */
export function RideTime({
  line,
  stop,
  sched,
  vehicle,
  estimate,
}: {
  line: { line_ref: number; operator_ref: number }
  stop: number
  sched: string
  /** The ride's bus, when the map knows it (#48). */
  vehicle?: string
  /** The ride's time here from where its bus is on the map, for when the stop's arrivals don't list it (#53, #55). */
  estimate?: string
}) {
  const { m, time } = useI18n()
  const { rows, rideEta } = useStopTimes(line, stop, sched, vehicle)
  // Its own bus's estimate here; else, with that bus on the map, where it is says more than a time-nearest arrival.
  const real =
    rideEta ?? (vehicle ? estimate : undefined) ?? rows.find((r) => sameMinute(r.sched, sched))?.real ?? estimate
  if (!real) return <>{time(sched)}</>
  return (
    <span className={styles.real}>
      <span className={status.liveDot} aria-hidden="true" />
      {time(real)}
      <span className="sr-only">, {m.liveWord}</span>
      {time(real) !== time(sched) ? <s className={styles.was}>{time(sched)}</s> : null}
    </span>
  )
}

/** Two ISO instants in the same minute: the row's departure and a timetable one are the same ride. */
const sameMinute = (a: string, b: string | undefined) =>
  b !== undefined && Math.floor(ms(a) / 60_000) === Math.floor(ms(b) / 60_000)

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
