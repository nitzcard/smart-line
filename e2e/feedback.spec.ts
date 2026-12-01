// The feedback button: opens a form, sends the message with the screen it was written on, thanks the user,
// and says so (keeping the text) when sending fails.
import { expect, test } from './fixtures.ts'
import { OperationError } from './mock-api.ts'

test('feedback is sent with the current screen and acknowledged', async ({ page, api }) => {
  api.on('feedback', () => ({ ok: true }))
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('הקו 18 לא הגיע')
  await dialog.getByRole('button', { name: /^(Send|שליחה)$/ }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: /Thanks|תודה/ })).toBeVisible()
  const [call] = api.calls('feedback')
  expect(call).toMatchObject({ message: 'הקו 18 לא הגיע', page: '/' })
})

test('a failed send shows an error and keeps the text', async ({ page, api }) => {
  api.on('feedback', () => {
    throw new OperationError('feedback-off', 'feedback is not set up on this site')
  })
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('keep me')
  await dialog.getByRole('button', { name: /^(Send|שליחה)$/ }).click()
  // Says why, so a server without GITHUB_TOKEN isn't mistaken for a flaky network.
  await expect(dialog.getByRole('alert')).toHaveText(/not set up|לא הוגדרה/)
  // Only the failure is on screen: nothing that reads like it was sent, and no thank-you.
  await expect(dialog).not.toContainText(/is included|יצורף|נשלח/)
  await expect(page.getByRole('status').filter({ hasText: /Thanks|תודה/ })).toHaveCount(0)
  await expect(dialog.getByRole('textbox').first()).toHaveValue('keep me')
})

// A 1×1 PNG: enough for the browser to decode and shrink.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
)

test('a screenshot is shrunk and sent with the message', async ({ page, api }) => {
  api.on('feedback', () => ({ ok: true }))
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('the sign is wrong')
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: PNG })
  await expect(dialog.getByRole('img', { name: /Screenshot|צילום מסך/ })).toBeVisible()
  await dialog.getByRole('button', { name: /^(Send|שליחה)$/ }).click()
  await expect(dialog).toBeHidden()
  const [call] = api.calls('feedback')
  expect(call!.screenshot).toMatch(/^data:image\/jpeg;base64,/)
})

test('the form fields are white in light mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const field = page.getByRole('dialog').getByRole('textbox').first()
  await expect(field).toHaveCSS('background-color', 'rgb(255, 255, 255)')
})
