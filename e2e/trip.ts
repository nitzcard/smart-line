// On phones the trip (start, destination, time) is set in a panel that opens from the single trip bar at the
// foot of the bottom sheet. Tests that touch those fields open it first.
import type { Page } from '@playwright/test'

/** The trip panel, opened from the bar if it isn't open yet. */
export async function openTrip(page: Page) {
  const panel = page.getByRole('dialog', { name: 'תכנון נסיעה' })
  if (!(await panel.isVisible())) await page.getByRole('button', { name: /^תכנון נסיעה:/ }).click()
  await panel.waitFor()
  return panel
}

/** Line search ("Line / stop", first in the trip bar on phones): lines and stops. */
export async function openLineSearch(page: Page) {
  await page.getByRole('button', { name: /^חיפוש קו או תחנה/ }).click()
  await page.getByRole('searchbox').waitFor()
}
