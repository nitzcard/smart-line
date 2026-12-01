import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'
import { Chip } from '../../components/Chip'
import { BackLink } from '../../ui/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { minsUntil } from '../../lib/format'
import { lineSearch } from '../../lib/nav'
import { queries } from '../../lib/queries'
import { NO_OVERLAY, useStore } from '../../store'
import type { StopLine } from '../../types'
import rows from '../../ui/Rows.module.css'
import status from '../../ui/Status.module.css'
import { cx } from '../../lib/cx'
import textStyles from '../../styles/text.module.css'
import styles from './StopPage.module.css'

export function StopPage({ code }: { code: number }) {
  const { m } = useI18n()
  const { data: full, error } = useQuery(queries.stop(code))
  // Live arrivals come back in about a second, the timetable from Stride can take half a minute: show the live
  // lines until the full list replaces them (an empty live list keeps the loading lines, it proves nothing).
  const { data: live } = useQuery({ ...queries.stopLive(code), enabled: !full })
  const data = full ?? (live?.lines.length ? live : undefined)
  const stop = data?.stop ?? live?.stop

  useEffect(() => useStore.getState().setOverlay(NO_OVERLAY), [])
  // Opened from a link rather than the map: highlight the stop once we know where it is.
  useEffect(() => {
    if (stop && useStore.getState().selectedStopId !== stop.id) useStore.getState().focusStop(stop)
  }, [stop])

  return (
    <>
      <SheetHead>
        <HeadRow
          back={<BackLink to="/" />}
          title={stop?.name ?? m.loading}
          subtitle={stop?.city ? m.stopMeta(stop.city, code) : m.stopCode(code)}
        />
      </SheetHead>
      <SheetBody>
        {error && !data ? (
          <div className={status.empty}>
            <b>{m.linesFailed}</b>
            {error.message}
          </div>
        ) : !data ? (
          <div role="status">
            <span className="sr-only">{m.loading}</span>
            <div className={status.loadingLine} aria-hidden="true" />
            <div className={status.loadingLine} aria-hidden="true" style={{ width: '70%' }} />
          </div>
        ) : !data.lines.length ? (
          <div className={status.empty}>
            <b>{m.noRidesSoon}</b>
            {m.noRidesSoonHint}
          </div>
        ) : (
          <>
            <p className={status.statusLine}>
              {data.live_available ? <span className={status.liveDot} /> : null}
              {data.live_available ? m.liveEtas : m.scheduleOnly}
            </p>
            <ul className={rows.list}>
              {data.lines.map((l) => (
                <li key={`${l.gtfs_route_id ?? 'live'}-${l.line_ref}`}>
                  <Link className={rows.row} to="/line" search={lineSearch(l, code)}>
                    <Chip route={l} />
                    <span className={rows.main}>
                      <span className={rows.title}>{m.toward(l.headsign)}</span>
                      <span className={rows.meta}>{l.agency || m.modes[l.mode]}</span>
                    </span>
                    <Eta line={l} />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </SheetBody>
    </>
  )
}

function Eta({ line }: { line: StopLine }) {
  const { m, time } = useI18n()
  const live = line.live.find((v) => v.eta && minsUntil(v.eta) >= -1)
  if (live?.eta) {
    const mins = Math.max(0, minsUntil(live.eta))
    return (
      <span className={cx(styles.eta, styles.live)}>
        {mins === 0 ? (
          <span className={cx(textStyles.num, styles.minutes)}>{m.now}</span>
        ) : (
          <>
            <span className={cx(textStyles.num, styles.minutes)}>{mins}</span>
            <span className={styles.unit}>{m.minutes}</span>
          </>
        )}
        <span className={styles.at}>
          <span className={status.liveDot} />
          {m.liveAt(time(live.eta))}
        </span>
      </span>
    )
  }
  const sched = line.scheduled.filter((s) => minsUntil(s.time) >= -1).slice(0, 3)
  if (!sched[0]) return <span className={styles.eta}>—</span>
  return (
    <span className={styles.eta}>
      <span className={cx(textStyles.num, styles.minutes)}>{Math.max(0, minsUntil(sched[0].time))}</span>
      <span className={styles.unit}>{m.minutes}</span>
      <span className={styles.at}>{m.scheduledAt(sched.map((s) => time(s.time)).join(', '))}</span>
    </span>
  )
}
