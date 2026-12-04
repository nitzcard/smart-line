import type { CDPSession, Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'

// The bottom sheet drags from anywhere on it, not only the grip, and the map buttons stay glued to its edge.

async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
}

/** Drag a finger from (x, y0) to (x, y1) in small steps; `mid` runs halfway through, finger still down. */
async function drag(page: Page, x: number, y0: number, y1: number, mid?: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page)
  await touch(cdp, 'touchStart', x, y0)
  const steps = 20
  for (let i = 1; i <= steps; i++) {
    await touch(cdp, 'touchMove', x, y0 + ((y1 - y0) * i) / steps)
    if (i === steps / 2 && mid) await mid()
  }
  await page.waitForTimeout(150) // slow release: settle on the nearest height, not a flick
  await touch(cdp, 'touchMove', x, y1)
  await touch(cdp, 'touchEnd', x, y1)
}

const sheetTop = (page: Page) => page.locator('#sheet').evaluate((el) => el.getBoundingClientRect().top)

/** The sheet has finished easing to its snap height. */
const settled = (page: Page) =>
  expect
    .poll(() =>
      page
        .locator('#sheet')
        .evaluate(
          (el: HTMLElement) =>
            Math.abs(el.offsetHeight - parseFloat(document.documentElement.style.getPropertyValue('--sheet-h'))) < 1,
        ),
    )
    .toBe(true)

test('the sheet drags from its title, and the map buttons follow without lag @critical', async ({ page }) => {
  await page.goto('/')
  // With no places yet, home opens folded: up to half first.
  await page.getByRole('button', { name: 'שינוי גובה החלונית' }).click()
  const title = page.locator('#sheet-title')
  await expect(title).toBeVisible()
  const location = page.getByRole('button', { name: 'המיקום שלי', exact: true })
  await expect(location).toBeVisible()

  await settled(page)
  const start = await sheetTop(page)
  const box = (await title.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2

  // Down by 120px from the title: the buttons sit 12px above the sheet the whole way.
  await drag(page, x, y, y + 120, async () => {
    const top = await sheetTop(page)
    expect(top).toBeGreaterThan(start + 20)
    const b = (await location.boundingBox())!
    expect(Math.abs(b.y + b.height + 12 - top)).toBeLessThan(2)
  })
  await expect.poll(() => sheetTop(page)).toBeGreaterThan(start + 40)

  // And back up from the title.
  await settled(page)
  const low = await sheetTop(page)
  const box2 = (await title.boundingBox())!
  await drag(page, x, box2.y + box2.height / 2, box2.y + box2.height / 2 - 200)
  await expect.poll(() => sheetTop(page)).toBeLessThan(low - 40)
})
