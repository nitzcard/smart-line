import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { drag } from './touch.ts'

// The bottom sheet drags from anywhere on it, not only the grip, and the map buttons stay glued to its edge.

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

test('the sheet drags from the empty space in its list', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'שינוי גובה החלונית' }).click()
  await settled(page)
  const start = await sheetTop(page)
  const box = (await page.locator('[data-sheet-body]').boundingBox())!
  const y = box.y + box.height - 10
  await drag(page, box.x + 5, y, y - 250)
  await expect.poll(() => sheetTop(page)).toBeLessThan(start - 40)
})
