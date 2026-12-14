import type { Feature } from 'geojson'

type Px = { x: number; y: number }

/**
 * Of the point features a tap landed on, the one drawn nearest the tap. Stops' tap areas are wider than their signs,
 * so a tap between two close stops lands on both: MapLibre lists the one drawn last first, not the one tapped.
 */
export function nearestTap<F extends Feature>(
  features: readonly F[],
  at: Px,
  project: (lngLat: [number, number]) => Px,
): F | undefined {
  let best: F | undefined
  let bestD = Infinity
  for (const f of features) {
    if (f.geometry.type !== 'Point') continue
    const p = project(f.geometry.coordinates as [number, number])
    const d = (p.x - at.x) ** 2 + (p.y - at.y) ** 2
    if (d < bestD) {
      best = f
      bestD = d
    }
  }
  return best
}
