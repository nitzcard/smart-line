import type { CDPSession } from '@playwright/test'
// Every control shows it is pressed while the finger is down (react-aria's `data-pressed`, painted in global.css),
// and not when the finger only starts a scroll.
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })

test('a button shows it is pressed while the finger is down, and not after', async ({ page }) => {
  await page.goto('/')
  const button = page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ })
  await button.hover() // waits until the button itself is what the pointer hits
  await page.mouse.down()
  await expect(button).toHaveAttribute('data-pressed', 'true')
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('gradient')
  await page.mouse.up()
  await expect(button).not.toHaveAttribute('data-pressed')
})

test('a route card shows the press as a whole, not only its time line', async ({ page }) => {
  await page.goto(PLAN_LINK)
  // the cards re-sort best-first as their insights come in: wait until the order is final
  await expect(page.locator('[data-itin]').first()).toHaveAttribute('data-itin', '2-22826')
  const card = page.locator('[data-itin]').first()
  const show = card.locator('[data-part=when]')
  await show.hover()
  await page.mouse.down()
  await expect(show).toHaveAttribute('data-pressed', 'true')
  // the wash is on the card, not inside the small button stretched over it
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('inset')
  expect(await show.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none')
  await page.mouse.up()
})

test('a finger that drags the sheet by a card does not leave the card pressed, nor open it', async ({ page }) => {
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toHaveAttribute('data-itin', '2-22826')
  const show = page.locator('[data-itin] [data-part=when]').nth(1)
  await expect(show).toHaveAttribute('aria-pressed', 'false')
  const box = (await show.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const cdp = await page.context().newCDPSession(page)
  await touch(cdp, 'touchStart', x, y)
  // up: the sheet is below full height, so it takes the gesture, and the card rises along under the finger
  for (let i = 1; i <= 8; i++) await touch(cdp, 'touchMove', x, y - i * 12)
  await expect(show).not.toHaveAttribute('data-pressed')
  await page.waitForTimeout(150) // a slow release, not a flick
  await touch(cdp, 'touchEnd', x, y - 96)
  await expect(show).toHaveAttribute('aria-pressed', 'false')
})
