// Reads the Ministry of Transport GTFS zip (route geometry from shapes.txt, plus the way traffic faces at each stop).
// Build time only: scripts/build-data.ts runs it in the nightly data job and writes the static files that
// shapes.ts reads in the browser. Stride's copy of GTFS has no shapes; Stride's `line_ref` is MOT's `route_id`.
import { Unzip, UnzipInflate } from 'fflate'
import { encodeShape, type MotImport } from './dataFormat.ts'
import { linePatternCollector } from './linePatterns.ts'
import { stopBearingCollector } from './stopBearings.ts'

export const FEED_URL = 'https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip'
const E6 = 1e6

/** Splits one CSV line, honouring double-quoted fields ("a,b" and "" escapes). */
export function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(',')
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (q && c === '"' && line[i + 1] === '"') {
      cur += c
      i++
    } else if (c === '"') q = !q
    else if (c === ',' && !q) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

/** Feeds text chunks in, calls `row` with each data row keyed by the header's column positions. */
function csvReader(row: (cols: string[], col: (name: string) => number) => void) {
  const dec = new TextDecoder('utf-8')
  let rest = ''
  let header: Map<string, number> | null = null
  const col = (name: string) => {
    const i = header?.get(name)
    if (i == null) throw new Error(`GTFS column "${name}" missing`)
    return i
  }
  const line = (l: string) => {
    if (l.endsWith('\r')) l = l.slice(0, -1)
    if (!l) return
    if (!header) {
      header = new Map(splitCsv(l.replace(/^﻿/, '')).map((h, i) => [h.trim(), i]))
      return
    }
    row(splitCsv(l), col)
  }
  return (chunk: Uint8Array, final: boolean) => {
    const text = rest + dec.decode(chunk, { stream: !final })
    const lines = text.split('\n')
    rest = final ? '' : lines.pop()!
    for (const l of lines) line(l)
  }
}

/**
 * Reads trips, shapes, stop_times and stops out of a GTFS zip stream (everything else in the zip is skipped
 * unread) into what the data files hold (dataFormat.ts: motFiles). Points are packed into one Int32Array while
 * reading, so the whole country's shapes fit in memory for working out the stop directions.
 */
export async function importMot(zip: AsyncIterable<Uint8Array>): Promise<MotImport> {
  const bearings = stopBearingCollector()
  const patterns = linePatternCollector()
  const routes = new Map<string, Set<string>>()
  /** [offset, count] of each shape's points in `bin`. */
  const shapes: Record<string, [number, number]> = {}
  let bin = new Int32Array(1 << 22)
  let n = 0 // points written
  let cur: string | null = null
  let pts: [seq: number, lon: number, lat: number][] = []
  const flush = () => {
    if (cur == null || !pts.length) return
    if (shapes[cur]) throw new Error(`shapes.txt is not grouped by shape_id (${cur} appears twice)`)
    pts.sort((a, b) => a[0] - b[0])
    while (bin.length < (n + pts.length) * 2) {
      const bigger = new Int32Array(bin.length * 2)
      bigger.set(bin)
      bin = bigger
    }
    shapes[cur] = [n, pts.length]
    for (const [, lon, lat] of pts) {
      bin[n * 2] = Math.round(lon * E6)
      bin[n * 2 + 1] = Math.round(lat * E6)
      n++
    }
    pts = []
  }
  const readers: Record<string, (chunk: Uint8Array, final: boolean) => void> = {
    'trips.txt': csvReader((c, col) => {
      const route = c[col('route_id')]
      const shape = c[col('shape_id')]
      if (route) patterns.trip(c[col('trip_id')]!, route) // a line with no shape still has stops
      if (!route || !shape) return
      bearings.trip(c[col('trip_id')]!, shape)
      let set = routes.get(route)
      if (!set) routes.set(route, (set = new Set()))
      set.add(shape)
    }),
    'shapes.txt': csvReader((c, col) => {
      const id = c[col('shape_id')]!
      if (id !== cur) {
        flush()
        cur = id
      }
      pts.push([Number(c[col('shape_pt_sequence')]), Number(c[col('shape_pt_lon')]), Number(c[col('shape_pt_lat')])])
    }),
    'stop_times.txt': csvReader((c, col) => {
      const trip = c[col('trip_id')]!
      const stop = Number(c[col('stop_id')])
      const seq = Number(c[col('stop_sequence')])
      bearings.stopTime(trip, stop, seq)
      patterns.stopTime(trip, stop, seq, c[col('arrival_time')]!)
    }),
    'stops.txt': csvReader((c, col) => {
      const id = Number(c[col('stop_id')])
      const code = Number(c[col('stop_code')])
      bearings.stop(id, code, Number(c[col('stop_lat')]), Number(c[col('stop_lon')]))
      patterns.stop(id, code)
    }),
  }
  let failure: Error | null = null
  const done = new Set<string>()
  const uz = new Unzip((file) => {
    const read = readers[file.name]
    if (!read) return
    file.ondata = (err, chunk, final) => {
      if (err) return void (failure ??= err)
      try {
        read(chunk, final)
        if (final) done.add(file.name)
      } catch (e) {
        failure ??= e as Error
      }
    }
    file.start()
  })
  uz.register(UnzipInflate)
  for await (const chunk of zip) {
    uz.push(chunk)
    if (failure) throw failure
  }
  uz.push(new Uint8Array(0), true)
  if (failure) throw failure
  flush()
  // The stop directions are a bonus: a zip without stop_times or stops still gives its shapes.
  for (const f of ['trips.txt', 'shapes.txt']) if (!done.has(f)) throw new Error(`GTFS zip has no ${f}`)
  const packed = bin.subarray(0, n * 2)
  const byCode =
    done.has('stop_times.txt') && done.has('stops.txt') ? bearings.finish((id) => shapePoints(packed, shapes[id])) : {}
  const encoded: Record<string, number[]> = {}
  for (const [id, at] of Object.entries(shapes)) {
    const xy = shapePoints(packed, at)!
    const lngLats = function* () {
      for (let i = 0; i < xy.length; i += 2) yield [xy[i]! / E6, xy[i + 1]! / E6] as [number, number]
    }
    encoded[id] = encodeShape(lngLats())
  }
  return {
    routes: Object.fromEntries([...routes].map(([r, s]) => [r, [...s].filter((id) => shapes[id])])),
    shapes: encoded,
    bearings: byCode,
    // Like the directions, a bonus: without stop_times or stops the planner asks Stride for each line's stops.
    lineStops: done.has('stop_times.txt') && done.has('stops.txt') ? patterns.finish() : {},
  }
}

const shapePoints = (bin: Int32Array, at: [number, number] | undefined) =>
  at && bin.subarray(at[0] * 2, (at[0] + at[1]) * 2)
