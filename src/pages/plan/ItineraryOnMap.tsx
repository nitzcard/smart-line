import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo } from 'react'
import { signDirection } from '../../lib/bearing'
import { CMP_COLORS, cssColor, lineColorValue } from '../../lib/lineColor'
import { parseLl, type PlanSearch } from '../../lib/nav'
import { queries } from '../../lib/queries'
import { useRouteTraffic } from '../../lib/routeTraffic'
import { mapApi } from '../../map/mapApi'
import { useStore } from '../../store'
import type { Itinerary, LngLat, Mode, RideResponse, Vehicle } from '../../types'
import { mergeVehicles } from '../../lib/vehicles'

type DrawnLeg = {
  coords: LngLat[]
  stops: { lat: number; lon: number }[]
}

/** One itinerary to draw: its legs' paths, the colour for every ride (null: each line's own), and which side of a shared road it keeps. */
type Drawn = { it: Itinerary; legs: DrawnLeg[]; color: string | null; side: -1 | 0 | 1 }

/** Each ride's road-snapped path and stops between boarding and alighting. */
function legPaths(it: Itinerary, rides: (RideResponse | undefined)[]): DrawnLeg[] {
  return it.legs.map((leg, i) => {
    // Without the ride's stop list (request failed), fall back to a straight board→alight line.
    let coords: LngLat[] = [
      [leg.board.lon, leg.board.lat],
      [leg.alight.lon, leg.alight.lat],
    ]
    let stops: { lat: number; lon: number }[] = [leg.board, leg.alight]
    const r = rides[i]
    if (r) {
      const i0 = r.stops.findIndex((s) => s.seq === leg.board.seq)
      const i1 = r.stops.findIndex((s) => s.seq === leg.alight.seq)
      if (i0 >= 0 && i1 > i0) {
        stops = r.stops.slice(i0, i1 + 1)
        const idx = r.shape.stopIdx
        coords = r.shape.coords.length
          ? r.shape.coords.slice(idx[i0], (idx[i1] ?? 0) + 1)
          : stops.map((s): LngLat => [s.lon, s.lat])
        if (coords.length < 2) coords = stops.map((s): LngLat => [s.lon, s.lat])
      }
    }
    return { coords, stops }
  })
}

/** Walks, road-snapped rides and their stops of the given itineraries, as map overlays; then fit the camera. */
function drawItineraries(drawn: Drawn[], args: PlanSearch) {
  const from = parseLl(args.from)
  const to = parseLl(args.to)
  if (!from || !to) return
  const walks: LngLat[][] = []
  for (const { it } of drawn) {
    const first = it.legs[0]!
    const last = it.legs.at(-1)!
    // Start → first stop, every change (the user's own route can have up to MAX_VIA lines), last stop → end: along
    // the streets when the router answered, else straight.
    const ends: LngLat[][] = [
      [
        [from.lon, from.lat],
        [first.board.lon, first.board.lat],
      ],
      ...it.legs.slice(1).map((next, i): LngLat[] => [
        [it.legs[i]!.alight.lon, it.legs[i]!.alight.lat],
        [next.board.lon, next.board.lat],
      ]),
      [
        [last.alight.lon, last.alight.lat],
        [to.lon, to.lat],
      ],
    ]
    walks.push(...ends.map((straight, i) => it.walkPaths?.[i] ?? straight))
  }
  const rides = drawn.flatMap(({ it, legs, color, side }) =>
    legs.map((l, i) => ({ ...l, side, color: color ?? lineColorValue(it.legs[i]!.route) })),
  )
  useStore.getState().setOverlay({
    route: {
      type: 'FeatureCollection',
      features: [
        ...walks.map((c) => ({
          type: 'Feature' as const,
          geometry: { type: 'LineString' as const, coordinates: c },
          properties: { kind: 'walk' },
        })),
        ...rides.map((l) => ({
          type: 'Feature' as const,
          geometry: { type: 'LineString' as const, coordinates: l.coords },
          properties: { kind: 'ride', color: l.color, side: l.side },
        })),
      ],
    },
    routeStops: {
      type: 'FeatureCollection',
      features: rides.flatMap((l) =>
        l.stops.map((s, i, arr) => ({
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
          properties: {
            color: l.color,
            major: i === 0 || i === arr.length - 1,
            ...signDirection(l.coords, [s.lon, s.lat]),
          },
        })),
      ),
    },
  })
  mapApi.fit([[from.lon, from.lat], [to.lon, to.lat], ...rides.flatMap((l) => l.coords)], 16)
}

// Stable `combine` functions: TanStack then keeps the combined value's identity until a query result changes.
const ridesOrNull = (rs: UseQueryResult<RideResponse>[]) => (rs.some((r) => r.isPending) ? null : rs.map((r) => r.data))
/** Per leg: its merged buses (empty until known), and whether any leg's are still unknown. */
function vehicleLists(rs: UseQueryResult<Vehicle[]>[], modes: Mode[]) {
  const legs = rs.length / 2
  const lists = rs.slice(0, legs).map((s, i) => {
    const live = rs[legs + i]!
    return mergeVehicles(s.data, live.data, { stride: s.isError, live: live.isError }, modes[i])
  })
  return { lists: lists.map((l) => l ?? []), loading: lists.some((l) => !l) }
}

/** Every leg's path of each itinerary (pass a memoized array); null until every ride's stops/path request has finished (failed ones: drawn straight). */
function useLegPaths(its: Itinerary[]): DrawnLeg[][] | null {
  const rides = useQueries({
    queries: its.flatMap((it) =>
      it.legs.map((l) =>
        queries.ride(l.gtfs_ride_id, {
          line: l.route.line_ref,
          stop: l.board.code,
          seq: l.board.seq,
          time: l.board.time,
        }),
      ),
    ),
    combine: ridesOrNull,
  })
  return useMemo(() => {
    if (!rides) return null
    const starts = its.map((_, i) => its.slice(0, i).reduce((n, it) => n + it.legs.length, 0))
    return its.map((it, i) => legPaths(it, rides.slice(starts[i], starts[i]! + it.legs.length)))
  }, [rides, its])
}

/** Names the rides' drawn stretches, for sharing and refetching their traffic. */
const trafficKey = (its: Itinerary[]) =>
  its.flatMap((it) => it.legs.map((l) => `${l.gtfs_ride_id}:${l.board.seq}-${l.alight.seq}`)).join(',')

/** Draws the active itinerary (walks, road-snapped rides, stops) and keeps its vehicles and traffic live. */
export function ItineraryOnMap({ it, args }: { it: Itinerary; args: PlanSearch }) {
  // Each leg's buses from Stride and from curlbus (live), merged per leg: queries [stride…, live…].
  const modes = it.legs.map((l) => l.route.mode).join()
  const combine = useCallback(
    (rs: UseQueryResult<Vehicle[]>[]) => vehicleLists(rs, modes.split(',') as Mode[]),
    [modes],
  )
  const { lists: vehicles, loading } = useQueries({
    queries: [
      ...it.legs.map((l) => queries.vehicles(l.route.line_ref, l.route.operator_ref)),
      ...it.legs.map((l) => queries.vehiclesLive(l.route.line_ref, l.board.code)),
    ],
    combine,
  })
  const its = useMemo(() => [it], [it])
  const all = useLegPaths(its)
  const legs = all ? all[0]! : null
  const paths = useMemo(() => (all ? all[0]!.map((l) => l.coords) : null), [all])
  useRouteTraffic(trafficKey(its), paths)

  useEffect(() => {
    if (legs) drawItineraries([{ it, legs, color: null, side: 0 }], args)
  }, [it, legs, args])
  useEffect(() => {
    useStore.getState().setOverlay({
      vehicles: it.legs.map((l, i) => ({
        route: l.route,
        vehicles: vehicles[i] ?? [],
      })),
      vehiclesLoading: loading,
    })
  }, [it, vehicles, loading])
  useEffect(() => () => useStore.getState().setOverlay({ vehicles: [], vehiclesLoading: false }), [])
  return null
}

/**
 * Both compared itineraries at once, each in its own compare colour (the same as in the sheet) whatever its lines'
 * colours, so the two read apart. Where they share a road they run side by side instead of hiding one another.
 * Each keeps live traffic on half its line, as a single route does.
 */
export function CompareOnMap({ A, B, args }: { A: Itinerary; B: Itinerary; args: PlanSearch }) {
  const its = useMemo(() => [A, B], [A, B])
  const legs = useLegPaths(its)
  const paths = useMemo(() => (legs ? legs.flat().map((l) => l.coords) : null), [legs])
  const sides = useMemo(() => [...A.legs.map(() => -1), ...B.legs.map(() => 1)], [A, B])
  useRouteTraffic(trafficKey(its), paths, sides)
  useEffect(() => {
    if (!legs) return
    const [ca, cb] = CMP_COLORS.map(cssColor)
    drawItineraries(
      [
        { it: A, legs: legs[0]!, color: ca!, side: -1 },
        { it: B, legs: legs[1]!, color: cb!, side: 1 },
      ],
      args,
    )
  }, [A, B, legs, args])
  return null
}
