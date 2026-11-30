// Setup for the engine specs: the real Engine in its Web Worker, with only the outside world recorded.
// Stride, the static /data/ files and the Edge's /api/* answers are replayed from one gzipped HAR per spec
// (e2e/fixtures/engine/<spec>.har.gz), with the clock frozen at the moment they were recorded.
// `npm run e2e:record` records them again against the real services (see scripts/e2e-record.ts).
// The UI specs (e2e/*.spec.ts) fake the Engine instead; these check that its answers reach the screen.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { test as base, expect, type Page } from '@playwright/test'

export const RECORDING = process.env.E2E_RECORD === '1'
const DIR = path.resolve(import.meta.dirname, '..', 'fixtures', 'engine')

/** What the Engine fetches from outside: replayed from the HAR (and recorded into it). */
const OUTSIDE = /open-bus-stride-api\.hasadna\.org\.il|\/data\/|\/api\//

/** Each run serves the app on its own port, so the app's own files are looked up without their origin. */
const keyOf = (url: string) => url.replace(/^https?:\/\/localhost:\d+/, '')

interface HarEntry {
  request: { url: string }
  response: {
    status: number
    headers: { name: string; value: string }[]
    content: { text?: string; mimeType?: string }
  }
}

/** The recorded answers by URL (the first one, when a URL was asked more than once). */
function loadHar(file: string) {
  const har = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as { log: { entries: HarEntry[] } }
  const byUrl = new Map<string, HarEntry['response']>()
  for (const e of har.log.entries) if (!byUrl.has(keyOf(e.request.url))) byUrl.set(keyOf(e.request.url), e.response)
  return byUrl
}

/**
 * Playwright's clock doesn't reach Web Workers, and the Engine puts times in its Stride queries, so its Worker
 * script gets the same frozen clock put in front of it. Timers keep running; only "now" stands still.
 */
const workerClock = (now: number) => `{
  const T = ${now}, R = Date
  class D extends R { constructor(...a) { a.length ? super(...a) : super(T) } static now() { return T } }
  globalThis.Date = D
}
`

/** Replays (or records) the outside world for this spec; returns the frozen "now" (epoch ms). */
async function useOutside(page: Page, name: string): Promise<number> {
  const meta = path.join(DIR, `${name}.json`)
  const now = RECORDING ? Date.now() : (JSON.parse(readFileSync(meta, 'utf8')) as { now: number }).now
  if (RECORDING) writeFileSync(meta, `${JSON.stringify({ now, recorded: new Date(now).toISOString() }, null, 2)}\n`)
  await page.clock.setFixedTime(now)
  await page.route('**/assets/worker-*.js', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, body: workerClock(now) + (await res.text()) })
  })
  // Map tiles and fonts are not part of what is tested.
  await page.route(/^https?:\/\/(?!localhost)(?!open-bus-stride)/, (r) => r.abort())
  if (RECORDING) {
    // Written when the page closes; scripts/e2e-record.ts trims it into <name>.har.gz.
    await page.routeFromHAR(path.join(DIR, `${name}.har`), {
      url: OUTSIDE,
      update: true,
      updateContent: 'embed',
      updateMode: 'minimal',
    })
    return now
  }
  const recorded = loadHar(path.join(DIR, `${name}.har.gz`))
  await page.route(OUTSIDE, (route) => {
    const res = recorded.get(keyOf(route.request().url()))
    if (!res) return route.abort()
    const type = res.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? res.content.mimeType
    return route.fulfill({ status: res.status, contentType: type, body: res.content.text ?? '' })
  })
  return now
}

export const test = base.extend<{ outside: (name: string) => Promise<number>; pageErrors: string[] }>({
  // auto: a script error on the page fails every engine spec.
  pageErrors: [
    async ({ page }, provide) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await provide(errors)
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
  /** Call first in each spec, with the spec's recording name. */
  outside: async ({ page }, provide) => {
    await provide((name) => useOutside(page, name))
  },
})

export { expect }
/** The real Engine is slow on a cold start when recording (8–40 s a plan); replays answer at once. */
export const TIMEOUT = RECORDING ? 180_000 : 30_000
export const WAIT = RECORDING ? 120_000 : 10_000

/** ISO time of 08:00 in Israel on the day after `now`: a busy hour, whenever the recording was made. */
export function tomorrowAt8(now: number) {
  const tz = 'Asia/Jerusalem'
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(now + 24 * 3600_000))
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(new Date(now))
    .find((p) => p.type === 'timeZoneName')!
    .value.replace('GMT', '')
  return new Date(`${day}T08:00:00${offset}`).toISOString()
}

/** Public places in Tel Aviv (never anyone's home). */
export const DIZENGOFF_CENTER = { lat: 32.0753, lon: 34.7748 }
export const TEL_AVIV_UNIVERSITY = { lat: 32.1133, lon: 34.8044 }
/** The stop at Dizengoff Center, on Dizengoff Street. */
export const DIZENGOFF_CENTER_STOP = 25609
