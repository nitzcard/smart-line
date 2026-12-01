import { expect, test } from '@playwright/test'

// The app can be installed to the home screen: a manifest with PNG icons, a registered service worker, and a manifest
// Chromium parses without errors. Only this spec lets the service worker run (see playwright.config.ts).
test.use({ serviceWorkers: 'allow' })

test('the app is installable as a PWA', async ({ page }) => {
  await page.goto('/')

  const manifest = await page.request.get('/manifest.webmanifest').then((r) => r.json())
  expect(manifest.display).toBe('standalone')
  expect(manifest.start_url).toBe('/')
  const pngs = (manifest.icons as { src: string; sizes: string }[]).filter(
    (i) => i.sizes === '192x192' || i.sizes === '512x512',
  )
  expect(pngs.length).toBeGreaterThanOrEqual(2)
  for (const icon of manifest.icons as { src: string }[]) {
    const res = await page.request.get(`/${icon.src}`)
    expect(res.status(), icon.src).toBe(200)
  }

  const activeScript = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)
  expect(activeScript).toMatch(/\/sw\.js$/)

  const cdp = await page.context().newCDPSession(page)
  const { errors, url } = await cdp.send('Page.getAppManifest')
  expect(url).toMatch(/\/manifest\.webmanifest$/)
  expect(errors).toEqual([])
})

test('once visited, the app opens offline', async ({ page, context }) => {
  await page.goto('/')
  // The first visit installs the service worker; the reload below is the one it controls.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await page.reload()
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

  await context.setOffline(true)
  await page.goto('/plan')
  await expect(page.locator('html')).toHaveAttribute('lang', 'he')
  await expect(page.locator('#root')).not.toBeEmpty()
})
