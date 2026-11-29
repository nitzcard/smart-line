// Enter plans the trip when focus is on nothing that uses Enter itself; on a button it stays that button's.
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'

test('Enter on the page plans the trip, but not on a focused button', async ({ page, api }) => {
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  expect(api.callsTo('/api/plan')).toHaveLength(1)

  // On a button: Enter does what the button does (here: starts comparing), no new plan.
  const compare = page.getByRole('button', { name: 'השוואה', exact: true })
  await compare.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'ביטול' })).toBeVisible()
  expect(api.callsTo('/api/plan')).toHaveLength(1)

  // On the page itself: Enter searches. A changed time makes it a new plan (the same plan is not asked twice).
  await page.getByRole('button', { name: 'ביטול' }).click()
  await page
    .getByRole('radio', { name: 'מאוחר יותר' })
    .or(page.getByRole('button', { name: 'מאוחר יותר' }))
    .click()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Enter')
  await expect.poll(() => api.callsTo('/api/plan').length).toBe(2)
})

test('Enter does nothing while the search list is open', async ({ page, api }) => {
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await expect(page.getByRole('searchbox')).toBeVisible()
  await page.getByRole('searchbox').blur()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  expect(api.callsTo('/api/plan')).toHaveLength(1)
})
