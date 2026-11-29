// A touch ripple on everything clickable: one delegated pointerdown listener for the whole app, so no
// component has to opt in. The ink spreads from where the finger landed, clipped to the element's shape.

const CLICKABLE =
  'button, a[href], summary, [role="button"], [role="link"], [role="option"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"]'

function ripple(e: PointerEvent) {
  if (e.button !== 0) return
  const el = (e.target as Element | null)?.closest<HTMLElement>(CLICKABLE)
  if (!el || el.matches(':disabled, [aria-disabled="true"], .no-ripple')) return
  const box = el.getBoundingClientRect()
  if (!box.width || !box.height) return
  // The clip layer copies the element's corners, so the ink never spills outside a round button.
  const clip = document.createElement('span')
  clip.className = 'ripple'
  clip.setAttribute('aria-hidden', 'true')
  const ink = document.createElement('span')
  const x = e.clientX - box.left
  const y = e.clientY - box.top
  // Big enough to reach the farthest corner from the touch point.
  const r = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y))
  ink.style.cssText = `left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px`
  clip.append(ink)
  if (getComputedStyle(el).position === 'static') el.classList.add('ripple-host')
  el.append(clip)
  // Fade out once the finger lifts (but not before the spread has had a moment to show).
  const born = performance.now()
  const release = () => {
    window.removeEventListener('pointerup', release)
    window.removeEventListener('pointercancel', release)
    setTimeout(() => clip.classList.add('ripple-out'), Math.max(0, 180 - (performance.now() - born)))
    setTimeout(() => {
      clip.remove()
      if (!el.querySelector(':scope > .ripple')) el.classList.remove('ripple-host')
    }, 700)
  }
  window.addEventListener('pointerup', release)
  window.addEventListener('pointercancel', release)
}

export function installRipple() {
  // Capture phase: the sheet's drag handling stops pointerdown before it would bubble up here.
  document.addEventListener('pointerdown', ripple, { capture: true, passive: true })
}
