import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { useI18n } from '../i18n/useI18n'
import { israelDate, israelWallAhead } from '../lib/format'
import { useRunPlan } from '../lib/nav'
import { queries } from '../lib/queries'
import { resolvedEnds, useStore, type Point, type State } from '../store'
import { LineIcon, LocateIcon, SearchIcon, SwapIcon } from './Icons'
import { cx } from '../lib/cx'
import { Segmented } from './Segmented'
import styles from './SearchCard.module.css'
import inputStyles from './TimeInput.module.css'

const TimeInput = lazy(() => import('./TimeInput').then((mod) => ({ default: mod.TimeInput })))
const DateField = lazy(() => import('./TimeInput').then((mod) => ({ default: mod.DateField })))

/** How far ahead a trip can be planned: the published timetable covers about two months. */
const MAX_DAYS_AHEAD = 60

/** The street address of the device location, once known ("רימון 1, קרית אונו"). */
function useMyAddress(enabled: boolean) {
  const { lang } = useI18n()
  const me = useStore((s) => s.me)
  // ~10 m: a jittery fix shouldn't look the address up again.
  const lat = me ? Math.round(me.lat * 1e4) / 1e4 : 0
  const lon = me ? Math.round(me.lon * 1e4) / 1e4 : 0
  const { data } = useQuery({ ...queries.reverse(lat, lon, lang), enabled: enabled && !!me })
  return data?.name ?? null
}

/** "My location (רימון 1, קרית אונו)" once the address is known, so it's clear where the trip starts. */
function usePointLabel(usesMe: boolean) {
  const { m } = useI18n()
  const address = useMyAddress(usesMe)
  const myLocation = address ? `${m.myLocation} (${address})` : m.myLocation
  return (p: Point | null, end: 'from' | 'to') =>
    p?.me ? myLocation : p ? (p.label ?? m.pointOnMap) : end === 'from' ? m.fromPlaceholder : m.toPlaceholder
}

/** Anything Enter already does when it has focus; a bare Enter there must stay its own. */
const OWN_ENTER =
  'button, a[href], input, textarea, select, summary, [contenteditable], [tabindex]:not([tabindex="-1"]), ' +
  '[role="button"], [role="link"], [role="checkbox"], [role="tab"], [role="option"], [role="menuitem"], [role="switch"]'

/**
 * Enter plans the trip, as it would in a form. Only when focus is on nothing that uses Enter itself (the page,
 * a heading), nothing is open on top (dialog, list, search overlay) and both ends are set.
 */
function useEnterToSearch(run: () => void, ready: boolean) {
  const latest = useRef({ run, ready })
  useEffect(() => {
    latest.current = { run, ready }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat) return
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if (!latest.current.ready) return
      if (e.target instanceof Element && e.target.closest(OWN_ENTER)) return
      if (document.querySelector('dialog[open], [role="dialog"], [role="listbox"], [aria-expanded="true"]')) return
      e.preventDefault()
      latest.current.run()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/** Start, destination and departure time, the same on every screen. Line search sits next to the time. */
export function SearchCard() {
  const { m, day: fmtDay } = useI18n()
  const from = useStore((s) => s.from)
  const to = useStore((s) => s.to)
  const label = usePointLabel(!!(from?.me || to?.me))
  const when = useStore((s) => s.when)
  const ready = useStore((s) => !!resolvedEnds(s))
  const openSearch = useStore((s) => s.openSearch)
  const swap = useStore((s) => s.swap)
  const setWhen = useStore((s) => s.setWhen)
  const runPlan = useRunPlan()
  useEnterToSearch(runPlan, ready)

  // `when.at` is Israel wall-clock time.
  const atDate = when.at.slice(0, 10)
  const atTime = when.at.slice(11, 16)
  const setMode = (mode: State['when']['mode']) => {
    if (mode === 'now') return setWhen({ mode, at: when.at })
    // "Later" starts half an hour from now, or at the time chosen before if it hasn't passed its day.
    setWhen({ mode, at: when.at && atDate >= israelDate(0) ? when.at : israelWallAhead(30) })
  }
  const fromText = label(from, 'from')
  const toText = label(to, 'to')

  return (
    <header className={styles.card} id="search">
      {/* Desktop only: the app title tops the side panel. The sheet's own title row stays for screen readers. */}
      <div className={styles.brand} aria-hidden="true">
        <span className={styles.brandName}>{m.appName}</span>
        <span className={styles.brandTag}>{m.tagline}</span>
      </div>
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
        <button
          className={styles.go}
          type="button"
          disabled={!ready}
          onClick={runPlan}
          aria-label={m.findRoutes}
          title={m.findRoutes}
        >
          <SearchIcon />
        </button>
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
    </header>
  )
}
