import { MAX_SCREENSHOT } from '../../shared/engine'
import { mapApi } from '../map/mapApi'

const MAX_SIDE = 1200 // px: enough to read a screen, small enough to send from a phone
const QUALITY = [0.8, 0.6, 0.4] // JPEG quality, lowered until the picture fits the form's limit

/** The canvas as a JPEG data: URL that fits the feedback form. Throws when it won't fit at the lowest quality. */
function fitJpeg(canvas: HTMLCanvasElement): string {
  for (const q of QUALITY) {
    const url = canvas.toDataURL('image/jpeg', q)
    if (url.length <= MAX_SCREENSHOT) return url
  }
  throw new Error('screenshot too large')
}

/**
 * A picture of the app as it is on screen, for the feedback form, leaving out `skip` (the form itself). Drawn from
 * the page (modern-screenshot, loaded only now). The map is WebGL and keeps no copy of its last frame, so it is drawn
 * once more right now and that frame is handed to the capture in place of the live canvas.
 */
export async function captureScreen(skip: Element | null): Promise<string> {
  const { domToCanvas } = await import('modern-screenshot')
  const map = mapApi.get()
  const glCanvas = map?.getCanvas()
  let frame: string | null = null
  if (map && glCanvas) {
    map.redraw()
    frame = glCanvas.toDataURL()
  }
  // The capture reads each canvas with toDataURL(): the map's answers with that frame for as long as it runs.
  if (glCanvas && frame) glCanvas.toDataURL = () => frame!
  try {
    const w = window.innerWidth
    const h = window.innerHeight
    const canvas = await domToCanvas(document.body, {
      width: w,
      height: h,
      scale: Math.min(window.devicePixelRatio || 1, MAX_SIDE / Math.max(w, h)),
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      filter: (node) => node !== skip,
      timeout: 5000,
    })
    return fitJpeg(canvas)
  } finally {
    if (glCanvas) delete (glCanvas as Partial<HTMLCanvasElement>).toDataURL
  }
}
