import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useRef } from 'react'
import { mapApi } from '../map/mapApi'
import { endsChosen, NO_OVERLAY, resolvePoint, useStore, type Point } from '../store'
import type { Trip } from '../../shared/engine'
import { parseLl } from '../../shared/geo'
import { MODES } from '../../shared/types'
import type { LatLon, Mode, Plan, Route } from '../types'
import { isoToIsraelWall, israelWallToIso, parseAt } from './format'
import { useHistory } from './history'
import { queries } from './queries'

// URL search params of the app's screens. Values arrive as strings; these parse them into typed objects.

const str = (v: unknown) => (v == null || v === '' ? undefined : String(v))
const int = (v: unknown) => {
  const n = Number(v)
  return v == null || v === '' || !Number.isFinite(n) ? undefined : n
}

const llString = (p: LatLon) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`

/**
 * An end at "my location" not known yet: the plan screen opens at once with it, says it is finding the location,
 * and puts the coordinates in the address once the device reports them (see useLocatedPlan).
 */
const HERE = 'me'

/** /plan?from=lat,lon&to=lat,lon[&at=ISO][&fl=label][&tl=label][&via=line,line] */
export interface PlanSearch {
  /** `lat,lon`, or HERE while the device's location is still coming. */
  from: string
  to: string
  /** ISO departure time; absent = now. */
  at?: string
  fl?: string
  tl?: string
  /** The user's own route: line tokens in riding order, comma-separated ("18,5"). Planned separately from the suggestions. */
  via?: string
}

const NO_POINT: LatLon = { lat: Number.NaN, lon: Number.NaN }

/** The trip a /plan link asks for. An unreadable point stays NaN, which the Engine answers as `bad-input`. */
export const tripOf = (s: PlanSearch): Trip => ({
  from: parseLl(s.from) ?? NO_POINT,
  to: parseLl(s.to) ?? NO_POINT,
  time: s.at,
})
export const parsePlanSearch = (s: Record<string, unknown>): PlanSearch => ({
  from: str(s.from) ?? '',
  to: str(s.to) ?? '',
  at: parseAt(s.at),
  fl: str(s.fl),
  tl: str(s.tl),
  via: str(s.via),
})

/** The user's own route from the URL: line names in riding order. */
export const parseVia = (via: string | undefined) =>
  (via ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)

/** /plan/compare adds the two itinerary ids. */
export interface CompareSearch {
  a: string
  b: string
}
export const parseCompareSearch = (s: Record<string, unknown>): CompareSearch => ({
  a: str(s.a) ?? '',
  b: str(s.b) ?? '',
})

/** /line?ref&op&mode&name&to[&agency][&ride|&route][&stop]: enough to draw the header before the API answers. */
export interface LineSearch {
  ref: number
  op: number
  mode: Mode
  name: string
  to: string
  /** The destination's city (Route's `to_city`), when known. */
  city?: string
  agency?: string
  ride?: number
  route?: number
  /** Code of the stop the user came from, highlighted on the line. */
  stop?: number
  /** The line's direction (lineDirections), when the user switched it on the screen. */
  dir?: number
}
export const parseLineSearch = (s: Record<string, unknown>): LineSearch => ({
  ref: int(s.ref) ?? 0,
  op: int(s.op) ?? 0,
  mode: MODES.find((m) => m === s.mode) ?? 'bus',
  name: str(s.name) ?? '',
  to: str(s.to) ?? '',
  city: str(s.city),
  agency: str(s.agency),
  ride: int(s.ride),
  route: int(s.route),
  stop: int(s.stop),
  dir: int(s.dir),
})

/** The line currently shown, for the search button and the selected result. */
export function useOpenLine() {
  return useRouterState({
    select: (r) => (r.location.pathname === '/line' ? parseLineSearch(r.location.search) : null),
  })
}

export const lineSearch = (l: Route & { sample_ride_id?: number | null }, stopCode?: number): LineSearch => ({
  ref: l.line_ref,
  op: l.operator_ref,
  mode: l.mode,
  name: l.short_name,
  to: l.headsign,
  city: l.to_city || undefined,
  agency: l.agency || undefined,
  ride: l.sample_ride_id ?? undefined,
  route: l.sample_ride_id ? undefined : l.gtfs_route_id,
  stop: stopCode,
})

export const routeFromSearch = (s: LineSearch): Route => ({
  mode: s.mode,
  line_ref: s.ref,
  operator_ref: s.op,
  short_name: s.name,
  long_name: '',
  headsign: s.to,
  to_city: s.city,
  agency: s.agency ?? '',
  route_type: 3,
})

const urlLabel = (p: Point | null) => (p && !p.me ? (p.label ?? undefined) : undefined)

/** "Find routes": plan from the current trip ends and time, always fresh. */
function useRunPlan() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  /** `keepTrip`: leave the trip panel open (the ends were swapped). */
  return ({ keepTrip = false }: { keepTrip?: boolean } = {}) => {
    const s = useStore.getState()
    if (!endsChosen(s)) return s.showToast((m) => m.chooseBoth)
    const ends = { from: resolvePoint(s.from, s.me), to: resolvePoint(s.to, s.me) }
    const search: PlanSearch = {
      from: ends.from ? llString(ends.from) : HERE,
      to: ends.to ? llString(ends.to) : HERE,
      at: s.when.mode === 'at' && s.when.at ? israelWallToIso(s.when.at) : undefined,
      fl: urlLabel(s.from),
      tl: urlLabel(s.to),
    }
    // A plan for "now" is only true now: asking again replaces the cached one and its insights.
    // Named destinations count toward "frequent destinations" (a bare map point has no name to show).
    if (s.to && !s.to.me && s.to.label)
      useHistory.getState().record({ lat: s.to.lat, lon: s.to.lon, label: s.to.label })
    // The plan's key also matches its own-route plans (same trip plus `via`): drop them all, the quick direct-only
    // plan shown while it loads (else the old one shows again), and their insights.
    const planKeys = [queries.plan(tripOf(search)).queryKey, queries.planDirect(tripOf(search)).queryKey]
    const ids = new Set(
      planKeys
        .flatMap((queryKey) => qc.getQueriesData<Plan>({ queryKey }))
        .flatMap(([, p]) => p?.itineraries ?? [])
        .map((it) => it.id),
    )
    for (const queryKey of planKeys) qc.removeQueries({ queryKey })
    qc.removeQueries({
      queryKey: ['insights'],
      predicate: (q) => ids.has((q.queryKey[1] as { itinerary?: { id: string } } | undefined)?.itinerary?.id ?? ''),
    })
    useStore.setState({ selected: [], activeItin: null, overlay: NO_OVERLAY, tripOpen: keepTrip && s.tripOpen })
    fitEnds(ends.from, ends.to)
    // The trip change is already a step of its own (lib/back.ts): the plan it asks for takes that step's place.
    void navigate({ to: '/plan', search, replace: window.location.pathname === '/plan' })
  }
}

/** Both ends in view; only the known one while the other (my location) is still coming. */
function fitEnds(from: LatLon | null, to: LatLon | null) {
  if (from && to)
    mapApi.fit(
      [
        [from.lon, from.lat],
        [to.lon, to.lat],
      ],
      15,
    )
  else if (from ?? to) mapApi.ease([(from ?? to)!.lon, (from ?? to)!.lat], 15.5)
}

/**
 * A /plan address with an end at HERE: once the device's location comes, the same plan with its coordinates
 * (replacing the address, so Back skips the wait). Until then: `locating`, or `failed` when no fix came.
 */
export function useLocatedPlan(args: PlanSearch): 'locating' | 'failed' | null {
  const navigate = useNavigate()
  const me = useStore((s) => s.me)
  const failed = useStore((s) => s.meFailed && !s.locating)
  const waiting = args.from === HERE || args.to === HERE
  const locate = useEffectEvent(() => {
    if (!me) return
    const at = (v: string) => (v === HERE ? llString(me) : v)
    const search = { ...args, from: at(args.from), to: at(args.to) }
    fitEnds(parseLl(search.from), parseLl(search.to))
    void navigate({ to: '/plan', search, replace: true })
  })
  useEffect(() => {
    if (waiting && me) locate()
  }, [waiting, me])
  return !waiting ? null : failed && !me ? 'failed' : 'locating'
}

/**
 * No search button: every change to the trip (an end, a swap, the time) plans it again once both ends are
 * chosen. A start at "my location" that isn't known yet opens the plan screen at once, which waits there for it.
 */
export function useAutoPlan() {
  const req = useStore((s) => s.planReq)
  const ready = useStore(endsChosen)
  const runPlan = useEffectEvent(useRunPlan())
  const done = useRef(req.n)
  useEffect(() => {
    if (req.n === done.current || !ready) return
    const h = setTimeout(() => {
      done.current = req.n
      runPlan({ keepTrip: req.keepTrip })
    }, req.delay)
    return () => clearTimeout(h)
  }, [req, ready])
}

/**
 * Opening a /plan link (or going back to an earlier plan) shows that plan's trip ends and time in the
 * search card. Ends that already point at the same place (e.g. "my location") are left alone.
 */
export function useTripFromUrl({ from, to, at: atIso, fl, tl }: PlanSearch) {
  useEffect(() => {
    const s = useStore.getState()
    const patch: Partial<Pick<typeof s, 'from' | 'to' | 'when'>> = {}
    const sync = (end: 'from' | 'to', value: string, label: string | undefined) => {
      if (value === HERE) {
        if (!s[end]?.me) patch[end] = { me: true }
        return
      }
      const ll = parseLl(value)
      const cur = resolvePoint(s[end], s.me)
      if (ll && (!cur || llString(cur) !== llString(ll))) patch[end] = { ...ll, label: label ?? null }
    }
    sync('from', from, fl)
    sync('to', to, tl)
    const at = atIso ? isoToIsraelWall(atIso) : ''
    if ((s.when.mode === 'at' ? s.when.at : '') !== at)
      patch.when = at ? { mode: 'at', at } : { mode: 'now', at: s.when.at }
    if (Object.keys(patch).length) useStore.setState(patch)
  }, [from, to, atIso, fl, tl])
}

/** The same plan with another own route (or none), in place of the builder: Back undoes it. Drops the old one's selection. */
export function useSetVia(args: PlanSearch) {
  const navigate = useNavigate()
  return (via: string | undefined) => {
    const s = useStore.getState()
    const keep = (id: string | null) => (id && !id.startsWith('my-') ? id : null)
    useStore.setState({ selected: s.selected.filter((id) => !id.startsWith('my-')), activeItin: keep(s.activeItin) })
    void navigate({ to: '/plan', search: { ...args, via }, replace: true })
  }
}
