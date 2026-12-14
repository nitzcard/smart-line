// On a line's screen, tapping one of the line's stops on the map opens it in the line's list: the line and its path stay.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { rideStop } from './favorites.ts'

const BARE_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#1b1b1b' } }],
}
const STOP = { id: 7, code: 21001, name: 'דיזנגוף/פרישמן', city: 'תל אביב', lat: 32.08, lon: 34.774 }

/** The centre of the white station sign on the dark map (the line's only stop), in page coordinates. */
async function stationSign(page: Page) {
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  // Above the white round map buttons, which sit just over the sheet.
  const buttonsTop = (await page.getByRole('button', { name: 'מידע', exact: true }).boundingBox())!.y - 8
  const shot = (await page.screenshot({ clip: { ...box, height: buttonsTop - box.y } })).toString('base64')
  const found = await page.evaluate(async (b64) => {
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
    const white = (x: number, y: number) => {
      const i = (y * img.width + x) * 4
      return d[i]! > 235 && d[i + 1]! > 235 && d[i + 2]! > 235
    }
    // A solid white patch: the sign's face, not the path's thin white edging.
    const k = 6
    for (let y = k; y < img.height - k; y++)
      for (let x = k; x < img.width - k; x++)
        if (white(x, y) && white(x - k, y) && white(x + k, y) && white(x, y - k) && white(x, y + k)) {
          sx += x
          sy += y
          n++
        }
    return { n, x: sx / n, y: sy / n, w: img.width }
  }, shot)
  expect(found.n, 'the station sign is on the map').toBeGreaterThan(3)
  const scale = found.w / box.width
  return { x: box.x + found.x / scale, y: box.y + found.y / scale }
}

test("tapping the line's stop on the map opens it in the list and keeps the line", async ({ page, api }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  api.on('line', () => ({
    stops: [rideStop(STOP, 1)],
    shape: {
      coords: [
        [34.77, 32.075],
        [34.774, 32.08],
        [34.778, 32.085],
      ],
      stopIdx: [1],
    },
  }))
  await page.goto('/line?ref=1&op=5&mode=bus&name=4&to=x&ride=9')
  const row = page.getByRole('button', { name: STOP.name })
  await expect(row).toHaveAttribute('aria-expanded', 'false')
  await page.waitForTimeout(900) // the camera settles on the path
  const at = await stationSign(page)
  await page.mouse.click(at.x, at.y)
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(page).toHaveURL(/\/line\?/)
})

/** The centres of the line's two end signs: the leftmost and rightmost solid white patches, in page coordinates. */
async function endSigns(page: Page) {
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  const buttonsTop = (await page.getByRole('button', { name: 'מידע', exact: true }).boundingBox())!.y - 8
  const shot = (await page.screenshot({ clip: { ...box, height: buttonsTop - box.y } })).toString('base64')
  const found = await page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = new OffscreenCanvas(img.width, img.height)
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, img.width, img.height).data
    const white = (x: number, y: number) => {
      const i = (y * img.width + x) * 4
      return d[i]! > 235 && d[i + 1]! > 235 && d[i + 2]! > 235
    }
    const k = 6
    const face: [number, number][] = []
    for (let y = k; y < img.height - k; y++)
      for (let x = k; x < img.width - k; x++)
        if (white(x, y) && white(x - k, y) && white(x + k, y) && white(x, y - k) && white(x, y + k)) face.push([x, y])
    const xs = face.map(([x]) => x)
    const lo = Math.min(...xs)
    const hi = Math.max(...xs)
    const near = img.width / 10 // a sign is far narrower than a tenth of the map
    const centre = (pts: [number, number][]) => ({
      n: pts.length,
      x: pts.reduce((a, [x]) => a + x, 0) / pts.length,
      y: pts.reduce((a, [, y]) => a + y, 0) / pts.length,
    })
    return {
      w: img.width,
      left: centre(face.filter(([x]) => x < lo + near)),
      right: centre(face.filter(([x]) => x > hi - near)),
    }
  }, shot)
  expect(found.left.n, 'the first sign is on the map').toBeGreaterThan(3)
  expect(found.right.n, 'the last sign is on the map').toBeGreaterThan(3)
  const scale = found.w / box.width
  const at = (p: { x: number; y: number }) => ({ x: box.x + p.x / scale, y: box.y + p.y / scale })
  return { left: at(found.left), right: at(found.right) }
}

test('a tap on one of close stops picks that stop, not a neighbour', async ({ page, api }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  const first = { id: 1, code: 30001, name: 'תחנה ראשונה', city: 'תל אביב', lat: 32.078, lon: 34.77 }
  const last = { id: 4, code: 30004, name: 'תחנה אחרונה', city: 'תל אביב', lat: 32.082, lon: 34.78 }
  // The tapped stop, the line's next stop some 30 m on (its wide tap area covers this one), and another line's stop
  // across the street (its sign covers this one's middle).
  const mine = { id: 2, code: 30002, name: 'התחנה שלי', city: 'תל אביב', lat: 32.08, lon: 34.775 }
  const next = { id: 3, code: 30003, name: 'התחנה הבאה', city: 'תל אביב', lat: 32.0801, lon: 34.7753 }
  const across = { id: 9, code: 30009, name: 'מעבר לכביש', city: 'תל אביב', lat: 32.0801, lon: 34.775 }
  api.on('stopsInArea', () => [mine, next, across])
  api.on('line', () => ({
    stops: [first, mine, next, last].map((s, i) => rideStop(s, i + 1)),
    shape: { coords: [first, mine, next, last].map((s) => [s.lon, s.lat]), stopIdx: [0, 1, 2, 3] },
  }))
  await page.goto('/line?ref=1&op=5&mode=bus&name=4&to=x&ride=9')
  const row = page.getByRole('button', { name: mine.name })
  await expect(row).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(() => api.calls('stopsInArea').length).toBeGreaterThan(0)
  await page.waitForTimeout(900) // the camera settles on the path and the stop signs are drawn
  // The ends' signs place the rest: across a kilometre, the map's projection is near enough linear.
  const { left, right } = await endSigns(page)
  const f = (v: number, a: number, b: number) => (v - a) / (b - a)
  await page.mouse.click(
    left.x + (right.x - left.x) * f(mine.lon, first.lon, last.lon),
    left.y + (right.y - left.y) * f(mine.lat, first.lat, last.lat),
  )
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('button', { name: next.name })).toHaveAttribute('aria-expanded', 'false')
  await expect(page).toHaveURL(/\/line\?/)
})
