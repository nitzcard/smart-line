import type { FeatureCollection } from 'geojson'
import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { EMPTY, useStore } from '../store'
import type { LngLat, PathTrafficResponse } from '../types'
import { queries } from './queries'

/**
 * Every piece of the path as a map feature, with its level (null = unknown, drawn grey), so traffic covers the whole
 * line. `sides[i]` is the side of the road path i's line keeps (compare: -1 / 1), so its traffic follows it.
 */
export function jamFeatures(res: PathTrafficResponse | undefined, sides?: readonly number[]): FeatureCollection {
  if (!res) return EMPTY
  return {
    type: 'FeatureCollection',
    features: res.paths.flatMap((pieces, i) =>
      pieces.map((p) => ({
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: p.coords },
        properties: { level: p.level, kmh: p.kmh, usual: p.usual, source: p.source, side: sides?.[i] ?? 0 },
      })),
    ),
  }
}

/**
 * Keeps live traffic painted on the given ride paths (Waze style) while mounted.
 * `key` names the paths (e.g. the ride ids); `sides` (stable) gives each path's side of the road, as in jamFeatures, so the request is shared and only refetched each minute.
 */
export function useRouteTraffic(key: string, paths: LngLat[][] | null, sides?: readonly number[]) {
  const { data } = useQuery(queries.pathTraffic(key, paths ?? []))
  useEffect(() => {
    useStore.getState().setOverlay({ jams: paths ? jamFeatures(data, sides) : EMPTY })
  }, [data, paths, sides])
  useEffect(() => () => useStore.getState().setOverlay({ jams: EMPTY }), [])
}
