// Stop signs on the map: the highlighted (yellow) one opens its stop like any other, and a trip-end pin replaces the sign it stands on.
import type { Page } from '@playwright/test'
import type { StopLine } from '../shared/types.ts'
import { expect, test } from './fixtures.ts'
import { favoriteLine, rideStop } from './favorites.ts'
import { SOURCE } from './places.ts'

const STOP = {
  id: 1,
  code: 25609,
  name: 'אבן גבירול/ארלוזורוב',
  city: 'תל אביב',
  lat: 32.08,
  lon: 34.78,
}
const LINE: StopLine = {
  line_ref: 987,
  operator_ref: 15,
  mode: 'bus',
  short_name: '68',
  long_name: 'א<->יפו',
  route_type: 3,
  headsign: 'יפו',
  agency: 'דן',
  gtfs_route_id: 1,
  live: [],
  scheduled: [],
  next: null,
  sample_ride_id: null,
}

const BARE_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#1b1b1b' } }],
}

/** The signal-yellow pixels on the map canvas: how many, and their centre (in screenshot pixels). */
async function yellowPixels(page: Page) {
  // Only the map left visible above the sheet: a screenshot shows whatever covers the canvas too.
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const sheetTop = (await page.locator('#sheet').boundingBox())?.y ?? box.y + box.height
  const clip = { x: box.x, y: box.y, width: box.width, height: sheetTop - box.y }
  const shot = (await page.screenshot({ clip })).toString('base64')
  return page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = new OffscreenCanvas(img.width, img.height)
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, img.width, img.height).data
    let sx = 0
    let sy = 0
    let n = 0
    for (let i = 0; i < d.length; i += 4)
      if (d[i]! > 230 && d[i + 1]! > 170 && d[i + 1]! < 215 && d[i + 2]! < 80) {
        sx += (i / 4) % img.width
        sy += Math.floor(i / 4 / img.width)
        n++
      }
    return { n, x: sx / n, y: sy / n, w: img.width }
  }, shot)
}

/** The centre of the signal-yellow sign, in page coordinates. */
async function yellowSign(page: Page) {
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const found = await yellowPixels(page)
  expect(found.n, 'the yellow sign is on the map').toBeGreaterThan(20)
  const scale = found.w / box.width
  return { x: box.x + found.x / scale, y: box.y + found.y / scale }
}

test('tapping the highlighted stop opens it again from another screen', async ({ page, api }) => {
  api.on('stopsInArea', () => [STOP])
  api.on('stop', () => ({
    stop: STOP,
    lines: [LINE],
    live_available: false,
  }))
  api.on('line', () => ({ stops: [], shape: null }))
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.goto('/stop/25609')
  await page.getByRole('link', { name: /יפו/ }).click()
  await expect(page).toHaveURL(/\/line\?/)
  await page.waitForTimeout(900) // the camera settles on the stop
  const at = await yellowSign(page)
  await page.mouse.click(at.x, at.y)
  await expect(page).toHaveURL(/\/stop\/25609$/)
})

test('a destination pin replaces the sign of the stop it stands on', async ({ page, api }) => {
  api.on('stopsInArea', () => [STOP])
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.goto('/stop/25609')
  await expect.poll(async () => (await yellowPixels(page)).n).toBeGreaterThan(20)
  // The stop chosen as the destination from the map's point menu: the trip plans at once (start: my location).
  const sign = await yellowSign(page)
  await page.mouse.click(sign.x, sign.y, { button: 'right' })
  await page.getByRole('button', { name: 'יעד לכאן' }).click()
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await expect.poll(async () => (await yellowPixels(page)).n).toBe(0)
})

test('the tapped stop stays highlighted while its page loads', async ({ page, api }) => {
  // Right by the start position, so its sign is on the map from the first frame.
  const near = { ...STOP, lat: SOURCE.lat + 0.0012, lon: SOURCE.lon - 0.0015, dist: 180 }
  api.on('stopsInArea', () => [near])
  await favoriteLine(page, api, [rideStop(near, 1), rideStop(STOP, 2)])
  // A slow answer: the stop's page is the one still on show for a while after the tap.
  api.on('stop', async () => {
    await new Promise((r) => setTimeout(r, 1200))
    return { stop: near, lines: [], live_available: false }
  })
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.goto('/')
  // The starred line's stop (the stops nearest you, listed above it, are others).
  const link = page.locator('#sheet a[href="/stop/25609"]').first()
  await expect(link).toBeVisible()
  await expect.poll(() => api.calls('stopsInArea').length).toBeGreaterThan(0)
  await page.waitForTimeout(500) // the signs are drawn
  await link.click()
  await expect(page).toHaveURL(/\/stop\/25609$/)
  // Home used to be mounted again under the new address and clear the highlight until the stop loaded.
  await page.waitForTimeout(500)
  expect((await yellowPixels(page)).n, 'the tapped stop is still highlighted').toBeGreaterThan(20)
})

test("the highlighted stop is drawn over its line's stop dot", async ({ page, api }) => {
  // Far enough apart that the whole line shows zoomed out, where each of its stops is a white dot.
  const far = { ...STOP, id: 2, code: 25610, lat: STOP.lat + 0.08, lon: STOP.lon + 0.06 }
  api.on('stopsInArea', () => [STOP])
  api.on('stop', () => ({ stop: STOP, lines: [LINE], live_available: false }))
  api.on('line', () => ({ stops: [rideStop(STOP, 1), rideStop(far, 2)], shape: null }))
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.goto('/stop/25609')
  await page.getByRole('link', { name: /יפו/ }).click()
  await expect(page).toHaveURL(/\/line\?/)
  await page.waitForTimeout(900) // the camera settles on the line
  // The sign's plate (the top of its yellow frame) is navy with a yellow mark: the dot under it shows no white there.
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const sheetTop = (await page.locator('#sheet').boundingBox())!.y
  const shot = (await page.screenshot({ clip: { ...box, height: sheetTop - box.y } })).toString('base64')
  const found = await page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = new OffscreenCanvas(img.width, img.height)
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, img.width, img.height).data
    const px = (x: number, y: number) => d.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)
    let [x0, y0, x1, y1, n] = [Infinity, Infinity, -1, -1, 0]
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const [r, gr, b] = px(x, y) as unknown as number[]
        if (r! > 230 && gr! > 170 && gr! < 215 && b! < 80) {
          ;[x0, y0, x1, y1, n] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y), n + 1]
        }
      }
    // Inside the frame: its top half, a few pixels in from the edge.
    let white = 0
    const inset = 3
    for (let y = y0 + inset; y < y0 + (y1 - y0) / 2; y++)
      for (let x = x0 + inset; x <= x1 - inset; x++) if ([...px(x, y)].every((v) => v > 235)) white++
    return { n, white }
  }, shot)
  expect(found.n, 'the yellow sign is on the map').toBeGreaterThan(20)
  expect(found.white, 'no white dot over the sign').toBe(0)
})
