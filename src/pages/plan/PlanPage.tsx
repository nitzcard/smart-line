import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Fragment, lazy, Suspense, useEffect, useState } from 'react'
import { ArrowIcon } from '../../ui/Icons'
import { InfoDialog, InfoNote, InfoRows } from '../../ui/InfoDialog'
import { Tex } from '../../ui/Tex'
import { BackLink } from '../../components/BackLink'
import { AlertNote } from '../../components/AlertNote'
import { alertsForItinerary } from '../../lib/alerts'
import { useBackLayer } from '../../lib/back'
import { HeadRow, SheetBody, SheetFoot, SheetHead } from '../../components/Sheet'
import type { Messages } from '../../i18n/messages'
import { useI18n } from '../../i18n/useI18n'
import { useName } from '../../lib/names'
import buttons from '../../ui/Buttons.module.css'
import status from '../../ui/Status.module.css'
import { cx } from '../../lib/cx'
import { israelDate } from '../../lib/format'
import textStyles from '../../styles/text.module.css'
import styles from './PlanPage.module.css'
import {
  keyFact,
  liveArrival,
  measuredTrip,
  rankDetails,
  rankSuggestions,
  recommend,
  tripBreakdown,
  type RankDetail,
  type RecoWhy,
} from '../../lib/itinerary'
import { itinLabel, lineName } from '../../lib/labels'
import { parseVia, tripOf, useLocatedPlan, type PlanSearch } from '../../lib/nav'
import { liveAsking, pollLive, queries, useInsights, useMyRoute } from '../../lib/queries'
import { useStore } from '../../store'
import { setSheetHeight, sheetHeights } from '../../lib/sheetLayout'
import type { Insights, Itinerary, Mode, Plan } from '../../types'
import { ItineraryOnMap } from './ItineraryOnMap'
import { RouteSteps } from './RouteSteps'
import { Timeline } from '../../components/Timeline'
import { MyRouteStatus, RemoveMyRoute } from './MyRoute'
import { WeightsForm } from './Weights'

// The route builder pulls in react-aria's combobox: load it only when opened.
const MyRouteForm = lazy(() => import('./MyRouteForm').then((mod) => ({ default: mod.MyRouteForm })))
import { NoLocationView, PlanErrorView, PlanningView } from './StatusViews'
import { Button, ToggleButton } from '../../ui/Button'

/**
 * /plan: trip options, loading while the planner runs (8–40s cold). The routes with no transfer come first and
 * show while the planner still looks for routes with one; the full plan then takes their place.
 */
export function PlanPage({ args }: { args: PlanSearch }) {
  // Opened before the device's location came: show the screen now and plan once it does.
  const located = useLocatedPlan(args)
  if (located === 'failed') return <NoLocationView />
  if (located === 'locating') return <LocatingView />
  return <TripPlan args={args} />
}

function LocatingView() {
  const { m } = useI18n()
  return (
    <>
      <p className="sr-only" role="status">
        {m.findingLocation}
      </p>
      <PlanningView subtitle={m.findingLocation} />
    </>
  )
}

function TripPlan({ args }: { args: PlanSearch }) {
  const { m } = useI18n()
  const trip = tripOf(args)
  const { data: full, error, refetch } = useQuery(queries.plan(trip))
  const { data: direct } = useQuery({ ...queries.planDirect(trip), enabled: !full && !error })
  // A quick full plan replaces nothing: the direct routes show only once it has kept the rider waiting.
  const waited = useWaited(DIRECT_AFTER_MS, JSON.stringify(trip))
  // No direct route yet says nothing: the transfers may still bring some, so keep "planning" until then.
  const plan = full ?? (waited && direct?.itineraries.length ? direct : undefined)
  // One live region that outlives the loading → results switch, so screen readers hear when the plan is ready.
  const announce = error ? m.planFailed : plan ? m.routesN(plan.itineraries.length) : m.planning
  return (
    <>
      <p className="sr-only" role="status">
        {announce}
      </p>
      {error ? (
        <PlanErrorView error={error} onRetry={() => void refetch()} />
      ) : plan ? (
        <PlanResults args={args} plan={plan} complete={!!full} />
      ) : (
        <PlanningView />
      )}
    </>
  )
}

/** How long the full plan may take before the routes with no transfer show on their own. */
const DIRECT_AFTER_MS = 1000

/** True once `ms` have passed since `key` last changed. */
function useWaited(ms: number, key: string) {
  const [done, setDone] = useState<string | null>(null)
  useEffect(() => {
    const h = setTimeout(() => setDone(key), ms)
    return () => clearTimeout(h)
  }, [ms, key])
  return done === key
}

function PlanResults({ args, plan, complete }: { args: PlanSearch; plan: Plan; complete: boolean }) {
  const { m, time, day } = useI18n()
  const navigate = useNavigate()
  const basis = useStore((s) => s.basis)
  const when = useStore((s) => s.when)
  // The user's own route (if the URL names one) comes first, then the suggestions.
  const mine = useMyRoute(tripOf(args), parseVia(args.via))
  const all = [...(mine.data?.itineraries ?? []), ...plan.itineraries]
  const insights = useInsights(all, basis)
  const selected = useStore((s) => s.selected)
  const activeItin = useStore((s) => s.activeItin)
  const [editing, setEditing] = useState(false)
  // The route opened into its steps (#37); none at first, so the list shows as many routes as it can.
  const [open, setOpen] = useState<string | null>(null)
  // Checkboxes on the cards appear only in compare mode. Coming back from a comparison keeps the picks.
  const [comparing, setComparing] = useState(() => useStore.getState().selected.length > 0)
  // Fetch the compare screen's code while routes are being picked, so "Compare" opens it at once.
  useEffect(() => {
    if (comparing) void import('./compare/ComparePage')
  }, [comparing])
  const weights = useStore((s) => s.weights)
  const reco = recommend({ ...plan, itineraries: all }, insights, weights)
  // Each route's score and its terms, for the card's details dialog.
  const details = rankDetails(all, insights, all, weights)
  // The user's own route stays pinned on top; the suggestions go best first.
  const own = mine.data?.itineraries ?? []
  const ranked = [...own, ...rankSuggestions(plan.itineraries, insights, all, weights)]
  // The full plan numbers its routes anew, so a route picked from the direct ones is found again by its lines.
  const active = all.find((i) => i.id === activeItin) ?? all.find((i) => sameLines(i.id, activeItin)) ?? ranked[0]

  const openCompare = () => {
    const [a, b] = useStore.getState().selected
    if (a && b) void navigate({ to: '/plan/compare', search: { ...args, a, b } })
  }
  const openEditor = () => {
    setEditing(true)
    // The builder needs room for its suggestions: give it the full sheet.
    useStore.getState().setSnap('full')
  }
  const stopComparing = () => {
    setComparing(false)
    useStore.setState({ selected: [] })
  }
  const closeEditor = () => {
    setEditing(false)
    useStore.getState().setSnap('half')
  }
  // Back closes the builder, or leaves compare mode, before it leaves the plan.
  useBackLayer(editing, closeEditor)
  useBackLayer(comparing && complete && all.length >= 2 && !editing, stopComparing)

  // "My own route" takes over the sheet: its own screen, back to the list when done.
  if (editing)
    return (
      <>
        <Suspense fallback={<div className={status.loadingLine} aria-hidden="true" />}>
          <MyRouteForm args={args} onClose={closeEditor} />
        </Suspense>
        {active ? <ItineraryOnMap it={active} args={args} /> : null}
      </>
    )

  const myRouteLabel = args.via ? m.myRoute.change : m.myRoute.open
  // Compare mode only: "cancel" and the comparison itself, the screen's one main action, at the foot.
  const compareFoot = (
    <SheetFoot>
      <div className={styles.footRow}>
        <Button className={buttons.secondary} onPress={stopComparing}>
          {m.compareOff}
        </Button>
        <Button className={buttons.primary} isDisabled={selected.length !== 2} onPress={openCompare}>
          {selected.length === 2 ? m.compareTwo : selected.length === 1 ? m.pickOneMore : m.pickTwo}
        </Button>
      </div>
    </SheetFoot>
  )

  if (!all.length) {
    // Nothing more today (late at night, Shabbat): one press asks tomorrow at 08:00 instead.
    const tomorrow = `${israelDate(1)}T08:00`
    const offerTomorrow = when.mode === 'now' || when.at.slice(0, 10) === israelDate(0)
    const why =
      plan.errorCode === 'no-origin-stops'
        ? m.noOriginStops
        : plan.errorCode === 'no-destination-stops'
          ? m.noDestinationStops
          : m.noRouteHint
    return (
      <>
        <SheetBody>
          {args.via ? (
            <ul className={styles.cards}>
              <MyRouteStatus args={args} mine={mine} />
            </ul>
          ) : null}
          <div className={status.empty}>
            <b>{m.noRoute}</b>
            {why}
          </div>
        </SheetBody>
        {/* No stops at one end: no line can help either. */}
        {plan.errorCode ? null : (
          <SheetFoot>
            <div className={styles.footRow}>
              {offerTomorrow ? (
                <Button
                  className={buttons.primary}
                  onPress={() => useStore.getState().setWhen({ mode: 'at', at: tomorrow })}
                >
                  {m.tryTomorrow}
                </Button>
              ) : null}
              <Button className={buttons.secondary} onPress={openEditor}>
                {myRouteLabel}
              </Button>
            </div>
          </SheetFoot>
        )}
      </>
    )
  }

  // Comparing picks routes by id, and the full plan renumbers them: wait for it.
  const canCompare = complete && all.length >= 2
  return (
    <>
      <SheetHead>
        <HeadRow
          back={<BackLink to="/" />}
          // "My own route" and "compare" on the title's line, at its start where the thumb reaches (#33): a footer of
          // their own would cost the list a row.
          actions={
            canCompare && comparing ? null : (
              <>
                <Button className={buttons.pill} onPress={openEditor}>
                  {myRouteLabel}
                </Button>
                {canCompare ? (
                  <Button className={buttons.pill} onPress={() => setComparing(true)}>
                    {m.compare}
                  </Button>
                ) : null}
              </>
            )
          }
          title={m.routesN(all.length)}
          subtitle={
            <span className={styles.sub}>
              {m.planSub(time(plan.t0))}
              <InfoDialog label={m.howTimes.button} title={m.howTimes.title}>
                {m.howTimes.body.map((p) => (
                  <p key={p}>{p}</p>
                ))}
                <RankFormula />
                <WeightsForm />
              </InfoDialog>
            </span>
          }
        />
        {plan.timetableDate ? <p className={status.note}>{m.timetableFrom(day(plan.timetableDate))}</p> : null}
      </SheetHead>
      <SheetBody>
        <ul className={styles.cards}>
          <MyRouteStatus args={args} mine={mine} />
          {ranked.map((it) => (
            <ItinCard
              key={it.id}
              args={args}
              it={it}
              ins={insights[it.id]}
              rank={details.get(it.id)}
              active={it.id === active?.id}
              open={!comparing && (it.id === open || sameLines(it.id, open))}
              onOpen={setOpen}
              reco={it.id === reco?.id ? reco.why : null}
              comparing={comparing}
              picked={selected.includes(it.id)}
              pickable={selected.includes(it.id) || selected.length < 2}
            />
          ))}
        </ul>
        {complete ? null : (
          <>
            <p className={status.note}>{m.planningTransfers}</p>
            <div className={status.loadingLine} aria-hidden="true" />
          </>
        )}
      </SheetBody>
      {canCompare && comparing ? compareFoot : null}
      {active ? <ItineraryOnMap it={active} args={args} /> : null}
    </>
  )
}

/** How often a route card asks its boarding stop for live times (route cards refresh every 15 s). */
const BOARD_LIVE_POLL_MS = 15_000

/** Whether two suggestion ids (`<rank>-<lines>`, see planner.ts) name the same lines. */
const sameLines = (a: string, b: string | null) => !!b && a.slice(a.indexOf('-')) === b.slice(b.indexOf('-'))

/**
 * The strongest reason a route is recommended, plus "close call" when the runner-up is nearly as good.
 * When it arrives later than the runner-up, that comes first: "Arrives 4 min later, but …".
 */
function recoText(m: Messages, why: RecoWhy[]) {
  const one = (w: RecoWhy): string => {
    switch (w.kind) {
      case 'earlier':
        return m.recoWhy.earlier(w.min)
      case 'later':
        return m.recoWhy.later(w.min, null)
      case 'missRisk':
        return m.recoWhy.missRisk(w.pct, itinLabel(m, w.other))
      case 'steadier':
        return m.recoWhy.steadier
      case 'fewerTransfers':
        return m.recoWhy.fewerTransfers
      case 'noTransfer':
        return m.recoWhy.noTransfer
      case 'transfer':
        return m.recoWhy.transfer
      case 'direct':
        return m.recoWhy.direct(w.leaveLater)
      case 'overall':
        return m.recoWhy.overall
      case 'close':
        return m.recoWhy.close(itinLabel(m, w.other))
    }
  }
  const close = why.find((w) => w.kind === 'close')
  const later = why.find((w) => w.kind === 'later')
  const main = why.find((w) => w.kind !== 'close' && w.kind !== 'later' && w.kind !== 'overall')
  const head = later ? m.recoWhy.later(later.min, main ? one(main) : null) : one(main ?? why[0]!)
  return [head, close && one(close)].filter((x) => !!x).join(' · ')
}

/**
 * One route: its parts on a time line (walk, line, line), the trip time, when you leave the stop and
 * arrive, and at most one fact worth knowing. The full breakdown sits behind the "i" next to the time.
 * The whole card (a stretched button) shows the route on the map; the "i" and compare buttons sit above it.
 */
function ItinCard(props: {
  args: PlanSearch
  it: Itinerary
  ins: Insights | null | undefined
  /** Its ranking score and terms, once its insights are in. */
  rank: RankDetail | undefined
  active: boolean
  /** Opened into its steps, under the card. */
  open: boolean
  onOpen: (id: string | null) => void
  /** Why this card is the recommended one; null on the others. */
  reco: RecoWhy[] | null
  /** Compare mode: pressing the card picks it, and a picked card is styled as picked. */
  comparing: boolean
  picked: boolean
  /** False once two other routes are picked: compare takes exactly two. */
  pickable: boolean
}) {
  const { args, it, ins, rank, active, open, onOpen, reco, comparing, picked, pickable } = props
  const mine = it.id.startsWith('my-')
  const { m, time } = useI18n()
  const name = useName()
  const setActiveItin = useStore((s) => s.setActiveItin)
  const toggleSelect = useStore((s) => s.toggleSelect)
  const first = it.legs[0]!
  const trip = measuredTrip(it, ins)
  const board = time(ins?.liveEstimate?.parts[0]?.board ?? first.board.time)
  const arrive = time(trip.arrive)
  const fact = keyFact(m, ins)
  // The boarding stop's live ETAs (stopLive), so "comes in N min" shows within a second or two
  // instead of waiting for the route's history (#68). Only when leaving now.
  const nearNow = useStore((s) => s.when.mode === 'now')
  const askLive = nearNow && !ins?.legs[0]?.live?.etas.length
  const boardLive = useQuery({
    ...queries.stopLive(first.board.code),
    refetchInterval: pollLive(BOARD_LIVE_POLL_MS),
    enabled: askLive,
  })
  const live = liveArrival(m, ins, it, boardLive.data)
  // Still asking: a green placeholder where the live time goes, so the rider knows it is coming.
  const liveLoading = !live && askLive && liveAsking(boardLive)
  // An announced change on one of its rides (detour, cancelled stop) comes before every other fact.
  const { data: allAlerts } = useQuery(queries.alerts())
  const itAlerts = allAlerts ? alertsForItinerary(allAlerts, it) : []
  return (
    <li
      className={cx(styles.card, active && !comparing && styles.active)}
      data-itin={it.id}
      data-open={open && !comparing ? '' : undefined}
      data-my-route={mine ? 'ok' : undefined}
      data-picked={comparing && picked ? '' : undefined}
      data-unpickable={comparing && !pickable ? '' : undefined}
      data-comparing={comparing ? '' : undefined}
    >
      {reco || mine ? (
        <p className={styles.reco}>
          {mine ? <span className={styles.myBadge}>{m.myRoute.badge}</span> : null}
          {reco ? <span className={styles.recoBadge}>{m.recommended}</span> : null}
          {reco ? <span className={styles.recoWhy}>{recoText(m, reco)}</span> : null}
        </p>
      ) : null}
      <div className={styles.top}>
        <Timeline it={it} ins={ins} />
        <Duration it={it} ins={ins} rank={rank} />
      </div>
      <ToggleButton
        className={styles.show}
        // On when its route is the one on the map. Compare mode: the same button picks the card for comparing instead of showing it on the map.
        isSelected={comparing ? picked : active}
        aria-label={comparing ? m.compareThis(itinLabel(m, it)) : undefined}
        aria-expanded={comparing ? undefined : open}
        isDisabled={comparing && !pickable}
        title={comparing && !pickable ? m.compareMax : undefined}
        onChange={() => {
          if (comparing) return toggleSelect(it.id)
          if (open) return onOpen(null)
          setActiveItin(it.id)
          onOpen(it.id)
          // The route shows on the map and its card with its steps in the sheet, the other results folded away: the
          // sheet comes to half height (down from full, up from folded) and the map frames the route above it.
          const s = useStore.getState()
          if (s.snap !== 'half') {
            setSheetHeight(sheetHeights().half)
            s.setSnap('half')
          }
          requestAnimationFrame(() =>
            document.querySelector(`[data-itin="${CSS.escape(it.id)}"]`)?.scrollIntoView({ block: 'start' }),
          )
        }}
        data-part="when"
        data-press-whole
      >
        <span className={styles.times}>
          <span className="sr-only">{m.tripTimes(board, arrive)}</span>
          <span aria-hidden="true" className={styles.clock}>
            <bdi>{board}</bdi>
            <ArrowIcon size={14} />
            <bdi>{arrive}</bdi>
          </span>
        </span>
        <span className={styles.boardAt}>{m.boardAt(name(first.board.name))}</span>
      </ToggleButton>
      <AlertNote alerts={itAlerts} />
      <div className={styles.foot}>
        {fact || live || liveLoading ? (
          // The live arrival first, always: when the bus reaches the stop is what a rider looks for.
          <div className={styles.facts}>
            {liveLoading ? (
              <p className={styles.fact} data-tone="live">
                <span className="sr-only">{m.liveChecking}</span>
                <span className={cx(status.liveFlickerBar, styles.liveLoading)} aria-hidden="true" />
              </p>
            ) : null}
            {[live, fact].map((f) =>
              f ? (
                <p key={f.tone + f.text} className={styles.fact} data-tone={f.tone}>
                  {f.text}
                </p>
              ) : null,
            )}
          </div>
        ) : ins === undefined ? (
          <span className={cx(status.loadingLine, styles.factLoading)} aria-hidden="true" />
        ) : (
          <span />
        )}
        {mine ? <RemoveMyRoute args={args} /> : null}
      </div>
      {open ? <RouteSteps it={it} ins={ins} /> : null}
      {/* Compare mode: a plain circle in the card's bottom corner, out of the layout so nothing moves. */}
      {comparing ? <span className={styles.pickMark} aria-hidden="true" /> : null}
    </li>
  )
}

/** Trip time from measured data: live estimate now, else the usual time on past days. The timetable only as a last resort. */
function Duration({ it, ins, rank }: { it: Itinerary; ins: Insights | null | undefined; rank?: RankDetail }) {
  const { m } = useI18n()
  const t = measuredTrip(it, ins)
  return (
    <span className={styles.duration} data-source={t.source}>
      <span className={styles.minutesRow}>
        {/* The big minutes run to the destination: said right above them, so they aren't read as when the bus comes. */}
        <span className={styles.timeCol}>
          <span className={styles.toDest}>{m.toDest}</span>
          <span className={styles.timeLine}>
            <span className={cx(textStyles.num, styles.minutes)}>{t.min ?? '…'}</span>
            <span className={styles.unit}>{m.minutes}</span>
          </span>
        </span>
        {/* Always there: while past days' times are still coming, it says so and explains the rest. */}
        <InfoDialog className={styles.info} label={m.details.button(t.min)} title={m.details.title}>
          <Details it={it} ins={ins ?? null} rank={rank} loading={ins === undefined} />
        </InfoDialog>
      </span>
      {t.source === 'loading' ? <span className={styles.source}>{m.durSource.loading}</span> : null}
    </span>
  )
}

/** What the trip time is made of, and how it was measured. Shown in the card's "i" dialog. */
function Details({
  it,
  ins,
  rank,
  loading = false,
}: {
  it: Itinerary
  ins: Insights | null
  rank?: RankDetail
  loading?: boolean
}) {
  const { m, time } = useI18n()
  const stopName = useName()
  const s = ins?.summary
  const name = (l: { mode: Mode; line: string }) => lineName(m, l.mode, l.line)
  const mins = (x: number | null | undefined) => (x == null ? null : m.minutesN(Math.round(x)))
  const l0 = ins?.legs[0]
  const delay = l0?.history.delay
  const walk = it.walkMeters.reduce((a, b) => a + b, 0)
  const days = s?.daysWithData ?? 0
  return (
    <>
      <TimeEquation it={it} ins={ins} loading={loading} />
      {rank ? <RankEquation it={it} rank={rank} /> : null}
      {ins?.liveEstimate ? <InfoNote label={m.details.liveHead}>{m.details.live}</InfoNote> : null}
      {s?.typicalMin != null ? (
        <InfoNote label={m.details.pastHead}>
          {(ins!.basis === 'weekday' ? m.details.basisWeekday : m.details.basisDaily)(days, time(it.leave))}
        </InfoNote>
      ) : (
        <InfoNote label={m.details.pastHead}>{loading ? m.details.checking : m.details.noData}</InfoNote>
      )}
      <InfoRows
        rows={[
          s?.typicalMin != null && [m.details.usual, mins(s.typicalMin)],
          s?.badDayMin != null && [m.details.badDay, mins(s.badDayMin)],
          s?.bestMin != null && [m.details.best, mins(s.bestMin)],
          !!l0 &&
            !!delay && [`${m.details.typicalDelay} (${name(l0)})`, m.minutesN(Math.max(0, Math.round(delay.p50 / 60)))],
          !!it.transfers &&
            !!it.legs[1] && [m.details.transferAt, <bdi key="t">{stopName(it.legs[1].board.name)}</bdi>],
          s?.transferWaitMin != null && [m.details.transferWait, mins(s.transferWaitMin)],
          s?.reliability != null &&
            s.reliability < 1 && [m.details.missed, m.details.nOf(Math.round((1 - s.reliability) * days), days)],
          [m.details.walk, m.meters(walk)],
        ]}
      />
      {ins?.legs
        .filter((l) => !l.gps)
        .map((l) => (
          <p key={l.line}>{m.details.noGps(name(l))}</p>
        ))}
    </>
  )
}

/** The trip time as a sum of its parts, door to door: each number with what it is under it. */
function TimeEquation({ it, ins, loading }: { it: Itinerary; ins: Insights | null; loading: boolean }) {
  const { m } = useI18n()
  const { parts, total } = tripBreakdown(it, loading ? undefined : ins)
  const label = (p: (typeof parts)[number]) =>
    p.kind === 'ride'
      ? lineName(m, it.legs[p.leg!]!.route.mode, it.legs[p.leg!]!.route.short_name)
      : p.kind === 'walk'
        ? m.details.walkTerm
        : m.details.waitTerm
  const term = (op: string | null, min: number, under: string) => (
    // The operator and its term stay together: a long sum wraps only before an operator.
    <span className={styles.group}>
      {op ? <Tex tex={op} /> : null}
      <span className={styles.term}>
        <Tex tex={String(min)} />
        <small>{under}</small>
      </span>
    </span>
  )
  return (
    <InfoNote label={m.details.timeHead}>
      <span className={styles.equation}>
        {parts.map((p, i) => (
          <Fragment key={i}>{term(i ? '+' : null, p.min, label(p))}</Fragment>
        ))}
        {term('=', total, m.minutes)}
      </span>
    </InfoNote>
  )
}

/** The ranking score as a formula, then what each letter in it stands for. */
function RankFormula() {
  const { m } = useI18n()
  return (
    <section className={styles.formula}>
      <InfoNote label={m.howTimes.rankHead}>{m.howTimes.rankNote}</InfoNote>
      <Tex
        block
        tex={String.raw`\begin{aligned}
          S = A &+ w_b\,(T_{\text{busy}} - T_{\text{usual}}) \\
          &+ \textstyle\sum (1 - p)\,h \\
          &+ w_w\,t + w_c\,n \\
          &+ \min(c,\; w_d\,d)
        \end{aligned}`}
      />
      <dl className={styles.legend}>
        {m.howTimes.symbols.map(([tex, meaning]) => (
          <div key={tex}>
            <dt>
              <Tex tex={tex} />
            </dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Weights print as written ("0.25"), not as a long float. */
const num = (x: number) => String(Math.round(x * 100) / 100)

/** The ranking score's terms: the expected arrival, then each minute added for a risk, then the total. */
function RankEquation({ it, rank }: { it: Itinerary; rank: RankDetail }) {
  const { m, time } = useI18n()
  const weights = useStore((s) => s.weights)
  const { facts, parts } = rank
  const line = (k: number) => {
    const leg = it.legs[k + 1]
    return leg ? lineName(m, leg.route.mode, leg.route.short_name) : ''
  }
  /** A term's name, with its arithmetic under it. */
  const term = (name: string, tex?: string) => (
    <>
      {name}
      {tex ? (
        <span className={styles.working}>
          <Tex tex={tex} />
        </span>
      ) : null}
    </>
  )
  const plus = (min: number) => (
    <>
      <Tex tex={`+${num(min)}`} /> {m.minutes}
    </>
  )
  const clock = (iso: string) => <Tex tex={`\\text{${time(iso)}}`} />
  return (
    <>
      <InfoNote label={m.details.rankHead}>{m.details.lowestWins}</InfoNote>
      <div className={styles.equationRows}>
        <InfoRows
          rows={[
            [m.details.arrive(m.durSource[facts.source]), clock(facts.arrive)],
            facts.badDayExtraMin != null &&
              parts.badDayMin > 0 && [
                term(m.details.badDayTerm, `${num(weights.badDay)} \\times ${Math.round(facts.badDayExtraMin)}`),
                plus(parts.badDayMin),
              ],
            ...parts.transfers.map((t, k) =>
              t.safe
                ? ([term(m.details.safeTerm(line(k), Math.round(t.headwayMin))), plus(0)] as const)
                : t.successRate != null && t.min > 0
                  ? ([
                      term(
                        m.details.missTerm(line(k)),
                        `${100 - Math.round(t.successRate * 100)}\\% \\times ${Math.round(t.headwayMin)}`,
                      ),
                      plus(t.min),
                    ] as const)
                  : null,
            ),
            parts.walkMin > 0 && [
              term(m.details.walkWTerm, `${num(weights.walk)} \\times ${Math.round(facts.walkMin)}`),
              plus(parts.walkMin),
            ],
            parts.transferMin > 0 && [
              term(m.details.transferWTerm, `${num(weights.transfer)} \\times ${parts.transfers.length}`),
              plus(parts.transferMin),
            ],
            parts.directMin > 0 && [m.details.directTerm, plus(parts.directMin)],
            [m.details.score, clock(new Date(rank.score).toISOString())],
          ]}
        />
      </div>
    </>
  )
}
