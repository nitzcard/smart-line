import { useQueries } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Autocomplete,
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
import { Button } from '../ui/Button'
import buttons from '../ui/Buttons.module.css'
import styles from './SearchOverlay.module.css'
import status from '../ui/Status.module.css'
import { SheetGrip } from '../ui/SheetGrip'
import { lineKey, useFrequentDestinations, useFrequentLines } from '../lib/history'
import { lineSearch, routeFromSearch, useOpenLine, type LineSearch } from '../lib/nav'
import { queries } from '../lib/queries'
import { useKeyboardInset } from '../lib/keyboardInset'
import { mapApi } from '../map/mapApi'
import { endsChosen, useStore, type SearchFor } from '../store'
import type { SearchPart } from '../../shared/engine'
import type { Stop } from '../types'
import { Chip } from './Chip'
import { BackIcon, CheckIcon, CloseIcon, HistoryIcon, HoldIcon, LocateIcon } from '../ui/Icons'

type Choice =
  | { kind: 'line'; line: LineSearch }
  | { kind: 'point'; lat: number; lon: number; label: string }
  | { kind: 'stop'; stop: Stop }

/** The field stays at the bottom. React Aria handles arrow keys in the list's visual order. */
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

const searchParts: Record<SearchFor, SearchPart[]> = {
  from: ['places', 'stops'],
  to: ['places'],
  line: ['lines', 'stops'],
}

function useSearch(end: SearchFor, text: string) {
  const { lang } = useI18n()
  const query = useDebounced(text, 280)
  const [near] = useState(searchNear)
  const kind = end === 'line' ? 'line' : 'place'
  // Drop the old query as soon as typing resumes. Each source fills only its own section.
  const parts = text && text === query ? searchParts[end] : []
  const answers = useQueries({
    queries: parts.map((part) => queries.search(query, lang, kind, part, part === 'lines' ? near : undefined)),
  })
  const lines = answers[parts.indexOf('lines')]?.data?.lines ?? []
  const stops = answers[parts.indexOf('stops')]?.data?.stops ?? []
  const places = answers[parts.indexOf('places')]?.data?.places ?? []
  const hasResults = lines.length + stops.length + places.length > 0
  const pending = text !== query || answers.some((a) => a.isPending)
  const failed = answers.flatMap((answer, i) => (answer.isError ? [{ part: parts[i]!, retry: answer.refetch }] : []))
  return { lines, stops, places, hasResults, pending, failed }
}

function SearchPanel({ end, label }: { end: SearchFor; label: string }) {
  const { m } = useI18n()
  const name = useName()
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  // React Aria briefly retains the previous active descendant while announcing new results.
  // Give each search fresh option IDs so Enter cannot activate a row from the old list.
  const [{ q, revision }, setInput] = useState({ q: '', revision: 0 })
  const text = q.trim()
  const changeInput = (value: string) =>
    setInput({ q: value, revision: value.trim() === text ? revision : revision + 1 })
  const { lines, stops, places, hasResults, pending, failed } = useSearch(end, text)
  const closeSearch = useStore((s) => s.closeSearch)
  const setPoint = useStore((s) => s.setPoint)
  const pickOnMap = useStore((s) => s.pickOnMap)
  const locate = useStore((s) => s.locate)
  const frequent = useFrequentDestinations(5)
  // Line search shows the most used lines.
  const frequentLines = useFrequentLines(6)

  // What is already chosen (the open line, or this end's point), so its row can say so.
  const openLine = useOpenLine()
  const point = useStore((s) => (end === 'line' ? null : s[end]))
  const isCurrent = (c: Choice) => {
    if (c.kind === 'line') {
      const l = c.line
      return !!openLine && lineKey(openLine) === lineKey(l) && openLine.name === l.name && openLine.to === l.to
    }
    if (c.kind === 'point' && point && !point.me)
      return Math.abs(point.lat - c.lat) < 1e-4 && Math.abs(point.lon - c.lon) < 1e-4
    return false
  }

  const choose = (c: Choice) => {
    closeSearch()
    if (c.kind === 'line') return void navigate({ to: '/line', search: c.line })
    if (c.kind === 'stop') {
      useStore.getState().focusStop(c.stop)
      return void navigate({ to: '/stop/$code', params: { code: c.stop.code } })
    }
    if (end === 'line') return
    // With both ends chosen this plans the trip (useAutoPlan); otherwise show where the point is.
    setPoint(end, { lat: c.lat, lon: c.lon, label: c.label })
    if (!endsChosen(useStore.getState())) mapApi.ease([c.lon, c.lat], 15.5)
  }

  const item = (key: string, choice: Choice, textValue: string, children: ReactNode) => {
    const chosen = isCurrent(choice)
    return (
      <ListBoxItem
        key={key}
        id={`${revision}-${key}`}
        onAction={() => choose(choice)}
        textValue={textValue}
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

  const lineItem = (line: LineSearch, count?: number) => {
    const route = routeFromSearch(line)
    const to = name(line.to)
    return item(
      `l${lineKey(line)}:${line.route ?? ''}`,
      { kind: 'line', line },
      `${line.name} ${to}`,
      <>
        <Chip route={route} />
        <span className={styles.main}>
          <span>{m.toward(to)}</span>
          <small>{[name(route.agency), count && m.timesN(count)].filter(Boolean).join(' · ')}</small>
        </span>
      </>,
    )
  }

  const historyLabel = end === 'line' ? m.frequentLines : m.frequentDestinations
  const history = () =>
    end === 'line'
      ? frequentLines.map(({ line, count }) => lineItem(line, count))
      : frequent.map((d) =>
          item(
            `f${d.lat},${d.lon}`,
            { kind: 'point', lat: d.lat, lon: d.lon, label: d.label },
            d.label,
            <>
              <HistoryIcon />
              <span className={styles.main}>
                <span dir="auto">{name(d.label)}</span>
                <small>{m.tripsN(d.count)}</small>
              </span>
            </>,
          ),
        )
  const saved = text ? [] : history()

  return (
    <Autocomplete inputValue={q} onInputChange={changeInput}>
      <div className={styles.head}>
        <Button className={buttons.icon} slot="close" aria-label={m.back}>
          <BackIcon />
        </Button>
        <SearchField className={styles.field} aria-label={label} autoFocus>
          <Input
            ref={input}
            placeholder={label}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {q && (
            <Button className={buttons.icon} aria-label={m.clearSearch}>
              <CloseIcon />
            </Button>
          )}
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
        {!text ? (
          <>
            {saved.length > 0 && <ListBox aria-label={historyLabel}>{section(historyLabel, saved)}</ListBox>}
            <div className={status.empty}>
              {end === 'line' ? m.searchLineEmpty : end === 'to' ? m.searchHintTo : m.searchHint}
            </div>
          </>
        ) : (
          <>
            {hasResults && (
              <ListBox aria-label={label}>
                {section(
                  m.resultLines,
                  lines.map((line) => lineItem(lineSearch(line))),
                )}
                {section(
                  m.resultPlaces,
                  places.map((p, i) =>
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
                )}
                {section(
                  m.resultStops,
                  stops.map((s) =>
                    item(
                      `s${s.id}`,
                      end === 'line'
                        ? { kind: 'stop', stop: s }
                        : { kind: 'point', lat: s.lat, lon: s.lon, label: s.name },
                      s.name,
                      <span className={styles.main}>
                        <span dir="auto">{name(s.name)}</span>
                        <small>{m.stopMeta(name(s.city), s.code)}</small>
                      </span>,
                    ),
                  ),
                )}
              </ListBox>
            )}
            {pending ? (
              !hasResults && (
                <div className={status.empty} role="status">
                  {m.searching}
                </div>
              )
            ) : failed.length ? (
              <div className={styles.failure} role="status">
                <span>{failed.length === 1 ? m.searchFailed[failed[0]!.part] : m.searchFailed.all}</span>
                <Button
                  className={buttons.secondary}
                  onPress={() => {
                    input.current?.focus()
                    for (const a of failed) void a.retry()
                  }}
                >
                  {m.tryAgain}
                </Button>
              </div>
            ) : !hasResults ? (
              <div className={status.empty} role="status">
                <b>{m.noResults}</b>
                {end === 'line' ? m.noResultsLineHint : m.noResultsHint}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Autocomplete>
  )
}
