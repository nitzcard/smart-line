// Beta feedback: the in-app form posts here and the Worker opens an issue in the project's GitHub repo.
// Needs GITHUB_TOKEN (a fine-grained token with "Issues: read and write" on that one repo, a Worker secret)
// and FEEDBACK_REPO ("owner/name"). In local dev (`npm run dev`) worker/dev.ts fills both in from the
// GitHub CLI login and this checkout's origin remote.
// A screenshot is kept in FEEDBACK_IMAGES (the FeedbackImages Durable Object, worker/feedbackImages.ts) and linked
// from the issue. Without it the issue says the screenshot was not stored, so a missing store is visible.
import { HttpError } from './httpError.ts'
import { UA } from '../shared/ua.ts'
import { MAX_SCREENSHOT } from '../shared/engine.ts'

const MAX_MESSAGE = 2000
const MAX_SHORT = 300
const IMAGE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/
const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' } as const
/** Total across all visitors: enough for a beta, and a spammer can't flood the repo. */
const MAX_PER_HOUR = 30
const sent: number[] = []

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** A code fence longer than any backtick run inside `s`, so user text can't break out of it. */
const fence = (s: string) => '`'.repeat(Math.max(2, ...(s.match(/`+/g) ?? []).map((r) => r.length)) + 1)
const block = (s: string) => `${fence(s)}\n${s}\n${fence(s)}`

/** The screenshot in the form, decoded: its bytes and the file extension. Null when none was sent. */
export function parseScreenshot(value: unknown): { bytes: Uint8Array; type: string; ext: string } | null {
  if (value === undefined || value === null || value === '') return null
  const m = typeof value === 'string' && value.length <= MAX_SCREENSHOT ? IMAGE.exec(value) : null
  if (!m) throw new HttpError(400, 'bad "screenshot": a JPEG, PNG or WebP image under the size limit')
  const type = `image/${m[1]}`
  return { bytes: Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0)), type, ext: EXT[m[1] as keyof typeof EXT] }
}

/**
 * Validates a form body and turns it into an issue. Everything the visitor typed goes inside code fences,
 * so it can't ping anyone with an `@name` or render links and images. `image` is the Markdown line for the
 * screenshot, written by the Worker itself (not visitor text), so it is not fenced.
 */
export function feedbackIssue(body: Record<string, unknown>, image?: string) {
  const message = text(body.message, MAX_MESSAGE)
  if (!message) throw new HttpError(400, 'bad or missing "message"')
  const details = [
    ['Page', text(body.page, MAX_SHORT)],
    ['Language', text(body.lang, 8)],
    ['Browser', text(body.browser, MAX_SHORT)],
    ['Contact', text(body.contact, MAX_SHORT)],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v!.replace(/\s+/g, ' ')}`)
    .join('\n')
  const firstLine = message.split('\n')[0]!.replace(/@/g, '').trim()
  return {
    title: `Feedback: ${firstLine.length > 70 ? `${firstLine.slice(0, 69)}…` : firstLine}`,
    body: [block(message), details ? block(details) : '', image ?? ''].filter(Boolean).join('\n\n'),
    labels: ['feedback'],
  }
}

/** Where screenshots are kept: R2's bucket interface (the subset used here), served by worker/feedbackImages.ts. */
export interface ImageBucket {
  put(key: string, value: Uint8Array, options: { httpMetadata: { contentType: string } }): Promise<unknown>
  get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>
}

export interface FeedbackEnv {
  GITHUB_TOKEN?: string
  FEEDBACK_REPO?: string
  FEEDBACK_IMAGES?: ImageBucket
}

/** Where a stored screenshot is served from: the Worker's own address, so the issue link works from GitHub. */
const imageUrl = (origin: string, key: string) => `${origin}/api/feedback-image/${key}`

export async function sendFeedback(
  body: Record<string, unknown>,
  env: FeedbackEnv,
  origin = '',
): Promise<{ ok: true }> {
  const token = env.GITHUB_TOKEN
  const repo = env.FEEDBACK_REPO
  // Names the missing setting (never its value) so a half-finished setup is easy to spot.
  if (!token) throw new HttpError(503, 'feedback is not set up: GITHUB_TOKEN is missing', 'feedback-off')
  if (!repo) throw new HttpError(503, 'feedback is not set up: FEEDBACK_REPO is missing', 'feedback-off')
  const shot = parseScreenshot(body.screenshot)
  const now = Date.now()
  while (sent.length && sent[0]! < now - 3600_000) sent.shift()
  if (sent.length >= MAX_PER_HOUR) throw new HttpError(429, 'too much feedback just now, try again later', 'rate-limit')
  let image: string | undefined
  if (shot && env.FEEDBACK_IMAGES) {
    const key = `${now.toString(36)}-${crypto.randomUUID()}.${shot.ext}`
    await env.FEEDBACK_IMAGES.put(key, shot.bytes, { httpMetadata: { contentType: shot.type } })
    image = `Screenshot: ![screenshot](${imageUrl(origin, key)})`
  } else if (shot) {
    image = 'Screenshot: sent, but not stored (no FEEDBACK_IMAGES store here)'
  }
  const issue = feedbackIssue(body, image)
  const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': UA,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(issue),
    signal: AbortSignal.timeout(10_000),
  })
  // The status only: never echo GitHub's reply or the token to the visitor.
  if (!res.ok) {
    console.error(`[feedback] GitHub answered ${res.status} for ${repo}`)
    throw new HttpError(502, `GitHub answered ${res.status}`)
  }
  sent.push(now)
  return { ok: true }
}
