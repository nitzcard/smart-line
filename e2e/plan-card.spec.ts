// The route card: one fact per card, details behind an "i" dialog, everything reachable by keyboard.
// Also the two ways in that used to be hidden: looking up a line, and planning for any date.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'
import { openTrip } from './trip.ts'

const PLAN = PLAN_LINK
const cards = (page: Page) => page.locator('[data-itin]')
/** Cards re-sort best-first once every route's insights are in; route 24 is the recommended one. */
const ranked = (page: Page) => expect(cards(page).first()).toHaveAttribute('data-itin', '2-22826')

test('a card says one thing, and the details dialog explains the time', async ({ page }) => {
  await page.goto(PLAN)
  const card = cards(page).first()
  await expect(card.locator('[data-source=loading]')).toHaveCount(0)
  // at most one fact line, and no "no live traffic data" noise
  await expect(page.getByText('אין נתון חי על התנועה')).toHaveCount(0)
  // the big minutes say they run to the destination, so they aren't read as when the bus comes
  await expect(card.getByText('עד היעד')).toBeVisible()
  // the trip as parts, spoken as words; the ride's minutes are measured ones (median of past rides: 899.5 s), not
  // the timetable's 9
  await expect(card.getByRole('img')).toHaveAccessibleName(/אוטובוס 24, 15 דק׳/)

  // keyboard: reach the "usually" button, open it, read it, close with Escape, focus comes back
  const info = card.getByRole('button', { name: /איך חושבו/ })
  await info.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'איך חושב הזמן' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('נסיעות אמיתיות (GPS)')
  await expect(dialog).toContainText('ביום עמוס')
  await expect(dialog).not.toContainText('%')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(info).toBeFocused()
})

/** Paragraphs of the open dialog that run past its edge (the page's `nowrap` text must not leak into it). */
const overflowing = (page: Page) =>
  page
    .getByRole('dialog')
    .locator('p')
    .evaluateAll((ps) => ps.filter((p) => p.scrollWidth > p.clientWidth + 1).length)

test('dialog text wraps inside the dialog, wherever the "i" sits', async ({ page }) => {
  await page.goto(PLAN)
  await ranked(page)
  // the card's dialog sits inside the minutes line, which never wraps
  await cards(page)
    .first()
    .getByRole('button', { name: /איך חושבו/ })
    .click()
  await expect(page.getByRole('dialog', { name: 'איך חושב הזמן' })).toBeVisible()
  expect(await page.getByRole('dialog').locator('p').count()).toBeGreaterThan(0)
  expect(await overflowing(page)).toBe(0)
  await page.keyboard.press('Escape')
  // the header's dialog sits inside the subtitle
  await page.getByRole('button', { name: 'איך מחשבים את הזמנים' }).click()
  await expect(page.getByRole('dialog', { name: 'מאיפה הזמנים?' })).toBeVisible()
  expect(await overflowing(page)).toBe(0)
})

test('the header explains where trip times come from', async ({ page }) => {
  await page.goto(PLAN)
  await page.getByRole('button', { name: 'איך מחשבים את הזמנים' }).click()
  await expect(page.getByRole('dialog', { name: 'מאיפה הזמנים?' })).toContainText('הזמנים לא לקוחים מהלו״ז')
  await page.getByRole('button', { name: 'סגירה' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('compare picks stay off until "compare" is pressed; pressing a card shows its route and its steps', async ({
  page,
}) => {
  await page.goto(PLAN)
  // wait for the best-first re-sort before picking a card
  await ranked(page)
  const second = cards(page).nth(1)
  const show = second.locator('[data-part=when]')
  await show.focus()
  await page.keyboard.press('Enter')
  await expect(show).toHaveAttribute('aria-pressed', 'true')
  const pick = second.getByRole('button', { name: /^השוואה:/ })
  await expect(pick).toHaveCount(0)
  // the sheet stays open, and the card opens into the route step by step: the stations, with their names (#37)
  const steps = second.getByRole('list', { name: 'המסלול שלב אחר שלב' })
  await expect(steps).toBeVisible()
  // only the picked result stays in the sheet; the others fold away
  await expect(cards(page).first()).toBeHidden()
  await expect(second).toBeVisible()
  // a station to board at and one to get off at for each line of the route (this one has a change)
  await expect(steps.getByRole('button', { name: /הצגה במפה$/ })).toHaveCount(4)
  await expect(steps).toContainText('עולים ב')
  await expect(steps).toContainText('יורדים ב')
  // pressing it again folds the steps away; the route stays on the map
  await show.click()
  await expect(steps).toHaveCount(0)
  await expect(cards(page).first()).toBeVisible() // the other results are back
  await expect(show).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  // no checkbox: the card itself is the toggle, and a picked card is styled as picked
  await expect(second.getByRole('checkbox')).toHaveCount(0)
  await pick.focus()
  await page.keyboard.press('Space')
  await expect(pick).toHaveAttribute('aria-pressed', 'true')
  await expect(second).toHaveAttribute('data-picked', '')
  // cancel leaves compare mode and clears the picks
  await page.getByRole('button', { name: 'ביטול' }).click()
  await expect(pick).toHaveCount(0)
  await expect(second).not.toHaveAttribute('data-picked')
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  await expect(pick).toHaveAttribute('aria-pressed', 'false')
})

test('in compare mode, pressing anywhere on a card picks it', async ({ page }) => {
  await page.goto(PLAN)
  await ranked(page)
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  const card = cards(page).nth(1)
  const show = card.locator('[data-part=when]')
  await show.click()
  await expect(show).toHaveAttribute('aria-pressed', 'true')
  await expect(card).toHaveAttribute('data-picked', '')
  await show.click()
  await expect(show).toHaveAttribute('aria-pressed', 'false')
  await expect(card).not.toHaveAttribute('data-picked')
})

test('compare mode\'s pick circle takes the "i" button\'s place: nothing on the card moves', async ({ page }) => {
  await page.goto(PLAN)
  await ranked(page)
  const card = cards(page).first()
  await expect(card.locator('[data-source=loading]')).toHaveCount(0)
  // every visible part's box, relative to the card, except the circle itself
  const layout = () =>
    card.evaluate((li) => {
      const r = li.getBoundingClientRect()
      return [...li.querySelectorAll('*')]
        .filter((e) => e.getBoundingClientRect().width > 0 && !e.closest('[class*=pickMark]'))
        .map((e) => {
          const b = e.getBoundingClientRect()
          return [b.x - r.x, b.y - r.y, b.width, b.height].map(Math.round).join()
        })
        .concat(`${Math.round(r.width)},${Math.round(r.height)}`)
    })
  const before = await layout()
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  await expect(card.locator('[class*=pickMark]')).toBeVisible()
  expect(await layout()).toEqual(before)
  // a tap on the circle picks the card
  const mark = (await card.locator('[class*=pickMark]').boundingBox())!
  await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2)
  await expect(card).toHaveAttribute('data-picked', '')
})

test("compare takes exactly two routes: the other cards can't be picked until one is unpicked", async ({ page }) => {
  await page.goto(PLAN)
  await ranked(page)
  const pick = (i: number) =>
    cards(page)
      .nth(i)
      .getByRole('button', { name: /^השוואה:/ })
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  await pick(0).click()
  await pick(1).click()
  await expect(pick(2)).toBeDisabled()
  await expect(pick(0)).toHaveAttribute('aria-pressed', 'true')
  await pick(0).click()
  await expect(pick(2)).toBeEnabled()
})

test('the destination search says it takes an address or place', async ({ page }) => {
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await expect(page.getByRole('searchbox', { name: 'לאן? כתובת או מקום' })).toBeFocused()
})

test('"Line / stop", first in the trip bar where the thumb starts, opens a line search (#50)', async ({ page }) => {
  await page.goto('/')
  const button = page.getByRole('button', { name: 'חיפוש קו או תחנה' })
  await expect(button).toHaveText('קו / תחנה')
  // Hebrew: the row starts on the right, so the button sits right of the trip field.
  const field = await page.getByRole('button', { name: /^תכנון נסיעה:/ }).boundingBox()
  const box = await button.boundingBox()
  expect(box!.x).toBeGreaterThan(field!.x + field!.width - 1)
  await button.click()
  await expect(page.getByRole('searchbox', { name: /מספר קו/ })).toBeFocused()
  // no "my location" / "pick on the map": those are for trip ends
  await expect(page.getByRole('button', { name: 'בחירה על המפה' })).toHaveCount(0)
})

// The same one field on a desktop: the browser's own date-and-time field, from today on.
test.describe('on a desktop', () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1280, height: 800 } })

  test('the departure is one date-and-time field, limited to today onwards', async ({ page }) => {
    await page.goto('/')
    const field = page.getByLabel('מועד יציאה')
    // empty means now (tests run Thursday 26.11, 07:00)
    await expect(field).toHaveValue('')
    await expect(page.getByRole('group', { name: 'מתי יוצאים' })).toContainText('יוצאים עכשיו')
    await expect(field).toHaveAttribute('min', '2026-11-26T00:00')
    await expect(field).not.toHaveAttribute('step')
  })
})

test('routes are sorted best first: the recommended one heads the list', async ({ page }) => {
  await page.goto(PLAN)
  await expect(page.locator('[data-source=loading]')).toHaveCount(0)
  await expect(cards(page).first()).toContainText('מומלץ')
  await expect(cards(page).filter({ hasText: 'מומלץ' })).toHaveCount(1)
})

test('the trip time line never spills out of the card on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(PLAN)
  await expect(cards(page).first()).toBeVisible()
  for (const line of await cards(page).getByRole('img').all()) {
    // nothing of the time line runs into the trip total beside it, or off the screen
    const spill = await line.evaluate((el) => {
      const win = el.ownerDocument.defaultView!
      const total = el.parentElement!.lastElementChild!.getBoundingClientRect()
      return [...el.querySelectorAll('*')].some((k) => {
        const r = k.getBoundingClientRect()
        if (win.getComputedStyle(k).visibility === 'hidden' || !r.width) return false
        return r.right > win.innerWidth + 1 || r.left < total.right - 1
      })
    })
    expect(spill).toBe(false)
  }
})
