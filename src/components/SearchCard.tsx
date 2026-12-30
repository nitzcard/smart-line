import { useQuery } from '@tanstack/react-query'
import { Modal } from '../ui/Dialog'
import { useI18n } from '../i18n/useI18n'
import { useName } from '../lib/names'
import { israelDate } from '../lib/format'
import { routeFromSearch, useOpenLine } from '../lib/nav'
import { queries } from '../lib/queries'
import { useIsDesktop } from '../lib/sheetLayout'
import { useStore, type Point } from '../store'
import { ClockIcon, CloseIcon, LineIcon, LocateIcon, SearchIcon, SwapIcon } from '../ui/Icons'
import { cx } from '../lib/cx'
import { Chip } from './Chip'
import styles from './SearchCard.module.css'
import { Button } from '../ui/Button'

/** How far ahead a trip can be planned: the published timetable covers about two months. */
const MAX_DAYS_AHEAD = 60
/** A picked time plans the trip once it has stayed put this long. */
const PICK_DELAY_MS = 800

// Where the trip is set, by screen size:
// - Phones: a single bar at the foot of the bottom sheet (`TripBar`), so the map keeps the whole screen and the
//   search stays under the thumb at the bottom edge, at any sheet height. Tapping it opens the trip editor over the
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
      aria-haspopup="dialog"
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

/** Start, destination and departure time. `lineButton`: desktop. */
function TripFields({ lineButton }: { lineButton?: boolean }) {
  const { m } = useI18n()
  const from = useStore((s) => s.from)
  const to = useStore((s) => s.to)
  const label = usePointLabel(!!(from?.me || to?.me))
  const openSearch = useStore((s) => s.openSearch)
  const swap = useStore((s) => s.swap)
  const field = (end: 'from' | 'to', point: Point | null) => {
    const text = label(point, end)
    return (
      <Button
        className={styles.field}
        onPress={() => openSearch(end)}
        aria-haspopup="dialog"
        aria-label={`${end === 'from' ? m.fromField : m.toField}: ${text}`}
      >
        {point?.me ? (
          <span className={styles.me}>
            <LocateIcon />
          </span>
        ) : (
          <span className={cx(styles.dot, end === 'from' ? styles.dotFrom : styles.dotTo)} />
        )}
        <span className={cx(styles.label, !point && styles.placeholder)}>{text}</span>
      </Button>
    )
  }

  return (
    <>
      <div className={styles.fields}>
        {field('from', from)}
        {field('to', to)}
      </div>
      <div className={styles.actions}>
        <WhenField />
        <Button className={styles.swap} aria-label={m.swap} title={m.swap} onPress={swap}>
          <SwapIcon />
        </Button>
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
  const setTripOpen = useStore((s) => s.setTripOpen)
  if (!desktop)
    return (
      <Modal title={m.trip} isOpen={tripOpen} onOpenChange={setTripOpen} className={styles.panel} backManaged>
        <TripFields />
      </Modal>
    )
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

/** Phones: line search first (where the thumb starts, #50), then the trip field, at the foot of the bottom sheet. */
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
