import { defineConfig } from '@playwright/test'
import { PHONE } from './e2e/phone.ts'
import { SOURCE } from './e2e/places.ts'

// End-to-end tests: the real frontend in a real browser, offline, and unchanged when the timetable changes.
// The UI specs (e2e/*.spec.ts) answer every Operation with typed fakes (e2e/mock-api.ts); the engine specs
// (e2e/engine/) run the real Engine on Stride and /data/ answers recorded by `npm run e2e:record`.
// They run headless in Playwright's own Chromium, in parallel. To watch: `npx playwright test --headed`
// or `--ui`, or PW_CDP=http://127.0.0.1:9333 to use an already-open Helium (see e2e/fixtures.ts).

// Several sessions may run the suite at once, so each run gets its own port and its own build folder
// (a shared one lets one run's build overwrite the files another run is serving). The port is put in
// the environment so Playwright's worker processes, which load this file again, see the same one.
process.env.E2E_PORT ??= String(20_000 + Math.floor(Math.random() * 20_000))
const PORT = Number(process.env.E2E_PORT)
const OUT = `node_modules/.e2e/build-${PORT}`
process.env.E2E_BUILD_DIR = OUT

export default defineConfig({
  testDir: 'e2e',
  // Playwright empties this folder when a run starts, so a shared one would delete another run's traces.
  outputDir: `test-results/run-${PORT}`,
  globalTeardown: './e2e/teardown.ts',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    ...PHONE,
    baseURL: `http://localhost:${PORT}`,
    locale: 'he-IL',
    // A service worker's fetches skip page.route, so the mocked API would be bypassed. install.spec.ts allows it.
    serviceWorkers: 'block',
    timezoneId: 'Asia/Jerusalem',
    geolocation: { latitude: SOURCE.lat, longitude: SOURCE.lon }, // רימון 1, קריית אונו
    permissions: ['geolocation'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    // The production build, as users get it (dev mode's StrictMode double-fetches, so request counts
    // wouldn't be real). Frontend only: the API is never reached, the tests answer /api themselves.
    command: `npx vp build --outDir ${OUT} --emptyOutDir && npx vp preview --outDir ${OUT} --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false, // always test the code as it is now, never a stale build
    timeout: 60_000,
  },
})
