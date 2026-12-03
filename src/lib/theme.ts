import { useEffect } from 'react'
import { useStore, type Theme } from '../store'

// Light, dark, or whatever the device uses. The CSS tokens in global.css switch on <html data-theme>;
// with no attribute they follow `prefers-color-scheme`.

const darkMq = window.matchMedia('(prefers-color-scheme: dark)')

export const isDark = (theme: Theme = useStore.getState().theme) =>
  theme === 'dark' || (theme === 'system' && darkMq.matches)

/** The next theme a press of the theme button picks: device → light → dark → device. */
export const nextTheme = (t: Theme): Theme => (t === 'system' ? 'light' : t === 'light' ? 'dark' : 'system')

/** Calls `fn` whenever the theme on show changes: a new choice, or the device switching while on "system". */
export function onThemeChange(fn: () => void) {
  let dark = isDark()
  const check = () => {
    if (isDark() === dark) return
    dark = isDark()
    fn()
  }
  const unsub = useStore.subscribe((s, prev) => s.theme !== prev.theme && check())
  darkMq.addEventListener('change', check)
  return () => {
    unsub()
    darkMq.removeEventListener('change', check)
  }
}

/** Puts the chosen theme on <html> and on the browser's own bar colour. */
export function useApplyTheme() {
  const theme = useStore((s) => s.theme)
  useEffect(() => {
    const apply = () => {
      const root = document.documentElement
      if (theme === 'system') delete root.dataset.theme
      else root.dataset.theme = theme
      // One colour in both (light-device and dark-device) tags: the theme on show, whichever the device uses.
      for (const meta of document.querySelectorAll('meta[name="theme-color"]'))
        meta.setAttribute('content', isDark(theme) ? '#0F1A28' : '#F4F6F5')
    }
    apply()
    darkMq.addEventListener('change', apply)
    return () => darkMq.removeEventListener('change', apply)
  }, [theme])
}
