// Every clickable thing shows a ripple where it was pressed, and the ripple cleans itself up.
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'
import { openTrip } from './trip.ts'

test('pressing a button shows a ripple that then goes away', async ({ page }) => {
  await page.goto('/')
  const button = page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ })
  await button.hover() // waits until the button itself is what the pointer hits
  await page.mouse.down()
  await expect(button.locator('.ripple')).toHaveCount(1)
  await page.mouse.up()
  await expect(button.locator('.ripple')).toHaveCount(0)
})

test('a route card ripples as a whole, not only its time line', async ({ page }) => {
  await page.goto(PLAN_LINK)
  // the cards re-sort as their insights come in: wait until the order is final
  await expect(page.locator('[data-source=loading]')).toHaveCount(0)
  const card = page.locator('[data-itin]').first()
  const show = card.locator('[data-part=when]')
  await show.hover()
  await page.mouse.down()
  // the ink is on the card, not inside the small button stretched over it
  await expect(card.locator('.ripple')).toHaveCount(1)
  await expect(show.locator('.ripple')).toHaveCount(0)
  await page.mouse.up()
})

test('a quick tap on a search result still fills the whole result, after the list has closed', async ({ page }) => {
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill('מנחם בגין 144')
  const option = page.getByRole('listbox').getByRole('option').first()
  const box = (await option.boundingBox())!
  await option.hover()
  await page.mouse.down()
  await page.mouse.up()
  // the list is gone, and the ink spreads over the result's full box
  await expect(page.getByRole('listbox')).toHaveCount(0)
  const ghost = page.locator('.ripple-ghost')
  await expect(ghost).toHaveCount(1)
  const g = (await ghost.boundingBox())!
  expect(Math.abs(g.width - box.width)).toBeLessThan(2)
  expect(Math.abs(g.height - box.height)).toBeLessThan(2)
  await expect(ghost).toHaveCount(0)
})

test('the ink stays on its button when the page moves while it fades', async ({ page }) => {
  await page.goto('/')
  const button = page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ })
  await button.hover()
  await page.mouse.down()
  await page.mouse.up()
  // The layout moves under the fading ink, as it does on a language switch or a swipe.
  await button.evaluate((el) => {
    el.style.transform = 'translateY(60px)'
  })
  const ghost = page.locator('.ripple-ghost')
  await expect(ghost).toHaveCount(1)
  await expect
    .poll(async () => {
      const [b, g] = await Promise.all([button.boundingBox(), ghost.boundingBox()])
      return Math.abs(b!.y - g!.y)
    })
    .toBeLessThan(2)
})
