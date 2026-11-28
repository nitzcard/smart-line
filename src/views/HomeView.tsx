import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'
import { CloseIcon, HistoryIcon, WalkIcon } from '../components/Icons'
import { HeadRow, SheetBody, SheetHead } from '../components/Sheet'
import { useI18n } from '../i18n/useI18n'
import { useFrequentDestinations, useHistory } from '../lib/history'
import { useRunPlan } from '../lib/nav'
import { queries } from '../lib/queries'
import { mapApi } from '../map/mapApi'
import { NO_OVERLAY, resolvedEnds, useStore } from '../store'
import buttons from '../components/Buttons.module.css'
import rows from '../components/Rows.module.css'
import { cx } from '../lib/cx'
import styles from './HomeView.module.css'

export function HomeView() {
  const { m } = useI18n()
  // Round to ~10m so GPS jitter doesn't refetch.
  const lat = useStore((s) => (s.me ? Math.round(s.me.lat * 1e4) / 1e4 : null))
  const lon = useStore((s) => (s.me ? Math.round(s.me.lon * 1e4) / 1e4 : null))
  const { data } = useQuery({ ...queries.near(lat ?? 0, lon ?? 0), enabled: lat != null && lon != null })
  const near = data?.slice(0, 8) ?? []
  const focusStop = useStore((s) => s.focusStop)
  const frequent = useFrequentDestinations(4)
  const forget = useHistory((s) => s.forget)
  const runPlan = useRunPlan()
  const goTo = (d: (typeof frequent)[number]) => {
    const s = useStore.getState()
    s.setPoint('to', { lat: d.lat, lon: d.lon, label: d.label })
    if (resolvedEnds(useStore.getState())) runPlan()
    else mapApi.ease([d.lon, d.lat], 15.5)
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
                <li key={`${d.lat},${d.lon}`} className={styles.frequent}>
                  <button type="button" className={rows.row} onClick={() => goTo(d)}>
                    <span className={rows.lead}>
                      <HistoryIcon />
                    </span>
                    <span className={rows.main}>
                      <span className={rows.title}>{d.label}</span>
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
        {near.length ? (
          <>
            <h3 className={styles.sectionTitle}>{m.nearbyStops}</h3>
            <ul className={rows.list}>
              {near.map((s) => (
                <li key={s.id}>
                  <Link className={rows.row} to="/stop/$code" params={{ code: s.code }} onClick={() => focusStop(s)}>
                    <span className={rows.lead}>
                      <WalkIcon />
                      {m.meters(s.dist ?? 0)}
                    </span>
                    <span className={rows.main}>
                      <span className={rows.title}>{s.name}</span>
                      <span className={rows.meta}>{m.stopMeta(s.city ?? '', s.code)}</span>
                    </span>
                    <span />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </SheetBody>
    </>
  )
}
