import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'

// A style with no tiles or text, only a source whose attribution is what the credits dialog lists.
const STYLE = {
  version: 8,
  sources: {
    credits: {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      attribution:
        '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    },
  },
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#1b1b1b' } }],
}

async function stubStyle(page: Page) {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: STYLE }))
}

test.describe('desktop map buttons', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false })

  test('language, my location and map credits sit on one baseline', async ({ page }) => {
    await stubStyle(page)
    await page.goto('/')
    const buttons = [
      page.getByRole('button', { name: 'Switch to English' }),
      page.getByRole('button', { name: 'המיקום שלי', exact: true }),
      page.getByRole('button', { name: 'קרדיטים למפה' }),
    ]
    const boxes = await Promise.all(buttons.map((b) => b.boundingBox()))
    const bottoms = boxes.map((b) => b!.y + b!.height)
    expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThan(0.5)
  })

  test('map credits open in a modal with the attribution text', async ({ page }) => {
    await stubStyle(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'קרדיטים למפה' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible()
    await dialog.getByRole('button', { name: 'סגירה' }).click()
    await expect(dialog).toBeHidden()
  })
})
