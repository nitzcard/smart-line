import { create } from 'zustand'

// Paying for a ride happens in the payment app the person picked: only the apps the Ministry of Transport approved may
// scan the QR code on the bus. Here: which apps there are, which one was picked, and how to open it.
// How far a link can go is the payment app's choice, not ours: see "Paying" in docs/HOW-IT-WORKS.md.

export interface PayApp {
  id: 'moovit' | 'ravpass' | 'pango' | 'egg' | 'cello'
  /** Google Play package. */
  android: string
  /** App Store id. */
  ios: string
  /** The app's own documented link (`scheme://path`), which opens it directly. Without one, its store page does. */
  link?: { scheme: string; path: string; androidOnly?: boolean }
  /** The maker's own web link that opens the app when it is installed, and its store page when it isn't. */
  web?: string
}

/** The ministry's approved apps (bus.gov.il/mobile-payment, Dec 2026). */
export const PAY_APPS: readonly PayApp[] = [
  {
    id: 'moovit',
    android: 'com.tranzmate',
    ios: '498477945',
    // moovit.com/developers/deeplinking: no link to its payment screen, "nearby" is the nearest.
    link: { scheme: 'moovit', path: 'nearby?partner_id=smart-line' },
  },
  // HopOn's own link (AppsFlyer OneLink).
  { id: 'ravpass', android: 'co.hopon.client', ios: '807807458', web: 'https://ravpass.onelink.me/AnSj/QR' },
  { id: 'pango', android: 'com.unicell.pangoandroid', ios: '434818173' },
  { id: 'egg', android: 'com.egged.egg', ios: '6751158990' },
  {
    id: 'cello',
    android: 'air.com.cellogroup.Cellopark',
    ios: '499993633',
    // Its public transport screen, from the site's own list of links the app opens. Android only: there a missing app
    // means its store page, but an iPhone would show the site's "not found" page.
    link: { scheme: 'https', path: 'www.cellopark.co.il/rav-pass/', androidOnly: true },
  },
]

type Phone = 'android' | 'ios' | null

export function phoneOf(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): Phone {
  if (/Android/i.test(nav.userAgent)) return 'android'
  // An iPad calls itself a Mac; no Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1))
    return 'ios'
  return null
}

/** Where a tap goes. `direct`: straight into the app; else its store page, which has an "Open" button. */
export function payTarget(app: PayApp, phone: Phone): { url: string; direct: boolean } {
  if (app.link && phone === 'android')
    // Android opens the store page by itself when the app isn't installed.
    return {
      url: `intent://${app.link.path}#Intent;scheme=${app.link.scheme};package=${app.android};end`,
      direct: true,
    }
  if (app.web && phone) return { url: app.web, direct: true }
  if (app.link && !app.link.androidOnly && phone === 'ios')
    return { url: `${app.link.scheme}://${app.link.path}`, direct: true }
  return {
    url:
      phone === 'ios'
        ? `https://apps.apple.com/il/app/id${app.ios}`
        : `https://play.google.com/store/apps/details?id=${app.android}`,
    direct: false,
  }
}

/** Call from the tap itself: browsers don't open another app without one. */
export function openPayApp(app: PayApp) {
  const { url, direct } = payTarget(app, phoneOf())
  if (direct && !url.startsWith('https:')) window.location.href = url
  else window.open(url, '_blank', 'noopener')
}

const KEY = 'fb.pay-app'

function savedApp(): PayApp | null {
  try {
    const id = localStorage.getItem(KEY)
    return PAY_APPS.find((a) => a.id === id) ?? null
  } catch {
    return null
  }
}

interface PayState {
  /** The app picked, kept in this browser. */
  app: PayApp | null
  pick: (app: PayApp) => void
}

export const usePay = create<PayState>()((set) => ({
  app: savedApp(),
  pick: (app) => {
    set({ app })
    try {
      localStorage.setItem(KEY, app.id)
    } catch {
      // Private mode or storage full: asked again next time.
    }
  },
}))
