import { MAX_SCREENSHOT } from '../../shared/engine'

const MAX_SIDE = 1200 // px: enough to read a screen, small enough to send from a phone
const QUALITY = [0.8, 0.6, 0.4] // JPEG quality, lowered until the picture fits the form's limit

/**
 * A picked image as a JPEG data: URL, shrunk to fit the feedback form. Throws when the browser can't read the file
 * (or it still won't fit at the lowest quality).
 */
export async function shrinkImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  try {
    const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * k))
    canvas.height = Math.max(1, Math.round(bitmap.height * k))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2D canvas')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    let url = ''
    for (const q of QUALITY) {
      url = canvas.toDataURL('image/jpeg', q)
      if (url.length <= MAX_SCREENSHOT) return url
    }
    throw new Error('screenshot too large')
  } finally {
    bitmap.close()
  }
}
