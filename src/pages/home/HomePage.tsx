import { useQueries } from '@tanstack/react-query'
import { Link } from '../../components/Link'
import { useEffect } from 'react'
import { Chip } from '../../components/Chip'
import { FavoriteButton } from '../../components/FavoriteButton'
import { CloseIcon, HistoryIcon, WalkIcon } from '../../ui/Icons'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { useName } from '../../lib/names'
import { useFavorites } from '../../lib/favorites'
import { lineKey, useFrequentDestinations, useHistory, type Destination } from '../../lib/history'
import { routeFromSearch } from '../../lib/nav'
import { queries } from '../../lib/queries'
import { mapApi } from '../../map/mapApi'
import { NO_OVERLAY, endsChosen, useStore } from '../../store'
import buttons from '../../ui/Buttons.module.css'
import { lastStopCity } from '../../../shared/headsign'
import { LineDestination } from '../../components/LineDestination'
import rows from '../../ui/Rows.module.css'
import { cx } from '../../lib/cx'
import status from '../../ui/Status.module.css'
import { SkeletonRows } from '../../ui/SkeletonRows'
import { groupByNearestStop } from './favorites'
import { likelyDestination } from './likelyRide'
import { NearbyStops } from './NearbyStops'
import { NextRide } from './NextRide'
import styles from './HomePage.module.css'
import { Button } from '../../ui/Button'

/** A trip to `d`: plans if the start is chosen (useAutoPlan), else shows where it is. */
function goTo(d: Destination) {
  useStore.getState().setPoint('to', { lat: d.lat, lon: d.lon, label: d.label })
  if (!endsChosen(useStore.getState())) mapApi.ease([d.lon, d.lat], 15.5)
}

export function HomePage() {
  const { m } = useI18n()
  const name = useName()
  const all = useFrequentDestinations(5)
  const forget = useHistory((s) => s.forget)
  // Round to ~10m so GPS jitter doesn't pick again.
  const lat = useStore((s) => (s.me ? Math.round(s.me.lat * 1e4) / 1e4 : null))
  const lon = useStore((s) => (s.me ? Math.round(s.me.lon * 1e4) / 1e4 : null))
  const me = lat != null && lon != null ? { lat, lon } : null
  // Where the user most likely heads now gets its lines with live times on top; the other places stay a list.
  const likely = me ? likelyDestination(all, me) : null
  const frequent = all.filter((d) => d !== likely).slice(0, 4)

  // Home shows no route and no selected stop on the map.
  useEffect(() => {
    useStore.getState().setOverlay(NO_OVERLAY)
    useStore.setState({ selectedStopId: -1 })
  }, [])

  return (
    <>
      <SheetHead brand>
        <HeadRow title={m.appName} subtitle={m.tagline} />
      </SheetHead>
      <SheetBody>
        {me && likely ? <NextRide me={me} dest={likely} onAll={() => goTo(likely)} /> : null}
        {me ? <NearbyStops me={me} /> : null}
        {frequent.length ? (
          <>
            <h3 className={styles.sectionTitle}>{m.frequentDestinations}</h3>
            <ul className={rows.list}>
              {frequent.map((d) => (
                <li key={`${d.lat},${d.lon}`} className={rows.actions}>
                  <Button
                    className={cx(buttons.icon, styles.forget)}
                    aria-label={m.forgetDestination(name(d.label))}
                    onPress={() => forget(d)}
                  >
                    <CloseIcon />
                  </Button>
                  <Button className={rows.row} data-press-whole onPress={() => goTo(d)}>
                    <span className={rows.lead}>
                      <HistoryIcon />
                    </span>
                    <span className={rows.main}>
                      <span className={rows.title} dir="auto">
                        {name(d.label)}
                      </span>
                      <span className={rows.meta}>{m.tripsN(d.count)}</span>
                    </span>
                    <span />
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <FavoriteLines />
      </SheetBody>
    </>
  )
}

/**
 * The user's starred lines (each one direction), grouped under the stop nearest them that
 * each line serves, nearest stop first. Each line's stops come from our files on their own (at once, no path); only a
 * line our files don't know asks Stride (`line`).
 */
function FavoriteLines() {
  const { m } = useI18n()
  const name = useName()
  // Round to ~10m so GPS jitter doesn't regroup.
  const lat = useStore((s) => (s.me ? Math.round(s.me.lat * 1e4) / 1e4 : null))
  const lon = useStore((s) => (s.me ? Math.round(s.me.lon * 1e4) / 1e4 : null))
  const favorites = useFavorites((s) => s.lines)
  const local = useQueries({
    queries: favorites.map((l) => ({ ...queries.lineStops(l.ref), enabled: lat != null })),
  })
  const unknown = (i: number) => local[i]?.isSuccess === true && !local[i].data.length
  const stride = useQueries({
    queries: favorites.map((l, i) => ({
      ...queries.line({ lineRef: l.ref, operatorRef: l.op, mode: l.mode, route: l.route }),
      enabled: lat != null && unknown(i),
    })),
  })
  const stopsOf = (i: number) => (unknown(i) ? stride[i]?.data?.stops : local[i]?.data)
  // A line starred before it kept its destination's city: its last stop's, when the destination ends with it.
  const cityOf = new Map(
    favorites.map((l, i) => [lineKey(l), l.city || lastStopCity(l.to, stopsOf(i)?.at(-1)?.city)] as const),
  )
  const settled = favorites.every((_, i) => stopsOf(i) || local[i]?.isError || stride[i]?.isError)
  const groups =
    lat == null || lon == null
      ? []
      : groupByNearestStop(
          { lat, lon },
          favorites.map((line, i) => ({ line, stops: stopsOf(i) })),
        )

  return (
    <>
      <h3 className={styles.sectionTitle}>{m.favoriteLines}</h3>
      {!favorites.length ? (
        <p className={status.empty}>{m.favoriteLinesEmpty}</p>
      ) : lat == null ? (
        <p className={status.empty}>{m.favoriteLinesNoLocation}</p>
      ) : groups.length ? (
        groups.map((g) => (
          <section key={g.stop.code} className={styles.group} aria-label={name(g.stop.name)}>
            <Link
              className={styles.stop}
              to="/stop/$code"
              params={{ code: g.stop.code }}
              onClick={() => useStore.getState().focusStop({ ...g.stop, id: g.stop.stop_id })}
            >
              <WalkIcon />
              <span className={styles.stopName}>{name(g.stop.name)}</span>
              <span className={styles.stopDist}>{m.meters(Math.round(g.dist))}</span>
            </Link>
            <ul className={rows.list}>
              {g.lines.map((l) => (
                <li key={lineKey(l)} className={rows.actions}>
                  <FavoriteButton line={l} />
                  <Link className={rows.row} data-press-whole to="/line" search={{ ...l, stop: g.stop.code }}>
                    <Chip route={routeFromSearch(l)} />
                    <LineDestination line={{ ...routeFromSearch(l), to_city: cityOf.get(lineKey(l)) }} />
                    <span />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : settled ? (
        <p className={status.empty}>{m.favoriteLinesFar}</p>
      ) : (
        <div role="status">
          <span className="sr-only">{m.loading}</span>
          <SkeletonRows trailing={false} />
        </div>
      )}
    </>
  )
}
