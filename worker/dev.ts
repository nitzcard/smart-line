// Runs the Cloudflare Worker's handler (index.ts) inside `vp dev` and `vp preview`, so local development is one
// process. Feedback falls back to the developer's own `gh auth login` and this checkout's origin remote.
import { execFileSync } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite-plus'
import { type Env, handleEdge } from './index.ts'

const quiet = (cmd: string, args: string[]) => {
  try {
    return execFileSync(cmd, args, { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return undefined
  }
}

let env: Env | undefined
const devEnv = (): Env =>
  (env ??= {
    GITHUB_TOKEN: process.env.GITHUB_TOKEN ?? quiet('gh', ['auth', 'token']),
    RAIL_API_KEY: process.env.RAIL_API_KEY,
    SIRI_URL: process.env.SIRI_URL,
    SIRI_SECRET: process.env.SIRI_SECRET,
    FEEDBACK_REPO:
      process.env.FEEDBACK_REPO ??
      quiet('git', ['remote', 'get-url', 'origin'])?.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/)?.[1],
  })

async function middleware(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (!req.url?.startsWith('/api/')) return next()
  const chunks: Buffer[] = []
  if (req.method === 'POST') for await (const c of req) chunks.push(c as Buffer)
  const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, {
    method: req.method,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  })
  const response = await handleEdge(request, devEnv())
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
}

export const edgeDev = (): Plugin => ({
  name: 'smart-line-edge',
  configureServer: (server) => void server.middlewares.use((req, res, next) => void middleware(req, res, next)),
  configurePreviewServer: (server) => void server.middlewares.use((req, res, next) => void middleware(req, res, next)),
})
