// How many routes a plan finds, from the timetable in our files alone: Stride is unreachable throughout, so a
// plan that came back with 0 or 1 routes when Stride's timetable had gaps (2 Dec 2026) would fail here.
// Each trip is planned for 08:00 on the next weekday (Sunday–Thursday) and passes with PASS_SHARE of the routes
// the recording found, rounded down. Replayed (`npx playwright test`), the clock is frozen at the recording, so it
// always asks the same hour of the same data: a check on our code. Live (E2E_LIVE=1, as the deploy workflow runs
// it on each new data import), it asks the data as it is now: a check on MOT's feed and our import. Re-recording?
// Set `routes` to what the recording found.
import { expect, nextWeekdayAt8, test, TIMEOUT, WAIT } from './fixtures.ts'

/** The share of a trip's recorded routes a plan must still find. */
const PASS_SHARE = 0.9

const ll = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`

const TRIPS = [
  // Kiryat Ono to Midtown (Menachem Begin): buses straight there, and buses on to the light rail.
  {
    name: 'Kiryat Ono → Midtown',
    from: { lat: 32.064, lon: 34.859 },
    to: { lat: 32.07786, lon: 34.79361 },
    routes: 6,
    // Not one named line: MOT changes a line's timetable or path now and then (116 stopped showing on 13 Dec
    // 2026), and the check is on our plans, not on one line.
    direct: true,
  },
  { name: 'Tel Aviv → Ra’anana', from: { lat: 32.0853, lon: 34.7818 }, to: { lat: 32.1848, lon: 34.8713 }, routes: 6 },
  {
    name: 'Petah Tikva → Herzliya',
    from: { lat: 32.0871, lon: 34.8875 },
    to: { lat: 32.1663, lon: 34.8436 },
    routes: 6,
  },
]

test('plans find several routes from our timetable, with Stride unreachable', async ({ page, outside }) => {
  test.setTimeout(TIMEOUT * TRIPS.length)
  const now = await outside('plan-routes')
  // After the recording's routes, so it wins: Stride is neither asked when recording nor answered on replay.
  await page.route(/open-bus-stride-api/, (r) => r.abort())
  for (const trip of TRIPS) {
    await test.step(trip.name, async () => {
      await page.goto(`/plan?from=${ll(trip.from)}&to=${ll(trip.to)}&at=${nextWeekdayAt8(now)}`)
      const cards = page.locator('[data-itin]')
      await expect(cards.first()).toBeVisible({ timeout: WAIT })
      await expect(page.getByText('מחפש גם מסלולים עם החלפה…')).toHaveCount(0, { timeout: WAIT })
      const min = Math.floor(trip.routes * PASS_SHARE)
      expect(await cards.count(), `${trip.name}: routes (${trip.routes} recorded)`).toBeGreaterThanOrEqual(min)
      if (trip.direct) {
        // Each card's timeline speaks its parts ("הליכה 5 דק׳ ← אוטובוס 56 ← הליכה 14 דק׳"): a direct route
        // has one ride between its walks.
        const spoken = await cards.getByRole('img').evaluateAll((els) => els.map((e) => e.ariaLabel ?? ''))
        const rides = spoken.map(
          (s) =>
            s.split('←').filter(
              (part) =>
                !part
                  .replace(/[\u200e\u200f]/g, '')
                  .trim()
                  .startsWith('הליכה'),
            ).length,
        )
        expect(rides, `${trip.name}: a direct ride (${spoken.join(' | ')})`).toContain(1)
      }
    })
  }
})
