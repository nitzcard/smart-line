// Every clickable thing shows a ripple where it was pressed, and the ripple cleans itself up.
import { expect, test } from './fixtures.ts'

test('pressing a button shows a ripple that then goes away', async ({ page }) => {
  await page.goto('/')
  const button = page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ })
  await button.hover() // waits until the button itself is what the pointer hits
  await page.mouse.down()
  await expect(button.locator('.ripple')).toHaveCount(1)
  await page.mouse.up()
  await expect(button.locator('.ripple')).toHaveCount(0)
})
