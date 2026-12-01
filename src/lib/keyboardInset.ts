import { useEffect } from 'react'

/**
 * While mounted, `--kb` on the root is how much of the bottom of the layout viewport the on-screen keyboard
 * covers, so a panel anchored to the bottom of the screen can sit just above it. Android already shrinks the
 * layout to the keyboard (`interactive-widget=resizes-content` in index.html) and gets 0; iOS Safari only
 * shrinks the visual viewport, which is what this measures. A pinch-zoomed page counts as no keyboard.
 */
export function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement.style
    const apply = () => {
      const covered = vv.scale > 1.01 ? 0 : window.innerHeight - vv.height - vv.offsetTop
      root.setProperty('--kb', `${Math.max(0, Math.round(covered))}px`)
    }
    apply()
    vv.addEventListener('resize', apply)
    vv.addEventListener('scroll', apply)
    return () => {
      vv.removeEventListener('resize', apply)
      vv.removeEventListener('scroll', apply)
      root.removeProperty('--kb')
    }
  }, [])
}
