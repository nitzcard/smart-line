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
  /** A link that opens the app itself, on each phone. Without one, its store page opens. */
  androidLink?: string
  iosLink?: string
}

/** The ministry's approved apps (bus.gov.il/mobile-payment, Dec 2026). */
export const PAY_APPS: readonly PayApp[] = [
  {
    id: 'moovit',
    android: 'com.tranzmate',
    ios: '498477945',
    // moovit.com/developers/deeplinking: no link to its payment screen, "nearby" is the nearest.
    androidLink: 'moovit://nearby?partner_id=smart-line',
    iosLink: 'moovit://nearby?partner_id=smart-line',
  },
  {
    id: 'ravpass',
    android: 'co.hopon.client',
    ios: '807807458',
    // Its bus QR scanner.
    androidLink: 'https://app.ravpass.co.il/app_actions/pay/bus',
    iosLink: 'hopon://',
  },
  { id: 'pango', android: 'com.unicell.pangoandroid', ios: '434818173' },
  {
    id: 'egg',
    android: 'com.egged.egg',
    ios: '6751158990',
    // Its bus QR scanner: egg is built on Rav-Pass's system and answers the same links. With no egg on an iPhone, the
    // link's page goes on to the App Store.
    androidLink: 'https://egg.hopon.co/app_actions/pay/bus',
    iosLink: 'https://egg.hopon.co/app_actions/pay/bus',
  },
  {
    id: 'cello',
    android: 'air.com.cellogroup.Cellopark',
    ios: '499993633',
    // Its public transport screen, from the site's own list of links the app opens. Not on an iPhone: with no Cello
    // there, the site would show its "not found" page.
    androidLink: 'https://www.cellopark.co.il/rav-pass/',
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
  if (app.androidLink && phone === 'android') {
    const [scheme, rest] = app.androidLink.split('://')
    // Named to the app, so it never opens in the browser. Android opens the store page itself when the app is missing.
    return { url: `intent://${rest}#Intent;scheme=${scheme};package=${app.android};end`, direct: true }
  }
  if (app.iosLink && phone === 'ios') return { url: app.iosLink, direct: true }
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
  const { url } = payTarget(app, phoneOf())
  if (url.startsWith('https:')) window.open(url, '_blank', 'noopener')
  else window.location.href = url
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
