// Phones: a dialog is a sheet from the bottom edge, and pulling it down by its title closes it (ui/Dialog.tsx).
import { expect, test } from './fixtures.ts'

const SHOTS = process.env.DIALOG_SHOTS

test('a dialog rises from the bottom and a pull down closes it', async ({ page }) => {
  await page.goto('/')
  const open = () => page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  await open()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.waitForTimeout(400) // the rise ends
  const box = (await dialog.boundingBox())!
  expect(Math.round(box.y + box.height)).toBe(page.viewportSize()!.height)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/feedback-phone.png` })

  const title = dialog.getByRole('heading')
  const t = (await title.boundingBox())!
  // A short pull springs back.
  await page.mouse.move(t.x + 10, t.y + 5)
  await page.mouse.down()
  await page.mouse.move(t.x + 10, t.y + 35, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  await expect(dialog).toBeVisible()
  expect(Math.round((await dialog.boundingBox())!.y)).toBe(Math.round(box.y))
  // A long one closes it.
  await page.mouse.move(t.x + 10, t.y + 5)
  await page.mouse.down()
  await page.mouse.move(t.x + 10, t.y + 400, { steps: 10 })
  await page.mouse.up()
  await expect(dialog).toBeHidden()
})

test('on desktop a dialog stays a box in the middle', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const box = (await page.getByRole('dialog').boundingBox())!
  expect(box.y).toBeGreaterThan(20)
  expect(box.y + box.height).toBeLessThan(780)
})

test('the dimmed page only brightens while a dialog closes', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.waitForTimeout(400) // the rise ends
  // How strong the dimming is at every frame of the closing. A dimming that ended before the sheet's slide jumped
  // back to full for its last frames: the whole app flashed dark.
  await dialog.evaluate((el) => {
    let overlay: HTMLElement = el as HTMLElement
    while (overlay.parentElement && getComputedStyle(overlay).position !== 'fixed') overlay = overlay.parentElement
    const seen: number[] = []
    ;(window as unknown as { dim: number[] }).dim = seen
    const sample = () => {
      if (!overlay.isConnected) return
      seen.push(Number(getComputedStyle(overlay).opacity))
      requestAnimationFrame(sample)
    }
    sample()
  })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  const dim = await page.evaluate(() => (window as unknown as { dim: number[] }).dim)
  expect(Math.min(...dim)).toBeLessThan(1)
  expect(dim).toEqual(dim.toSorted((a, b) => b - a))
})
