// The routes with no transfer show while the planner still looks for routes with one; the full plan then
// takes their place.
import { expect, NOW, test } from './fixtures.ts'
import { planAt } from './mock-api.ts'
import { PLAN_LINK } from './places.ts'

test('direct routes show first, then the full plan replaces them @critical', async ({ page, api }) => {
  let releasePlan!: () => void
  const slow = new Promise<void>((r) => (releasePlan = r))
  api.on('plan', async () => {
    await slow // Stride is still answering the transfer search
    return planAt(NOW)
  })
  api.on('planDirect', () => {
    const full = planAt(NOW)
    return { ...full, itineraries: full.itineraries.filter((it) => it.transfers === 0) }
  })
  await page.goto(PLAN_LINK)

  const cards = page.locator('[data-itin]')
  await expect(cards).toHaveCount(2)
  await expect(page.getByText('מחפש גם מסלולים עם החלפה…')).toBeVisible()
  // Comparing waits for the full plan (it renumbers the routes).
  await expect(page.getByRole('button', { name: 'השוואה', exact: true })).toHaveCount(0)

  releasePlan()
  await expect(cards).toHaveCount(7)
  await expect(page.getByText('מחפש גם מסלולים עם החלפה…')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'השוואה', exact: true })).toBeVisible()
})

test('with no direct route, the screen keeps planning instead of saying there is none', async ({ page, api }) => {
  let releasePlan!: () => void
  const slow = new Promise<void>((r) => (releasePlan = r))
  api.on('plan', async () => {
    await slow
    return planAt(NOW)
  })
  api.on('planDirect', () => ({ ...planAt(NOW), itineraries: [] }))
  await page.goto(PLAN_LINK)

  await expect(page.getByText('מחפש מסלולים').first()).toBeVisible()
  await expect(page.getByText('לא נמצא מסלול')).toHaveCount(0)
  releasePlan()
  await expect(page.locator('[data-itin]')).toHaveCount(7)
})
