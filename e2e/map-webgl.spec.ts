import { expect, test } from './fixtures.ts'

// #72: a phone showed no map at all. Phones drop the map's WebGL context and some never give it back; a browser
// may also refuse WebGL from the start.

test('a map whose WebGL context never comes back is rebuilt', async ({ page }) => {
  await page.goto('/')
  const canvas = page.locator('canvas.maplibregl-canvas')
  await expect(canvas).toHaveCount(1)
  await canvas.evaluate((c: HTMLCanvasElement) => {
    c.dataset.old = '1'
    const gl = c.getContext('webgl2') ?? c.getContext('webgl')
    // Lost for good: nothing calls restoreContext().
    gl!.getExtension('WEBGL_lose_context')!.loseContext()
  })
  await expect(page.locator('canvas.maplibregl-canvas[data-old]')).toHaveCount(0)
  await expect(canvas).toHaveCount(1)
  expect(
    await canvas.evaluate(
      (c: HTMLCanvasElement) => !(c.getContext('webgl2') ?? c.getContext('webgl'))!.isContextLost(),
    ),
  ).toBe(true)
})

test('without WebGL the app still works, with a note where the map would be', async ({ page, consoleErrors }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return /webgl/.test(type) ? null : getContext.call(this, type as '2d', ...(rest as []))
    } as typeof getContext
  })
  await page.goto('/')
  await expect(page.getByRole('status').getByText('אי אפשר להציג את המפה בדפדפן הזה')).toBeVisible()
  await expect(page.getByRole('button', { name: 'לנסות שוב' })).toBeVisible()
  await expect(page.getByText('לאן? כתובת או מקום')).toBeVisible()
  // MapLibre's own refusal is the expected error here (the console reports it a moment later).
  await expect.poll(() => consoleErrors.some((e) => e.startsWith('map failed'))).toBe(true)
  const rest = consoleErrors.filter((e) => !/Failed to initialize WebGL/.test(e))
  consoleErrors.splice(0, consoleErrors.length, ...rest)
})
