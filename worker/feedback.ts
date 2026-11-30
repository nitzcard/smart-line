// Beta feedback: the in-app form posts here and the Worker opens an issue in the project's GitHub repo.
// Needs GITHUB_TOKEN (a fine-grained token with "Issues: read and write" on that one repo, a Worker secret)
// and FEEDBACK_REPO ("owner/name"). In local dev (`npm run dev`) vite.config.ts fills both in from the
// GitHub CLI login and this checkout's origin remote.
import { HttpError } from '../src/engine/geo.ts'
import { UA } from '../src/engine/stride.ts'

const MAX_MESSAGE = 2000
const MAX_SHORT = 300
/** Total across all visitors: enough for a beta, and a spammer can't flood the repo. */
const MAX_PER_HOUR = 30
const sent: number[] = []

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** A code fence longer than any backtick run inside `s`, so user text can't break out of it. */
const fence = (s: string) => '`'.repeat(Math.max(2, ...(s.match(/`+/g) ?? []).map((r) => r.length)) + 1)
const block = (s: string) => `${fence(s)}\n${s}\n${fence(s)}`

/**
 * Validates a form body and turns it into an issue. Everything the visitor typed goes inside code fences,
 * so it can't ping anyone with an `@name` or render links and images.
 */
export function feedbackIssue(body: Record<string, unknown>) {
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
    body: `${block(message)}\n\n${details ? block(details) : ''}`.trim(),
    labels: ['feedback'],
  }
}

export interface FeedbackEnv {
  GITHUB_TOKEN?: string
  FEEDBACK_REPO?: string
}

export async function sendFeedback(body: Record<string, unknown>, env: FeedbackEnv): Promise<{ ok: true }> {
  const token = env.GITHUB_TOKEN
  const repo = env.FEEDBACK_REPO
  // Names the missing setting (never its value) so a half-finished setup is easy to spot.
  if (!token) throw new HttpError(503, 'feedback is not set up: GITHUB_TOKEN is missing', 'feedback-off')
  if (!repo) throw new HttpError(503, 'feedback is not set up: FEEDBACK_REPO is missing', 'feedback-off')
  const issue = feedbackIssue(body)
  const now = Date.now()
  while (sent.length && sent[0]! < now - 3600_000) sent.shift()
  if (sent.length >= MAX_PER_HOUR) throw new HttpError(429, 'too much feedback just now, try again later', 'rate-limit')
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
