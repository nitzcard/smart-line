import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query'
import { Chip } from '../../components/Chip'
import { Eta } from '../../components/Eta'
import { FavoriteButton } from '../../components/FavoriteButton'
import { LineDestination } from '../../components/LineDestination'
import { Link } from '../../components/Link'
import { useI18n } from '../../i18n/useI18n'
import { lineSearch } from '../../lib/nav'
import { useName } from '../../lib/names'
import { liveAsking, queries, useAskingTogether } from '../../lib/queries'
import { joinVariants, mergeStopLines } from '../../../shared/stopLines'
import { useStore } from '../../store'
import type { NearStop } from '../../types'
import rows from '../../ui/Rows.module.css'
import status from '../../ui/Status.module.css'
import { SkeletonRows } from '../../ui/SkeletonRows'
import styles from './HomePage.module.css'

/** How many of the nearest stops show (all within a 500 m walk: queries.nearStops), and how many of each one's next lines. */
const STOPS = 5
const LINES = 4

/**
 * The stops nearest the device, each with its next lines (timetable merged with live arrivals, like the stop
 * screen), so the location view says at once what can be caught from here. A stop's name opens its screen.
 */
export function NearbyStops({ me }: { me: { lat: number; lon: number } }) {
  const { m } = useI18n()
  const near = useQuery({ ...queries.nearStops(me.lat, me.lon), placeholderData: keepPreviousData })
  const stops = (near.data ?? []).slice(0, STOPS)
  return (
    <>
      <h3 className={styles.sectionTitle}>{m.nearbyStops}</h3>
      {near.isPending ? (
        <SkeletonRows />
      ) : stops.length ? (
        stops.map((s) => <NearbyStop key={s.code} stop={s} />)
      ) : (
        <p className={status.empty}>{m.nearbyStopsNone}</p>
      )}
    </>
  )
}

function NearbyStop({ stop }: { stop: NearStop }) {
  const { m } = useI18n()
  const name = useName()
  const [schedule, live] = useQueries({ queries: [queries.stop(stop.code), queries.stopLive(stop.code)] })
  const asking = useAskingTogether(liveAsking(live))
  const merged = mergeStopLines(schedule.data, live.data, schedule.dataUpdatedAt || live.dataUpdatedAt)
  const lines = joinVariants(merged?.lines ?? [])
    .filter((l) => l.next)
    .slice(0, LINES)
  // Neither the timetable nor live has a ride: the stop's own line says so, and takes no row under it.
  const noRides = schedule.isSuccess && !asking && !lines.length
  // Whether the times are live, on the stop's own line: checking (curlbus can take a few seconds), live, no bus on
  // its way, or curlbus failing for this stop. Without live, the rows show the timetable.
  const liveState = asking ? (
    <span className={styles.stopLive}>{m.liveChecking}</span>
  ) : noRides ? (
    <span className={styles.stopLive}>{m.noRidesSoon}</span>
  ) : merged?.live_available ? (
    <span className={styles.stopLive}>
      <span className={status.liveDot} />
      {merged.estimated ? m.liveEstimated : m.live}
    </span>
  ) : (
    <span className={styles.stopLive}>{live.isError || !live.data ? m.liveFailed : m.noLive}</span>
  )
  return (
    <section className={styles.group} aria-label={name(stop.name)} data-nearby="">
      <Link
        className={styles.stop}
        to="/stop/$code"
        params={{ code: stop.code }}
        onClick={() => useStore.getState().focusStop(stop)}
      >
        <span className={styles.stopName}>{name(stop.name)}</span>
        {liveState}
        <span className={styles.stopDist}>{m.meters(stop.dist)}</span>
      </Link>
      {lines.length ? (
        <ul className={rows.list}>
          {lines.map((l) => (
            <li key={`${l.gtfs_route_id ?? 'live'}-${l.line_ref}`} className={rows.actions}>
              <FavoriteButton line={lineSearch(l)} />
              <Link className={rows.row} data-press-whole to="/line" search={lineSearch(l, stop.code)}>
                <Chip route={l} />
                <LineDestination line={l} />
                <Eta line={l} checking={asking} />
              </Link>
            </li>
          ))}
        </ul>
      ) : schedule.isPending ? (
        <SkeletonRows />
      ) : null}
    </section>
  )
}
