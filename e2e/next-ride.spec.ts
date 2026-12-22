// Home leads with the lines to where the user most likely heads now (the most frequent destination that isn't where
// they are), each at the stop it's boarded with when it next comes: live from the stop, else the plan's time.
import type { Page } from '@playwright/test'
import type { StopLine } from '../shared/types.ts'
import { expect, NOW, test } from './fixtures.ts'
import { OperationError } from './mock-api.ts'
import { DESTINATION, SOURCE } from './places.ts'

const HOME = { lat: SOURCE.lat, lon: SOURCE.lon, label: 'הבית', count: 9, last: 0 }
const WORK = { lat: DESTINATION.lat, lon: DESTINATION.lon, label: 'העבודה', count: 5, last: 0 }

/** The plan fixture's boarding stop (every route boards there). */
const STOP = { id: 20699, code: 20699, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 }

const line = (short: string, line_ref: number, etaMin: number | null): StopLine => ({
  mode: 'bus',
  line_ref,
  operator_ref: 5,
  short_name: short,
  long_name: '',
  headsign: 'תל אביב',
  agency: 'דן',
  route_type: 3,
  scheduled: [],
  live:
    etaMin == null
      ? []
      : [{ eta: new Date(+new Date(NOW) + etaMin * 60_000).toISOString(), vehicle_ref: 'v', lat: 0, lon: 0 }],
  next: null,
  sample_ride_id: null,
})

async function remember(page: Page) {
  await page.addInitScript(
    (saved) => localStorage.setItem('future-bus:destinations', JSON.stringify(saved)),
    [HOME, WORK],
  )
}

const card = (page: Page) => page.getByRole('region', { name: /^אל / })

test(
  'at home, home shows the direct lines to work with their live times',
  { tag: '@critical' },
  async ({ page, api }) => {
    api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
    api.on('stopLive', () => ({ stop: STOP, lines: [line('24', 22826, 4)], live_available: true }))
    await remember(page)
    await page.goto('/')

    await expect(card(page).getByRole('heading')).toHaveText('אל העבודה')
    const rides = card(page).getByRole('link')
    await expect(rides).toHaveCount(2) // the plan's two direct routes: 24 and 125
    await expect(rides.first()).toHaveAttribute('href', /ref=22826.*stop=20699/)
    await expect(rides.first()).toContainText('4')
    await expect(rides.first()).toContainText('בזמן אמת')
    await expect(rides.nth(1)).toHaveAttribute('href', /ref=2961/)
    expect(api.calls('plan'), 'direct lines found: no slow full plan').toHaveLength(0)
    // The card's place isn't listed again below it.
    await expect(page.getByRole('button', { name: /^העבודה/ })).toHaveCount(0)

    await card(page).getByRole('button', { name: 'כל המסלולים אל העבודה' }).click()
    await expect(page).toHaveURL(/\/plan\?/)
  },
)

test('with no direct line, the first line of each route with a change', async ({ page, api }) => {
  api.on('planDirect', ({ time }) => ({ t0: time ?? new Date().toISOString(), itineraries: [] }))
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await remember(page)
  await page.goto('/')

  const rides = card(page).getByRole('link')
  await expect(rides).toHaveCount(4)
  await expect(rides.first()).toHaveAttribute('href', /ref=7705/) // 90, then 82
  await expect(rides.first()).toContainText('ואז 82')
})

test('at work, it offers the way home', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.context().setGeolocation({ latitude: DESTINATION.lat, longitude: DESTINATION.lon })
  await remember(page)
  await page.goto('/')
  await expect(card(page).getByRole('heading')).toHaveText('אל הבית')
})

test("the next ride's title line says live times are being checked, then that they're unavailable", async ({
  page,
  api,
}) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  let fail!: () => void
  const asked = new Promise<void>((r) => (fail = r))
  api.on('stopLive', async () => {
    await asked
    throw new OperationError('unavailable')
  })
  await remember(page)
  await page.goto('/')
  await expect(card(page)).toContainText('בודק זמן אמת…')
  fail()
  await expect(card(page)).toContainText('זמן אמת לא זמין כרגע')
  await expect(card(page)).not.toContainText('בודק זמן אמת…')
})
