import type { FeatureCollection } from 'geojson'
import maplibregl, { type GeoJSONSource, type Map as MlMap, type MapLayerMouseEvent } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useNavigate } from '@tanstack/react-router'
import { Component, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { lineColorValue } from '../lib/lineColor'
import { useI18n } from '../i18n/useI18n'
import { STOP_CAP } from '../../shared/engine'
import { ask } from '../lib/engine'
import { EMPTY, lastMe, useStore, type Point } from '../store'
import { isDark, onThemeChange } from '../lib/theme'
import rtlTextPlugin from '../../node_modules/@mapbox/mapbox-gl-rtl-text/dist/mapbox-gl-rtl-text.js?url'
import type { Lang, Stop } from '../types'
import { DIRECTIONS, directionOf } from '../lib/bearing'
import { STOPS_MIN_ZOOM, mapApi } from './mapApi'
import { nearestTap } from './nearestTap'
import { BusLabel } from './BusLabel'
import styles from './MapView.module.css'
import { BASEMAP_URL, paintBasemap } from './basemap'
import { Button } from '../ui/Button'
import { addBackLayer, MAP_POPUP_RANK } from '../lib/back'

// Hebrew needs bidi shaping for map labels; without it they don't show at all. Our own copy of the file, so it is there
// offline too. Registered once per page load.
maplibregl.setRTLTextPlugin(new URL(rtlTextPlugin, location.href).href, true).catch(() => {})

type GeoName = 'stops' | 'route' | 'routeStops' | 'jams'

/** Set `localStorage.hideme = '1'` (e.g. for screenshots) to keep the "my location" dot off the map. */
const hideMe = () => {
  try {
    return !!localStorage.getItem('hideme')
  } catch {
    return false
  }
}

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

function debounce<A extends unknown[]>(fn: (...a: A) => void, wait: number) {
  let h: ReturnType<typeof setTimeout> | undefined
  return (...a: A) => {
    clearTimeout(h)
    h = setTimeout(() => fn(...a), wait)
  }
}

/** The layer popups are moved to: the map's own layer is under the round map buttons, a popup goes over them. */
let popupLayer: HTMLDivElement | null = null

/** The open popup: one at a time. A marker's tap never reaches the map, so MapLibre alone would leave the last one. */
let openPop: maplibregl.Popup | null = null

function openPopup(map: MlMap, at: maplibregl.LngLatLike, el: HTMLElement, offset: number) {
  openPop?.remove()
  const pop = new maplibregl.Popup({ closeButton: false, offset }).setLngLat(at).setDOMContent(el).addTo(map)
  openPop = pop
  // The layer covers the screen from the same corner as the map, so MapLibre's placement still lines up.
  const box = pop.getElement()
  if (popupLayer && box) popupLayer.append(box)
  // Open over the map, like a small window: the phone's Back and Escape close it before anything else does.
  const offBack = addBackLayer(MAP_POPUP_RANK, () => pop.remove())
  pop.on('close', () => {
    offBack()
    if (openPop === pop) openPop = null
  })
  return pop
}

/** Popup whose content is rendered by React, so it can use the same copy as the rest of the UI. */
function reactPopup(map: MlMap, at: maplibregl.LngLatLike, content: ReactNode, offset = 6) {
  const el = document.createElement('div')
  const root = createRoot(el)
  root.render(content)
  const pop = openPopup(map, at, el, offset)
  pop.on('close', () => setTimeout(() => root.unmount()))
  return pop
}

// Many Israeli streets have no English name in OSM; fall back to the transliteration, then the local name.
const LABEL: Record<Lang, maplibregl.ExpressionSpecification> = {
  he: ['coalesce', ['get', 'name:he'], ['get', 'name']],
  en: ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
}

/**
 * False while the map has no style: before the first one, and after the browser drops the WebGL context (phones do
 * it under memory pressure) until MapLibre restores it. Every style call (getSource, getLayer…) throws then.
 */
const hasStyle = (map: MlMap) => !!(map.style as MlMap['style'] | null)

function applyLabelLanguage(map: MlMap, lang: Lang) {
  if (!hasStyle(map)) return
  for (const l of map.getStyle().layers) {
    if (l.type !== 'symbol') continue
    const field: unknown = map.getLayoutProperty(l.id, 'text-field')
    // Road shields show the road's number ('ref'), not its name: a street name in a shield box reads as a number.
    if (field && !JSON.stringify(field).includes('ref')) map.setLayoutProperty(l.id, 'text-field', LABEL[lang])
  }
}

// Ride line width by zoom, bold enough to read on the colourful map (~6px across town, ~10px at street level).
// Live traffic is a core down its middle, so the line's own colour stays visible as an edge on both sides.
const zoomW = (lo: number, hi: number) =>
  ['interpolate', ['linear'], ['zoom'], 11, lo, 16, hi] as maplibregl.ExpressionSpecification
const RIDE_W = zoomW(6, 10)
const CASING_W = zoomW(8.5, 13)
const CORE_W = zoomW(2.6, 4.4)
// Two compared routes keep to their own side (-1 / 1) of a road they share, each moved half a line width.
const side = (w: number): maplibregl.ExpressionSpecification => ['*', ['to-number', ['get', 'side'], 0], w]
const SIDE_OFFSET: maplibregl.ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  11,
  side(3.2),
  16,
  side(5.3),
]

/** Only the stretches whose traffic is known (a null level is a property that exists but is empty). */
const KNOWN: maplibregl.ExpressionSpecification = ['in', ['get', 'level'], ['literal', ['heavy', 'mod', 'ok']]]

const STATION = 'bus-stop'
const STATION_SOLID = 'bus-stop-solid'
/** The solid sign with a thicker stroke: drawn dark behind the white one, it is the sign's outline. */
const STATION_EDGE = 'bus-stop-edge'
/**
 * A bus-stop sign: a plate with an arrow along the road (a dash when the direction is unknown) on a pole, drawn as an
 * SDF so each layer tints it with `icon-color`. The arrow is what tells the two stops of a street apart.
 * `solid` draws just the filled plate and pole, no arrow, the stroke `grow` units thicker each side: the backing under
 * a route's stops (see 'route-stops-edge'). (A halo can't do this: the sprite is flat alpha, not a true distance field.)
 */
function stationImage(bearing?: number, solid = false, grow = 0): ImageData {
  const px = 64
  const pad = 8 // empty margin all round, so a halo is not clipped at the sprite's edge; the sign keeps its size
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = px + 2 * pad
  const g = canvas.getContext('2d')!
  g.translate(pad, pad)
  g.scale(px / 20, px / 20)
  g.translate(-2, -1.3) // the sign spans 4.3..19.7 × 2.2..20.4; crop the box so it fills the image
  g.strokeStyle = '#000'
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.lineWidth = 1.7 + 2 * grow
  g.beginPath()
  g.roundRect(4.3, 2.2, 15.4, 12, 3.4)
  g.moveTo(12, 14.2)
  g.lineTo(12, 20.4)
  g.moveTo(9, 20.4)
  g.lineTo(15, 20.4)
  if (solid) g.fill()
  g.stroke()
  if (solid) return g.getImageData(0, 0, canvas.width, canvas.height)
  g.translate(12, 8.2) // the plate's centre
  g.beginPath()
  if (bearing == null) {
    g.moveTo(-3.5, 0)
    g.lineTo(3.5, 0)
  } else {
    g.rotate(((bearing - 90) * Math.PI) / 180) // drawn pointing east; a bearing is clockwise from north
    g.lineWidth = 1.5
    g.moveTo(-4.1, 0)
    g.lineTo(4.1, 0)
    g.moveTo(1.8, -2.3)
    g.lineTo(4.1, 0)
    g.lineTo(1.8, 2.3)
  }
  g.stroke()
  return g.getImageData(0, 0, canvas.width, canvas.height)
}

/** Each stop's own sign: the one with its arrow (`dir` is the direction index), or the plain one without. */
const FACING = [
  'case',
  ['has', 'dir'],
  ['concat', `${STATION}-`, ['to-string', ['get', 'dir']]],
  STATION,
] as maplibregl.ExpressionSpecification

/** The selected stop is drawn by the 'stops-sel' layers, every other stop by the 'stops' ones. */
function selectStopLayers(map: MlMap, selectedStopId: number) {
  for (const id of ['stops-sel', 'stops-sel-bg']) map.setFilter(id, ['==', ['get', 'id'], selectedStopId])
  for (const id of ['stops', 'stops-bg']) map.setFilter(id, ['!=', ['get', 'id'], selectedStopId])
}

function installLayers(map: MlMap, geo: Record<GeoName, FeatureCollection>, selectedStopId: number) {
  for (const [name, data] of Object.entries(geo)) {
    const src = map.getSource<GeoJSONSource>(name)
    if (src) src.setData(data)
    else map.addSource(name, { type: 'geojson', data })
  }
  // A style restored after a lost WebGL context already carries our layers; only the selection may be stale.
  if (map.getLayer('stops-sel')) {
    selectStopLayers(map, selectedStopId)
    return
  }
  const jam = [
    'match',
    ['get', 'level'],
    'heavy',
    cssVar('--jam-heavy'),
    'mod',
    cssVar('--jam-mod'),
    'ok',
    cssVar('--jam-ok'),
    cssVar('--jam-unk'),
  ] as maplibregl.ExpressionSpecification
  map.addLayer({
    id: 'walk',
    type: 'line',
    source: 'route',
    filter: ['==', ['get', 'kind'], 'walk'],
    layout: { 'line-cap': 'round' },
    paint: {
      'line-color': cssVar('--m-walk'),
      'line-width': 4,
      'line-dasharray': [0.2, 2],
    },
  })
  map.addLayer({
    id: 'ride-casing',
    type: 'line',
    source: 'route',
    filter: ['==', ['get', 'kind'], 'ride'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      // The white edge lifts the line off the light map; on the dark map it only glares.
      'line-color': '#ffffff',
      'line-opacity': isDark() ? 0 : 1,
      'line-width': CASING_W,
      'line-offset': SIDE_OFFSET,
    },
  })
  map.addLayer({
    id: 'ride',
    type: 'line',
    source: 'route',
    filter: ['==', ['get', 'kind'], 'ride'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': RIDE_W,
      'line-offset': SIDE_OFFSET,
    },
  })
  // Live traffic along the ride: a core down the middle of the line in the traffic colour (green free-flowing, orange
  // slow, red jammed). Stretches with no data get no core, so the line's own colour shows rather than a grey stripe.
  map.addLayer({
    id: 'ride-jam',
    type: 'line',
    source: 'jams',
    filter: KNOWN,
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: {
      'line-color': jam,
      'line-width': CORE_W,
      'line-offset': SIDE_OFFSET,
    },
  })
  // The core is too thin to tap: this invisible band is what a click on the line lands on.
  map.addLayer({
    id: 'ride-jam-hit',
    type: 'line',
    source: 'jams',
    filter: KNOWN,
    paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 18, 'line-offset': SIDE_OFFSET },
  })
  if (!map.hasImage(STATION)) {
    map.addImage(STATION, stationImage(), { sdf: true, pixelRatio: 2 })
    map.addImage(STATION_SOLID, stationImage(undefined, true), { sdf: true, pixelRatio: 2 })
    map.addImage(STATION_EDGE, stationImage(undefined, true, 1.1), { sdf: true, pixelRatio: 2 })
    for (let i = 0; i < DIRECTIONS; i++)
      map.addImage(`${STATION}-${i}`, stationImage((i * 360) / DIRECTIONS), {
        sdf: true,
        pixelRatio: 2,
      })
  }
  // A sign is a stroked outline, hollow inside: on its own, street names and lines show through its plate. Each sign
  // sits on a solid plate in the map's own paper colour (white, or the dark map's navy), its halo the same colour, so
  // nothing under a stop shows through it, in either theme.
  const plate = isDark() ? cssVar('--paper') : '#ffffff'
  const stopSize = ['interpolate', ['linear'], ['zoom'], 14, 0.7, 17, 1.05] as maplibregl.ExpressionSpecification
  const selSize = ['interpolate', ['linear'], ['zoom'], 14, 0.85, 17, 1.25] as maplibregl.ExpressionSpecification
  const stopBacking = (
    id: string,
    filter: maplibregl.FilterSpecification,
    size: maplibregl.ExpressionSpecification,
    color: string,
  ) =>
    map.addLayer({
      id,
      type: 'symbol',
      source: 'stops',
      // Like the signs: the selected one shows at every zoom, the rest from STOPS_MIN_ZOOM.
      minzoom: id === 'stops-bg' ? STOPS_MIN_ZOOM : 0,
      filter,
      layout: {
        'icon-image': STATION_SOLID,
        'icon-size': size,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
      paint: { 'icon-color': color },
    })
  stopBacking('stops-bg', ['!=', ['get', 'id'], selectedStopId], stopSize, plate)
  map.addLayer({
    id: 'stops',
    type: 'symbol',
    source: 'stops',
    minzoom: STOPS_MIN_ZOOM,
    // The selected stop is drawn by 'stops-sel' instead; two signs stacked on one spot look like a double outline.
    filter: ['!=', ['get', 'id'], selectedStopId],
    layout: {
      'icon-image': FACING,
      'icon-size': stopSize,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: {
      'icon-color': cssVar('--ink'),
      'icon-halo-color': plate,
      'icon-halo-width': ['interpolate', ['linear'], ['zoom'], 14, 1.5, 17, 2.5],
    },
  })
  // The selected stop's plate is navy in both themes, so its signal-yellow frame and arrow read on it.
  stopBacking('stops-sel-bg', ['==', ['get', 'id'], selectedStopId], selSize, '#13233a')
  // The selected stop is the same sign, larger and in the signal colour.
  map.addLayer({
    id: 'stops-sel',
    type: 'symbol',
    source: 'stops',
    filter: ['==', ['get', 'id'], selectedStopId],
    layout: {
      'icon-image': FACING,
      // About a fifth larger than the other stops at every zoom, so it stands out without swamping them.
      'icon-size': selSize,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: {
      'icon-color': cssVar('--signal'),
      'icon-halo-color': '#13233a',
      'icon-halo-width': 3,
    },
  })
  // Stops along a route sit on a line of their own colour, so an outline in that colour disappears into it. Each is a
  // white plate edged in dark ink (readable on the line, its white casing and the dark map), with the line's colour
  // kept for the sign's frame and dash on top. Interchanges are larger.
  const routeStopSize = [
    'interpolate',
    ['linear'],
    ['zoom'],
    12,
    ['case', ['get', 'major'], 0.95, 0.75],
    16,
    ['case', ['get', 'major'], 1.4, 1.1],
  ] as maplibregl.ExpressionSpecification
  // The signs below ignore placement, which also keeps them out of MapLibre's tap lookup: this invisible circle
  // under each of them is what a tap on a line's stop lands on.
  map.addLayer({
    id: 'route-stops-hit',
    type: 'circle',
    source: 'routeStops',
    paint: { 'circle-radius': 16, 'circle-color': '#000', 'circle-opacity': 0 },
  })
  // Zoomed out, a whole line's signs would be a jumble: each stop is a dot on the line (white, dark edge, larger at
  // interchanges), and the signs take over from the zoom where the other stops show too.
  map.addLayer({
    id: 'route-stops-dot',
    type: 'circle',
    source: 'routeStops',
    maxzoom: STOPS_MIN_ZOOM,
    paint: {
      'circle-radius': [
        'interpolate',
        ['linear'],
        ['zoom'],
        10,
        ['case', ['get', 'major'], 3.5, 2.5],
        14,
        ['case', ['get', 'major'], 6, 4.5],
      ],
      'circle-color': '#ffffff',
      'circle-stroke-color': '#13233a',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 14, 2],
    },
  })
  const backing: [id: string, image: string, color: string][] = [
    ['route-stops-edge', STATION_EDGE, '#13233a'],
    ['route-stops-bg', STATION_SOLID, '#ffffff'],
  ]
  for (const [id, image, color] of backing)
    map.addLayer({
      id,
      type: 'symbol',
      source: 'routeStops',
      minzoom: STOPS_MIN_ZOOM,
      layout: {
        'icon-image': image,
        'icon-size': routeStopSize,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
      paint: { 'icon-color': color },
    })
  map.addLayer({
    id: 'route-stops',
    type: 'symbol',
    source: 'routeStops',
    minzoom: STOPS_MIN_ZOOM,
    layout: {
      'icon-image': FACING,
      'icon-size': routeStopSize,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-color': ['get', 'color'] },
  })
  // The selected stop goes on top of everything we draw: a line's stop dots and signs sit on the same spot, and
  // would otherwise hide it.
  for (const id of SELECTED_ON_TOP) map.moveLayer(id)
}

/** Our layers that must be drawn last, bottom to top. */
const SELECTED_ON_TOP = ['stops-sel-bg', 'stops-sel']

const pinToSvg =
  '<svg viewBox="0 0 24 24"><path d="M12 22s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="10" r="2.6" fill="#fff"/></svg>'

/** Where the last map was looking, so a map rebuilt after losing its drawing surface opens on the same view. */
let camera: { center: [number, number]; zoom: number } | null = null

/** How long a lost WebGL context gets to come back on its own (it usually does within a moment) before a rebuild. */
const RESTORE_WAIT = 2000

/**
 * The map, rebuilt from scratch when it can't draw: phones drop the map's WebGL context (memory pressure, the app
 * in the background) and some never give it back, which left a blank map until the page was reloaded. A browser
 * that can't draw WebGL at all gets a note instead of the map, and the rest of the app keeps working.
 */
export function MapView() {
  const [build, setBuild] = useState(0)
  const rebuild = () => setBuild((n) => n + 1)
  return (
    <MapBoundary key={build} onRetry={rebuild}>
      <MapCanvas onDead={rebuild} />
    </MapBoundary>
  )
}

class MapBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override componentDidCatch(error: unknown) {
    console.error('map failed', error)
  }
  override render() {
    return this.state.failed ? <MapUnavailable onRetry={this.props.onRetry} /> : this.props.children
  }
}

function MapUnavailable({ onRetry }: { onRetry: () => void }) {
  const { m } = useI18n()
  // Coming back to the app is a fair moment to try again: the phone may have freed what the map needs.
  useEffect(() => {
    const onVisible = () => !document.hidden && onRetry()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [onRetry])
  return (
    <div className={styles.map} aria-label={m.map}>
      <div className={styles.unavailable} role="status">
        {m.mapUnavailable}
        <Button className={styles.retry} onPress={onRetry}>
          {m.tryAgain}
        </Button>
      </div>
    </div>
  )
}

function MapCanvas({ onDead }: { onDead: () => void }) {
  const { m, lang } = useI18n()
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MlMap | null>(null)
  const geo = useRef<Record<GeoName, FeatureCollection>>({
    stops: EMPTY,
    route: EMPTY,
    routeStops: EMPTY,
    jams: EMPTY,
  })
  const stopsById = useRef(new Map<number, Stop>())

  const overlay = useStore((s) => s.overlay)
  const selectedStopId = useStore((s) => s.selectedStopId)
  const from = useStore((s) => s.from)
  const to = useStore((s) => s.to)
  const me = useStore((s) => s.me)
  const navigate = useNavigate()

  const setGeo = useEffectEvent((name: GeoName, data: FeatureCollection) => {
    geo.current[name] = data
    const map = mapRef.current
    // Without a style the data waits in `geo`; installLayers puts it on the map when the style comes (back).
    if (map && hasStyle(map)) map.getSource<GeoJSONSource>(name)?.setData(data)
  })

  // ---- event handlers read the latest store/messages without re-registering map listeners
  const rebuildMap = useEffectEvent(() => onDead())

  const onStyleLoad = useEffectEvent((map: MlMap) => {
    applyLabelLanguage(map, lang)
    paintBasemap(map, isDark())
    installLayers(map, geo.current, useStore.getState().selectedStopId)
  })

  const openPointMenu = useEffectEvent((map: MlMap, at: maplibregl.LngLat) => {
    const choose = (end: 'from' | 'to') => {
      const s = useStore.getState()
      s.setPoint(end, { lat: at.lat, lon: at.lng, label: null })
      pop.remove()
    }
    const pop = reactPopup(
      map,
      at,
      <div className={styles.pointMenu}>
        <Button onPress={() => choose('from')}>{m.startHere}</Button>
        <Button onPress={() => choose('to')}>{m.goHere}</Button>
      </div>,
      8,
    )
  })

  // A start or destination pin replaces the sign of the stop it stands on; both on one spot is a jumble.
  const drawStops = useEffectEvent(() => {
    const ends = [from, to].filter((p): p is Extract<Point, { me?: false }> => !!p && !p.me)
    const underPin = (s: Stop) => ends.some((p) => Math.abs(p.lat - s.lat) < 1e-4 && Math.abs(p.lon - s.lon) < 1e-4)
    setGeo('stops', {
      type: 'FeatureCollection',
      features: [...stopsById.current.values()]
        .filter((s) => !underPin(s))
        .map((s) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
          properties: s.bearing == null ? { id: s.id } : { id: s.id, dir: directionOf(s.bearing) },
        })),
    })
  })

  const loadStops = useEffectEvent(
    async (map: MlMap, box: { current: { s: number; n: number; w: number; e: number } | null }) => {
      if (map.getZoom() < 13.8) return
      const b = map.getBounds()
      const cur = box.current
      if (cur && b.getSouth() > cur.s && b.getNorth() < cur.n && b.getWest() > cur.w && b.getEast() < cur.e) return
      const padLat = (b.getNorth() - b.getSouth()) * 0.6
      const padLon = (b.getEast() - b.getWest()) * 0.6
      const next = {
        s: b.getSouth() - padLat,
        n: b.getNorth() + padLat,
        w: b.getWest() - padLon,
        e: b.getEast() + padLon,
      }
      try {
        const stops = await ask('stopsInArea', next)
        box.current = stops.length >= STOP_CAP ? null : next // truncated: refetch next time
        stopsById.current = new Map(stops.map((s) => [s.id, s]))
        drawStops()
      } catch {
        // keep the previous stops; the next pan retries
      }
    },
  )

  /**
   * On a line's screen, a stop of that line (drawn in its colour) opens in the line's own list: the path and the
   * line stay. Returns false for any other stop, which opens its own screen as usual.
   */
  const onLineStop = useEffectEvent((code: number) => {
    const s = useStore.getState()
    if (window.location.pathname !== '/line') return false
    if (!s.overlay.routeStops.features.some((f) => f.properties?.code === code)) return false
    useStore.setState({ lineStopTap: { code, n: (s.lineStopTap?.n ?? 0) + 1 } })
    return true
  })

  const onStopClick = useEffectEvent((stop: Stop) => {
    if (onLineStop(stop.code)) return
    useStore.getState().focusStop(stop)
    void navigate({ to: '/stop/$code', params: { code: stop.code } })
  })

  // A plain tap only matters while picking a trip end on the map.
  const onMapClick = useEffectEvent((at: maplibregl.LngLat) => {
    useStore.getState().pickAt({ lat: at.lat, lon: at.lng }) // plans once both ends are chosen (useAutoPlan)
  })

  const onTrafficClick = useEffectEvent((map: MlMap, e: MapLayerMouseEvent) => {
    // MapLibre hands feature properties back with nulls as the string 'null'.
    const p = e.features?.[0]?.properties as
      | {
          level: string
          kmh: number | 'null'
          usual: number | 'null'
          source: string
        }
      | undefined
    if (!p || p.level === 'null' || p.level == null) return // unknown stretch: nothing to tell
    const roads = p.source === 'roads'
    const kmh = p.kmh === 'null' ? null : p.kmh
    const usual = p.usual === 'null' ? null : p.usual
    reactPopup(
      map,
      e.lngLat,
      <>
        {kmh != null ? (roads ? m.trafficRoads(kmh) : m.trafficHere(kmh)) : null}
        <br />
        {usual != null ? (roads ? m.trafficFree(usual) : m.trafficUsual(usual)) : m.trafficNoUsual}
        <br />
        <small>{roads ? m.trafficSourceRoads : m.trafficSource}</small>
      </>,
    )
  })

  // ---- create the map once
  useEffect(() => {
    const start = window.location.pathname === '/' ? lastMe() : null
    const map = new maplibregl.Map({
      container: container.current!,
      style: BASEMAP_URL,
      // A rebuilt map keeps the view. Else where the device last was, else central Tel Aviv: this visit's fix moves
      // it on when it comes.
      center: camera?.center ?? (start ? [start.lon, start.lat] : [34.7818, 32.0853]),
      zoom: camera?.zoom ?? (start ? 15.5 : 14),
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      fadeDuration: 100,
    })
    mapRef.current = map
    mapApi.attach(map)
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()

    const offTheme = onThemeChange(() => map.setStyle(BASEMAP_URL, { diff: false }))
    map.on('style.load', () => onStyleLoad(map))

    // OpenFreeMap can be slow or briefly unreachable. MapLibre never re-requests a style or tile that
    // failed, which left a blank map for good. Reload the style with backoff until everything is in.
    let attempt = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    const healthy = () => map.isStyleLoaded() && map.areTilesLoaded()
    const scheduleRetry = () => {
      if (retry) return
      retry = setTimeout(
        () => {
          retry = undefined
          if (lost || healthy()) return
          attempt++
          if (attempt === 2) useStore.getState().showToast((mm) => mm.mapRetrying)
          map.setStyle(BASEMAP_URL, { diff: false })
        },
        Math.min(60_000, 3000 * 2 ** attempt),
      )
    }
    map.on('error', scheduleRetry)

    // A lost WebGL context: MapLibre redraws when the browser gives it back. Some phones never do, so once the page
    // is on screen and the context is still gone after a moment, the map is rebuilt.
    let lost = false
    let lostTimer: ReturnType<typeof setTimeout> | undefined
    const rebuildIfStillLost = () => {
      clearTimeout(lostTimer)
      if (lost && !document.hidden) lostTimer = setTimeout(rebuildMap, RESTORE_WAIT)
    }
    map.on('webglcontextlost', () => {
      lost = true
      rebuildIfStillLost()
    })
    map.on('webglcontextrestored', () => {
      lost = false
      clearTimeout(lostTimer)
    })
    document.addEventListener('visibilitychange', rebuildIfStillLost)
    map.on('idle', () => {
      if (healthy()) attempt = 0
    })
    const onOnline = () => {
      clearTimeout(retry)
      retry = undefined
      if (!healthy()) map.setStyle(BASEMAP_URL, { diff: false })
    }
    window.addEventListener('online', onOnline)

    const box = {
      current: null as { s: number; n: number; w: number; e: number } | null,
    }
    map.on('load', () => loadStops(map, box))
    map.on('zoom', () => {
      const zoomedOut = map.getZoom() < STOPS_MIN_ZOOM
      if (useStore.getState().zoomedOut !== zoomedOut) useStore.setState({ zoomedOut })
    })
    map.on(
      'moveend',
      debounce(() => void loadStops(map, box), 200),
    )
    // One handler for every stop a tap can land on, so a tap picks one stop, the one nearest it. A line's own stops
    // (drawn over the stop signs) come first: they open in the line's list (onLineStop). The selected stop is drawn
    // by its own layer; it stays tappable like the rest.
    const stopLayers = ['stops-sel', 'stops']
    const tapLayers = ['route-stops-hit', ...stopLayers]
    map.on('click', tapLayers, (e) => {
      const project = (c: [number, number]) => map.project(c)
      const hits = e.features ?? []
      const onLine = hits.filter((f) => f.layer.id === 'route-stops-hit')
      const code = nearestTap(onLine, e.point, project)?.properties.code as number | undefined
      if (code != null && onLineStop(code)) return
      const signs = hits.filter((f) => f.layer.id !== 'route-stops-hit')
      const id = nearestTap(signs, e.point, project)?.properties.id as number | undefined
      const stop = id != null ? stopsById.current.get(id) : undefined
      if (stop) onStopClick(stop)
    })
    map.on('mouseenter', tapLayers, () => (map.getCanvas().style.cursor = 'pointer'))
    map.on('mouseleave', tapLayers, () => (map.getCanvas().style.cursor = ''))
    map.on('click', 'ride-jam-hit', (e) => onTrafficClick(map, e))
    map.on('click', (e) => onMapClick(e.lngLat))

    // long-press (touch) / right-click (mouse) → set start or destination
    map.on('contextmenu', (e) => openPointMenu(map, e.lngLat))
    let press: ReturnType<typeof setTimeout> | undefined
    const cancel = () => clearTimeout(press)
    map.on('touchstart', (e) => {
      cancel()
      if (e.originalEvent.touches.length !== 1) return
      press = setTimeout(() => openPointMenu(map, e.lngLat), 550)
    })
    for (const ev of ['touchend', 'touchcancel', 'touchmove', 'movestart', 'zoomstart'] as const) map.on(ev, cancel)
    // Moving the map by hand (a drag, a pinch, the wheel) stops it following the device's location.
    map.on('movestart', (e) => {
      if (e.originalEvent) mapApi.handMoved()
    })

    return () => {
      cancel()
      clearTimeout(retry)
      clearTimeout(lostTimer)
      document.removeEventListener('visibilitychange', rebuildIfStillLost)
      window.removeEventListener('online', onOnline)
      offTheme()
      camera = { center: map.getCenter().toArray(), zoom: map.getZoom() }
      mapApi.detach()
      map.remove()
      mapRef.current = null
    }
  }, [])

  // ---- language: label names. Attribution is not a map control: it lives behind the info button (MapControls).
  useEffect(() => {
    const map = mapRef.current!
    // Before the first style load, the 'style.load' handler applies the language instead.
    if (map.isStyleLoaded()) applyLabelLanguage(map, lang)
    else map.once('idle', () => applyLabelLanguage(map, lang))
  }, [lang])

  const [tappedBus, setTappedBus] = useState<{ ref: string; map: MlMap } | null>(null)

  // ---- overlays pushed by views
  useEffect(() => setGeo('route', overlay.route), [overlay.route])
  useEffect(() => setGeo('routeStops', overlay.routeStops), [overlay.routeStops])
  useEffect(() => setGeo('jams', overlay.jams), [overlay.jams])
  useEffect(() => {
    const map = mapRef.current!
    if (hasStyle(map) && map.getLayer('stops-sel')) selectStopLayers(map, selectedStopId)
  }, [selectedStopId])

  useEffect(() => {
    const map = mapRef.current!
    const markers = overlay.vehicles.flatMap(({ route, vehicles, followed }) =>
      vehicles.map((v) => {
        const el = document.createElement('div')
        el.className = v.vehicle_ref === followed ? `${styles.vehicle} ${styles.followed}` : styles.vehicle!
        el.style.setProperty('--mode-color', lineColorValue(route))
        const heading = document.createElement('div')
        heading.className = styles.heading!
        // No reported bearing (common when the bus is stopped): show no triangle rather than one pointing north.
        if (v.bearing == null) heading.style.display = 'none'
        else heading.style.transform = `rotate(${v.bearing}deg)`
        const body = document.createElement('div')
        body.className = styles.vehicleBadge!
        body.textContent = route.mode === 'train' ? '' : route.short_name
        el.append(heading, body)
        const marker = new maplibregl.Marker({ element: el }).setLngLat([v.lon, v.lat]).addTo(map)
        el.addEventListener('click', (ev) => {
          ev.stopPropagation()
          const tap = useStore.getState().vehicleTap
          useStore.setState({ vehicleTap: { ref: v.vehicle_ref, n: (tap?.n ?? 0) + 1 } })
          setTappedBus({ ref: v.vehicle_ref, map })
        })
        return marker
      }),
    )
    return () => markers.forEach((mk) => mk.remove())
  }, [overlay.vehicles])

  // The tapped bus's label, on the bus's newest position; gone when the bus is.
  const labelled = overlay.vehicles
    .flatMap(({ route, vehicles }) => vehicles.map((vehicle) => ({ route, vehicle })))
    .find((b) => b.vehicle.vehicle_ref === tappedBus?.ref)

  // ---- start / destination pins and my location
  useEffect(() => {
    const map = mapRef.current!
    const pins: maplibregl.Marker[] = []
    if (from && !from.me) {
      const el = document.createElement('div')
      el.className = styles.pinFrom!
      pins.push(new maplibregl.Marker({ element: el }).setLngLat([from.lon, from.lat]).addTo(map))
    }
    if (to && !to.me) {
      const el = document.createElement('div')
      el.className = styles.pinTo!
      el.innerHTML = pinToSvg
      pins.push(new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([to.lon, to.lat]).addTo(map))
    }
    drawStops()
    return () => pins.forEach((p) => p.remove())
  }, [from, to])

  // One dot for the device's location, moved with each fix (GPS updates come every second or so while moving).
  const meMarker = useRef<maplibregl.Marker | null>(null)
  useEffect(() => {
    if (!me || hideMe()) return
    if (meMarker.current) meMarker.current.setLngLat([me.lon, me.lat])
    else {
      const el = document.createElement('div')
      el.className = styles.me!
      el.dataset.me = ''
      meMarker.current = new maplibregl.Marker({ element: el }).setLngLat([me.lon, me.lat]).addTo(mapRef.current!)
    }
  }, [me])
  useEffect(
    () => () => {
      meMarker.current?.remove()
      meMarker.current = null
    },
    [],
  )

  return (
    <>
      <div className={styles.map} ref={container} aria-label={m.map} />
      <div
        className={styles.popups}
        ref={(el) => {
          popupLayer = el
        }}
      />
      {labelled && tappedBus ? (
        <BusLabel
          key={labelled.vehicle.vehicle_ref}
          map={tappedBus.map}
          {...labelled}
          open={openPopup}
          onClose={() => setTappedBus(null)}
        />
      ) : null}
    </>
  )
}
