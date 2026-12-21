// What the rider's alerts share (lib/getOff.ts, lib/boardSoon.ts): sound and the notification permission are made
// ready inside the press that sets an alert, the screen is kept on while one watches (Wake Lock, taken again when the
// page comes back), and the alarm buzzes, beeps and notifies.

let audio: AudioContext | null = null
let wakeLock: { release: () => Promise<void> } | null = null
/** Which alerts want the screen on; it stays on while any does. */
const holders = new Set<string>()

/** Call inside the press that sets an alert: browsers allow sound later, and ask for notifications, only then. */
export function prepareAlarm() {
  const Ctx = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  audio ??= Ctx ? new Ctx() : null
  void audio?.resume().catch(() => {})
  if ('Notification' in window && Notification.permission === 'default')
    void Notification.requestPermission().catch(() => {})
}

async function lockScreen() {
  const wl = (navigator as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } })
    .wakeLock
  const lock = (await wl?.request('screen').catch(() => null)) ?? null
  // Let go while the browser was still answering, or a second lock on top of one held: keep just what's needed.
  const spare = holders.size ? wakeLock : lock
  if (holders.size) wakeLock = lock
  void spare?.release().catch(() => {})
}

/** The screen's wake lock is dropped whenever the page is hidden: take it again when it comes back. */
function relock() {
  if (document.visibilityState === 'visible' && holders.size) void lockScreen()
}

/** Keeps the screen on for `who` (browsers stop a hidden page's updates), or lets it go. */
export function keepScreenOn(who: string, on: boolean) {
  if (on) {
    if (!holders.size) document.addEventListener('visibilitychange', relock)
    holders.add(who)
    void lockScreen()
    return
  }
  if (!holders.delete(who) || holders.size) return
  document.removeEventListener('visibilitychange', relock)
  void wakeLock?.release().catch(() => {})
  wakeLock = null
}

/** Three short beeps, from the AudioContext opened in prepareAlarm. */
function beep() {
  if (!audio) return
  for (let i = 0; i < 3; i++) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = 880
    gain.gain.value = 0.25
    osc.connect(gain).connect(audio.destination)
    const t = audio.currentTime + i * 0.35
    osc.start(t)
    osc.stop(t + 0.2)
  }
}

/** Buzz, beep and notify. `tag`: a later alarm with the same tag replaces the earlier notification. */
export function alarm(title: string, body: string, tag: string) {
  navigator.vibrate?.([400, 150, 400, 150, 800])
  beep()
  if ('Notification' in window && Notification.permission === 'granted') {
    // Through the service worker where there is one: Android shows only those.
    const options: NotificationOptions = { body, tag, requireInteraction: true }
    void navigator.serviceWorker?.getRegistration().then((reg) => {
      if (reg) void reg.showNotification(title, options)
      // oxlint-disable-next-line no-new -- a page notification shows itself; nothing to keep
      else new Notification(title, options)
    })
  }
}
