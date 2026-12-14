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
      page.getByRole('button', { name: 'מידע', exact: true }),
    ]
    const boxes = await Promise.all(buttons.map((b) => b.boundingBox()))
    const bottoms = boxes.map((b) => b!.y + b!.height)
    expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThan(0.5)
  })

  test('a rough location (Wi-Fi or IP, often another city) is flagged, not trusted or remembered', async ({
    page,
    context,
  }) => {
    await context.setGeolocation({ latitude: 31.7683, longitude: 35.2137, accuracy: 25_000 })
    await stubStyle(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'המיקום שלי', exact: true }).click()
    await expect(page.getByText('המיקום משוער בלבד')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('lastMe'))).toBeNull()
  })

  test('the info button opens a modal with the attribution text', async ({ page }) => {
    await stubStyle(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'מידע', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible()
    await dialog.getByRole('button', { name: 'סגירה' }).click()
    await expect(dialog).toBeHidden()
  })

  test('the info dialog says which app version this is and when each source was last checked', async ({ page }) => {
    await stubStyle(page)
    await page.route('**/data/status.json', (r) =>
      r.fulfill({
        json: {
          sources: {
            'mot-feed': { checked: '2026-12-01T10:07:00Z', result: 'failed', updated: null },
          },
        },
      }),
    )
    await page.goto('/')
    await page.getByRole('button', { name: 'מידע', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('definition').filter({ hasText: /^\d/ }).first()).toBeVisible()
    await expect(dialog.getByText('גרסה', { exact: true })).toBeVisible() // the code's own date, not the hourly data deploy
    await expect(dialog.getByRole('heading', { name: 'לוח זמנים, תחנות ומסלולים (משרד התחבורה)' })).toBeVisible()
    await expect(dialog.getByText('נכשל')).toBeVisible()
  })

  test('the info dialog links to the docs, and Back from them opens the info dialog again', async ({ page }) => {
    await stubStyle(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'מידע', exact: true }).click()
    await page.getByRole('dialog').getByRole('link', { name: 'כל המסמכים' }).click()
    await expect(page).toHaveURL(/\/docs\/?$/)
    await expect(page.getByRole('link', { name: 'README.md' }).first()).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('dialog').getByRole('link', { name: 'כל המסמכים' })).toBeVisible()
    await page.goBack() // Back closes it, as it closes any dialog
    await expect(page.getByRole('dialog')).toBeHidden()
  })
})

test('the install banner offers installing while the browser does, and "not now" keeps it away', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible() // the app is up and listening
  const offer = () =>
    page.evaluate(() => {
      const e = Object.assign(new Event('beforeinstallprompt'), { prompt: async () => {} })
      window.dispatchEvent(e)
    })
  await offer()
  const banner = page.getByRole('complementary', { name: 'התקנה' })
  await expect(banner).toContainText('קו חכם')
  await expect(banner.getByRole('button', { name: 'התקנה' })).toBeVisible()
  await banner.getByRole('button', { name: 'לא עכשיו' }).click()
  await expect(banner).toHaveCount(0)
  await page.reload()
  await offer()
  await expect(page.getByRole('complementary', { name: 'התקנה' })).toHaveCount(0)
})

test('once the app is installed, the browser offering it again shows no banner (no duplicate icon)', async ({
  page,
}) => {
  const offer = (outcome: 'accepted' | 'dismissed') =>
    page.evaluate((choice) => {
      const e = Object.assign(new Event('beforeinstallprompt'), {
        prompt: async () => {},
        userChoice: Promise.resolve({ outcome: choice }),
      })
      window.dispatchEvent(e)
    }, outcome)
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  await offer('accepted')
  const banner = page.getByRole('complementary', { name: 'התקנה' })
  await banner.getByRole('button', { name: 'התקנה' }).click()
  await expect(banner).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  await offer('accepted')
  await expect(banner).toHaveCount(0)
})

test('the info dialog offers installing again after the app was installed and removed', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  // Installed once: the flag stays in storage after the app is removed from the phone.
  await page.evaluate(() => localStorage.setItem('fb.installed', '1'))
  await page.reload()
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'מידע', exact: true }).click()
  await expect(dialog.getByText(/הוספה למסך הבית/)).toBeVisible() // no offer from the browser yet: the steps
  await dialog.getByRole('button', { name: 'סגירה' }).click()
  await page.evaluate(() => {
    const w = window as { prompted?: boolean }
    const e = Object.assign(new Event('beforeinstallprompt'), { prompt: async () => (w.prompted = true) })
    window.dispatchEvent(e)
  })
  await expect(page.getByRole('complementary', { name: 'התקנה' })).toHaveCount(0) // no banner
  await page.getByRole('button', { name: 'מידע', exact: true }).click()
  await dialog.getByRole('button', { name: 'התקנת האפליקציה' }).click()
  await expect.poll(() => page.evaluate(() => (window as { prompted?: boolean }).prompted)).toBe(true)
})

test('opened as the installed app, it never offers installing', async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window)
    window.matchMedia = (q: string) =>
      q === '(display-mode: standalone)' ? ({ ...real(q), matches: true } as MediaQueryList) : real(q)
  })
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  await page.evaluate(() =>
    window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => {} })),
  )
  await expect(page.getByRole('complementary', { name: 'התקנה' })).toHaveCount(0)
})

test('the browser may not darken either theme itself (forced dark turned the light sheet black)', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    expect(await scheme()).toBe(`${theme} only`)
  }
})
