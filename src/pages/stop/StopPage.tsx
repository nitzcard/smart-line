import { useQuery } from '@tanstack/react-query'
import { Link } from '../../components/Link'
import { useEffect } from 'react'
import { AlertNote } from '../../components/AlertNote'
import { Chip } from '../../components/Chip'
import { Eta, NoEta } from '../../components/Eta'
import { FavoriteButton } from '../../components/FavoriteButton'
import { BackLink } from '../../components/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { useName } from '../../lib/names'
import { alertsForLine, alertsForStop } from '../../lib/alerts'
import { lineSearch } from '../../lib/nav'
import { errorText } from '../../lib/engine'
import { queries } from '../../lib/queries'
import { mergeStopLines } from '../../../shared/stopLines'
import { NO_OVERLAY, useStore } from '../../store'
import type { Route } from '../../types'
import { headsignStop } from '../../../shared/headsign'
import rows from '../../ui/Rows.module.css'
import status from '../../ui/Status.module.css'
import { SkeletonRows } from '../../ui/SkeletonRows'
import { cx } from '../../lib/cx'
import { AlertIcon } from '../../ui/Icons'
import { Button } from '../../ui/Button'
import buttons from '../../ui/Buttons.module.css'
import styles from './StopPage.module.css'

export function StopPage({ code }: { code: number }) {
  const { m } = useI18n()
  const name = useName()
  // Two sources at different speeds: the timetable (our files, at once) and live arrivals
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
  // Lines that stop here today but have no ride in the next two hours: listed under the running ones (its own
  // query: the running lines never wait for it).
  const dayLines = useQuery(queries.stopDayLines(code))
  const running = new Set(merged?.lines.map((l) => l.line_ref))
  const inactive = data ? (dayLines.data ?? []).filter((l) => !running.has(l.line_ref)) : []

  // Announced changes: the stop cancelled or added, and each line's own (a mark on its row).
  const alerts = useQuery(queries.alerts())
  const stopAlerts = alerts.data ? alertsForStop(alerts.data, code, alerts.dataUpdatedAt) : []
  const changed = (lineRef: number) =>
    alerts.data ? alertsForLine(alerts.data, lineRef, alerts.dataUpdatedAt).length > 0 : false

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
          // The stop as the trip's destination (with a start chosen, the trip plans at once).
          actions={
            stop ? (
              <Button
                className={buttons.pill}
                onPress={() => useStore.getState().setPoint('to', { lat: stop.lat, lon: stop.lon, label: stop.name })}
              >
                {m.goHere}
              </Button>
            ) : undefined
          }
          title={stop ? name(stop.name) : m.loading}
          // Whether the times are live goes on the subtitle's line (each row also says it), once live has answered.
          subtitle={
            <>
              {stop?.city ? m.stopMeta(name(stop.city), code) : m.stopCode(code)}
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
                <Link className={cx(rows.row, rows.split)} data-press-whole to="/line" search={lineSearch(l, code)}>
                  <Chip route={l} />
                  <span className={rows.main}>
                    <span className={rows.title}>{m.toward(name(l.to_city || l.headsign))}</span>
                    <span className={rows.meta}>
                      {l.to_city ? name(headsignStop(l)) : name(l.agency) || m.modes[l.mode]}
                      {changed(l.line_ref) ? (
                        <span className={styles.changed}>
                          <AlertIcon />
                          {m.alerts.changed}
                        </span>
                      ) : null}
                    </span>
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

/** Lines that call here today but not in the next two hours: still openable (path, stops, timetable) and starrable. */
function InactiveLines({ lines, code }: { lines: Route[]; code: number }) {
  const { m } = useI18n()
  const name = useName()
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
              <span className={rows.main}>
                <span className={rows.title}>{m.toward(name(l.to_city || l.headsign))}</span>
                <span className={rows.meta}>
                  {l.to_city ? name(headsignStop(l)) : name(l.agency) || m.modes[l.mode]}
                </span>
              </span>
              <NoEta />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
