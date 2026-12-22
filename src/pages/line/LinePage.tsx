import { isWeekendLine } from '../../../shared/weekendLines'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertNote } from '../../components/AlertNote'
import { Chip } from '../../components/Chip'
import { FavoriteButton } from '../../components/FavoriteButton'
import { GetOffButton } from '../../components/GetOffButton'
import { BackLink } from '../../components/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { useDestination, useName } from '../../lib/names'
import { lastStopCity } from '../../../shared/headsign'
import { alertsForLine } from '../../lib/alerts'
import { signDirection } from '../../lib/bearing'
import { lineKey, useHistory } from '../../lib/history'
import { routeFromSearch, type LineSearch } from '../../lib/nav'
import { errorText } from '../../lib/engine'
import { queries } from '../../lib/queries'
import { AWAY_MAX_MIN, minsUntil, ms } from '../../lib/format'
import { useRouteTraffic } from '../../lib/routeTraffic'
import { mapApi } from '../../map/mapApi'
import { resettleSheet } from '../../lib/sheetLayout'
import { openedAfresh } from '../../lib/back'
import { NO_OVERLAY, useStore } from '../../store'
import type { LineResponse, LineSketch, LngLat, Vehicle } from '../../types'
import status from '../../ui/Status.module.css'
import { cx } from '../../lib/cx'
import { lineColorValue } from '../../lib/lineColor'
import { busesDue, followBus, mergeVehicles, plannedStops, withStopEtas, type PlannedStop } from '../../lib/vehicles'
import { withBuses } from '../../lib/timetable'
import styles from './LinePage.module.css'
import { StopTime, Timetable } from './Timetable'
import { Button } from '../../ui/Button'
import { BellRingIcon, SwapIcon } from '../../ui/Icons'
import { useGetOff } from '../../lib/getOff'
import { useBoardSoon } from '../../lib/boardSoon'

/**
 * A line's path and stop list, and its live vehicles (refreshed every 15s): each shown as soon as it comes. The
 * stops and path from our files show at once; the ride's own (with times, from Stride) replace them when they come.
 */
export function LinePage({ search }: { search: LineSearch }) {
  const { m } = useI18n()
  const name = useName()
  const destination = useDestination()
  const line = routeFromSearch(search)
  const stopCode = search.stop
  const { data, error } = useQuery(
    queries.line({
      lineRef: search.ref,
      operatorRef: search.op,
      mode: search.mode,
      ride: search.ride,
      route: search.route,
      stop: search.stop,
      dir: search.dir,
    }),
  )
  const { data: local } = useQuery(
    queries.lineLocal({ lineRef: search.ref, operatorRef: search.op, stop: search.stop, dir: search.dir }),
  )
  const { data: directions } = useQuery(queries.lineDirections({ lineRef: search.ref, operatorRef: search.op }))
  const navigate = useNavigate()
  // The ride's stops once Stride has them; until then the line's stops from our files.
  const shown: LineResponse | LineSketch | undefined = data?.stops.length ? data : local?.stops.length ? local : data
  const strideVehicles = useQuery(queries.vehicles(search.ref, search.op))
  // Announced changes to this line (a detour, cancelled stops): one line above its stops.
  const alerts = useQuery(queries.alerts())
  const lineAlerts = alerts.data ? alertsForLine(alerts.data, search.ref, alerts.dataUpdatedAt) : []
  const cancelled = new Set(lineAlerts.flatMap((a) => a.removedStops))
  // The stop whose timetable is open (its sequence number: a loop line can pass the same stop twice). Until a stop is
  // tapped (undefined), it is "your" stop, the one the line was opened from: its first pass, in whichever stop list is
  // shown (our files' and the ride's can number it differently).
  const [tappedSeq, setTappedSeq] = useState<number | null | undefined>(undefined)
  // What the map has: nothing, the line from our files, or the ride from Stride (then it stays).
  const drawn = useRef<false | 'local' | 'ride'>(false)
  const fitted = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)
  const color = lineColorValue(line)
  // `shape` keeps its identity across the 15s refreshes, so this only changes with the path.
  const shape = shown?.shape?.coords
  // Opened from a search (no stop): the stop nearest where you were when it opened stands for "your" stop (#53).
  const me = useStore((s) => s.me)
  const [origin, setOrigin] = useState(me)
  if (!origin && me) setOrigin(me)
  const homeCode = stopCode ?? (origin && shown ? nearestStop(shown.stops, origin) : undefined)
  // The line's buses on their way to your stop: curlbus is asked for that one station only (Emerald, Dec 16).
  const liveVehicles = useQuery(queries.vehiclesLive(search.ref, homeCode))
  const vehicles = useMemo(
    () =>
      mergeVehicles(
        strideVehicles.data,
        liveVehicles.data,
        { stride: strideVehicles.isError, live: liveVehicles.isError },
        line.mode,
      ),
    [strideVehicles.data, liveVehicles.data, strideVehicles.isError, liveVehicles.isError, line.mode],
  )
  const focusSeq = tappedSeq === undefined ? (shown?.stops.find((s) => s.code === homeCode)?.seq ?? null) : tappedSeq
  // The one bus the stop list follows, always one the map shows (#66): tapped on the map, else the one you are on or
  // beside, else the next to reach your stop. Its times are the shown ride's, moved to its start, plus its delay.
  const [tappedBus, setTappedBus] = useState<string | null>(null)
  const follow = useMemo(
    () =>
      vehicles && data?.stops.length ? followBus(vehicles, data.stops, { tapped: tappedBus, me, seq: focusSeq }) : null,
    [vehicles, data, tappedBus, me, focusSeq],
  )
  const followed = follow?.bus.vehicle_ref
  // Opened from a stop: the map comes first, the sheet only as tall as the title and that stop with its times (#62),
  // until another stop is tapped.
  const peek = stopCode != null && tappedSeq === undefined
  // The bells set on this line's stops stay marked on their rows when the row is closed (#54).
  const getOffCode = useGetOff((s) => s.target?.code)
  const boardCode = useBoardSoon((s) => (s.target?.lineRef === search.ref ? s.target.code : undefined))
  // The line's buses on their way to the open stop, each with when it comes there: the stop's live arrivals drop a bus
  // standing at it (#59).
  // The open stop's own live arrivals (curlbus): the same answer the stop list shows, shared with it (one call per
  // stop), so the two screens give the same minutes. They win over the times worked out from the map's buses.
  const openCode = focusSeq != null ? shown?.stops.find((s) => s.seq === focusSeq)?.code : undefined
  const openLive = useQuery({ ...queries.stopLive(openCode ?? 0), enabled: openCode != null })
  const stopEtas = useMemo(
    () => openLive.data?.lines.find((l) => l.line_ref === search.ref)?.live ?? [],
    [openLive.data, search.ref],
  )
  const due = useMemo(
    () =>
      withStopEtas(
        vehicles && data?.stops.length && focusSeq != null ? busesDue(vehicles, data.stops, focusSeq) : undefined,
        stopEtas,
      ),
    [vehicles, data, focusSeq, stopEtas],
  )
  // A train: its platform at each stop, and how late it runs (Israel Railways).
  const train = useQuery(queries.train(line.mode, data?.stops)).data
  const platforms = new Map(train?.map((t) => [t.code, t.platform]))
  const lateAt = new Map(train?.map((t) => [t.code, t.late]))
  const nextStop = data?.stops.find((s) => minsUntil(s.departure) + (lateAt.get(s.code) ?? 0) >= 0)
  const late = nextStop ? lateAt.get(nextStop.code) : undefined
  const paths = useMemo(() => (shape && shape.length > 1 ? [shape] : null), [shape])
  useRouteTraffic(`line:${search.op}:${search.ref}:${search.ride ?? search.route ?? ''}`, paths)

  // The ride's stop times (Stride's), as minutes from its start: a tapped bus is compared with them where it is.
  const plan = useMemo(() => (data?.stops.length ? plannedStops(data.stops) : undefined), [data])
  // The vehicles go to the map on every refresh. Until the path is drawn, the camera goes to them, once.
  const drawVehicles = useEffectEvent((list: Vehicle[], times: PlannedStop[] | undefined, following?: string) => {
    useStore.getState().setOverlay({ vehicles: [{ route: line, vehicles: list, plan: times, followed: following }] })
    if (drawn.current || fitted.current || !list.length) return
    fitted.current = true
    mapApi.fit(
      list.map((v): LngLat => [v.lon, v.lat]),
      15.5,
    )
  })
  useEffect(() => {
    if (vehicles) drawVehicles(vehicles, plan, followed)
    useStore.getState().setOverlay({ vehiclesLoading: !vehicles })
  }, [vehicles, plan, followed])

  // The path and stops go to the map as soon as they come (then the camera fits them, with the vehicles known by
  // then); the ride's own replace the line's from our files once, without moving the camera again.
  const draw = useEffectEvent((d: LineResponse | LineSketch, from: 'local' | 'ride') => {
    if (drawn.current === 'ride' || drawn.current === from) return
    const coords: LngLat[] = d.shape?.coords ?? d.stops.map((s) => [s.lon, s.lat])
    if (coords.length < 2) return // no path yet: it can come with a later refresh
    const first = !drawn.current
    drawn.current = from
    useStore.getState().setOverlay({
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
          properties: { color, code: s.code, major: s.code === stopCode, ...signDirection(coords, [s.lon, s.lat]) },
        })),
      },
    })
    if (first) mapApi.fit([...coords, ...(vehicles ?? []).map((v): LngLat => [v.lon, v.lat])], 15.5)
  })
  // `shown` keeps its identity until a refresh actually brings something new (TanStack structural sharing).
  useEffect(() => {
    if (shown) draw(shown, shown === data ? 'ride' : 'local')
  }, [shown, data])

  // Each opening of a line counts toward the destination search's frequent lines. Keyed by the line alone,
  // so moving between its stops doesn't count again.
  const recordLine = useEffectEvent((_line: string) => useHistory.getState().recordLine(search))
  const key = lineKey(search)
  useEffect(() => recordLine(key), [key])

  // One of the line's stops tapped on the map: open it in the list (its name and departures) and bring its row into
  // view; the path stays on the map. A loop line passes some stops twice: the first pass opens.
  const openTapped = useEffectEvent((code: number) => {
    const s = shown?.stops.find((x) => x.code === code)
    if (!s) return
    setTappedSeq(s.seq)
    useStore.setState({ selectedStopId: s.stop_id })
    mapApi.ease([s.lon, s.lat], Math.max(mapApi.zoom(), 15.5))
    if (useStore.getState().snap === 'min') useStore.getState().setSnap('half')
    requestAnimationFrame(() =>
      scroller.current?.querySelector(`[data-seq="${s.seq}"]`)?.scrollIntoView({
        block: 'nearest',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      }),
    )
  })
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (s.lineStopTap && s.lineStopTap !== prev.lineStopTap) openTapped(s.lineStopTap.code)
        if (s.vehicleTap && s.vehicleTap !== prev.vehicleTap) setTappedBus(s.vehicleTap.ref)
      }),
    [],
  )

  // The path and vehicles belong to this view only.
  useEffect(
    () => () => {
      useStore.getState().setOverlay(NO_OVERLAY)
      useStore.setState({ lineStopTap: null, vehicleTap: null })
    },
    [],
  )

  // "Your" stop (the one the line was opened from) goes near the top of the panel, a stop or two before it still in
  // sight, so its timetable (open under it) has the room below. Done again whenever the list changes under it (our
  // files' stops replaced by the ride's, an alert note above), until the person touches the list themselves.
  const touched = useRef(false)
  // Opened from a stop, a sheet pulled up full (or folded) goes to the middle height, which the peek keeps low. Gone
  // back or forward to, the screen keeps the height it had.
  useEffect(() => {
    if (stopCode != null && openedAfresh() && useStore.getState().snap !== 'half') useStore.getState().setSnap('half')
  }, [stopCode])
  // The peeking row grows as its times come in (and the sheet goes back to its usual middle when it stops peeking).
  const peekRow = useRef<HTMLLIElement | null>(null)
  // A new row peeks when the stop list is replaced (our files' by the ride's) or another stop opens.
  const peekAt = peek ? `${focusSeq}:${shown === data}:${shown?.stops.length}` : null
  useEffect(() => {
    const el = peekRow.current
    if (peekAt == null || !el) return resettleSheet()
    const ro = new ResizeObserver(() => resettleSheet())
    ro.observe(el)
    return () => {
      ro.disconnect()
      requestAnimationFrame(resettleSheet)
    }
  }, [peekAt])
  const bringHere = useEffectEvent((_why: string) => {
    const sc = scroller.current
    if (!sc || touched.current || tappedSeq !== undefined || focusSeq == null) return
    const el = sc.querySelector<HTMLElement>(`[data-seq="${focusSeq}"]`)
    if (!el) return
    const top = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop
    // The pinned alert note covers the list's top: keep the stops before this one below it.
    const note = sc.querySelector<HTMLElement>('[data-alert-note]')?.offsetHeight ?? 0
    // Peeking, the stop is the list's first row in sight; else a stop or two before it shows too.
    sc.scrollTop = Math.max(0, top - note - (peek ? 0 : sc.clientHeight / 4))
  })
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    const stop = () => (touched.current = true)
    sc.addEventListener('wheel', stop, { passive: true })
    sc.addEventListener('touchmove', stop, { passive: true })
    return () => {
      sc.removeEventListener('wheel', stop)
      sc.removeEventListener('touchmove', stop)
    }
  }, [])
  // After layout, and once more a moment later (the sheet settles into its height, the timetable fills in).
  const why = `${shown === data}:${shown?.stops.length}:${focusSeq}:${lineAlerts.length}`
  useEffect(() => {
    bringHere(why)
    const id = setTimeout(() => bringHere(why), 400)
    return () => clearTimeout(id)
  }, [why])

  // The line's other direction, once our files know both: the next one after the shown ride's last stop.
  const lastCode = shown?.stops.at(-1)?.code
  const here = directions?.findIndex((d) => d.last === lastCode) ?? -1
  const other = directions && directions.length > 1 ? directions[(here + 1) % directions.length] : undefined
  const reverse = () => {
    if (!other) return
    void navigate({
      to: '/line',
      // The other way may be a route of its own (another line_ref): then its first stop sequence.
      search: {
        ...search,
        ref: other.lineRef ?? search.ref,
        to: other.headsign,
        city: undefined,
        dir: other.dir,
        ride: undefined,
        route: undefined,
        stop: other.lineRef ? undefined : search.stop,
      },
      replace: true,
    })
  }

  const n = vehicles?.length ?? 0
  // Speed only from Stride (curlbus's positions carry none): the line's average over the last minutes.
  const speeds = (strideVehicles.data ?? []).flatMap((v) => (v.velocity == null ? [] : [v.velocity]))
  const avg = speeds.length ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length) : null

  // "To <city>" over the last stop, as on the stop's rows; the city from the stop screen, else the last stop's.
  const dest = destination({ ...line, to_city: line.to_city || lastStopCity(line.headsign, shown?.stops.at(-1)?.city) })

  return (
    <>
      <SheetHead>
        <HeadRow
          // The star at the row's start (after Back, which keeps its spot on every screen), as on the stop's rows.
          lead={
            <>
              <FavoriteButton line={search} />
              <Chip route={line} />
            </>
          }
          title={dest.title}
          // The line's vehicles now, on the last stop's line: no row of its own.
          subtitle={
            <>
              {/* At the start of this line, not beside the title: the title keeps the row's whole width (#56). A round
                  tinted button big enough to see and press, that still keeps the line's height (#57). */}
              {other ? (
                <Button className={styles.swap} onPress={reverse} aria-label={m.switchDirection(name(other.headsign))}>
                  <SwapIcon />
                </Button>
              ) : null}
              {dest.detail}
              {n && late == null ? null : <span className={styles.sep}> ·</span>}{' '}
              <span className={styles.vehicles}>
                {late != null ? (
                  <span className={late ? styles.late : styles.onTime}>
                    {late ? m.train.late(late) : m.train.onTime}
                  </span>
                ) : !vehicles ? (
                  m.locatingVehicles
                ) : n ? (
                  <>
                    <span className={status.liveDot} />
                    {m.vehiclesActive(n, avg, line.mode)}
                  </>
                ) : isWeekendLine(line.line_ref) ? (
                  m.noTracking
                ) : (
                  m.noVehicles
                )}
              </span>
            </>
          }
          back={stopCode ? <BackLink to="/stop/$code" params={{ code: stopCode }} /> : <BackLink to="/" />}
        />
      </SheetHead>
      <SheetBody ref={scroller}>
        <AlertNote alerts={lineAlerts} className={styles.alertPinned} />
        {error && !shown?.stops.length ? <p className={status.note}>{errorText(error, m.errorCause)}</p> : null}
        {!shown && !error ? (
          <div role="status">
            <span className="sr-only">{m.loading}</span>
            {/* Placeholder stops on the line's rail, as tall as the real ones: nothing jumps when they come. */}
            <ul
              className={styles.timeline}
              style={{ '--line-color': 'var(--rule)' } as CSSProperties}
              aria-hidden="true"
            >
              {['62%', '48%', '70%', '55%', '40%'].map((w, i) => (
                <li key={i} className={styles.skelStop}>
                  <span className={styles.node} />
                  <span className={status.skel} style={{ width: w, height: 12 }} />
                  <span className={status.skel} style={{ width: 34, height: 10, marginInlineStart: 'auto' }} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {shown && !shown.stops.length ? <p className={status.note}>{m.noStopList}</p> : null}
        <ul className={styles.timeline} style={{ '--line-color': color } as CSSProperties}>
          {shown?.stops.map((s, i) => {
            const busNear = (vehicles ?? []).some((v) => metres(v, s) < 250)
            // The followed bus's own planned time here; live (its delay added) from the stop it is at on (#53, #55).
            const planned = 'departure' in s ? (s.departure as string) : undefined
            const sched = planned && follow ? new Date(ms(planned) + follow.place.shiftMs).toISOString() : planned
            const open = s.seq === focusSeq
            // At the open stop, the stop's own ETA for the followed bus (or, following none, for this ride) wins.
            const stopEta = !open
              ? undefined
              : follow
                ? due?.find((d) => d.vehicle_ref === followed)?.eta
                : sched
                  ? withBuses([sched], due ?? []).get(sched)?.eta
                  : undefined
            const trainLate = lateAt.get(s.code)
            // The delay is the shown ride's: not another train's, tapped on the map.
            const sameRide = !follow || Math.abs(follow.place.shiftMs) < 60_000
            const real =
              stopEta ??
              (sched && sameRide && trainLate != null && minsUntil(sched) + trainLate >= 0
                ? new Date(ms(sched) + trainLate * 60_000).toISOString()
                : undefined) ??
              (sched && follow && s.seq >= follow.place.seq
                ? new Date(ms(sched) + follow.place.lateMin * 60_000).toISOString()
                : undefined)
            const bell = s.code === getOffCode || s.code === boardCode
            // A row the ride is still to reach says how soon, not the clock (#69); an hour or more away, and at a stop
            // its bus has passed, the clock reads better. When the open row says how soon, its clock time moves down, first
            // of the departures.
            const mins = sched !== undefined ? minsUntil(real ?? sched) : -1
            const away = mins >= 0 && mins < AWAY_MAX_MIN && (open || !follow || s.seq >= follow.place.seq)
            const cls = cx(
              s.code === homeCode && styles.here,
              busNear && styles.vehicleNear,
              open && styles.open,
              cancelled.has(s.code) && styles.cancelled,
            )
            return (
              <li
                key={`${s.seq}`}
                data-seq={s.seq}
                className={cls || undefined}
                data-sheet-peek={peek && open ? '' : undefined}
                ref={peek && open ? peekRow : undefined}
              >
                <Button
                  className={styles.stop}
                  aria-expanded={open}
                  onPress={() => {
                    mapApi.ease([s.lon, s.lat], 16.5)
                    setTappedSeq(s.seq === focusSeq ? null : s.seq)
                  }}
                >
                  <span className={styles.node} />
                  <span className={styles.name} dir="auto">
                    {name(s.name)}
                    {s.code === homeCode ? <span className="sr-only">, {m.yourStop}</span> : null}
                    {busNear ? <span className="sr-only">, {m.vehicleNear}</span> : null}
                    {cancelled.has(s.code) ? <span className="sr-only">, {m.alerts.stopCancelled}</span> : null}
                  </span>
                  <span className={styles.time}>
                    {bell && !open ? (
                      <span className={styles.bellMark}>
                        <BellRingIcon />
                        <span className="sr-only">{m.getOff.watching}</span>
                      </span>
                    ) : null}
                    {platforms.get(s.code) != null ? (
                      <span className={styles.platform}>{m.train.platform(platforms.get(s.code)!)}</span>
                    ) : null}
                    {sched ? (
                      <StopTime
                        sched={sched}
                        real={real}
                        here={s.seq === follow?.place.seq}
                        strike={open || s.code === homeCode}
                        away={away}
                      />
                    ) : null}
                  </span>
                </Button>
                {open ? (
                  <Timetable
                    line={{ line_ref: search.ref, operator_ref: search.op }}
                    stop={s.code}
                    stopName={name(s.name)}
                    rideTime={sched}
                    rideReal={open && away ? (real ?? null) : undefined}
                    rideVehicle={followed}
                    buses={due}
                    lead={i > 0 ? <GetOffButton stop={s} before={shown.stops[i - 1]} /> : null}
                  />
                ) : null}
              </li>
            )
          })}
        </ul>
      </SheetBody>
    </>
  )
}

/** Where the stop list's search starts: beyond this, no stop is "yours". */
const NEAR_STOP_M = 3000

const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot((a.lat - b.lat) * 111_000, (a.lon - b.lon) * 94_000)

/** The line's stop nearest a point, if one is within walking reach. */
function nearestStop(stops: { code: number; lat: number; lon: number }[], at: { lat: number; lon: number }) {
  let best: { code: number; d: number } | undefined
  for (const s of stops) {
    const d = metres(s, at)
    if (d < NEAR_STOP_M && (!best || d < best.d)) best = { code: s.code, d }
  }
  return best?.code
}
