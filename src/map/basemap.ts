import type { ExpressionSpecification, Map as MlMap } from 'maplibre-gl'

/**
 * Both themes draw OpenFreeMap's Liberty map (free, no key), recoloured here so it reads like a printed street map:
 * green parks, blue water, white streets, yellow trunk roads, orange highways. Dark mode is the same map at night:
 * the same colours, deep and muted on the app's navy, rather than a grey map where everything looks alike.
 */
export const BASEMAP_URL = 'https://tiles.openfreemap.org/styles/liberty'

type Palette = {
  fills: Record<string, string>
  /** Roads by kind: [fill, casing]; trunk_primary is split by class so only trunk roads are coloured. */
  roads: Record<
    'motorway' | 'trunk' | 'primary' | 'secondary_tertiary' | 'minor' | 'service' | 'path',
    [string, string]
  >
  rail: string
  water: string
  boundary: string
  text: string
  roadText: string
  waterText: string
  halo: string
  background?: string
}

const LIGHT: Palette = {
  fills: {},
  roads: {
    motorway: ['#ffcc88', '#e9ac77'],
    trunk: ['#ffe08a', '#e9b96a'],
    primary: ['#ffffff', '#d6d0c6'],
    secondary_tertiary: ['#ffffff', '#d6d0c6'],
    minor: ['#ffffff', '#cfcdca'],
    service: ['#ffffff', '#cfcdca'],
    path: ['#ffffff', '#d9d6d0'],
  },
  rail: '#bbbbbb',
  water: '#a0c8f0',
  // Labels and borders keep the style's own colours in light mode.
  boundary: '',
  text: '',
  roadText: '',
  waterText: '',
  halo: '',
}

// On the app's dark navy (#0F1A28): land a shade lighter, colours kept but dimmed so labels and routes stay on top.
const DARK: Palette = {
  background: '#172333',
  fills: {
    landuse_residential: '#1b2838',
    park: '#1f4433',
    landcover_wood: '#1f442e',
    landcover_grass: '#22482f',
    landcover_wetland: '#1d3a36',
    landcover_ice: '#26323f',
    landcover_sand: '#38352a',
    landuse_pitch: '#22402f',
    landuse_track: '#22402f',
    landuse_cemetery: '#24382c',
    landuse_hospital: '#3e2538',
    landuse_school: '#33321f',
    aeroway_fill: '#202c3b',
    water: '#123a5c',
    building: '#22303f',
  },
  roads: {
    motorway: ['#a85f2b', '#5e361b'],
    trunk: ['#9a7a2e', '#5c4920'],
    primary: ['#4a5a6e', '#1b2634'],
    secondary_tertiary: ['#435265', '#1b2634'],
    minor: ['#34435a', '#1b2634'],
    service: ['#2e3b4e', '#1b2634'],
    path: ['#3a4a5e', '#1b2634'],
  },
  rail: '#56657a',
  water: '#2a6596',
  boundary: '#6b7a90',
  text: '#dde5ef',
  roadText: '#a9b6c6',
  waterText: '#7fb3e6',
  halo: '#0f1a28',
}

/** Lines that aren't roads, which keep the style's colour in light mode. */
const DARK_LINES: Record<string, string> = {
  boundary: DARK.boundary,
  aeroway: '#2c3a4c',
  park_outline: '#21422f',
}

const kindOf = (id: string): keyof Palette['roads'] | 'trunk_primary' | 'link' | null => {
  for (const k of ['motorway_link', 'motorway', 'trunk_primary', 'secondary_tertiary', 'link'] as const)
    if (id.includes(k)) return k === 'motorway_link' ? 'motorway' : k
  if (/_(minor|street)/.test(id)) return 'minor'
  if (id.includes('service_track')) return 'service'
  if (id.includes('path_pedestrian')) return 'path'
  return null
}

function roadColor(p: Palette, id: string, casing: boolean): string | ExpressionSpecification | null {
  const kind = kindOf(id)
  if (!kind) return null
  const i = casing ? 1 : 0
  if (kind === 'trunk_primary') return ['match', ['get', 'class'], 'trunk', p.roads.trunk[i], p.roads.primary[i]]
  return p.roads[kind === 'link' ? 'secondary_tertiary' : kind][i]
}

type Paint = [prop: Parameters<MlMap['setPaintProperty']>[1], value: Parameters<MlMap['setPaintProperty']>[2]]

/** Recolours the loaded Liberty style for the theme. Layers it doesn't know keep the style's own paint. */
export function paintBasemap(map: MlMap, dark: boolean) {
  const p = dark ? DARK : LIGHT
  const set = (id: string, ...paint: Paint) => map.setPaintProperty(id, ...paint)
  for (const l of map.getStyle().layers) {
    const id = l.id
    if (id === 'building-3d') map.setLayoutProperty(id, 'visibility', 'none') // the map never tilts
    else if (l.type === 'background' && p.background) set(id, 'background-color', p.background)
    else if (l.type === 'raster' && dark) set(id, 'raster-opacity', 0.15)
    else if (l.type === 'fill' && p.fills[id]) {
      set(id, 'fill-color', p.fills[id])
      if (dark) set(id, 'fill-opacity', 1)
      if (dark && id === 'building') set(id, 'fill-outline-color', '#2a3a4c')
    } else if (l.type === 'fill' && id === 'road_area_pattern') {
      if (dark) set(id, 'fill-opacity', 0.12) // a white hatch, glaring on the dark map
    } else if (l.type === 'line') {
      const own = DARK_LINES[id.split('_')[0]!] ?? DARK_LINES[id]
      if (id.startsWith('waterway')) set(id, 'line-color', p.water)
      else if (id.includes('rail')) set(id, 'line-color', p.rail)
      else if (own) {
        if (dark) set(id, 'line-color', own)
      } else {
        const c = roadColor(p, id, id.endsWith('_casing'))
        if (c) set(id, 'line-color', c)
      }
    } else if (dark && l.type === 'symbol' && l.layout?.['text-field'] != null && !id.includes('shield')) {
      const water = id.startsWith('water')
      set(id, 'text-color', water ? p.waterText : id.startsWith('highway-name') ? p.roadText : p.text)
      set(id, 'text-halo-color', p.halo)
      if (l.layout['icon-image']) set(id, 'icon-opacity', 0.75)
    }
  }
}
