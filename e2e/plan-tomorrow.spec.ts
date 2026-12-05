// No route left today: one press plans the same trip tomorrow at 08:00.
import { expect, NOW, test } from './fixtures.ts'
import { planAt } from './mock-api.ts'
import { PLAN_LINK } from './places.ts'

test('no route now offers tomorrow at 08:00, and pressing it plans then', async ({ page, api }) => {
  api.on('plan', () => ({ ...planAt(NOW), itineraries: [] }))
  api.on('planDirect', () => ({ ...planAt(NOW), itineraries: [] }))
  await page.goto(PLAN_LINK)
  await expect(page.getByText('לא נמצא מסלול')).toBeVisible()
  await page.getByRole('button', { name: 'חיפוש מחר ב־08:00' }).click()
  // NOW is 07:00 on 26 Nov in Israel: tomorrow 08:00 there is 06:00 UTC on the 27th.
  await expect(page).toHaveURL(/at=2026-11-27T06%3A00/)
  await expect(page.getByText('לא נמצא מסלול')).toBeVisible()
  await expect(page.getByRole('button', { name: 'חיפוש מחר ב־08:00' })).toHaveCount(0)
})
