// Records the engine specs' outside world again (`npm run e2e:record`): runs e2e/engine/ against the real
// Stride, the built /data/ files and the Edge, then trims each HAR so the committed fixtures stay small:
//   - requests the test left unfinished are dropped (they would replay as failures)
//   - each day's national stops file keeps only the stops in Gush Dan, where the specs' trips are
//   - the traffic layer's GPS tiles are dropped: big, and no spec reads them (replayed, the map shows no colours)
// and fails when a trimmed HAR is still over the size limit. Record at a busy hour: the stop spec needs lines
// that call soon. Run `npm run data` first, so today's static files exist, or take them from the live site:
// E2E_DATA_ORIGIN=https://<site> npm run e2e:record (behind an HTTPS proxy, add NODE_USE_ENV_PROXY=1).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

const DIR = path.resolve(import.meta.dirname, '..', 'e2e', 'fixtures', 'engine')
const MAX_BYTES = 1_000_000
/** Gush Dan, generously: every stop a trip in the specs could board, change at or leave from. */
const AREA = { s: 31.9, n: 32.25, w: 34.65, e: 35.0 }

interface Entry {
  request: { url: string }
  response: { status: number; content: { text?: string; size?: number } }
}

/** The traffic layer's queries: bus GPS in a lat/lon box (src/engine/trafficBus.ts). */
const TRAFFIC_TILE = /\/siri_vehicle_locations\/list\?lat__greater_or_equal=/

const inArea = (s: { lat: number; lon: number }) =>
  s.lat >= AREA.s && s.lat <= AREA.n && s.lon >= AREA.w && s.lon <= AREA.e

function trim(entries: Entry[]): Entry[] {
  return entries
    .filter((e) => e.response.status > 0 && !TRAFFIC_TILE.test(e.request.url))
    .map((e) => {
      const { content } = e.response
      if (!/\/data\/stops\/\d{4}-\d{2}-\d{2}\.json$/.test(e.request.url) || !content.text?.startsWith('[')) return e
      const kept = (JSON.parse(content.text) as { lat: number; lon: number }[]).filter(inArea)
      const text = JSON.stringify(kept)
      return { ...e, response: { ...e.response, content: { ...content, text, size: text.length } } }
    })
}

// `npm run e2e:record -- e2e/engine/perf` records only those specs (default: every engine spec).
const specs = process.argv.slice(2)
execFileSync('npx', ['playwright', 'test', ...(specs.length ? specs : ['e2e/engine']), '--reporter=line'], {
  stdio: 'inherit',
  env: { ...process.env, E2E_RECORD: '1' },
})

let tooBig = false
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.har'))) {
  const raw = path.join(DIR, file)
  const har = JSON.parse(readFileSync(raw, 'utf8')) as { log: { entries: Entry[] } }
  har.log.entries = trim(har.log.entries)
  const gz = gzipSync(JSON.stringify(har), { level: 9 })
  writeFileSync(`${raw}.gz`, gz)
  rmSync(raw)
  console.log(`${file}.gz: ${har.log.entries.length} requests, ${(gz.length / 1e6).toFixed(2)} MB`)
  if (gz.length > MAX_BYTES) tooBig = true
}
if (tooBig) {
  console.error(`A HAR is over ${MAX_BYTES / 1e6} MB: trim more in scripts/e2e-record.ts, or shorten the spec.`)
  process.exit(1)
}
