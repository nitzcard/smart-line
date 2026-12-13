// The title row (components/Sheet HeadRow): Back and the row's controls stay in one spot, however long the title.
import { expect, test } from './fixtures.ts'

const line = (to: string) => `/line?ref=1&op=3&mode=bus&name=236&to=${encodeURIComponent(to)}`

test('a title that wraps to two lines leaves Back where a one-line title has it', async ({ page }) => {
  const backTop = async (to: string) => {
    await page.goto(line(to))
    const title = page.getByRole('heading', { level: 2 })
    await expect(title).toContainText(to.slice(0, 6))
    const box = (await page.getByRole('link', { name: 'חזרה' }).boundingBox())!
    const lines = await title.evaluate((h) => Math.round(h.getBoundingClientRect().height / 21))
    return { top: Math.round(box.y), lines }
  }
  const short = await backTop('יעד')
  const long = await backTop('מסוף אור יהודה/הורדה-אור יהודה דרך מרכז העיר ותחנה מרכזית')
  expect(short.lines).toBe(1)
  expect(long.lines).toBeGreaterThan(1)
  expect(long.top).toBe(short.top)
})
