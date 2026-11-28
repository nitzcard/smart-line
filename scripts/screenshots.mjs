// One command for the presentation screenshots: builds the app, starts it on a free port, takes the desktop and
// phone sets on real data (e2e/screenshots.spec.ts), then stops it.  →  docs/screenshots/{desktop,mobile}/
//   node scripts/screenshots.mjs [desktop|mobile]     (no argument: both)
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'

const only = process.argv[2]
if (only && only !== 'desktop' && only !== 'mobile') {
  console.error('Usage: node scripts/screenshots.mjs [desktop|mobile]')
  process.exit(1)
}

const run = (cmd, args, env = {}) => spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } })

const port = await new Promise((resolve) => {
  const s = createServer().listen(0, () => {
    const { port } = s.address()
    s.close(() => resolve(port))
  })
})

if (run('npm', ['run', 'build']).status !== 0) process.exit(1)

const server = spawn('node', ['--env-file-if-exists=.env', 'server/index.ts'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: String(port) },
})
const url = `http://localhost:${port}`
let up = false
for (let i = 0; i < 60 && !up; i++) {
  up = await fetch(url).then(
    (r) => r.ok,
    () => false,
  )
  if (!up) await new Promise((r) => setTimeout(r, 500))
}
let status = 1
if (up)
  status =
    run('npx', ['playwright', 'test', 'e2e/screenshots.spec.ts', ...(only ? ['--grep', `: ${only}$`] : [])], {
      SCREENSHOTS_URL: url,
    }).status ?? 1
else console.error(`The app did not start on ${url}`)
server.kill()
process.exit(status)
