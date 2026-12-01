// Escape goes back one screen, and hover and focus on tappable rows leave room around their content.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { favoriteLine, rideStop } from './favorites.ts'
import { PLAN_LINK, SOURCE } from './places.ts'

const cards = (page: Page) => page.locator('[data-itin]')

test.describe('Escape goes back', () => {
  test('from the options to home', async ({ page }) => {
    await page.goto(PLAN_LINK)
    await expect(cards(page)).toHaveCount(7)
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/$/)
  })

  test('from comparing to the options, keeping the trip', async ({ page }) => {
    await page.goto(PLAN_LINK)
    await expect(cards(page).first()).toHaveAttribute('data-itin', '2-22826')
    await page.getByRole('button', { name: 'השוואה', exact: true }).click()
    await cards(page)
      .nth(0)
      .getByRole('button', { name: /^השוואה:/ })
      .click()
    await cards(page)
      .nth(1)
      .getByRole('button', { name: /^השוואה:/ })
      .click()
    await page.getByRole('button', { name: 'השוואה בין 2 המסלולים' }).click()
    await expect(page).toHaveURL(/\/plan\/compare\?/)
    await expect(page.getByRole('tab', { name: 'עכשיו' })).toBeVisible() // the screen itself, not the one it replaces
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/plan\?from=.*&to=/)
    await expect(page).not.toHaveURL(/compare|[?&]a=/)
  })

  test('from a line to the stop it was opened from, then home', async ({ page, api }) => {
    api.on('stop', () => ({
      stop: { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 },
      lines: [],
      live_available: false,
    }))
    await page.goto('/line?ref=1&op=2&mode=bus&name=24&to=x&stop=25609')
    // Escape presses the screen's Back, which exists once the screen has rendered.
    await expect(page.getByRole('link', { name: 'חזרה' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/stop\/25609$/)
    await expect(page.getByRole('link', { name: 'חזרה' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/$/)
  })

  test('Back is one arrow in the same spot on every screen, and Escape presses it', async ({ page, api }) => {
    api.on('stop', () => ({
      stop: { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 },
      lines: [],
      live_available: false,
    }))
    const back = page.getByRole('link', { name: 'חזרה' })
    // Relative to the sheet (whose height depends on the screen), read in one go: the sheet animates in.
    const spot = () =>
      page.evaluate(() => {
        const box = document.querySelector('[data-back]')!.getBoundingClientRect()
        const sheet = document.getElementById('sheet')!.getBoundingClientRect()
        return { x: Math.round(box.x), y: Math.round(box.y - sheet.y) }
      })
    await page.goto('/stop/25609')
    await expect(back).toBeVisible()
    const first = await spot()
    await page.goto('/line?ref=1&op=2&mode=bus&name=24&to=x')
    await expect(back).toBeVisible()
    expect(await spot()).toEqual(first)
    await page.goto(PLAN_LINK)
    await expect(cards(page)).toHaveCount(7)
    expect(await spot()).toEqual(first)
    await back.click()
    await expect(page).toHaveURL(/\/$/)
  })

  test('a dialog takes Escape first and the screen stays', async ({ page }) => {
    await page.goto(PLAN_LINK)
    await expect(cards(page)).toHaveCount(7)
    await page.getByRole('button', { name: 'איך מחשבים את הזמנים' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page).toHaveURL(/\/plan\?/)
  })

  test('the route builder closes itself and the options stay', async ({ page }) => {
    await page.goto(PLAN_LINK)
    await expect(cards(page)).toHaveCount(7)
    await page.getByRole('button', { name: 'מסלול משלי' }).click()
    await expect(page.getByRole('searchbox', { name: 'קו ראשון' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('searchbox', { name: 'קו ראשון' })).toBeHidden()
    await expect(page).toHaveURL(/\/plan\?/)
  })

  test('the search overlay closes and home stays home', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /חיפוש קו/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page).toHaveURL(/\/$/)
  })
})

// A mouse, not a phone: only then does the browser report that hovering exists.
test.describe('hover and focus have room around the content', () => {
  test.use({ hasTouch: false, isMobile: false })

  test('a list row highlights past its text on both sides', async ({ page, api }) => {
    const stop = { id: 1, code: 25609, name: 'רימון', city: '', lat: SOURCE.lat + 0.001, lon: SOURCE.lon }
    await favoriteLine(page, api, [rideStop(stop, 1), rideStop({ ...stop, id: 2, code: 2, lat: 32 }, 2)])
    await page.goto('/')
    // The row is one surface (its star and its link): the <li> highlights, past everything in it.
    const link = page.locator('#sheet a[href^="/line"]').first()
    await expect(link).toBeVisible()
    await link.hover()
    const row = link.locator('xpath=ancestor::li[1]')
    const m = await row.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const kids = [...el.querySelectorAll('svg, a > span')].map((c) => c.getBoundingClientRect())
      return {
        bg: getComputedStyle(el).backgroundColor,
        left: Math.min(...kids.map((k) => k.left)) - r.left,
        right: r.right - Math.max(...kids.map((k) => k.right)),
      }
    })
    expect(m.bg).not.toBe('rgba(0, 0, 0, 0)')
    expect(m.left).toBeGreaterThanOrEqual(12)
    expect(m.right).toBeGreaterThanOrEqual(12)
  })

  test("a route card's highlight reaches past its content, and focus draws inside the same box", async ({ page }) => {
    await page.goto(PLAN_LINK)
    await expect(cards(page)).toHaveCount(7)
    const card = cards(page).first()
    const show = card.locator('[data-part=when]')
    const box = () =>
      show.evaluate((el) => {
        const li = el.closest('li')!.getBoundingClientRect()
        const after = getComputedStyle(el, '::after')
        return { extra: parseFloat(after.width) - li.width, bg: after.backgroundColor, outline: after.outlineStyle }
      })
    expect((await box()).extra).toBe(24)
    await show.hover()
    expect((await box()).bg).not.toBe('rgba(0, 0, 0, 0)')
    await page.mouse.move(0, 0)
    await page.keyboard.press('Tab') // some focusable thing; then land on the card's button with the keyboard
    await show.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    expect((await box()).outline).toBe('solid')
  })
})
