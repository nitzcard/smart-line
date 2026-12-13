// The title row (components/Sheet HeadRow): Back and the row's controls (the star, the line's chip) stay in one
// spot, however long the title: the thumb finds them by heart (#44).
import type { Locator } from '@playwright/test'
import { expect, test } from './fixtures.ts'

const line = (to: string) => `/line?ref=1&op=3&mode=bus&name=236&to=${encodeURIComponent(to)}`

test('a title that wraps to several lines leaves Back and the star where a one-line title has them', async ({
  page,
}) => {
  const tops = async (to: string) => {
    await page.goto(line(to))
    const title = page.getByRole('heading', { level: 2 })
    await expect(title).toContainText(to.slice(0, 6))
    // The screen slides in: measure once it has.
    await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running'))
    // Measured from the title row's own top: the sheet moves on its own schedule.
    const row = (await page.locator('#sheet [class*="headRow"]').boundingBox())!
    const top = async (el: Locator) => Math.round((await el.boundingBox())!.y - row.y)
    const sheet = page.locator('#sheet')
    const lines = await title.evaluate((h) => Math.round(h.getBoundingClientRect().height / 21))
    return {
      back: await top(sheet.getByRole('link', { name: 'חזרה' })),
      star: await top(sheet.getByRole('button', { name: /236/ }).first()),
      lines,
    }
  }
  const short = await tops('יעד')
  const long = await tops('מסוף אור יהודה/הורדה-אור יהודה דרך מרכז העיר ותחנה מרכזית')
  expect(short.lines).toBe(1)
  expect(long.lines).toBeGreaterThan(1)
  expect(long.back).toBe(short.back)
  expect(long.star).toBe(short.star)
})
