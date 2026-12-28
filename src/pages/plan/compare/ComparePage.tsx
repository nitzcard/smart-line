import { useQuery } from '@tanstack/react-query'
import { Navigate, useSearch } from '@tanstack/react-router'
import type { CSSProperties, ReactNode } from 'react'
import { Tab, TabList, TabPanel, Tabs } from 'react-aria-components'
import { AriaLocale } from '../../../ui/AriaLocale'
import { Chain, Chip } from '../../../components/Chip'
import { Segmented } from '../../../ui/Segmented'
import segmented from '../../../ui/Segmented.module.css'
import { InfoDialog } from '../../../ui/InfoDialog'
import { BackLink } from '../../../components/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../../components/Sheet'
import { useI18n } from '../../../i18n/useI18n'
import { cx } from '../../../lib/cx'
import { CMP_COLORS, cssColor } from '../../../lib/lineColor'
import { MIN, ms, pct } from '../../../lib/format'
import { rankSuggestions } from '../../../lib/itinerary'
import { itinLabel, lineName } from '../../../lib/labels'
import { parseVia, tripOf, type CompareSearch, type PlanSearch } from '../../../lib/nav'
import { queries, useInsights, useMyRoute } from '../../../lib/queries'
import { useStore } from '../../../store'
import type { Basis, Insights, Itinerary, ReplayDay } from '../../../types'
import { CompareRace } from './CompareRace'
import { CompareOnMap } from '../ItineraryOnMap'
import styles from './ComparePage.module.css'
import { PlanningView } from '../StatusViews'

const walkSum = (it: Itinerary) => it.walkMeters.reduce((a, b) => a + b, 0)

/** Route component for /plan/compare, loaded lazily (it pulls in react-aria). */
export function CompareRoute() {
  return (
    <AriaLocale>
      <ComparePage search={useSearch({ from: '/app/plan/compare' })} />
    </AriaLocale>
  )
}

/** /plan/compare: two chosen itineraries side by side, "now" (live, risk-adjusted) and "past days" (replayed). */
export function ComparePage({ search }: { search: PlanSearch & CompareSearch }) {
  const { m } = useI18n()
  const { data: plan } = useQuery(queries.plan(tripOf(search)))
  const basis = useStore((s) => s.basis)
  const tab = useStore((s) => s.cmpTab)
  const setCmpTab = useStore((s) => s.setCmpTab)
  const mine = useMyRoute(tripOf(search), parseVia(search.via))
  const its = [...(mine.data?.itineraries ?? []), ...(plan?.itineraries ?? [])]
  const A = its.find((i) => i.id === search.a)
  const B = its.find((i) => i.id === search.b)
  const pair = A && B ? [A, B] : []
  const insights = useInsights(pair, basis)
  const { a, b, ...planSearch } = search
  if (!plan || (search.via && mine.isPending))
    return <PlanningView back={<BackLink to="/plan" search={planSearch} />} />
  // A link whose routes the plan no longer has (opened later, the plan ranks anew): back to the plan's list.
  if (!A || !B) return <Navigate to="/plan" search={planSearch} replace />
  const ia = insights[a]
  const ib = insights[b]
  const props = { A, B, ia, ib, loading: ia === undefined || ib === undefined }

  return (
    <Tabs
      className={styles.tabs}
      selectedKey={tab}
      onSelectionChange={(k) => setCmpTab(k === 'past' ? 'past' : 'live')}
    >
      <CompareOnMap A={A} B={B} args={planSearch} />
      <SheetHead>
        <HeadRow
          title={m.compareTitle}
          back={<BackLink to="/plan" search={planSearch} />}
          titleInfo={
            <InfoDialog label={m.howCompare.button} title={m.howCompare.title}>
              {m.howCompare.body.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </InfoDialog>
          }
        />
        <TabList className={cx(segmented.group, styles.tabList)} aria-label={m.compareKind}>
          <Tab id="live" className={segmented.tab}>
            {m.tabNow}
          </Tab>
          <Tab id="past" className={segmented.tab}>
            {m.tabPast}
          </Tab>
        </TabList>
      </SheetHead>
      <SheetBody>
        <TabPanel id="live">
          <LiveCompare {...props} />
        </TabPanel>
        <TabPanel id="past">
          <PastCompare {...props} basis={basis} />
        </TabPanel>
      </SheetBody>
    </Tabs>
  )
}

interface CmpProps {
  A: Itinerary
  B: Itinerary
  ia: Insights | null | undefined
  ib: Insights | null | undefined
  loading: boolean
}

/** Two route columns; each metric is a caption over its two values. `best` tints the recommended column. */
function CmpTable({ A, B, best, children }: { A: Itinerary; B: Itinerary; best?: 'a' | 'b'; children: ReactNode }) {
  const { m } = useI18n()
  const col = (it: Itinerary, k: 'a' | 'b') => (
    <th scope="col" className={styles.colHead} style={{ '--cmp': CMP_COLORS[k === 'a' ? 0 : 1] } as CSSProperties}>
      {best === k ? <span className={styles.bestBadge}>{m.recommended}</span> : null}
      <Chain it={it} withWalk={false} centered />
    </th>
  )
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <td className={styles.corner} />
          {col(A, 'a')}
          {col(B, 'b')}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  )
}

const DASH = '—'
type Cell = { s: ReactNode; n?: number | null }

function Row({ name, a, b, better }: { name: string; a: Cell; b: Cell; better?: 'low' | 'high' }) {
  let wa = false
  let wb = false
  if (better && a.n != null && b.n != null && a.n !== b.n) {
    const aWins = better === 'low' ? a.n < b.n : a.n > b.n
    wa = aWins
    wb = !aWins
  }
  return (
    <tr>
      <th scope="row">{name}</th>
      <td className={wa ? styles.win : undefined}>
        <span>{a.s}</span>
      </td>
      <td className={wb ? styles.win : undefined}>
        <span>{b.s}</span>
      </td>
    </tr>
  )
}

function LiveCompare({ A, B, ia, ib, loading }: CmpProps) {
  const { m, time } = useI18n()
  // The same ranking as the plan screen: fewest transfers, then risk score.
  const ins = { [A.id]: ia, [B.id]: ib }
  const aWins = rankSuggestions([A, B], ins)[0] === A
  const [W, Wi, Li] = aWins ? [A, ia, ib] : [B, ib, ia]
  // Minutes the winner is faster: by risk score when both have one, else by the timetable's arrivals. Zero
  // ("about the same") when it won on being more direct while arriving a little later.
  const L = aWins ? B : A
  const gap = Wi && Li ? Li.score - Wi.score : ms(L.arrive) - ms(W.arrive)
  const diff = Math.max(0, Math.round(gap / MIN))
  // The server only estimates live arrival for trips leaving around now.
  const hasLive = !!(ia?.liveEstimate || ib?.liveEstimate)
  // Only reasons the table below can't show at a glance; arrival and trip times are rows there.
  const why: string[] = []
  if (Li?.summary.transferWaitMin != null && Li.summary.transferWaitMin > 8)
    why.push(m.why.weakTransfer(Li.summary.transferWaitMin))
  for (const l of Li?.legs ?? [])
    if (l.live?.congestion === 'heavy') why.push(m.why.stuck(lineName(m, l.mode, l.line), pct(l.live.speedRatio)))
  for (const l of Wi?.legs ?? [])
    if (l.live?.congestion === 'heavy') why.push(m.why.alsoSlow(lineName(m, l.mode, l.line)))

  const cell = (fn: (it: Itinerary, i: Insights | null | undefined) => Cell) => [fn(A, ia), fn(B, ib)] as const
  const rows: {
    name: string
    cells: readonly [Cell, Cell]
    better?: 'low' | 'high'
  }[] = [
    {
      name: m.rows.liveArrive,
      cells: cell((_, i) => ({
        s: i?.liveEstimate ? time(i.liveEstimate.arrive) : i === undefined ? '…' : DASH,
        n: i?.liveEstimate ? ms(i.liveEstimate.arrive) : null,
      })),
      better: 'low',
    },
    {
      name: m.rows.firstVehicle,
      cells: cell((it, i) => {
        const e = i?.legs[0]?.live?.etas[0]
        return {
          s: (
            <>
              {time(e ? e.eta : it.legs[0]!.board.time)}
              <small>{e ? m.live : m.scheduled}</small>
            </>
          ),
        }
      }),
    },
    {
      name: m.rows.speedNow,
      cells: cell((it, i) => {
        if (!i) return { s: i === undefined ? '…' : DASH }
        if (!i.legs.some((l) => l.live?.speedRatio)) return { s: DASH }
        return {
          s: (
            <span className={styles.speedGrid}>
              {i.legs.map((l, k) => (
                <span className={styles.speedRow} key={l.line}>
                  <Chip route={it.legs[k]?.route ?? { mode: l.mode, short_name: l.line }} small />
                  <span className="sr-only">{lineName(m, l.mode, l.line)}</span>
                  <bdi className={styles.speedVal}>{l.live?.speedRatio ? pct(l.live.speedRatio) : DASH}</bdi>
                </span>
              ))}
            </span>
          ),
        }
      }),
    },
    {
      name: m.rows.typical,
      cells: cell((_, i) => ({
        s: i?.summary.typicalMin != null ? m.minutesN(Math.round(i.summary.typicalMin)) : DASH,
        n: i?.summary.typicalMin,
      })),
      better: 'low',
    },
    {
      name: m.rows.badDay,
      cells: cell((_, i) => ({
        s: i?.summary.badDayMin != null ? m.minutesN(Math.round(i.summary.badDayMin)) : DASH,
        n: i?.summary.badDayMin,
      })),
      better: 'low',
    },
    {
      name: m.rows.typicalDelay,
      cells: cell((_, i) => {
        const d = i?.legs[0]?.history.delay
        return {
          s: d ? m.minutesN(Math.max(0, Math.round(d.p50 / 60))) : DASH,
          n: d ? Math.max(0, d.p50) : null,
        }
      }),
      better: 'low',
    },
    {
      name: m.rows.transfer,
      cells: cell((it, i) => ({
        s: it.transfers
          ? i?.summary.transferWaitMin != null
            ? m.minutesN(i.summary.transferWaitMin)
            : m.noData
          : m.noTransfer,
        n: it.transfers ? (i?.summary.transferWaitMin ?? null) : 0,
      })),
      better: 'low',
    },
    {
      name: m.rows.walk,
      cells: cell((it) => ({ s: m.meters(walkSum(it)), n: walkSum(it) })),
      better: 'low',
    },
  ]

  // A row with nothing on either side is noise; once loaded, drop it.
  const shown = rows.filter((r) => !(r.cells[0].s === DASH && r.cells[1].s === DASH))

  const best = loading ? undefined : W === A ? 'a' : 'b'

  return (
    <>
      <section className={styles.verdict} aria-live="polite">
        {loading ? (
          <p className={styles.verdictSub}>{m.calculating}</p>
        ) : (
          <>
            <h3 className={styles.verdictHead}>
              <Chain it={W} withWalk={false} />
              <span className="sr-only">{itinLabel(m, W)}: </span>
              <span>{hasLive ? m.verdictNow : m.verdictPlanned}</span>
            </h3>
            <p className={styles.verdictSub}>
              {W.transfers < L.transfers ? m.recoWhy.fewerTransfers : m.verdictDiff(diff)}
            </p>
          </>
        )}
        <CompareRace A={A} B={B} ia={ia} ib={ib} best={best} />
        {why.length ? (
          <ul>
            {why.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
      </section>
      <CmpTable A={A} B={B} best={best}>
        {shown.map((r) => (
          <Row key={r.name} name={r.name} a={r.cells[0]} b={r.cells[1]} better={r.better} />
        ))}
      </CmpTable>
      <p className={styles.footNote}>{m.footNow}</p>
    </>
  )
}

function PastCompare({ A, B, ia, ib, loading, basis }: CmpProps & { basis: Basis }) {
  const { m, time, day } = useI18n()
  const setBasis = useStore((s) => s.setBasis)
  const ra = ia?.replay ?? []
  const rb = ib?.replay ?? []
  const byDayA = new Map(ra.map((r) => [r.day, r]))
  const byDayB = new Map(rb.map((r) => [r.day, r]))
  const days = [...new Set([...byDayA.keys(), ...byDayB.keys()])].toSorted().toReversed()
  const cell = (r: ReplayDay | undefined): ReactNode => {
    if (!r) return DASH
    if (!r.ok) return <small>{r.reason === 'no-data' ? m.noData : m.noBus}</small>
    return (
      <>
        {r.estimated ? '~' : ''}
        {m.minutesN(r.totalMin ?? 0)}
        <small>{m.arriveAt(time(r.arrive))}</small>
      </>
    )
  }
  const perDay = days.map((d) => {
    const a = byDayA.get(d)
    const b = byDayB.get(d)
    const na = a?.ok ? (a.totalMin ?? null) : null
    const nb = b?.ok ? (b.totalMin ?? null) : null
    return {
      d,
      a,
      b,
      aw: na != null && (nb == null || na < nb),
      bw: nb != null && (na == null || nb < na),
    }
  })
  const wa = perDay.filter((r) => r.aw).length
  const wb = perDay.filter((r) => r.bw).length
  const rows = perDay.map(({ d, a, b, aw, bw }) => (
    <tr key={d}>
      <th scope="row">{day(d)}</th>
      <td className={aw ? styles.win : undefined}>
        <span>{cell(a)}</span>
      </td>
      <td className={bw ? styles.win : undefined}>
        <span>{cell(b)}</span>
      </td>
    </tr>
  ))
  const verdict = wa === wb ? m.tie : m.fasterOn(itinLabel(m, wa > wb ? A : B), Math.max(wa, wb), days.length)
  const median = (i: Insights | null | undefined) =>
    i?.summary.typicalMin != null ? m.minutesN(Math.round(i.summary.typicalMin)) : DASH

  return (
    <>
      <div className={styles.basis}>
        <span className={styles.basisLabel}>{m.basis}</span>
        <Segmented
          variant="chips"
          label={m.basis}
          value={basis}
          onChange={setBasis}
          options={[
            { value: 'weekday', label: m.basisWeekday },
            { value: 'daily', label: m.basisDaily },
          ]}
        />
      </div>
      <p className={styles.pastVerdict} aria-live="polite">
        {loading ? m.replaying : m.ifYouLeft(time(A.leave), verdict)}
      </p>
      <CmpTable A={A} B={B} best={loading || wa === wb ? undefined : wa > wb ? 'a' : 'b'}>
        {rows.length ? (
          rows
        ) : (
          <tr className={styles.empty}>
            <td colSpan={3}>{loading ? m.loading : m.noData}</td>
          </tr>
        )}
        <Row
          name={m.median}
          a={{ s: median(ia), n: ia?.summary.typicalMin }}
          b={{ s: median(ib), n: ib?.summary.typicalMin }}
          better="low"
        />
      </CmpTable>
      <DotsChart ra={ra} rb={rb} A={A} B={B} />
      <p className={styles.footNote}>{m.footPast}</p>
    </>
  )
}

/** Each past day's trip time as a dot, one row per itinerary. Shorter trips sit at the reading start. */
function DotsChart({ ra, rb, A, B }: { ra: ReplayDay[]; rb: ReplayDay[]; A: Itinerary; B: Itinerary }) {
  const { m, dir } = useI18n()
  const va = ra.flatMap((r) => (r.ok && r.totalMin != null ? [r.totalMin] : []))
  const vb = rb.flatMap((r) => (r.ok && r.totalMin != null ? [r.totalMin] : []))
  const all = [...va, ...vb]
  if (!all.length) return null
  let lo = all[0]!
  let hi = all[0]!
  for (const v of all) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const [minV, maxV] = [lo, hi]
  lo -= 3
  hi += 3
  const W = 320
  const rtl = dir === 'rtl'
  // Axis runs between the labels (at the reading start) and the far edge.
  const near = rtl ? W - 72 : 72 // where the shortest trip goes
  const far = rtl ? 30 : W - 30
  const x = (v: number) => near + ((v - lo) / (hi - lo)) * (far - near)
  const labelX = rtl ? W - 2 : 2
  const anchor = rtl ? 'end' : 'start'
  // The routes' compare colours, as on the map and the column heads.
  const [ca, cb] = CMP_COLORS.map(cssColor) as [string, string]
  const label = (it: Itinerary) => it.legs.map((l) => l.route.short_name).join(m.legArrow)
  const dots = (vals: number[], y: number, c: string, k: string) =>
    vals.map((v, i) => (
      <circle
        key={`${k}${i}`}
        cx={x(v).toFixed(1)}
        cy={y}
        r={6}
        fill={c}
        fillOpacity={0.85}
        stroke="#fff"
        strokeWidth={1.5}
      />
    ))
  return (
    <figure className={styles.dotsFig}>
      <figcaption className={styles.dotsCaption}>{m.dotsCaption}</figcaption>
      <svg className={styles.dots} viewBox={`0 0 ${W} 84`} role="img" aria-label={m.dotsAria}>
        <text x={labelX} y={22} textAnchor={anchor}>
          {label(A)}
        </text>
        <text x={labelX} y={52} textAnchor={anchor}>
          {label(B)}
        </text>
        <line x1={near} x2={far} y1={18} y2={18} stroke="currentColor" strokeOpacity={0.15} />
        <line x1={near} x2={far} y1={48} y2={48} stroke="currentColor" strokeOpacity={0.15} />
        {dots(va, 18, ca, 'a')}
        {dots(vb, 48, cb, 'b')}
        <text x={x(minV)} y={78} textAnchor="middle">
          {m.minutesN(Math.round(minV))}
        </text>
        {maxV > minV ? (
          <text x={x(maxV)} y={78} textAnchor="middle">
            {m.minutesN(Math.round(maxV))}
          </text>
        ) : null}
      </svg>
    </figure>
  )
}
