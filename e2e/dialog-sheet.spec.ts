// Phones: a dialog is a sheet from the bottom edge, and pulling it down from anywhere closes it (ui/SheetGrip.tsx).
import type { Locator } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { drag } from './touch.ts'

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

test('a finger pulls a dialog down from its text and buttons, not only the handle', async ({ page }) => {
  await page.goto('/')
  const open = () => page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const dialog = page.getByRole('dialog')
  const centre = async (l: Locator) => {
    const b = (await l.boundingBox())!
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  await open()
  await page.waitForTimeout(400) // the rise ends
  const top = (await dialog.boundingBox())!.y

  // From the checkbox: the sheet follows, springs back, and the box is not ticked.
  const box = await centre(dialog.getByText(/screenshot|צילום מסך/).first())
  await drag(page, box.x, box.y, box.y + 60, async () => {
    expect((await dialog.boundingBox())!.y).toBeGreaterThan(top + 10)
  })
  await expect.poll(async () => Math.round((await dialog.boundingBox())!.y)).toBe(Math.round(top))
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()

  // From the text.
  const text = await centre(dialog.locator('p').first())
  await drag(page, text.x, text.y, text.y + 350)
  await expect(dialog).toBeHidden()
})

test('a scrolled dialog scrolls back up before a swipe down closes it', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 360 }) // too short for the form
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const dialog = page.getByRole('dialog')
  await page.waitForTimeout(400) // the rise ends
  const sheet = dialog.locator('xpath=..')
  await sheet.evaluate((el) => (el.scrollTop = 150))
  await drag(page, 6, 120, 220)
  await expect(dialog).toBeVisible()
  await expect.poll(() => sheet.evaluate((el) => el.scrollTop)).toBeLessThan(100)
  await sheet.evaluate((el) => (el.scrollTop = 0))
  await drag(page, 6, 120, 330)
  await expect(dialog).toBeHidden()
})

test('the search sheet closes with a pull down on its empty space', async ({ page }) => {
  await page.goto('/')
  await page
    .getByRole('button', { name: /חיפוש קו|קו \/ תחנה/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog')
  // react-aria keeps the sheet unseen until it knows whether the keyboard opens.
  await expect(dialog.locator('xpath=..')).toHaveCSS('opacity', '1')
  await page.waitForTimeout(300) // the rise ends
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/search-phone.png` })
  const b = (await dialog.boundingBox())!
  await drag(page, b.x + 12, b.y + 24, b.y + b.height)
  await expect(dialog).toBeHidden()
})
