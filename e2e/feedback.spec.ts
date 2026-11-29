// The feedback button: opens a form, sends the message with the screen it was written on, thanks the user,
// and says so (keeping the text) when sending fails.
import { expect, test } from './fixtures.ts'
import { ApiError } from './mock-api.ts'

test('feedback is sent with the current screen and acknowledged', async ({ page, api }) => {
  api.on('POST /api/feedback', () => ({ ok: true }))
  await page.goto('/')
  await page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('הקו 18 לא הגיע')
  await dialog.getByRole('button', { name: /^(Send|שליחה)$/ }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: /Thanks|תודה/ })).toBeVisible()
  const [call] = api.callsTo('/api/feedback')
  expect(call?.body).toMatchObject({ message: 'הקו 18 לא הגיע', page: '/' })
})

test('a failed send shows an error and keeps the text', async ({ page, api }) => {
  api.on('POST /api/feedback', () => {
    throw new ApiError(503, 'feedback is not set up on this server', 'feedback-off')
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
