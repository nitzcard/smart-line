import type { Map as MlMap, PaddingOptions } from 'maplibre-gl'
import type { LngLat } from '../types'

// The single MapLibre instance, set by <MapView>. Store actions use these helpers to move the camera
// without importing MapLibre itself (keeps the store testable and the map chunk separate).
let map: MlMap | null = null
/**
 * The camera follows the device's location as it moves (set by the "my location" button). Any other camera move,
 * by hand or by the app (a stop, a line, a route), ends it: the next fix must not pull the map away from that.
 */
let following = false
/** Counts the camera moves made by hand: an automatic centring that started before one gives way to it. */
let handMoves = 0

export const DESKTOP_MQ = '(min-width: 900px)'
/** Stops are drawn from this zoom on; below it the map asks the user to zoom in (MapControls). */
export const STOPS_MIN_ZOOM = 14
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const dur = (ms: number) => (reducedMotion.matches ? 0 : ms)

/**
 * Where the sheet's edge is going to be, from the height set for it (the sheet itself may still be sliding there):
 * a route fitted as the sheet settles is framed above its final edge, not its edge at that moment.
 */
function sheetTarget(): number | null {
  const root = document.documentElement.style
  const height = root.getPropertyValue('--sheet-h')
  if (!height.endsWith('px')) return null
  return parseFloat(height) + (parseFloat(root.getPropertyValue('--hidden-bottom')) || 0)
}

/** Keeps map content clear of the search card and the sheet, wherever they sit in the current direction. */
function mapPadding(): PaddingOptions {
  const sheet = document.getElementById('sheet')?.getBoundingClientRect()
  const search = document.getElementById('search')?.getBoundingClientRect()
  const w = window.innerWidth
  const h = window.innerHeight
  if (window.matchMedia(DESKTOP_MQ).matches && sheet) {
    // Side panel: on the right in Hebrew, on the left in English.
    const onRight = sheet.left > w / 2
    return {
      top: 40,
      bottom: 40,
      left: onRight ? 40 : Math.max(40, sheet.right + 30),
      right: onRight ? Math.max(40, w - sheet.left + 30) : 40,
    }
  }
  // Phones: the round map buttons sit at the inline start (right in Hebrew, left in English).
  const fabSide = document.documentElement.dir === 'rtl' ? 'right' : 'left'
  return {
    top: (search?.bottom ?? 0) + 16,
    bottom: Math.max(30, sheetTarget() ?? h - (sheet?.top ?? h)) + 16,
    left: fabSide === 'left' ? 76 : 30,
    right: fabSide === 'right' ? 76 : 30,
  }
}

export const mapApi = {
  attach(m: MlMap) {
    map = m
  },
  detach() {
    map = null
  },
  get() {
    return map
  },
  fit(coords: LngLat[], maxZoom = 16.5) {
    if (!map || !coords.length) return
    following = false
    let [w, s] = coords[0]!
    let [e, n] = coords[0]!
    for (const [lon, lat] of coords) {
      if (lon < w) w = lon
      if (lon > e) e = lon
      if (lat < s) s = lat
      if (lat > n) n = lat
    }
    // `ease` leaves the map carrying the sheet's padding, and MapLibre adds the padding passed here on top
    // of what the map already carries. Passing the full padding counts it twice: the route is framed too
    // small, and on a phone there is no room left at all, so the camera does not move. Pass the difference.
    const want = mapPadding()
    const have = map.getPadding()
    const extra = (side: keyof PaddingOptions) => (want[side] ?? 0) - (have[side] ?? 0)
    map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      {
        padding: { top: extra('top'), bottom: extra('bottom'), left: extra('left'), right: extra('right') },
        maxZoom,
        duration: dur(650),
      },
    )
  },
  ease(center: LngLat, zoom?: number, duration = 500) {
    following = false
    map?.easeTo({ center, zoom: zoom ?? map.getZoom(), padding: mapPadding(), duration: dur(duration) })
  },
  zoom() {
    return map?.getZoom() ?? 0
  },
  /** Zooms in to `zoom` around the map's current centre. */
  zoomTo(zoom: number) {
    map?.easeTo({ zoom, duration: dur(500) })
  },
  /** The map was moved by hand (a drag, a pinch, the wheel): it stops following, and a pending start-up centring is off. */
  handMoved() {
    handMoves++
    following = false
  },
  handMoves() {
    return handMoves
  },
  /** Start (or stop) following the device's location: see `following`. */
  follow(on: boolean) {
    following = on
  },
  following() {
    return following
  },
  /** While following: keep the device's new location in view, at the zoom the person chose. */
  followTo(center: LngLat) {
    if (!following || !map) return
    map.easeTo({ center, padding: mapPadding(), duration: dur(400) })
  },
}
