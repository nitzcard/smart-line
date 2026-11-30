import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vite-plus/test'
import { buildShapes } from './gtfsImport.ts'
import { bearingAlong, dominantBearing, stopBearingCollector } from './stopBearings.ts'

const E6 = 1e6
/** A shape as the packed lon/lat microdegree pairs the server stores. */
const pack = (...pts: [lon: number, lat: number][]) =>
  Int32Array.from(pts.flatMap(([lon, lat]) => [Math.round(lon * E6), Math.round(lat * E6)]))
// 0.001° of latitude is about 111 m.
const north = pack([34.8, 32.0], [34.8, 32.001], [34.8, 32.002])

describe('bearingAlong', () => {
  it('reads the direction of the shape next to the stop', () => {
    expect(bearingAlong(north, 0, 34.80003, 32.001)!.bearing).toBeCloseTo(0, 0)
    const east = pack([34.8, 32.0], [34.801, 32.0], [34.802, 32.0])
    expect(bearingAlong(east, 0, 34.801, 32.00003)!.bearing).toBeCloseTo(90, 0)
    const south = pack([34.8, 32.002], [34.8, 32.001], [34.8, 32.0])
    expect(bearingAlong(south, 0, 34.80003, 32.001)!.bearing).toBeCloseTo(180, 0)
    const west = pack([34.802, 32.0], [34.801, 32.0], [34.8, 32.0])
    expect(bearingAlong(west, 0, 34.801, 32.00003)!.bearing).toBeCloseTo(270, 0)
  })

  it('finds nothing when the shape does not pass the stop', () => {
    expect(bearingAlong(north, 0, 34.81, 32.001)).toBeNull()
  })

  it('does not look back before where the previous stop was', () => {
    // The route goes north then returns south on the same road: the second visit to the spot faces south.
    const loop = pack([34.8, 32.0], [34.8, 32.002], [34.8, 32.0])
    const first = bearingAlong(loop, 0, 34.80003, 32.001)!
    expect(first.bearing).toBeCloseTo(0, 0)
    expect(bearingAlong(loop, 1, 34.80003, 32.001)!.bearing).toBeCloseTo(180, 0)
  })

  it('smooths over a short kink instead of taking one tiny segment', () => {
    // A 3 m hook sideways right at the stop; the road itself runs north.
    const kink = pack([34.8, 32.0], [34.8, 32.00099], [34.80003, 32.001], [34.8, 32.00101], [34.8, 32.002])
    expect(bearingAlong(kink, 0, 34.80003, 32.001)!.bearing).toBeLessThan(15)
  })
})

describe('dominantBearing', () => {
  it('averages near 0° across the wrap and ignores a lone outlier', () => {
    expect(dominantBearing([358, 2, 0, 1, 359, 180])).toBe(0)
  })

  it('keeps a direction every trip agrees on, wherever it falls between bins', () => {
    expect(dominantBearing([66.4, 66.4, 66.4])).toBe(66)
    expect(dominantBearing([199.2, 199.2])).toBe(199)
    expect(dominantBearing([90])).toBe(90)
  })

  it('has no answer without trips', () => {
    expect(dominantBearing([])).toBeNull()
  })
})

describe('stopBearingCollector', () => {
  it('learns a pattern from its trips, even though trips arrive after stop_times', () => {
    const c = stopBearingCollector()
    c.stop(1, 100, 32.0005, 34.80003)
    c.stop(2, 200, 32.0015, 34.80003)
    // Two trips with the same stops, and a third going the other way along the same road.
    for (const t of ['a', 'b']) {
      c.stopTime(t, 1, 1)
      c.stopTime(t, 2, 2)
    }
    c.stopTime('c', 2, 1)
    c.stopTime('c', 1, 2)
    c.trip('a', 'up')
    c.trip('c', 'down')
    const shapes: Record<string, Int32Array> = {
      up: north,
      down: pack([34.8, 32.002], [34.8, 32.0]),
    }
    // Stop 1 is passed northbound by trips a and b, and southbound by c; the two northbound trips win.
    expect(c.finish((id) => shapes[id])).toEqual({ '100': 0, '200': 0 })
  })

  it('tells the stops of a station apart by their own trips', () => {
    const c = stopBearingCollector()
    // Same coordinates, one stop per direction.
    c.stop(1, 100, 32.001, 34.80003)
    c.stop(2, 200, 32.001, 34.80003)
    c.stopTime('up', 1, 1)
    c.stopTime('down', 2, 1)
    c.trip('up', 'n')
    c.trip('down', 's')
    const shapes: Record<string, Int32Array> = { n: north, s: pack([34.8, 32.002], [34.8, 32.0]) }
    const out = c.finish((id) => shapes[id])
    expect(out['100']).toBe(0)
    expect(out['200']).toBe(180)
  })

  it('leaves out stops whose trips have no shape', () => {
    const c = stopBearingCollector()
    c.stop(1, 100, 32.001, 34.80003)
    c.stopTime('t', 1, 1)
    c.trip('t', 'missing')
    expect(c.finish(() => undefined)).toEqual({})
  })
})

describe('buildShapes with stop directions', () => {
  const zip = zipSync({
    // The real feed lists stop_times.txt before trips.txt.
    'shapes.txt': strToU8(
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n' +
        '7,32.0,34.8,1\n7,32.001,34.8,2\n7,32.002,34.8,3\n' +
        '8,32.002,34.8,1\n8,32.0,34.8,2\n',
    ),
    'stop_times.txt': strToU8(
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
        't1,05:00:00,05:00:00,11,1\nt1,05:01:00,05:01:00,12,2\n' +
        't2,06:00:00,06:00:00,13,1\n',
    ),
    'stops.txt': strToU8(
      'stop_id,stop_code,stop_name,stop_lat,stop_lon\n' +
        '11,5001,A,32.0003,34.80003\n12,5002,B,32.0016,34.80003\n13,5003,C,32.001,34.79997\n',
    ),
    'trips.txt': strToU8('route_id,service_id,trip_id,shape_id\n1,1,t1,7\n2,1,t2,8\n'),
  })
  async function* chunks(bytes: Uint8Array, size = 11) {
    for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size)
  }

  it('maps each stop code to the direction of its trip', async () => {
    const { bearings } = await buildShapes(chunks(zip), 'f')
    expect(bearings).toEqual({ '5001': 0, '5002': 0, '5003': 180 })
  })
})
