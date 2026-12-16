// A route card says when its bus comes as soon as the boarding stop's live answer (curlbus) is in, without waiting
// for the route's history (Stride); until then a green placeholder holds its place (#68).
import type { StopLine } from '../shared/types.ts'
import { expect, NOW, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'

const liveLine = (line_ref: number, etaMin: number): StopLine => ({
  mode: 'bus',
  line_ref,
  operator_ref: 5,
  short_name: '',
  long_name: '',
  headsign: '',
  agency: '',
  route_type: 3,
  scheduled: [],
  live: [{ eta: new Date(+new Date(NOW) + etaMin * 60_000).toISOString(), vehicle_ref: 'v', lat: 0, lon: 0 }],
  next: null,
  sample_ride_id: null,
})

test('a route card shows its live arrival before the route history comes @critical', async ({ page, api }) => {
  // Stride is having a slow minute: no route's history comes during this test.
  api.on('insights', () => new Promise(() => {}))
  let releaseLive!: () => void
  const live = new Promise<void>((r) => (releaseLive = r))
  const plan = await api.answerOf('plan', { from: { lat: 0, lon: 0 }, to: { lat: 0, lon: 0 } })
  const lineRefs = [...new Set(plan.itineraries.map((it) => it.legs[0]!.route.line_ref))]
  api.on('stopLive', async ({ code }) => {
    await live
    const stop = { id: code, code, name: '', city: '', lat: 32, lon: 34.8 }
    return { stop, lines: lineRefs.map((r) => liveLine(r, 4)), live_available: true }
  })
  await page.goto(PLAN_LINK)

  const card = page.locator('[data-itin]').first()
  await expect(card).toBeVisible()
  await expect(card.getByText('בודק זמן אמת…')).toBeAttached()
  releaseLive()
  await expect(card.getByText(/מגיע לתחנה בעוד 4 דק׳/)).toBeVisible()
  await expect(card.getByText('בודק זמן אמת…')).toHaveCount(0)
})
