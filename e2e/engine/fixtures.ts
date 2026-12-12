// Setup for the engine specs: the real Engine in its Web Worker, with only the outside world recorded.
// Stride, the static /data/ files and the Edge's /api/* answers are replayed from one gzipped HAR per spec
// (e2e/fixtures/engine/<spec>.har.gz), with the clock frozen at the moment they were recorded. A spec can slow
// chosen sources down (`delay`) to check that the screen doesn't wait for them (e2e/engine/perf/).
//   E2E_RECORD=1  records the HARs again against the real services (`npm run e2e:record`, scripts/e2e-record.ts)
//   E2E_LIVE=1    runs against the real services, recording nothing (`npm run e2e:perf:live`)
// E2E_DATA_ORIGIN (e.g. the live site) serves the /data/ files that aren't built locally (`npm run data`).
// The UI specs (e2e/*.spec.ts) fake the Engine instead; these check that its answers reach the screen.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { test as base, expect, type Page, type Route } from '@playwright/test'

export const RECORDING = process.env.E2E_RECORD === '1'
export const LIVE = process.env.E2E_LIVE === '1'
const DATA_ORIGIN = process.env.E2E_DATA_ORIGIN
const DIR = path.resolve(import.meta.dirname, '..', 'fixtures', 'engine')
/** The /data/ files built locally (`npm run data`): served by the app itself, even with E2E_DATA_ORIGIN. */
const PUBLIC_DATA = path.resolve(import.meta.dirname, '..', '..', 'public', 'data')

/** What the Engine fetches from outside: replayed from the HAR (and recorded into it). */
const OUTSIDE = /open-bus-stride-api\.hasadna\.org\.il|\/data\/|\/api\//

/** Each run serves the app on its own port, so the app's own files are looked up without their origin. */
const keyOf = (url: string) => url.replace(/^https?:\/\/localhost:\d+/, '')

interface HarEntry {
  request: { url: string }
  response: {
    status: number
    headers: { name: string; value: string }[]
    content: { text?: string; mimeType?: string; size?: number }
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

/**
 * Fetches one outside request for real, from this (Node) process: unlike the browser's own fetch it can serve
 * /data/ from E2E_DATA_ORIGIN, and it uses the machine's HTTPS proxy when NODE_USE_ENV_PROXY=1.
 */
async function fetchReal(route: Route): Promise<HarEntry['response']> {
  const url = route.request().url()
  const key = keyOf(url)
  const builtHere = existsSync(path.join(PUBLIC_DATA, key.slice('/data/'.length).split('?')[0]!))
  const target = DATA_ORIGIN && key.startsWith('/data/') && !builtHere ? DATA_ORIGIN + key : url
  const res = await fetch(target, { headers: { Accept: 'application/json' } })
  const mimeType = res.headers.get('content-type') ?? 'application/json'
  const text = await res.text()
  return {
    status: res.status,
    headers: [{ name: 'content-type', value: mimeType }],
    content: { text, mimeType, size: text.length },
  }
}

const fulfill = (route: Route, res: HarEntry['response']) =>
  route.fulfill({
    status: res.status,
    contentType: res.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? res.content.mimeType,
    body: res.content.text ?? '',
  })

/** Outside requests still unanswered, per page (see outsideIdle). */
const inFlight = new WeakMap<Page, { n: number }>()

/** Counts the request in flight until `answer` settles. */
async function counted(page: Page, answer: () => Promise<unknown>) {
  const c = inFlight.get(page) ?? { n: 0 }
  inFlight.set(page, c)
  c.n++
  try {
    await answer()
  } finally {
    c.n--
  }
}

/**
 * Resolves once no outside request has been in flight for `quietMs`: everything the screen asked for has come
 * back. A spec waits for this before its next tap, so it taps on the same list each run.
 */
export async function outsideIdle(page: Page, quietMs = 500) {
  let quietSince = performance.now()
  for (;;) {
    if ((inFlight.get(page)?.n ?? 0) > 0) quietSince = performance.now()
    else if (performance.now() - quietSince >= quietMs) return
    await new Promise((r) => setTimeout(r, 50))
  }
}

interface OutsideOptions {
  /** Milliseconds to hold each answer back (by its URL), as a slow source would. Not applied when LIVE. */
  delay?: (url: string) => number
}

interface Outside {
  now: number
  /** Answers recorded so far (RECORDING only), written as <name>.har when the test ends. */
  entries: HarEntry[]
  name: string
}

/** Replays (or records, or passes through) the outside world for this spec; returns "now" (epoch ms). */
async function useOutside(page: Page, name: string, opts: OutsideOptions, seen: Outside[]): Promise<number> {
  const meta = path.join(DIR, `${name}.json`)
  const real = RECORDING || LIVE
  const now = real ? Date.now() : (JSON.parse(readFileSync(meta, 'utf8')) as { now: number }).now
  if (RECORDING) writeFileSync(meta, `${JSON.stringify({ now, recorded: new Date(now).toISOString() }, null, 2)}\n`)
  const outside: Outside = { now, entries: [], name }
  seen.push(outside)
  if (!LIVE) {
    await page.clock.setFixedTime(now)
    await page.route('**/assets/worker-*.js', async (route) => {
      const res = await route.fetch()
      await route.fulfill({ response: res, body: workerClock(now) + (await res.text()) })
    })
  }
  // Map tiles and fonts are not part of what is tested.
  await page.route(/^https?:\/\/(?!localhost)(?!open-bus-stride)/, (r) => r.abort())
  if (real) {
    await page.route(OUTSIDE, (route) =>
      counted(page, async () => {
        let res: HarEntry['response']
        try {
          res = await fetchReal(route)
        } catch {
          return route.abort()
        }
        if (RECORDING) outside.entries.push({ request: { url: route.request().url() }, response: res })
        return fulfill(route, res).catch(() => {}) // the page may have moved on
      }),
    )
    return now
  }
  const recorded = loadHar(path.join(DIR, `${name}.har.gz`))
  await page.route(OUTSIDE, (route) =>
    counted(page, async () => {
      const res = recorded.get(keyOf(route.request().url()))
      if (!res) return route.abort()
      const wait = opts.delay?.(route.request().url()) ?? 0
      if (wait) await new Promise((r) => setTimeout(r, wait))
      return fulfill(route, res).catch(() => {}) // the page may have moved on while the answer was held back
    }),
  )
  return now
}

export const test = base.extend<{
  outside: (name: string, opts?: OutsideOptions) => Promise<number>
  pageErrors: string[]
}>({
  // auto: a script error on the page fails every engine spec.
  pageErrors: [
    async ({ page }, provide) => {
      // The first-open pitch (components/Welcome.tsx) already seen, so it doesn't cover the app.
      await page.addInitScript(() => localStorage.setItem('fb.welcomed', '1'))
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await provide(errors)
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
  /** Call first in each spec, with the spec's recording name. */
  outside: async ({ page }, provide) => {
    const seen: Outside[] = []
    await provide((name, opts = {}) => useOutside(page, name, opts, seen))
    // Written when the test ends; scripts/e2e-record.ts trims it into <name>.har.gz.
    for (const o of seen)
      if (RECORDING) writeFileSync(path.join(DIR, `${o.name}.har`), JSON.stringify({ log: { entries: o.entries } }))
  },
})

export { expect }
export { nextWeekdayAt8, tomorrowAt8 } from './when.ts'
/** The real Engine is slow on a cold start against the real services (8–40 s a plan); replays answer at once. */
export const TIMEOUT = RECORDING || LIVE ? 180_000 : 30_000
export const WAIT = RECORDING || LIVE ? 120_000 : 10_000

/** Public places in Tel Aviv (never anyone's home). */
export const DIZENGOFF_CENTER = { lat: 32.0753, lon: 34.7748 }
export const TEL_AVIV_UNIVERSITY = { lat: 32.1133, lon: 34.8044 }
/** The stop at Dizengoff Center, on Dizengoff Street. */
export const DIZENGOFF_CENTER_STOP = 25609
