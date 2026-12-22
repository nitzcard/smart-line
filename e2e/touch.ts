import type { CDPSession, Page } from '@playwright/test'

async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
}

/** Drag a finger from (x, y0) to (x, y1) in small steps; `mid` runs halfway through, finger still down. */
export async function drag(page: Page, x: number, y0: number, y1: number, mid?: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page)
  await touch(cdp, 'touchStart', x, y0)
  const steps = 20
  for (let i = 1; i <= steps; i++) {
    await touch(cdp, 'touchMove', x, y0 + ((y1 - y0) * i) / steps)
    if (i === steps / 2 && mid) await mid()
  }
  await page.waitForTimeout(150) // slow release: settle on the nearest height, not a flick
  await touch(cdp, 'touchMove', x, y1)
  await touch(cdp, 'touchEnd', x, y1)
}
