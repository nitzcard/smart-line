import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { israelDate, israelWallAhead } from '../lib/format'
import { parseLineSearch, routeFromSearch } from '../lib/nav'
import { queries } from '../lib/queries'
import { useIsDesktop } from '../lib/sheetLayout'
import { useStore, type Point, type State } from '../store'
import { BackIcon, LineIcon, LocateIcon, SearchIcon, SwapIcon } from '../ui/Icons'
import buttons from '../ui/Buttons.module.css'
import { cx } from '../lib/cx'
import { Segmented } from '../ui/Segmented'
import { Chip } from './Chip'
import styles from './SearchCard.module.css'

/** How far ahead a trip can be planned: the published timetable covers about two months. */
const MAX_DAYS_AHEAD = 60

// Where the trip is set, by screen size:
// - Phones: a single bar at the foot of the bottom sheet (`TripBar`), so the map keeps the whole screen and the
//   search stays under the thumb at the bottom edge, at any sheet height. Tapping it opens `TripPanel` over the
//   page, with start, destination and time gathered at the bottom. Everything is reachable with one hand.
// - From 900px: the same fields always show at the top of the side panel (`SearchCard`).
// Choosing an end or "now" plans the trip again at once (lib/nav useAutoPlan). A later departure is one date-and-time
// field with its own OK button: nothing is planned while it is being edited, only when OK is pressed.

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

/** The line on show (the /line screen), if any: line search shows it in place of its placeholder. */
function useOpenLine() {
  return useRouterState({
    select: (r) => (r.location.pathname === '/line' ? parseLineSearch(r.location.search) : null),
  })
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
  const openLine = useOpenLine()
  // "Later" opens the date-and-time field; the time it holds is only a draft until OK (`when` is what is planned).
  // `when.at` and the draft are Israel wall-clock time, `YYYY-MM-DDTHH:mm`.
  const [editing, setEditing] = useState(false)
  const later = when.mode === 'at' || editing
  const setMode = (mode: State['when']['mode']) => {
    if (mode === 'now') {
      setEditing(false)
      if (when.mode !== 'now') setWhen({ mode, at: when.at })
      return
    }
    setEditing(true)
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
          value={later ? 'at' : 'now'}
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
            aria-label={openLine ? `${m.searchLine}: ${m.lineShown(openLine.name, openLine.to)}` : m.searchLine}
            title={m.searchLineHint}
          >
            {openLine ? (
              <>
                <Chip route={routeFromSearch(openLine)} small />
                <span className={styles.lineTo}>{m.toward(openLine.to)}</span>
              </>
            ) : (
              <>
                <LineIcon />
                <span>{m.lineOrStop}</span>
              </>
            )}
          </button>
        ) : null}
        {later ? (
          <DepartureField
            applied={when.mode === 'at' ? when.at : null}
            onApply={(at) => {
              setEditing(false)
              setWhen({ mode: 'at', at })
            }}
          />
        ) : null}
      </div>
    </>
  )
}

/**
 * A later departure: one field for the date and time (the browser's own: the phone's picker on touch screens), and
 * OK, which plans the trip for it. Until OK nothing is planned, so editing a digit never starts a search.
 */
function DepartureField({ applied, onApply }: { applied: string | null; onApply: (at: string) => void }) {
  const { m } = useI18n()
  // Starts at the planned time, or half an hour from now if none is set (or it has passed).
  const start = applied && applied >= israelWallAhead(0).slice(0, 16) ? applied : israelWallAhead(30).slice(0, 16)
  const [draft, setDraft] = useState(start)
  const min = `${israelDate(0)}T00:00`
  const max = `${israelDate(MAX_DAYS_AHEAD)}T23:59`
  const valid = draft.length >= 16 && draft >= min && draft <= max
  return (
    <form
      className={styles.time}
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) onApply(draft.slice(0, 16))
      }}
    >
      <input
        className={styles.datetime}
        type="datetime-local"
        aria-label={m.departAria}
        value={draft}
        min={min}
        max={max}
        step={300}
        required
        onChange={(e) => setDraft(e.target.value)}
      />
      <button className={styles.apply} type="submit" disabled={!valid || draft.slice(0, 16) === applied}>
        {m.applyTime}
      </button>
    </form>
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
  const openLine = useOpenLine()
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
        aria-label={openLine ? `${m.searchLine}: ${m.lineShown(openLine.name, openLine.to)}` : m.searchLine}
        title={m.searchLineHint}
      >
        {openLine ? <Chip route={routeFromSearch(openLine)} small /> : <LineIcon />}
      </button>
    </div>
  )
}
