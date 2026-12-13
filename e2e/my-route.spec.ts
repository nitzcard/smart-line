// "My own route": the user builds it line by line from suggestions (lines that actually connect, any number
// up to 5) and gets that trip as one more card, with history and compare like the suggested ones.
import type { Page } from '@playwright/test'
import type { Itinerary } from '../shared/types.ts'
import { expect, NOW, test } from './fixtures.ts'
import { planAt } from './mock-api.ts'
import { PLAN_LINK } from './places.ts'

const PLAN = PLAN_LINK
const routes = (page: Page) => page.locator('[data-itin]')
const myCard = (page: Page) => page.locator('[data-my-route]')

/** The planner's answer for `via`: the recorded 26 → 1 trip, renamed as the user's own route. */
function myRoute(): Itinerary {
  const it = planAt(NOW).itineraries.find((i) => i.id === '6-9843>34447')!
  return { ...it, id: 'my-9843>34447' }
}

test('set my own route with two lines, see it first, and compare it', async ({ page, api }) => {
  api.on('plan', ({ via }) => (via ? { ...planAt(NOW), itineraries: [myRoute()] } : planAt(NOW)))
  await page.goto(PLAN)
  await expect(routes(page)).toHaveCount(7)

  await page.getByRole('button', { name: 'מסלול משלי' }).click()
  // the first line: suggestions of lines that leave near the start, the one that reaches the destination on top
  const first = page.getByRole('searchbox', { name: 'קו ראשון' })
  await expect(first).toBeFocused()
  const options = page.getByRole('listbox').getByRole('option')
  await expect(options).toHaveCount(3)
  await expect(options.first()).toContainText('מגיע ליעד')
  // light rail is found by any name the home page's line search knows it by
  for (const name of ['רכבת קלה', 'הרכבת הקלה', 'רק״ל', 'הקו האדום']) {
    await first.fill(name)
    await expect(options).toHaveCount(1)
    await expect(options.first()).toContainText('הקוממיות')
  }
  // typing filters by line number
  await first.fill('26')
  await expect(options).toHaveCount(1)
  await options.first().click()
  await expect(page.getByText('הקו האחרון לא מגיע ליעד')).toBeVisible()
  // the next line, by keyboard: only lines you can change to from 26
  const next = page.getByRole('searchbox', { name: /ואז קו נוסף/ })
  await next.focus()
  await expect(options).toHaveText([/בת ים/, /חולון/])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.getByText('הקו האחרון מגיע ליעד')).toBeVisible()
  await page.getByRole('button', { name: 'הצגת המסלול' }).click()

  // each line is sent with the direction that was picked
  await expect(page).toHaveURL(/via=26(~|%7E)2600(%2C|,)1(~|%7E)100/)
  await expect(routes(page)).toHaveCount(8)
  await expect(routes(page).first()).toHaveAttribute('data-my-route', 'ok')
  await expect(routes(page).first()).toContainText('המסלול שלי')
  // the suggestions were not planned again; the own route was asked for once, with the trimmed lines
  const calls = api.calls('plan')
  expect(calls).toHaveLength(2)
  expect(calls[1]!.via?.join(',')).toBe('26~2600,1~100')
  // its history is fetched like any other route's
  await expect.poll(() => api.calls('insights').some((c) => c.itinerary.id === 'my-9843>34447')).toBe(true)

  // compare it with a suggestion
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  await routes(page)
    .first()
    .getByRole('button', { name: /^השוואה:/ })
    .click()
  await routes(page)
    .nth(1)
    .getByRole('button', { name: /^השוואה:/ })
    .click()
  await page.getByRole('button', { name: 'השוואה בין 2 המסלולים' }).click()
  await expect(page).toHaveURL(/\/plan\/compare\?.*a=my-/)
  await expect(page.getByRole('heading', { level: 2 })).toBeVisible()
  await expect(page.locator('[data-itin]')).toHaveCount(0) // left the list

  // back on the list, remove it
  await page.goBack()
  await expect(routes(page)).toHaveCount(8)
  // coming back keeps the picks and compare mode: leave it to reach the card's own buttons
  await page.getByRole('button', { name: 'ביטול' }).click()
  await page.getByRole('button', { name: 'הסרת המסלול שלי' }).click()
  await expect(routes(page)).toHaveCount(7)
  await expect(page).not.toHaveURL(/via=/)
})

test('more than two lines: pick three, remove the last, and the route is planned on all of them', async ({
  page,
  api,
}) => {
  api.on('plan', ({ via }) => (via ? { ...planAt(NOW), itineraries: [myRoute()] } : planAt(NOW)))
  await page.goto(PLAN)
  await page.getByRole('button', { name: 'מסלול משלי' }).click()
  const options = page.getByRole('listbox').getByRole('option')
  const pick = async (name: RegExp, line: string) => {
    const box = page.getByRole('searchbox', { name })
    await box.fill(line)
    await expect(options).toHaveCount(1)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
  }
  await pick(/קו ראשון/, '26')
  await pick(/ואז קו נוסף/, '5')
  await pick(/ואז קו נוסף/, '18')
  const chosen = page.getByRole('list').filter({ hasText: 'קו 1:' })
  await expect(chosen.getByRole('listitem')).toHaveCount(3)
  // removing a line in the middle drops the ones after it (they were picked to follow it)
  await page.getByRole('button', { name: 'הסרת קו 5 והקווים שאחריו' }).click()
  await expect(chosen.getByRole('listitem')).toHaveCount(1)
  await pick(/ואז קו נוסף/, '5')
  await pick(/ואז קו נוסף/, '18')
  await page.getByRole('button', { name: 'הצגת המסלול' }).click()
  expect(api.calls('plan').at(-1)!.via?.join(',')).toBe('26~2600,5~500,18~1800')
  // each step asked for the lines that can follow the ones before it
  expect(api.calls('nextLines').map((c) => c.via.join(','))).toEqual(
    expect.arrayContaining(['', '26~2600', '26~2600,5~500']),
  )
})

test('says why my own route is impossible', async ({ page, api }) => {
  api.on('plan', ({ via }) => (via ? { t0: NOW, itineraries: [], errorCode: 'via-not-near-origin' } : planAt(NOW)))
  await page.goto(`${PLAN}&via=999`)
  await expect(myCard(page)).toHaveAttribute('data-my-route', 'failed')
  await expect(myCard(page)).toContainText('קו 999 לא יוצא מתחנה קרובה לנקודת היציאה')
  await expect(routes(page)).toHaveCount(7)
})
