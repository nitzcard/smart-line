import { useQueries } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Autocomplete,
  Button,
  Dialog,
  Header,
  Input,
  ListBox,
  ListBoxItem,
  ListBoxSection,
  Modal,
  ModalOverlay,
  SearchField,
} from 'react-aria-components'
import { useI18n } from '../i18n/useI18n'
import { useName } from '../lib/names'
import { AriaLocale } from '../ui/AriaLocale'
import buttons from '../ui/Buttons.module.css'
import styles from './SearchOverlay.module.css'
import status from '../ui/Status.module.css'
import { SheetGrip } from '../ui/SheetGrip'
import { lineKey, useFrequentDestinations, useFrequentLines } from '../lib/history'
import { lineSearch, parseLineSearch, routeFromSearch, type LineSearch } from '../lib/nav'
import { queries } from '../lib/queries'
import { useKeyboardInset } from '../lib/keyboardInset'
import { mapApi } from '../map/mapApi'
import { endsChosen, useStore, type SearchFor } from '../store'
import type { SearchPart } from '../../shared/engine'
import type { Route, SearchResponse, Stop } from '../types'
import { Chip } from './Chip'
import { BackIcon, CheckIcon, HistoryIcon, HoldIcon, LocateIcon } from '../ui/Icons'

type Choice =
  | { kind: 'line'; line: Route }
  | { kind: 'saved'; line: LineSearch }
  | { kind: 'point'; lat: number; lon: number; label: string }
  | { kind: 'stop'; stop: Stop }

/**
 * Search for a start point (places, stops), a destination (places only: lines and stops are looked up through the
 * Line / stop button), or a line or stop to look up (lines, stops: a stop opens its departures). Loaded on first open
 * (see App). Phones: anchored to the bottom for one-handed use, the field at the very bottom (just above the
 * keyboard) and the results growing upwards from it, best match nearest the thumb. Desktop: under the top edge,
 * by the trip fields it opens from. Only the drawing is flipped: the list stays best-first, which is what typing
 * highlights, Enter picks and a screen reader reads, and react-aria's arrows already follow the drawn order.
 */
export function SearchOverlay({ end }: { end: SearchFor }) {
  const { m } = useI18n()
  useKeyboardInset()
  const closeSearch = useStore((s) => s.closeSearch)
  const card = useRef<HTMLDivElement>(null)
  // Pulled down (phones): the card slides out from where the finger left it, then the search closes.
  const slideOut = () => {
    if (!card.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return closeSearch()
    const slide = card.current.animate({ transform: 'translateY(100%)' }, { duration: 180, fill: 'forwards' })
    slide.onfinish = closeSearch
  }
  const label = end === 'from' ? m.searchFrom : end === 'to' ? m.searchTo : m.searchLinePlaceholder
  return (
    <AriaLocale>
      <ModalOverlay className={styles.backdrop} isOpen onOpenChange={(open) => !open && closeSearch()} isDismissable>
        <Modal className={styles.card} ref={card}>
          <Dialog className={styles.dialog} aria-label={label} data-swipe-panel="">
            <SheetGrip close={slideOut} />
            <SearchPanel end={end} label={label} />
          </Dialog>
        </Modal>
      </ModalOverlay>
    </AriaLocale>
  )
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const h = setTimeout(() => setV(value), ms)
    return () => clearTimeout(h)
  }, [value, ms])
  return v
}

/** Where the person is looking (map centre, else their location), rounded to ~2 km so the cache key stays put. */
function searchNear() {
  const c = mapApi.get()?.getCenter()
  const p = c ? { lat: c.lat, lon: c.lng } : useStore.getState().me
  if (!p) return undefined
  const r = (v: number) => Math.round(v * 50) / 50
  return { lat: r(p.lat), lon: r(p.lon) }
}

function SearchPanel({ end, label }: { end: SearchFor; label: string }) {
  const { m, lang } = useI18n()
  const name = useName()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const query = useDebounced(q.trim(), 280)
  const [near] = useState(searchNear)
  // Each part is its own answer, shown as soon as it comes: stops (our files, at once), places (address search)
  // or lines (Stride), which can take seconds. The destination is places only: a line or stop is picked through
  // line search (its own button, #50), which is lines and stops.
  const kind = end === 'line' ? 'line' : 'place'
  const parts: SearchPart[] = kind === 'line' ? ['stops', 'lines'] : end === 'to' ? ['places'] : ['stops', 'places']
  const answers = useQueries({
    queries: parts.map((part) => ({ ...queries.search(query, lang, kind, part, near), enabled: !!query })),
  })
  const settled = answers.every((a) => !a.isPending)
  let data: SearchResponse | undefined
  answers.forEach((a, i) => {
    const part = parts[i]!
    if (!a.data) return
    data ??= { lines: [], stops: [], places: [] }
    Object.assign(data, { [part]: a.data[part] }) // each answer fills only its own part
  })
  const closeSearch = useStore((s) => s.closeSearch)
  const setPoint = useStore((s) => s.setPoint)
  const pickOnMap = useStore((s) => s.pickOnMap)
  const locate = useStore((s) => s.locate)
  const frequent = useFrequentDestinations(5)
  // Line search shows the most used lines.
  const frequentLines = useFrequentLines(6)

  // What is already chosen (the open line, or this end's point), so its row can say so.
  const openLine = useRouterState({
    select: (r) => (r.location.pathname === '/line' ? parseLineSearch(r.location.search) : null),
  })
  const current_ = useStore((s) => (end === 'line' ? null : s[end]))
  const isCurrent = (c: Choice) => {
    if (c.kind === 'line' || c.kind === 'saved') {
      const l = c.kind === 'line' ? lineSearch(c.line) : c.line
      return (
        !!openLine && openLine.ref === l.ref && openLine.op === l.op && openLine.name === l.name && openLine.to === l.to
      )
    }
    if (c.kind === 'point' && current_ && !current_.me)
      return Math.abs(current_.lat - c.lat) < 1e-4 && Math.abs(current_.lon - c.lon) < 1e-4
    return false
  }

  const choose = (c: Choice) => {
    closeSearch()
    if (c.kind === 'line') return void navigate({ to: '/line', search: lineSearch(c.line) })
    if (c.kind === 'saved') return void navigate({ to: '/line', search: c.line })
    // A stop found in line search opens its departures (its page has "Go here"); from a trip end it is that end (#49).
    if (c.kind === 'stop') {
      useStore.getState().focusStop(c.stop)
      return void navigate({ to: '/stop/$code', params: { code: c.stop.code } })
    }
    if (end === 'line') return
    // With both ends chosen this plans the trip (useAutoPlan); otherwise show where the point is.
    setPoint(end, { lat: c.lat, lon: c.lon, label: c.label })
    if (!endsChosen(useStore.getState())) mapApi.ease([c.lon, c.lat], 15.5)
  }

  // Results for what's typed now; nothing while the debounced request catches up.
  const fetched = q.trim() && query === q.trim() ? data : undefined
  // A start is an address or a stop (a line isn't somewhere to start); a destination is an address; a line search
  // is lines and stops (an address isn't a line). The Engine already answers only those.
  const found =
    fetched &&
    (end === 'line'
      ? { ...fetched, places: [] }
      : end === 'from'
        ? { ...fetched, lines: [] }
        : { ...fetched, lines: [], stops: [] })
  const nothing = found && !found.lines.length && !found.places.length && !found.stops.length
  // Nothing yet while a part is still coming isn't "no results": keep waiting for it.
  const current = found && (!nothing || settled) ? found : undefined
  const empty = current && nothing

  // Each result with the action it triggers; ListBox reports the chosen key.
  const choices = new Map<string, Choice>()
  const item = (key: string, choice: Choice, text: string, children: ReactNode) => {
    choices.set(key, choice)
    const chosen = isCurrent(choice)
    return (
      <ListBoxItem
        key={key}
        id={key}
        textValue={text}
        className={styles.result}
        data-chosen={chosen ? '' : undefined}
        aria-current={chosen ? 'true' : undefined}
      >
        {children}
        {chosen ? <CheckIcon /> : null}
      </ListBoxItem>
    )
  }
  const section = (title: string, items: ReactNode[]) =>
    items.length ? (
      <ListBoxSection>
        <Header>{title}</Header>
        {items}
      </ListBoxSection>
    ) : null

  const linesSection = (r: SearchResponse) =>
    section(
      m.resultLines,
      r.lines.map((l) =>
        item(
          `l${l.gtfs_route_id ?? l.line_ref}`,
          { kind: 'line', line: l },
          `${l.short_name} ${l.headsign}`,
          <>
            <Chip route={l} />
            <span className={styles.main}>
              <span>{m.toward(name(l.headsign))}</span>
              <small>{name(l.agency)}</small>
            </span>
          </>,
        ),
      ),
    )
  const placesSection = (r: SearchResponse) =>
    section(
      m.resultPlaces,
      r.places.map((p, i) =>
        item(
          // Nominatim can return the same name and point twice.
          `p${i}`,
          { kind: 'point', lat: p.lat, lon: p.lon, label: p.name.split(',')[0] ?? p.name },
          p.name,
          <span className={styles.main}>
            <span dir="auto">{p.name}</span>
          </span>,
        ),
      ),
    )
  const stopsSection = (r: SearchResponse) =>
    section(
      m.resultStops,
      r.stops.map((s) =>
        item(
          `s${s.id}`,
          end === 'line' ? { kind: 'stop', stop: s } : { kind: 'point', lat: s.lat, lon: s.lon, label: s.name },
          s.name,
          <span className={styles.main}>
            <span dir="auto">{name(s.name)}</span>
            <small>{m.stopMeta(name(s.city), s.code)}</small>
          </span>,
        ),
      ),
    )

  return (
    <Autocomplete inputValue={q} onInputChange={setQ}>
      <div className={styles.head}>
        <Button className={buttons.icon} slot="close" aria-label={m.back}>
          <BackIcon />
        </Button>
        <SearchField className={styles.field} aria-label={label} autoFocus>
          <Input
            placeholder={label}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
          />
        </SearchField>
      </div>
      {end === 'line' ? null : (
        <div className={styles.shortcuts}>
          <Button
            onPress={() => {
              setPoint(end, { me: true })
              if (!useStore.getState().me) locate(true)
              closeSearch()
            }}
          >
            <LocateIcon />
            {m.myLocation}
          </Button>
          <Button onPress={pickOnMap} aria-label={m.pickOnMap}>
            <HoldIcon />
            {m.pickOnMapShort}
          </Button>
        </div>
      )}
      <div className={styles.results}>
        {!current ? (
          <>
            {frequentLines.length && !q.trim() && end === 'line' ? (
              <ListBox
                aria-label={m.frequentLines}
                onAction={(key) => {
                  const c = choices.get(String(key))
                  if (c) choose(c)
                }}
              >
                {section(
                  m.frequentLines,
                  frequentLines.map(({ line, count }) =>
                    item(
                      `fl${lineKey(line)}`,
                      { kind: 'saved', line },
                      `${line.name} ${line.to}`,
                      <>
                        <Chip route={routeFromSearch(line)} />
                        <span className={styles.main}>
                          <span>{m.toward(name(line.to))}</span>
                          <small>{[name(line.agency ?? ''), m.timesN(count)].filter(Boolean).join(' · ')}</small>
                        </span>
                      </>,
                    ),
                  ),
                )}
              </ListBox>
            ) : null}
            {frequent.length && !q.trim() && end !== 'line' ? (
              <ListBox
                aria-label={m.frequentDestinations}
                onAction={(key) => {
                  const c = choices.get(String(key))
                  if (c) choose(c)
                }}
              >
                {section(
                  m.frequentDestinations,
                  frequent.map((d) =>
                    item(
                      `f${d.lat},${d.lon}`,
                      { kind: 'point', lat: d.lat, lon: d.lon, label: d.label },
                      d.label,
                      <>
                        <HistoryIcon />
                        <span className={styles.main}>
                          <span dir="auto">{d.label}</span>
                          <small>{m.tripsN(d.count)}</small>
                        </span>
                      </>,
                    ),
                  ),
                )}
              </ListBox>
            ) : null}
            <div className={status.empty}>
              {end === 'line' ? m.searchLineEmpty : end === 'to' ? m.searchHintTo : m.searchHint}
            </div>
          </>
        ) : empty ? (
          <div className={status.empty}>
            <b>{m.noResults}</b>
            {end === 'line' ? m.noResultsLineHint : m.noResultsHint}
          </div>
        ) : (
          <ListBox
            aria-label={label}
            onAction={(key) => {
              const c = choices.get(String(key))
              if (c) choose(c)
            }}
          >
            {/* Lines come only for a text that names one (a number): then they are what was meant. Line search
                has no places. */}
            {linesSection(current)}
            {end === 'line' ? null : placesSection(current)}
            {stopsSection(current)}
          </ListBox>
        )}
      </div>
    </Autocomplete>
  )
}
