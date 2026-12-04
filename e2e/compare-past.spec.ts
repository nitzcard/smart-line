// The "past days" comparison has a second switch (which past days to replay): it must say what it chooses,
// instead of looking like a second row of tabs.
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'

test('the choice of past days is labelled, not a second row of tabs', async ({ page }) => {
  await page.goto(PLAN_LINK)
  const cards = page.locator('[data-itin]')
  await expect(cards.first()).toHaveAttribute('data-itin', '2-22826')
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  for (const i of [0, 1])
    await cards
      .nth(i)
      .getByRole('button', { name: /^השוואה:/ })
      .click()
  await page.getByRole('button', { name: 'השוואה בין 2 המסלולים' }).click()
  await page.getByRole('tab', { name: 'בימים קודמים' }).click()

  // a visible caption (not only a screen-reader name), directly above the two options
  const caption = page.getByText('אילו ימים להשוות', { exact: true })
  await expect(caption).toBeVisible()
  // one choice of two: a radio group (react-aria's ToggleButtonGroup)
  const group = page.getByRole('radiogroup', { name: 'אילו ימים להשוות' })
  await expect(group.getByRole('radio')).toHaveText(['אותו יום, 4 שבועות', '5 ימים אחרונים'])
  const [c, g] = await Promise.all([caption.boundingBox(), group.boundingBox()])
  expect(c!.y + c!.height).toBeLessThanOrEqual(g!.y + 1)
  // and it is a different kind of control from the tabs above it: rounded chips, not a grey track
  expect(await group.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
})
