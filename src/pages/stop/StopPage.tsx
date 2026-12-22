import { useQuery } from '@tanstack/react-query'
import { Link } from '../../components/Link'
import { useEffect, useLayoutEffect } from 'react'
import { AlertNote } from '../../components/AlertNote'
import { Chip } from '../../components/Chip'
import { Eta, NoEta } from '../../components/Eta'
import { FavoriteButton } from '../../components/FavoriteButton'
import { BackLink } from '../../components/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { useName } from '../../lib/names'
import { LineDestination } from '../../components/LineDestination'
import { alertText, alertsForLine, alertsForStop } from '../../lib/alerts'
import { lineSearch } from '../../lib/nav'
import { resettleSheet } from '../../lib/sheetLayout'
import { errorText } from '../../lib/engine'
import { liveAsking, queries } from '../../lib/queries'
import { joinVariants, mergeStopLines, oncePerLine, sameSign } from '../../../shared/stopLines'
import { NO_OVERLAY, useStore } from '../../store'
import type { Route, ServiceAlert } from '../../types'
import rows from '../../ui/Rows.module.css'
import status from '../../ui/Status.module.css'
import { SkeletonRows } from '../../ui/SkeletonRows'
import { cx } from '../../lib/cx'
import { AlertIcon } from '../../ui/Icons'
import styles from './StopPage.module.css'

export function StopPage({ code }: { code: number }) {
  const { m } = useI18n()
  const name = useName()
  // Two sources at different speeds: the timetable (our files, at once) and live arrivals
  // (curlbus, about a second). Each shows as soon as it comes, merged with the other once it's there too.
  const schedule = useQuery(queries.stop(code))
  const live = useQuery(queries.stopLive(code))
  const asking = liveAsking(live)
  const merged = mergeStopLines(schedule.data, live.data, schedule.dataUpdatedAt || live.dataUpdatedAt)
  const settled = !schedule.isPending && !asking
  // An empty list proves nothing until both have answered (keep the loading lines till then), and nothing when the
  // timetable failed (say why, not "no rides soon").
  const data = merged && (merged.lines.length || (settled && !schedule.error)) ? merged : undefined
  const error = schedule.error
  const stop = merged?.stop
  // Lines that stop here today but have no ride in the next two hours: listed under the running ones (its own
  // query: the running lines never wait for it).
  const dayLines = useQuery(queries.stopDayLines(code))
  // A line's route variants are one row, and a line with one of them running isn't "not running" (#73).
  const running = joinVariants(data?.lines ?? [])
  const inactive = data
    ? oncePerLine(dayLines.data ?? []).filter(
        (l) => !data.lines.some((r) => r.line_ref === l.line_ref || sameSign(r, l)),
      )
    : []

  // Announced changes: the stop cancelled or added, and each line's own (a mark on its row).
  const alerts = useQuery(queries.alerts())
  const stopAlerts = alerts.data ? alertsForStop(alerts.data, code, alerts.dataUpdatedAt) : []
  // A changed line's row says why (the alert's title), cut to one line; the line page shows it whole.
  const changed = (lineRef: number) =>
    alerts.data ? alertsForLine(alerts.data, lineRef, alerts.dataUpdatedAt)[0] : undefined

  const idle = !!data && !data.lines.length
  // The sheet's height is measured from what it shows, so again when that changes, and when the next screen takes over.
  const peekAt = idle ? `${inactive.length}:${stopAlerts.length}` : null
  useLayoutEffect(() => {
    if (peekAt == null) return
    resettleSheet()
    return () => void requestAnimationFrame(resettleSheet)
  }, [peekAt])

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
          title={stop ? name(stop.name) : m.loading}
          // Live times say so on their own rows; the subtitle's line only says when there are none, once live has answered.
          subtitle={
            <>
              {stop?.city ? m.stopMeta(name(stop.city), code) : m.stopCode(code)}
              {idle ? <span className={styles.liveNote}>{m.noRidesSoon}</span> : null}
              {data?.lines.length && asking ? <span className={styles.liveNote}>{m.liveChecking}</span> : null}
              {data?.lines.length && !asking && !data.live_available ? (
                <span className={styles.liveNote}>{live.isError || !live.data ? m.liveFailed : m.noLive}</span>
              ) : null}
              {data?.lines.length && data.estimated ? (
                <span className={styles.liveNote}>{m.liveEstimatedWhy}</span>
              ) : null}
            </>
          }
        />
      </SheetHead>
      <SheetBody>
        <AlertNote alerts={stopAlerts} />
        {error && !data && settled ? (
          <div className={status.empty}>
            <b>{m.linesFailed}</b>
            {errorText(error, m.errorCause)}
          </div>
        ) : !data ? (
          <div role="status">
            <span className="sr-only">{m.loading}</span>
            <SkeletonRows />
          </div>
        ) : data.lines.length ? (
          <ul className={rows.list}>
            {running.map((l) => (
              <li key={`${l.gtfs_route_id ?? 'live'}-${l.line_ref}`} className={rows.actions}>
                <FavoriteButton line={lineSearch(l)} />
                <Link className={rows.row} data-press-whole to="/line" search={lineSearch(l, code)}>
                  <Chip route={l} />
                  <LineDestination line={l}>
                    <Changed alert={changed(l.line_ref)} />
                  </LineDestination>
                  <Eta line={l} checking={asking} />
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {/* No rides soon: the sheet is only as high as what it has to show (lib/sheetLayout.ts), and the map gets the rest. */}
        <div className={styles.rest} data-sheet-peek={idle ? '' : undefined}>
          {inactive.length ? <InactiveLines lines={inactive} code={code} /> : null}
        </div>
      </SheetBody>
    </>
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
            <Link className={rows.row} data-press-whole to="/line" search={lineSearch(l, code)}>
              <Chip route={l} />
              <LineDestination line={l} />
              <NoEta />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A changed line's mark on its row: why (the alert's title), on the one line, cut short when long. */
function Changed({ alert }: { alert: ServiceAlert | undefined }) {
  const { m, lang } = useI18n()
  if (!alert) return null
  return (
    <span className={styles.changed}>
      <AlertIcon />
      <span dir="auto">{alertText(alert.header, lang) || m.alerts.changed}</span>
    </span>
  )
}
