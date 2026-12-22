import status from './Status.module.css'

/**
 * Every live-loading flicker (status.liveFlicker) fades in step, whenever its row or bar came up: each counts its
 * cycle from the page's own start rather than from its own.
 */
export function flickerInStep() {
  document.addEventListener('animationstart', (e) => {
    if (e.animationName !== status.liveFlicker || !(e.target instanceof Element)) return
    for (const a of e.target.getAnimations())
      if (a instanceof CSSAnimation && a.animationName === e.animationName) a.startTime = 0
  })
}
