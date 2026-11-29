import { QueryClient, queryOptions, useQueries, useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import type {
  Basis,
  Insights,
  Itinerary,
  LineOptions,
  LineResponse,
  LngLat,
  Mode,
  NearStop,
  PathTrafficResponse,
  Plan,
  ReverseResponse,
  RideResponse,
  SearchResponse,
  StopLinesResponse,
  TimetableResponse,
} from '../types'
import { api, postJson } from './api'
import type { InsightsById } from './itinerary'

export const queryClient = new QueryClient({
  defaultOptions: {
    // The server already retries the upstream APIs; one more try here covers a flaky connection.
    queries: { retry: 1, staleTime: 10_000 },
  },
})

/** What the plan is for, as it appears in the /plan URL: points as `lat,lon`, `at` as ISO time (absent = now). */
export interface PlanArgs {
  from: string
  to: string
  at?: string
  /** The user's own route: line names in riding order, comma-separated ("18,5"). Planned separately from the suggestions. */
  via?: string
}

/** Every request the UI makes, with its cache key and refresh rate in one place. */
export const queries = {
  near: (lat: number, lon: number) =>
    queryOptions({
      queryKey: ['near', lat, lon],
      queryFn: ({ signal }) => api<NearStop[]>(`/api/stops/near?lat=${lat}&lon=${lon}&r=500`, { signal }),
      staleTime: 60_000,
    }),

  /** The address at a point (the caller rounds it, so a jittery location fix doesn't refetch). */
  reverse: (lat: number, lon: number, lang: string) =>
    queryOptions({
      queryKey: ['reverse', lat, lon, lang],
      queryFn: ({ signal }) => api<ReverseResponse>(`/api/reverse?lat=${lat}&lon=${lon}&lang=${lang}`, { signal }),
      staleTime: Infinity,
      retry: false,
    }),

  /** `near` (rounded by the caller) puts the matching lines closest to it first. */
  /** `place`: a start or destination (addresses and stops). `line`: a line or a stop to see its lines. */
  search: (q: string, lang: string, kind: 'place' | 'line', near?: { lat: number; lon: number }) =>
    queryOptions({
      queryKey: ['search', kind, q, lang, near?.lat, near?.lon],
      queryFn: ({ signal }) =>
        api<SearchResponse>(
          `/api/search?q=${encodeURIComponent(q)}&kind=${kind}&lang=${lang}${near ? `&lat=${near.lat}&lon=${near.lon}` : ''}`,
          { signal },
        ),
      staleTime: 5 * 60_000,
      retry: false,
    }),

  /** Lines and next arrivals at a stop. Live ETAs: refreshed every 30s. */
  stop: (code: number) =>
    queryOptions({
      queryKey: ['stop', code],
      queryFn: ({ signal }) => api<StopLinesResponse>(`/api/stop?code=${code}`, { signal }),
      refetchInterval: 30_000,
    }),

  /** A line's path, stops and live vehicles. Vehicles move: refreshed every 15s. */
  line: (p: { line_ref: number; operator_ref: number; mode: Mode; ride?: number; route?: number }) =>
    queryOptions({
      queryKey: ['line', p],
      queryFn: ({ signal }) => {
        const q = new URLSearchParams({
          line_ref: String(p.line_ref),
          operator_ref: String(p.operator_ref),
          mode: p.mode,
        })
        if (p.ride) q.set('ride', String(p.ride))
        else if (p.route) q.set('route', String(p.route))
        return api<LineResponse>(`/api/line?${q}`, { signal })
      },
      refetchInterval: 15_000,
    }),

  /** A line's departures from one stop today. Live estimates ride along: refreshed every 30s. */
  timetable: (p: { line_ref: number; operator_ref: number; stop: number }) =>
    queryOptions({
      queryKey: ['timetable', p],
      queryFn: ({ signal }) =>
        api<TimetableResponse>(
          `/api/line/timetable?line_ref=${p.line_ref}&operator_ref=${p.operator_ref}&stop=${p.stop}`,
          { signal },
        ),
      refetchInterval: 30_000,
    }),

  /** Live vehicles of a line on the plan map, refreshed every 20s. */
  vehicles: (line_ref: number, operator_ref: number) =>
    queryOptions({
      queryKey: ['vehicles', line_ref, operator_ref],
      queryFn: ({ signal }) =>
        api<LineResponse>(`/api/line?line_ref=${line_ref}&operator_ref=${operator_ref}`, { signal }).then(
          (r) => r.vehicles,
        ),
      refetchInterval: 20_000,
    }),

  /** Live traffic along the drawn rides' paths, cut into pieces. Refreshed every minute. */
  pathTraffic: (key: string, paths: LngLat[][]) =>
    queryOptions({
      queryKey: ['pathTraffic', key],
      queryFn: ({ signal }) => postJson<PathTrafficResponse>('/api/traffic/path', { paths }, signal),
      enabled: paths.length > 0,
      refetchInterval: 60_000,
      staleTime: 30_000,
      retry: false,
    }),

  /** A ride's stops and road-snapped path. Timetables don't change during the day. */
  ride: (id: number, mode: Mode) =>
    queryOptions({
      queryKey: ['ride', id, mode],
      queryFn: ({ signal }) => api<RideResponse>(`/api/ride?id=${id}&mode=${mode}`, { signal }),
      staleTime: Infinity,
    }),

  /** Trip options. Slow (8–40s cold) and tied to the moment it was asked, so never refetched on its own. */
  plan: (args: PlanArgs) =>
    queryOptions({
      queryKey: ['plan', args.from, args.to, args.at ?? 'now'],
      queryFn: ({ signal }) => {
        const q = new URLSearchParams({ from: args.from, to: args.to })
        if (args.at) q.set('time', args.at)
        return api<Plan>(`/api/plan?${q}`, { signal })
      },
      staleTime: Infinity,
      retry: false,
    }),

  /** The user's own route (`via` lines) for the same trip. Its itinerary ids start with `my-`. */
  myRoute: (args: PlanArgs, via: string) =>
    queryOptions({
      queryKey: ['plan', args.from, args.to, args.at ?? 'now', 'via', via],
      queryFn: ({ signal }) => {
        const q = new URLSearchParams({ from: args.from, to: args.to, via })
        if (args.at) q.set('time', args.at)
        return api<Plan>(`/api/plan?${q}`, { signal })
      },
      staleTime: Infinity,
      retry: false,
    }),

  /** Lines that can come after `via` in the user's own route (the first line when `via` is empty). */
  lineOptions: (args: PlanArgs, via: string[]) =>
    queryOptions({
      queryKey: ['lines', args.from, args.to, args.at ?? 'now', via.join(',')],
      queryFn: ({ signal }) => {
        const q = new URLSearchParams({ from: args.from, to: args.to })
        if (via.length) q.set('via', via.join(','))
        if (args.at) q.set('time', args.at)
        return api<LineOptions>(`/api/plan/lines?${q}`, { signal })
      },
      staleTime: 5 * 60_000,
      retry: false,
    }),

  /** History, replay and live estimate of one itinerary of a plan. */
  insights: (args: PlanArgs, it: Itinerary, basis: Basis) =>
    queryOptions({
      queryKey: ['insights', args.from, args.to, args.at ?? 'now', it.id, basis],
      queryFn: ({ signal }) =>
        postJson<Insights>('/api/insights', { itinerary: it, basis, n: basis === 'weekday' ? 4 : 5 }, signal),
      staleTime: Infinity,
      retry: false,
    }),
}

/** The user's own route, when the URL has one (disabled otherwise). */
export const useMyRoute = (args: PlanArgs) =>
  useQuery({ ...queries.myRoute(args, args.via ?? ''), enabled: !!args.via })

/** Insights for each of these itineraries (cached per plan, itinerary and basis). */
export function useInsights(args: PlanArgs, its: Itinerary[], basis: Basis): InsightsById {
  return useQueries({
    queries: its.map((it) => queries.insights(args, it, basis)),
    combine: (rs) => Object.fromEntries(rs.map((r, i) => [its[i]!.id, r.isError ? null : r.data])),
  })
}

const WARMUP_POLL_MS = 3000

/**
 * True while the server is still loading its stop data (a fresh start on the host). Asks again every few
 * seconds until it's ready, then refetches everything, so screens that were waiting fill in by themselves.
 */
export function useServerWarmingUp() {
  const status = useQuery({
    queryKey: ['status'],
    queryFn: () => api<{ ready: boolean }>('/api/status'),
    // Keep asking while not ready, and also while unreachable (a restart mid-deploy); stop once ready.
    refetchInterval: (q) => (q.state.data?.ready ? false : WARMUP_POLL_MS),
    retry: false,
    staleTime: Infinity,
  })
  const ready = status.data?.ready
  const wasWaiting = useRef(false)
  useEffect(() => {
    if (ready === false) wasWaiting.current = true
    else if (ready && wasWaiting.current) {
      wasWaiting.current = false
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'status' })
    }
  }, [ready])
  return ready === false
}
