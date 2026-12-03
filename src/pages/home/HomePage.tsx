import { useQueries } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'
import { Chip } from '../../components/Chip'
import { FavoriteButton } from '../../components/FavoriteButton'
import { CloseIcon, HistoryIcon, WalkIcon } from '../../ui/Icons'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { useFavorites } from '../../lib/favorites'
import { lineKey, useFrequentDestinations, useHistory } from '../../lib/history'
import { routeFromSearch } from '../../lib/nav'
import { queries } from '../../lib/queries'
import { mapApi } from '../../map/mapApi'
import { NO_OVERLAY, resolvedEnds, useStore } from '../../store'
import buttons from '../../ui/Buttons.module.css'
import rows from '../../ui/Rows.module.css'
import { cx } from '../../lib/cx'
import status from '../../ui/Status.module.css'
import { SkeletonRows } from '../../ui/SkeletonRows'
import { groupByNearestStop } from './favorites'
import styles from './HomePage.module.css'

export function HomePage() {
  const { m } = useI18n()
  const frequent = useFrequentDestinations(4)
  const forget = useHistory((s) => s.forget)
  const goTo = (d: (typeof frequent)[number]) => {
    const s = useStore.getState()
    s.setPoint('to', { lat: d.lat, lon: d.lon, label: d.label }) // plans if the start is known (useAutoPlan)
    if (!resolvedEnds(useStore.getState())) mapApi.ease([d.lon, d.lat], 15.5)
  }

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
        {frequent.length ? (
          <>
            <h3 className={styles.sectionTitle}>{m.frequentDestinations}</h3>
            <ul className={rows.list}>
              {frequent.map((d) => (
                <li key={`${d.lat},${d.lon}`} className={rows.actions}>
                  <button type="button" className={rows.row} data-ripple-on="li" onClick={() => goTo(d)}>
                    <span className={rows.lead}>
                      <HistoryIcon />
                    </span>
                    <span className={rows.main}>
                      <span className={rows.title} dir="auto">
                        {d.label}
                      </span>
                      <span className={rows.meta}>{m.tripsN(d.count)}</span>
                    </span>
                    <span />
                  </button>
                  <button
                    type="button"
                    className={cx(buttons.icon, styles.forget)}
                    aria-label={m.forgetDestination(d.label)}
                    onClick={() => forget(d)}
                  >
                    <CloseIcon />
                  </button>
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
          <section key={g.stop.code} className={styles.group} aria-label={g.stop.name}>
            <Link
              className={styles.stop}
              to="/stop/$code"
              params={{ code: g.stop.code }}
              onClick={() => useStore.getState().focusStop({ ...g.stop, id: g.stop.stop_id })}
            >
              <WalkIcon />
              <span className={styles.stopName}>{g.stop.name}</span>
              <span className={styles.stopDist}>{m.meters(Math.round(g.dist))}</span>
            </Link>
            <ul className={rows.list}>
              {g.lines.map((l) => (
                <li key={lineKey(l)} className={rows.actions}>
                  <FavoriteButton line={l} />
                  <Link className={rows.row} data-ripple-on="li" to="/line" search={{ ...l, stop: g.stop.code }}>
                    <Chip route={routeFromSearch(l)} />
                    <span className={rows.main}>
                      <span className={rows.title}>{m.toward(l.to)}</span>
                      {l.agency ? <span className={rows.meta}>{l.agency}</span> : null}
                    </span>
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
