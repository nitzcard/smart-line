import { expect, test } from './fixtures.ts'

test.use({ welcomed: false })

test('the first open shows why Smart Line, closed with one tap and not shown again', async ({ page }) => {
  await page.goto('/')
  const welcome = page.getByRole('dialog', { name: 'מה זה קו חכם?' })
  await expect(welcome).toBeVisible()
  await expect(welcome.getByText('סטטיסטיקה')).toBeVisible()
  await welcome.getByRole('button', { name: 'קדימה לדרך' }).click()
  await expect(welcome).toBeHidden()
  await page.reload()
  await expect(page.getByText('לאן? יעד, קו או תחנה').first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('Escape closes it too, and it stays closed', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('dialog', { name: 'מה זה קו חכם?' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('fb.welcomed'))).toBe('1')
})
