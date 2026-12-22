import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { useI18n } from '../i18n/useI18n'
import { useName } from '../lib/names'
import { israelDate } from '../lib/format'
import { parseLineSearch, routeFromSearch } from '../lib/nav'
import { queries } from '../lib/queries'
import { useIsDesktop } from '../lib/sheetLayout'
import { useStore, type Point } from '../store'
import { BackIcon, ClockIcon, CloseIcon, LineIcon, LocateIcon, PayIcon, SearchIcon, SwapIcon } from '../ui/Icons'
import buttons from '../ui/Buttons.module.css'
import { cx } from '../lib/cx'
import { openPayApp, usePay } from '../lib/pay'
import { Chip } from './Chip'
import { Link } from './Link'
import styles from './SearchCard.module.css'
import { Button } from '../ui/Button'

/** How far ahead a trip can be planned: the published timetable covers about two months. */
const MAX_DAYS_AHEAD = 60
/** A picked time plans the trip once it has stayed put this long. */
const PICK_DELAY_MS = 800

// Where the trip is set, by screen size:
// - Phones: a single bar at the foot of the bottom sheet (`TripBar`), so the map keeps the whole screen and the
//   search stays under the thumb at the bottom edge, at any sheet height. Tapping it opens `TripPanel` over the
//   page, with start, destination and time gathered at the bottom. Everything is reachable with one hand.
// - From 900px: the same fields always show at the top of the side panel (`SearchCard`).
// Choosing an end or a time plans the trip again (lib/nav useAutoPlan): there is no search or OK button.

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
  const name = useName()
  const address = useMyAddress(usesMe)
  const myLocation = address ? `${m.myLocation} (${address})` : m.myLocation
  return (p: Point | null, end: 'from' | 'to') =>
    p?.me
      ? myLocation
      : p
        ? p.label
          ? name(p.label)
          : m.pointOnMap
        : end === 'from'
          ? m.fromPlaceholder
          : m.toPlaceholder
}

/** The line on show (the /line screen), if any: the line search button shows it. */
function useOpenLine() {
  return useRouterState({
    select: (r) => (r.location.pathname === '/line' ? parseLineSearch(r.location.search) : null),
  })
}

/**
 * Find a line or stop on its own (#50): a stop opens its departures, a line its screen. `bar`: the phone's, at the
 * start of the trip bar where the thumb reaches; else the desktop's, beside the time.
 */
function LineSearchButton({ bar }: { bar?: boolean }) {
  const { m } = useI18n()
  const name = useName()
  const openSearch = useStore((s) => s.openSearch)
  const openLine = useOpenLine()
  return (
    <Button
      className={bar ? styles.barLine : styles.line}
      onPress={() => openSearch('line')}
      aria-label={openLine ? `${m.searchLine}: ${m.lineShown(openLine.name, name(openLine.to))}` : m.searchLine}
      title={m.searchLineHint}
    >
      {openLine && !bar ? (
        <>
          <Chip route={routeFromSearch(openLine)} small />
          <span className={styles.lineTo}>{m.toward(name(openLine.to))}</span>
        </>
      ) : (
        <>
          <LineIcon />
          <span>{m.lineOrStop}</span>
        </>
      )}
    </Button>
  )
}

/** Start, destination and departure time. The destination field also finds lines (#42). `lineButton`: desktop. */
function TripFields({ lineButton }: { lineButton?: boolean }) {
  const { m } = useI18n()
  const from = useStore((s) => s.from)
  const to = useStore((s) => s.to)
  const label = usePointLabel(!!(from?.me || to?.me))
  const openSearch = useStore((s) => s.openSearch)
  const swap = useStore((s) => s.swap)
  const fromText = label(from, 'from')
  const toText = label(to, 'to')

  return (
    <>
      <div className={styles.fields}>
        <Button className={styles.field} onPress={() => openSearch('from')} aria-label={`${m.fromField}: ${fromText}`}>
          {from?.me ? (
            <span className={styles.me}>
              <LocateIcon />
            </span>
          ) : (
            <span className={cx(styles.dot, styles.dotFrom)} />
          )}
          <span className={cx(styles.label, !from && styles.placeholder)}>{fromText}</span>
        </Button>
        <Button className={styles.field} onPress={() => openSearch('to')} aria-label={`${m.toField}: ${toText}`}>
          {to?.me ? (
            <span className={styles.me}>
              <LocateIcon />
            </span>
          ) : (
            <span className={cx(styles.dot, styles.dotTo)} />
          )}
          <span className={cx(styles.label, !to && styles.placeholder)}>{toText}</span>
        </Button>
        <Button className={styles.swap} aria-label={m.swap} title={m.swap} onPress={swap}>
          <SwapIcon />
        </Button>
      </div>
      <div className={styles.when}>
        <WhenField />
        {lineButton ? <LineSearchButton /> : null}
      </div>
    </>
  )
}

/**
 * When to leave: one chip, "Leave now" or the date and time chosen, over the browser's own date-and-time field, so a
 * tap opens the phone's picker (on a desktop, the browser's). A time picked plans the trip once it stays put for
 * PICK_DELAY_MS (a picker still turning, digits still typed); × goes back to now. Israel wall-clock time, any minute.
 */
function WhenField() {
  const { m, day } = useI18n()
  const when = useStore((s) => s.when)
  const setWhen = useStore((s) => s.setWhen)
  const at = when.mode === 'at' ? when.at : ''
  const today = israelDate(0)
  const min = `${today}T00:00`
  const max = `${israelDate(MAX_DAYS_AHEAD)}T23:59`
  const text = at ? `${at.slice(0, 10) === today ? m.whenToday : day(at.slice(0, 10))} ${at.slice(11, 16)}` : m.whenNow
  return (
    <div className={styles.whenPick} role="group" aria-label={m.whenAria}>
      <label className={cx(styles.whenChip, at && styles.whenSet)}>
        <ClockIcon />
        <span className={styles.whenText}>{text}</span>
        <input
          className={styles.whenInput}
          type="datetime-local"
          aria-label={m.departAria}
          value={at}
          min={min}
          max={max}
          onClick={(e) => {
            // Desktop browsers only focus the field on a click: open their picker, as phones do.
            try {
              e.currentTarget.showPicker()
            } catch {
              // not supported, or already open
            }
          }}
          onChange={(e) => {
            const v = e.target.value.slice(0, 16)
            if (v.length === 16 && v >= min && v <= max && v !== at) setWhen({ mode: 'at', at: v }, PICK_DELAY_MS)
          }}
        />
      </label>
      {at ? (
        <Button
          className={styles.whenClear}
          aria-label={m.whenBackToNow}
          title={m.whenBackToNow}
          onPress={() => setWhen({ mode: 'now', at })}
        >
          <CloseIcon />
        </Button>
      ) : null}
    </div>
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
        <Button className={buttons.icon} aria-label={m.back} onPress={closeTrip}>
          <BackIcon />
        </Button>
        <h2 className={styles.panelTitle} id="trip-title" tabIndex={-1} ref={title}>
          {m.trip}
        </h2>
      </div>
      <TripFields />
    </div>
  )
}

/**
 * Pay for the ride: opens the payment app picked before, over the screen that lists them (so coming back, another can
 * be picked). With none picked yet, only that screen. Phones only: a computer can't scan the bus's code.
 */
function PayButton() {
  const { m } = useI18n()
  const app = usePay((s) => s.app)
  return (
    <Link
      to="/pay"
      className={styles.barLine}
      aria-label={app ? m.payWith(m.payApp[app.id]) : m.payTitle}
      onClick={() => {
        if (app) openPayApp(app)
      }}
    >
      <PayIcon />
      <span>{m.pay}</span>
    </Link>
  )
}

/** Phones: line search first (where the thumb starts, #50), then paying and the trip field, at the foot of the bottom sheet. */
export function TripBar() {
  const { m, day: fmtDay } = useI18n()
  const to = useStore((s) => s.to)
  const when = useStore((s) => s.when)
  const label = usePointLabel(!!to?.me)
  const setTripOpen = useStore((s) => s.setTripOpen)
  const summary = [
    to ? m.tripTo(label(to, 'to')) : m.toPlaceholder,
    when.mode === 'at' ? `${fmtDay(when.at.slice(0, 10))} ${when.at.slice(11, 16)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className={styles.bar} id="trip-bar">
      <LineSearchButton bar />
      <PayButton />
      <Button
        className={styles.barField}
        aria-haspopup="dialog"
        aria-label={`${m.trip}: ${summary}`}
        onPress={() => setTripOpen(true)}
      >
        <SearchIcon />
        <span className={cx(styles.label, !to && styles.placeholder)}>{summary}</span>
      </Button>
    </div>
  )
}
