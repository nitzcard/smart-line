// Android shortens the page for the on-screen keyboard. Behind a form or the search list, the app must not move for
// it: redrawing the map and sliding the sheet at that moment made the whole app stutter (lib/sheetLayout.ts).
import { expect, test } from './fixtures.ts'
import { PHONE } from './phone.ts'

const { width, height } = PHONE.viewport

for (const [name, button] of [
  ['the feedback form', /^(Send feedback|שליחת משוב)$/],
  ['the search list', /חיפוש קו או תחנה/],
] as const)
  test(`the app behind ${name} stays still as the keyboard comes and goes`, async ({ page }) => {
    await page.goto('/')
    await page.waitForTimeout(500) // the sheet settles
    const places = () =>
      page.evaluate(async () => {
        // As painted: the page hears of its new size at the start of a frame, before that frame is drawn.
        await new Promise((r) => requestAnimationFrame(r))
        return ['#sheet', '.maplibregl-canvas', '[data-sheet-follow]'].map((s) => {
          const r = document.querySelector(s)?.getBoundingClientRect()
          return r && [s, Math.round(r.top), Math.round(r.height)]
        })
      })
    const before = await places()
    await page.getByRole('button', { name: button }).click()
    const field = page
      .getByRole('dialog')
      .getByRole(name === 'the search list' ? 'searchbox' : 'textbox')
      .first()
    await field.click()
    await page.setViewportSize({ width, height: height - 340 })
    expect(await places()).toEqual(before)
    // The form closes first, and the keyboard goes down after it.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    expect(await places()).toEqual(before)
    await page.setViewportSize({ width, height })
    expect(await places()).toEqual(before)
    // A page that is really shorter (no field in use) does move the sheet.
    await page.setViewportSize({ width, height: height - 200 })
    await expect.poll(async () => (await places())[0]).not.toEqual(before[0])
  })
