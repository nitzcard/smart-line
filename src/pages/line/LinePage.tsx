import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Chip } from '../../components/Chip'
import { BackLink } from '../../ui/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { signDirection } from '../../lib/bearing'
import { lineKey, useHistory } from '../../lib/history'
import { routeFromSearch, type LineSearch } from '../../lib/nav'
import { queries } from '../../lib/queries'
import { useRouteTraffic } from '../../lib/routeTraffic'
import { mapApi } from '../../map/mapApi'
import { NO_OVERLAY, useStore } from '../../store'
import type { LineResponse, LngLat } from '../../types'
import status from '../../ui/Status.module.css'
import { cx } from '../../lib/cx'
import { lineColorValue } from '../../lib/lineColor'
import styles from './LinePage.module.css'
import { Timetable } from './Timetable'

/** A line's path, its live vehicles and its stop list, refreshed every 15s. */
export function LinePage({ search }: { search: LineSearch }) {
  const { m, time } = useI18n()
  const line = routeFromSearch(search)
  const stopCode = search.stop
  const { data, error } = useQuery(
    queries.line({
      line_ref: search.ref,
      operator_ref: search.op,
      mode: search.mode,
      ride: search.ride,
      route: search.route,
    }),
  )
  // The stop whose timetable is open (its sequence number: a loop line can pass the same stop twice).
  const [focusSeq, setFocusSeq] = useState<number | null>(null)
  const drawn = useRef(false)
  const fitted = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)
  const color = lineColorValue(line)
  // `data.shape` keeps its identity across the 15s refreshes, so this only changes with the path.
  const shape = data?.shape?.coords
  const paths = useMemo(() => (shape && shape.length > 1 ? [shape] : null), [shape])
  useRouteTraffic(`line:${search.op}:${search.ref}:${search.ride ?? search.route ?? ''}`, paths)

  // Push each refresh to the map: vehicles every time, the path and stops once (then fit the camera).
  const draw = useEffectEvent((d: LineResponse) => {
    const { setOverlay } = useStore.getState()
    setOverlay({ vehicles: [{ route: line, vehicles: d.vehicles }] })
    if (drawn.current) return
    const coords: LngLat[] = d.shape?.coords ?? d.stops.map((s) => [s.lon, s.lat])
    // No path yet (it can come with a later refresh): show where the vehicles are, once, and try again next time.
    if (coords.length < 2) {
      if (d.vehicles.length && !fitted.current)
        mapApi.fit(
          d.vehicles.map((v): LngLat => [v.lon, v.lat]),
          15.5,
        )
      fitted.current ||= d.vehicles.length > 0
      return
    }
    drawn.current = true
    setOverlay({
      route: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: coords },
            properties: { kind: 'ride', color },
          },
        ],
      },
      routeStops: {
        type: 'FeatureCollection',
        features: d.stops.map((s) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
          properties: { color, major: s.code === stopCode, ...signDirection(coords, [s.lon, s.lat]) },
        })),
      },
    })
    mapApi.fit([...coords, ...d.vehicles.map((v): LngLat => [v.lon, v.lat])], 15.5)
  })
  // `data` keeps its identity until a refresh actually brings something new (TanStack structural sharing).
  useEffect(() => {
    if (data) draw(data)
  }, [data])

  // Each opening of a line counts toward the line search's frequent lines. Keyed by the line alone,
  // so moving between its stops doesn't count again.
  const recordLine = useEffectEvent((_line: string) => useHistory.getState().recordLine(search))
  const key = lineKey(search)
  useEffect(() => recordLine(key), [key])

  // The path and vehicles belong to this view only.
  useEffect(() => () => useStore.getState().setOverlay(NO_OVERLAY), [])

  // When "your" stop first appears in the list, bring it to the middle of the panel.
  // A stable callback ref runs once on mount, not on every 15s refresh.
  const centerHere = useCallback((el: HTMLLIElement | null) => {
    const sc = scroller.current
    if (el && sc) sc.scrollTop = el.offsetTop - sc.clientHeight / 2
  }, [])

  const n = data?.vehicles.length ?? 0
  const avg = n ? Math.round(data!.vehicles.reduce((a, v) => a + v.velocity, 0) / n) : 0

  return (
    <>
      <SheetHead>
        <HeadRow
          lead={<Chip route={line} />}
          title={m.toward(line.headsign)}
          subtitle={line.agency || m.modes[line.mode]}
          back={stopCode ? <BackLink to="/stop/$code" params={{ code: stopCode }} /> : <BackLink to="/" />}
        />
        <p className={status.statusLine}>
          {!data ? (
            (error?.message ?? m.locatingVehicles)
          ) : n ? (
            <>
              <span className={status.liveDot} />
              {m.vehiclesActive(n, avg, line.mode)}
            </>
          ) : (
            m.noVehicles
          )}
        </p>
      </SheetHead>
      <SheetBody ref={scroller}>
        {data && !data.stops.length ? <p className={status.note}>{m.noStopList}</p> : null}
        <ul className={styles.timeline} style={{ '--line-color': color } as CSSProperties}>
          {data?.stops.map((s) => {
            const busNear = data.vehicles.some(
              (v) => Math.hypot((v.lat - s.lat) * 111_000, (v.lon - s.lon) * 94_000) < 250,
            )
            const cls = cx(s.code === stopCode && styles.here, busNear && styles.vehicleNear)
            return (
              <li key={`${s.seq}`} className={cls || undefined} ref={s.code === stopCode ? centerHere : undefined}>
                <button
                  className={styles.stop}
                  type="button"
                  aria-expanded={s.seq === focusSeq}
                  onClick={() => {
                    mapApi.ease([s.lon, s.lat], 16.5)
                    setFocusSeq(s.seq === focusSeq ? null : s.seq)
                  }}
                >
                  <span className={styles.node} />
                  <span className={styles.name}>
                    {s.name}
                    {s.code === stopCode ? <span className="sr-only">, {m.yourStop}</span> : null}
                    {busNear ? <span className="sr-only">, {m.vehicleNear}</span> : null}
                  </span>
                  <span className={styles.time}>{time(s.departure)}</span>
                </button>
                {s.seq === focusSeq ? (
                  <Timetable line={{ line_ref: search.ref, operator_ref: search.op }} stop={s.code} stopName={s.name} />
                ) : null}
              </li>
            )
          })}
        </ul>
      </SheetBody>
    </>
  )
}
