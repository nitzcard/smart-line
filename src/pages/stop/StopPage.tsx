import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'
import { Chip } from '../../components/Chip'
import { FavoriteButton } from '../../components/FavoriteButton'
import { BackLink } from '../../ui/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { minsUntil } from '../../lib/format'
import { lineSearch } from '../../lib/nav'
import { EngineError } from '../../lib/engine'
import { queries } from '../../lib/queries'
import { mergeStopLines } from '../../../shared/stopLines'
import { NO_OVERLAY, useStore } from '../../store'
import type { Route, StopLine } from '../../types'
import rows from '../../ui/Rows.module.css'
import status from '../../ui/Status.module.css'
import { cx } from '../../lib/cx'
import textStyles from '../../styles/text.module.css'
import styles from './StopPage.module.css'

export function StopPage({ code }: { code: number }) {
  const { m } = useI18n()
  // Two sources at very different speeds: the timetable (Stride, up to half a minute) and live arrivals
  // (curlbus, about a second). Each shows as soon as it comes, merged with the other once it's there too.
  const schedule = useQuery(queries.stop(code))
  const live = useQuery(queries.stopLive(code))
  const merged = mergeStopLines(schedule.data, live.data, schedule.dataUpdatedAt || live.dataUpdatedAt)
  const settled = !schedule.isPending && !live.isPending
  // An empty list proves nothing until both have answered (keep the loading lines till then), and nothing when the
  // timetable failed (say why, not "no rides soon").
  const data = merged && (merged.lines.length || (settled && !schedule.error)) ? merged : undefined
  const error = schedule.error
  const stop = merged?.stop
  // Lines that stop here today but have no ride in the next two hours: listed under the running ones (Stride, its
  // own query: the running lines never wait for it).
  const dayLines = useQuery(queries.stopDayLines(code))
  const running = new Set(merged?.lines.map((l) => l.line_ref))
  const inactive = data ? (dayLines.data ?? []).filter((l) => !running.has(l.line_ref)) : []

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
          // Whether the times are live goes on the subtitle's line (each row also says it), once live has answered.
          subtitle={
            <>
              {stop?.city ? m.stopMeta(stop.city, code) : m.stopCode(code)}
              {data?.lines.length && !live.isPending ? (
                data.live_available ? (
                  <span className={styles.liveNote}>
                    <span className={status.liveDot} />
                    {m.live}
                  </span>
                ) : (
                  <span className={styles.liveNote}>{m.noLive}</span>
                )
              ) : null}
            </>
          }
        />
      </SheetHead>
      <SheetBody>
        {error && !data && settled ? (
          <div className={status.empty}>
            <b>{m.linesFailed}</b>
            {error instanceof EngineError ? m.errorCause[error.code] : error.message}
          </div>
        ) : !data ? (
          <div role="status">
            <span className="sr-only">{m.loading}</span>
            <SkeletonRows />
          </div>
        ) : !data.lines.length ? (
          <div className={status.empty}>
            <b>{m.noRidesSoon}</b>
            {m.noRidesSoonHint}
          </div>
        ) : (
          <ul className={rows.list}>
            {data.lines.map((l) => (
              <li key={`${l.gtfs_route_id ?? 'live'}-${l.line_ref}`} className={rows.actions}>
                <FavoriteButton line={lineSearch(l)} />
                <Link className={rows.row} data-ripple-on="li" to="/line" search={lineSearch(l, code)}>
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
        )}
        {inactive.length ? <InactiveLines lines={inactive} code={code} /> : null}
      </SheetBody>
    </>
  )
}

/** Placeholder line rows while the lines load: the real rows' height and columns, so nothing jumps when they come. */
function SkeletonRows() {
  return (
    <ul className={status.skelList} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className={status.skelItem}>
          <span className={status.skel} style={{ width: 20, height: 20, borderRadius: '50%' }} />
          <span className={status.skel} style={{ width: 40, height: 28 }} />
          <span className={status.skelText}>
            <span className={status.skel} style={{ width: '60%', height: 14 }} />
            <span className={status.skel} style={{ width: '30%', height: 10 }} />
          </span>
          <span className={status.skel} style={{ width: 34, height: 22 }} />
        </li>
      ))}
    </ul>
  )
}

/** Lines that call here today but not in the next two hours: still openable (path, stops, timetable) and starrable. */
function InactiveLines({ lines, code }: { lines: Route[]; code: number }) {
  const { m } = useI18n()
  return (
    <section aria-labelledby="inactive-lines">
      <h3 id="inactive-lines" className={styles.sectionTitle}>
        {m.inactiveLines}
      </h3>
      <ul className={rows.list}>
        {lines.map((l) => (
          <li key={`${l.gtfs_route_id ?? 'r'}-${l.line_ref}`} className={cx(rows.actions, styles.inactive)}>
            <FavoriteButton line={lineSearch(l)} />
            <Link className={rows.row} data-ripple-on="li" to="/line" search={lineSearch(l, code)}>
              <Chip route={l} />
              <span className={rows.main}>
                <span className={rows.title}>{m.toward(l.headsign)}</span>
                <span className={rows.meta}>{l.agency || m.modes[l.mode]}</span>
              </span>
              <span className={styles.eta}>—</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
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
