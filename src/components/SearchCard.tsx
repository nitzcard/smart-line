import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { useI18n } from '../i18n/useI18n'
import { israelDate, israelWallAhead } from '../lib/format'
import { queries } from '../lib/queries'
import { useIsDesktop } from '../lib/sheetLayout'
import { useStore, type Point, type State } from '../store'
import { BackIcon, LineIcon, LocateIcon, SearchIcon, SwapIcon } from '../ui/Icons'
import buttons from '../ui/Buttons.module.css'
import { cx } from '../lib/cx'
import { Segmented } from '../ui/Segmented'
import styles from './SearchCard.module.css'
import inputStyles from '../ui/TimeInput.module.css'

const TimeInput = lazy(() => import('../ui/TimeInput').then((mod) => ({ default: mod.TimeInput })))
const DateField = lazy(() => import('../ui/TimeInput').then((mod) => ({ default: mod.DateField })))

/** How far ahead a trip can be planned: the published timetable covers about two months. */
const MAX_DAYS_AHEAD = 60

// Where the trip is set, by screen size:
// - Phones: a single bar at the foot of the bottom sheet (`TripBar`), so the map keeps the whole screen and the
//   search stays under the thumb at the bottom edge, at any sheet height. Tapping it opens `TripPanel` over the
//   page, with start, destination and time gathered at the bottom. Everything is reachable with one hand.
// - From 900px: the same fields always show at the top of the side panel (`SearchCard`).
// There is no search button: any change plans the trip again once both ends are known (lib/nav useAutoPlan).

/** The street address of the device location, once known ("הרצל 1, תל אביב"). */
function useMyAddress(enabled: boolean) {
  const { lang } = useI18n()
  const me = useStore((s) => s.me)
  // ~10 m: a jittery fix shouldn't look the address up again.
  const lat = me ? Math.round(me.lat * 1e4) / 1e4 : 0
  const lon = me ? Math.round(me.lon * 1e4) / 1e4 : 0
  const { data } = useQuery({ ...queries.reverse(lat, lon, lang), enabled: enabled && !!me })
  return data?.name ?? null
}

/** "My location (הרצל 1, תל אביב)" once the address is known, so it's clear where the trip starts. */
function usePointLabel(usesMe: boolean) {
  const { m } = useI18n()
  const address = useMyAddress(usesMe)
  const myLocation = address ? `${m.myLocation} (${address})` : m.myLocation
  return (p: Point | null, end: 'from' | 'to') =>
    p?.me ? myLocation : p ? (p.label ?? m.pointOnMap) : end === 'from' ? m.fromPlaceholder : m.toPlaceholder
}

/** Start, destination and departure time. `lineButton`: also the way into line search (desktop). */
function TripFields({ lineButton }: { lineButton?: boolean }) {
  const { m } = useI18n()
  const from = useStore((s) => s.from)
  const to = useStore((s) => s.to)
  const label = usePointLabel(!!(from?.me || to?.me))
  const when = useStore((s) => s.when)
  const openSearch = useStore((s) => s.openSearch)
  const swap = useStore((s) => s.swap)
  const setWhen = useStore((s) => s.setWhen)
  const { day: fmtDay } = useI18n()

  // `when.at` is Israel wall-clock time.
  const atDate = when.at.slice(0, 10)
  const atTime = when.at.slice(11, 16)
  const setMode = (mode: State['when']['mode']) => {
    if (mode === when.mode) return
    if (mode === 'now') return setWhen({ mode, at: when.at })
    // "Later" starts half an hour from now, or at the time chosen before if it hasn't passed its day.
    setWhen({ mode, at: when.at && atDate >= israelDate(0) ? when.at : israelWallAhead(30) })
  }
  const fromText = label(from, 'from')
  const toText = label(to, 'to')

  return (
    <>
      <div className={styles.fields}>
        <button
          className={styles.field}
          type="button"
          onClick={() => openSearch('from')}
          aria-label={`${m.fromField}: ${fromText}`}
        >
          {from?.me ? (
            <span className={styles.me}>
              <LocateIcon />
            </span>
          ) : (
            <span className={cx(styles.dot, styles.dotFrom)} />
          )}
          <span className={cx(styles.label, !from && styles.placeholder)}>{fromText}</span>
        </button>
        <button
          className={styles.field}
          type="button"
          onClick={() => openSearch('to')}
          aria-label={`${m.toField}: ${toText}`}
        >
          {to?.me ? (
            <span className={styles.me}>
              <LocateIcon />
            </span>
          ) : (
            <span className={cx(styles.dot, styles.dotTo)} />
          )}
          <span className={cx(styles.label, !to && styles.placeholder)}>{toText}</span>
        </button>
        <button className={styles.swap} type="button" aria-label={m.swap} title={m.swap} onClick={swap}>
          <SwapIcon />
        </button>
      </div>
      <div className={styles.when}>
        <Segmented
          variant="compact"
          label={m.whenAria}
          value={when.mode}
          onChange={setMode}
          options={[
            { value: 'now', label: m.whenNow },
            { value: 'at', label: m.whenLater },
          ]}
        />
        {lineButton ? (
          <button
            className={styles.line}
            type="button"
            onClick={() => openSearch('line')}
            aria-label={m.searchLine}
            title={m.searchLineHint}
          >
            <LineIcon />
            <span>{m.lineOrStop}</span>
          </button>
        ) : null}
        {when.mode === 'at' ? (
          <span className={styles.time}>
            <Suspense fallback={<span className={inputStyles.input}>{fmtDay(atDate)}</span>}>
              <DateField
                label={m.dateAria}
                calendarLabel={m.pickDateAria}
                value={atDate}
                min={israelDate(0)}
                max={israelDate(MAX_DAYS_AHEAD)}
                onChange={(d) => setWhen({ mode: 'at', at: `${d}T${atTime}` })}
              />
            </Suspense>
            <Suspense fallback={<span className={inputStyles.input}>{atTime}</span>}>
              <TimeInput
                label={m.departAria}
                value={atTime}
                onChange={(t) => setWhen({ mode: 'at', at: `${atDate}T${t}` })}
              />
            </Suspense>
          </span>
        ) : null}
      </div>
    </>
  )
}

/** Desktop: the trip fields at the top of the side panel. Phones: the trip panel, while it is open. */
export function SearchCard() {
  const { m } = useI18n()
  const desktop = useIsDesktop()
  const tripOpen = useStore((s) => s.tripOpen)
  if (!desktop) return tripOpen ? <TripPanel /> : null
  return (
    <header className={styles.card} id="search">
      {/* The app title tops the side panel. The sheet's own title row stays for screen readers. */}
      <div className={styles.brand} aria-hidden="true">
        <span className={styles.brandName}>{m.appName}</span>
        <span className={styles.brandTag}>{m.tagline}</span>
      </div>
      <TripFields lineButton />
    </header>
  )
}

const closeTrip = () => useStore.getState().setTripOpen(false)

/** Phones: start, destination and time, over the whole page. Back, Escape or a planned trip closes it. */
function TripPanel() {
  const { m } = useI18n()
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    title.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // The search list on top of the panel takes its own Escape first.
      if (e.key !== 'Escape' || e.defaultPrevented || useStore.getState().searchFor) return
      e.preventDefault()
      closeTrip()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      // Back to the bar it was opened from (if it is still there).
      document.querySelector<HTMLElement>('#trip-bar button')?.focus()
    }
  }, [])
  return (
    <div className={styles.panel} role="dialog" aria-modal="true" aria-labelledby="trip-title">
      <div className={styles.panelHead}>
        <button className={buttons.icon} type="button" aria-label={m.back} onClick={closeTrip}>
          <BackIcon />
        </button>
        <h2 className={styles.panelTitle} id="trip-title" tabIndex={-1} ref={title}>
          {m.trip}
        </h2>
      </div>
      <TripFields />
    </div>
  )
}

/** Phones: the single trip field at the foot of the bottom sheet, and line search beside it. */
export function TripBar() {
  const { m, day: fmtDay } = useI18n()
  const to = useStore((s) => s.to)
  const when = useStore((s) => s.when)
  const label = usePointLabel(!!to?.me)
  const openSearch = useStore((s) => s.openSearch)
  const setTripOpen = useStore((s) => s.setTripOpen)
  const summary = [
    to ? m.tripTo(label(to, 'to')) : m.toPlaceholder,
    when.mode === 'at' ? `${fmtDay(when.at.slice(0, 10))} ${when.at.slice(11, 16)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className={styles.bar} id="trip-bar">
      <button
        className={styles.barField}
        type="button"
        aria-haspopup="dialog"
        aria-label={`${m.trip}: ${summary}`}
        onClick={() => setTripOpen(true)}
      >
        <SearchIcon />
        <span className={cx(styles.label, !to && styles.placeholder)}>{summary}</span>
      </button>
      <button
        className={styles.barLine}
        type="button"
        onClick={() => openSearch('line')}
        aria-label={m.searchLine}
        title={m.searchLineHint}
      >
        <LineIcon />
      </button>
    </div>
  )
}
