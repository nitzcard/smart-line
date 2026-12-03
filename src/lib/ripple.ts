// A touch ripple on everything clickable: one delegated pointerdown listener for the whole app, so no
// component has to opt in. The ink spreads from where the finger landed, clipped to the element's shape.
//
// A quick tap often removes what was tapped (a search result closes the list, a row opens another screen)
// before the ink has spread, which left only a small circle under the finger. So on release the ink moves
// to a copy of the element's box on <body> and finishes filling the whole element there, whether or not
// the element is still on the page. Inside a floating card (`data-ripple-local`, e.g. a Banner) it
// does not: there is nothing behind a dismissed card, so ink left there would hang over the empty map.

const CLICKABLE =
  'button, a[href], summary, [role="button"], [role="link"], [role="option"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"]'

function ripple(e: PointerEvent) {
  if (e.button !== 0) return
  const target = (e.target as Element | null)?.closest<HTMLElement>(CLICKABLE)
  if (!target || target.matches(':disabled, [aria-disabled="true"], .no-ripple')) return
  // A button stretched over its card (`data-ripple-on="li"`) ripples over the card it stands for, not its own box.
  const on = target.dataset.rippleOn
  const el = (on && target.closest<HTMLElement>(on)) || target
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
  const cleanUp = () => {
    clip.remove()
    if (!el.querySelector(':scope > .ripple')) el.classList.remove('ripple-host')
  }
  const born = performance.now()
  // Capture phase on window: runs before the app's own handlers can remove the element.
  const release = (up: PointerEvent) => {
    window.removeEventListener('pointerup', release, true)
    window.removeEventListener('pointercancel', release, true)
    if (up.type === 'pointerup' && finish(el, ink)) return cleanUp()
    // Cancelled (the finger started a scroll or a drag): just fade, no flash.
    setTimeout(() => clip.classList.add('ripple-out'), Math.max(0, 180 - (performance.now() - born)))
    setTimeout(cleanUp, 700)
  }
  window.addEventListener('pointerup', release, true)
  window.addEventListener('pointercancel', release, true)
}

/** The ancestors that clip `el` (a scrolled list, the sheet). Found once: their styles don't change while ink fades. */
function clippers(el: HTMLElement) {
  const out: HTMLElement[] = []
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p)
    if (o.overflowX !== 'visible' || o.overflowY !== 'visible') out.push(p)
  }
  return out
}

/** The part of `box` not cut off by the clipping ancestors `clips`. */
function visibleBox(clips: readonly HTMLElement[], box: DOMRect) {
  let { left, top, right, bottom } = box
  for (const p of clips) {
    const r = p.getBoundingClientRect()
    left = Math.max(left, r.left)
    top = Math.max(top, r.top)
    right = Math.min(right, r.right)
    bottom = Math.min(bottom, r.bottom)
  }
  return right > left && bottom > top ? { left, top, right, bottom } : null
}

/**
 * Finish the spread over the whole element, on a fixed copy of its box that outlives the element.
 * The copy follows the element while it fades: a language switch flips the layout and a swipe moves the sheet,
 * and the ink has to stay on the button, not stay where the button was on release.
 */
function finish(el: HTMLElement, ink: HTMLElement) {
  if (el.closest('[data-ripple-local]')) return false
  const clips = clippers(el)
  let box = el.getBoundingClientRect()
  let vis = visibleBox(clips, box)
  if (!vis) return false
  const css = getComputedStyle(el)
  const scale = new DOMMatrixReadOnly(getComputedStyle(ink).transform).a || 0
  const ghost = document.createElement('span')
  ghost.className = 'ripple-ghost'
  ghost.setAttribute('aria-hidden', 'true')
  const copy = document.createElement('span')
  copy.style.cssText = ink.style.cssText
  copy.style.transform = `scale(${scale})`
  ghost.append(copy)
  // Keeps the copy on the element. An element that has left the page keeps its last place.
  const place = () => {
    if (el.isConnected) {
      box = el.getBoundingClientRect()
      vis = visibleBox(clips, box)
    }
    ghost.style.visibility = vis ? '' : 'hidden'
    if (!vis) return
    ghost.style.cssText =
      `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;` +
      `border-radius:${css.borderRadius};color:${css.color};` +
      `clip-path:inset(${vis.top - box.top}px ${box.right - vis.right}px ${box.bottom - vis.bottom}px ${vis.left - box.left}px)`
  }
  place()
  document.body.append(ghost)
  let following = true
  const follow = () => {
    if (!following) return
    place()
    requestAnimationFrame(follow)
  }
  requestAnimationFrame(follow)
  void ghost.offsetWidth // lay out the starting size, so the change below is a transition
  copy.style.transform = 'scale(1)'
  setTimeout(() => ghost.classList.add('ripple-out'), 160)
  setTimeout(() => {
    following = false
    ghost.remove()
  }, 600)
  return true
}

export function installRipple() {
  // Capture phase: the sheet's drag handling stops pointerdown before it would bubble up here.
  document.addEventListener('pointerdown', ripple, { capture: true, passive: true })
}
