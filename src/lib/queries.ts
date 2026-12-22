import { useEffect, useState, useSyncExternalStore } from 'react'
import { QueryClient, notifyManager, queryOptions, useQueries, useQuery } from '@tanstack/react-query'
import type { Args, Operation, SearchPart, Trip } from '../../shared/engine'
import type { Basis, Itinerary, LngLat, Mode, RideStop, Route, Vehicle } from '../types'
import { ask } from './engine'
import { useStore } from '../store'
import type { InsightsById } from './itinerary'

/**
 * Live ETAs and positions: curlbus holds each stop 30 s and the Worker 10 s more, so asking every 10 s adds at most
 * 10 s to their age; asking faster would mostly get the same answer again, and every phone's calls count towards
 * curlbus's rate limit on our Worker (#67).
 */
const LIVE_POLL_MS = 10_000
/** How many failed tries in a row, with no live answer yet, before a stop's live times count as unavailable. */
const LIVE_TRIES = 2
/** The wait before trying again until then: short, as the rider is watching the times flicker. */
const LIVE_RETRY_MS = 3_000

/**
 * Whether a stop's live times (`stopLive`) are still being looked for: the times flicker. One failed try doesn't end
 * it, so they don't turn grey at once; after LIVE_TRIES it stays false while the polls go on quietly, so they don't
 * flicker and grey in turns at each one. The query's own `isPending` does both.
 */
export const liveAsking = (q: { data: unknown; errorUpdateCount: number }) =>
  q.data === undefined && q.errorUpdateCount < LIVE_TRIES

/** How long a stop's times flicker on after its own live answer, waiting for the other stops' to stop with them. */
const TOGETHER_MS = 5_000

const onQueries = (changed: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed))
const someStopAsking = () =>
  queryClient
    .getQueryCache()
    .findAll({ queryKey: ['stopLive'], type: 'active' })
    .some((q) => liveAsking(q.state))

/**
 * `asking` (liveAsking), held on until every stop on screen has its live answer, so all the times stop flickering at
 * the same moment, not stop by stop. Holds the flicker only: an answer's minutes show at once. One slow stop holds
 * the others for TOGETHER_MS at most.
 */
export function useAskingTogether(asking: boolean) {
  const others = useSyncExternalStore(onQueries, someStopAsking)
  const [held, setHeld] = useState(asking)
  if (asking && !held) setHeld(true)
  if (!asking && held && !others) setHeld(false)
  const waiting = held && !asking
  useEffect(() => {
    if (!waiting) return
    const t = setTimeout(() => setHeld(false), TOGETHER_MS)
    return () => clearTimeout(t)
  }, [waiting])
  return asking || (held && others)
}

/** Asks for live times every `ms`, sooner after a failed try while they're still being looked for. */
export const pollLive = (ms: number) => (q: { state: { data: unknown; errorUpdateCount: number } }) =>
  q.state.errorUpdateCount && liveAsking(q.state) ? LIVE_RETRY_MS : ms

export const queryClient = new QueryClient({
  defaultOptions: {
    // The Engine already retries Stride; one more try here covers a flaky connection.
    queries: { retry: 1, staleTime: 10_000 },
  },
})

/**
 * One Operation as a query. Its cache key is always `[operation, args]`, so a key can be rebuilt (or matched,
 * since TanStack matches keys by their leading part) from the same arguments. `keyArgs` stands in for `args`
 * when they are too big to hash on every render (traffic paths).
 */
const operation = <O extends Operation>(op: O, args: Args<O>, keyArgs: unknown = args) => ({
  queryKey: [op, keyArgs] as const,
  // A refetch of data already on screen is quiet: no "still loading" notice for it.
  queryFn: ({ signal, queryKey }: { signal: AbortSignal; queryKey: readonly unknown[] }) =>
    ask(op, args, signal, { quiet: queryClient.getQueryData(queryKey) !== undefined }),
})

/** Every query the UI makes, with its refresh rate in one place. */
export const queries = {
  /**
   * Announced service changes (lines, stops). The Edge refreshes them every 5 minutes; a failure just shows none.
   * Always quiet: nothing on screen waits for them, so they never bring up the "still loading" notice.
   */
  alerts: () =>
    queryOptions({
      queryKey: ['alerts', {}] as const,
      queryFn: ({ signal }) => ask('alerts', {}, signal, { quiet: true }),
      staleTime: 5 * 60_000,
      refetchInterval: 5 * 60_000,
      retry: false,
    }),

  /** The address at a point (the caller rounds it, so a jittery location fix doesn't refetch). */
  reverse: (lat: number, lon: number, lang: string) =>
    queryOptions({ ...operation('reverse', { lat, lon, lang }), staleTime: Infinity, retry: false }),

  /**
   * One part of a search (stops, places or lines), each its own query so each shows when it comes. `place`: a
   * start or destination; `line`: a line or a stop. `near` (rounded by the caller) puts the closest lines first.
   */
  search: (text: string, lang: string, kind: 'place' | 'line', part: SearchPart, near?: { lat: number; lon: number }) =>
    queryOptions({ ...operation('search', { text, kind, part, lang, near }), staleTime: 5 * 60_000, retry: false }),

  /** The stops nearest a point (our files, at once), nearest first. */
  nearStops: (lat: number, lon: number) =>
    queryOptions({ ...operation('nearStops', { lat, lon, radius: 500 }), staleTime: Infinity }),

  /** A stop's lines from the timetable (merge with stopLive: mergeStopLines). Refreshed every 30s. */
  stop: (code: number) => queryOptions({ ...operation('stop', { code }), refetchInterval: 30_000 }),

  /** Every line that picks up at a stop today (no times). The day's lines don't change. */
  stopDayLines: (code: number) =>
    queryOptions({ ...operation('stopDayLines', { code }), staleTime: 3600_000, retry: false }),
  /** A stop's lines from its live arrivals alone. Refreshed every 10 s. */
  stopLive: (code: number) =>
    queryOptions({ ...operation('stopLive', { code }), refetchInterval: pollLive(LIVE_POLL_MS), retry: false }),

  /** A line's stops and path. A ride's stops don't change: asked again only while the list isn't published. */
  line: (args: Args<'line'>) =>
    queryOptions({
      ...operation('line', args),
      staleTime: Infinity,
      refetchInterval: (q) => (q.state.data?.stops.length ? false : 15_000),
    }),

  /** A line's stops and path from our files: shown at once, until `line` brings the ride's. They don't change. */
  lineLocal: (args: Args<'lineLocal'>) =>
    queryOptions({ ...operation('lineLocal', args), staleTime: Infinity, retry: false }),

  /** A line's directions from our files. They don't change. */
  lineDirections: (args: Args<'lineDirections'>) =>
    queryOptions({ ...operation('lineDirections', args), staleTime: Infinity, retry: false }),

  /** A line's stops from our files alone (Home's starred lines). They don't change. */
  lineStops: (lineRef: number) =>
    queryOptions({ ...operation('lineStops', { lineRef }), staleTime: Infinity, retry: false }),

  /** A line's departures from one stop today. Live estimates ride along: refreshed every 30s. */
  timetable: (args: Args<'timetable'>) => queryOptions({ ...operation('timetable', args), refetchInterval: 30_000 }),

  /** Live vehicles of a line (the line screen, the plan map). Vehicles move: refreshed every 15s. */
  vehicles: (lineRef: number, operatorRef: number) =>
    queryOptions({ ...operation('vehicles', { lineRef, operatorRef }), refetchInterval: 15_000 }),
  /** The same line's buses where they are now (curlbus, at a few of its stops). Merge: mergeVehicles. */
  /** A line's buses on their way to `stop` (your stop); without one, a few stops along the line. */
  vehiclesLive: (lineRef: number, stop?: number) =>
    queryOptions({ ...operation('vehiclesLive', { lineRef, stop }), refetchInterval: LIVE_POLL_MS, retry: false }),

  /** When a tapped bus really left. Once known it stays; until then asked again every minute. */
  rideDeparted: (r: Pick<Route, 'line_ref' | 'operator_ref'>, v: Pick<Vehicle, 'vehicle_ref' | 'scheduled_start'>) =>
    queryOptions({
      ...operation('rideDeparted', {
        lineRef: r.line_ref,
        operatorRef: r.operator_ref,
        vehicle: v.vehicle_ref,
        start: v.scheduled_start,
      }),
      enabled: !!v.scheduled_start,
      staleTime: Infinity,
      retry: false,
      refetchInterval: (q) => (q.state.data ? false : 60_000),
    }),

  /** Live traffic along the drawn rides' paths, cut into pieces. `key` names the paths. Refreshed every minute. */
  pathTraffic: (key: string, paths: LngLat[][]) =>
    queryOptions({
      ...operation('trafficPath', { paths }, { key }),
      enabled: paths.length > 0,
      refetchInterval: 60_000,
      staleTime: 30_000,
      retry: false,
    }),

  /** A ride's stops and road-snapped path. Timetables don't change during the day. */
  ride: (id: number, at?: Args<'ride'>['at']) =>
    queryOptions({ ...operation('ride', at ? { id, at } : { id }), staleTime: Infinity }),

  /**
   * A train's platforms and delay (Israel Railways), from its stops' codes and first departure. Off for other modes and
   * until the ride's stops are known. A failure shows none.
   */
  train: (mode: Mode, stops: Pick<RideStop, 'code' | 'departure'>[] | undefined) =>
    queryOptions({
      ...operation('train', { codes: stops?.map((s) => s.code) ?? [], start: stops?.[0]?.departure ?? '' }),
      enabled: mode === 'train' && !!stops?.length,
      refetchInterval: 30_000,
      retry: false,
    }),

  /** Trip options. Tied to the moment it was asked, so never refetched on its own. */
  plan: (trip: Trip) => queryOptions({ ...operation('plan', trip), staleTime: Infinity, retry: false }),

  /** The plan's routes with no transfer: they come long before the full plan, which then replaces them. */
  planDirect: (trip: Trip) => queryOptions({ ...operation('planDirect', trip), staleTime: Infinity, retry: false }),

  /** The user's own route (`via` lines) for the same trip. Its itinerary ids start with `my-`. */
  myRoute: (trip: Trip, via: string[]) =>
    queryOptions({ ...operation('plan', { ...trip, via }), staleTime: Infinity, retry: false }),

  /** Lines that can come after `via` in the user's own route (the first line when `via` is empty). */
  lineOptions: (trip: Trip, via: string[]) =>
    queryOptions({ ...operation('nextLines', { ...trip, via }), staleTime: 5 * 60_000, retry: false }),

  /**
   * History, replay and live estimate of one itinerary of a plan. The history is cached by the Engine for the day,
   * so a refresh only asks again for the live part: while the trip leaves within the hour (when it has one).
   */
  insights: (itinerary: Itinerary, basis: Basis, now = false) =>
    queryOptions({
      ...operation('insights', { itinerary, basis, n: basis === 'weekday' ? 4 : 5, now }),
      staleTime: Infinity,
      refetchInterval: () => (Math.abs(+new Date(itinerary.leave) - Date.now()) <= 3600_000 ? 15_000 : false),
      retry: false,
    }),
}

/** The user's own route, when the URL has one (disabled otherwise). */
export const useMyRoute = (trip: Trip, via: string[]) =>
  useQuery({ ...queries.myRoute(trip, via), enabled: via.length > 0 })

/** Insights for each of these itineraries (cached per itinerary and basis). */
export function useInsights(its: Itinerary[], basis: Basis): InsightsById {
  // Leaving now: a late bus still reachable counts, not only the planned ride (#58).
  const now = useStore((s) => s.when.mode === 'now')
  return useQueries({
    queries: its.map((it) => queries.insights(it, basis, now)),
    combine: (rs) => Object.fromEntries(rs.map((r, i) => [its[i]!.id, r.isError ? null : r.data])),
  })
}
