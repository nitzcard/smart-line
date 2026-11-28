// Focus handoff for screen titles. After navigation the new title takes focus; if it isn't mounted yet
// (lazy screen) the first title that mounts takes it; and a focused title that is replaced (loading →
// results) hands focus to its successor instead of dropping it on <body>.
let titleWantsFocus = false
export function focusScreenTitle() {
  const el = document.getElementById('sheet-title')
  if (el) el.focus({ preventScroll: true })
  else titleWantsFocus = true
}
export function titleRef(el: HTMLHeadingElement | null) {
  if (!el) return
  if (titleWantsFocus) {
    el.focus({ preventScroll: true })
    // Some components first render into a detached tree (react-aria collections): only a real focus counts.
    if (document.activeElement === el) titleWantsFocus = false
  }
  return () => {
    // Focus on this title, or already dropped to <body> by the removal: the next title picks it up.
    const active = document.activeElement
    if (active === el || active === document.body || active === null) titleWantsFocus = true
  }
}
