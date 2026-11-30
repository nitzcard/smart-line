import { devices } from '@playwright/test'

/** A current Android phone. Playwright's Pixel 10 is 360px wide; the real one is 412 × 923 CSS px. */
export const PHONE = {
  ...devices['Pixel 10'],
  viewport: { width: 412, height: 923 },
  screen: { width: 412, height: 923 },
}
