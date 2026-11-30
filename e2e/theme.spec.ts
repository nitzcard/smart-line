// A theme button among the map buttons: same as the device → light → dark → same as the device, kept across visits.
import { expect, test } from './fixtures.ts'

test.use({ colorScheme: 'dark' })

test('the theme button switches light and dark, and the choice is kept', async ({ page }) => {
  await page.goto('/')
  const html = page.locator('html')
  const panelColour = () => page.locator('#sheet').evaluate((el) => getComputedStyle(el).backgroundColor)
  const button = page.getByRole('button', { name: /^מצב תצוגה:/ })
  await expect(button).toHaveAccessibleName('מצב תצוגה: לפי המכשיר')
  await expect(html).not.toHaveAttribute('data-theme')
  expect(await panelColour()).toBe('rgb(20, 34, 54)') // the device is dark

  await button.click()
  await expect(button).toHaveAccessibleName('מצב תצוגה: בהיר')
  await expect(html).toHaveAttribute('data-theme', 'light')
  expect(await panelColour()).toBe('rgb(255, 255, 255)')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'light')

  await button.click()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await button.click()
  await expect(html).not.toHaveAttribute('data-theme')
  await expect(button).toHaveAccessibleName('מצב תצוגה: לפי המכשיר')
})
