// Runs the API server (with --watch) and the Vite+ dev server together. Ctrl-C stops both.
// Vite serves the app on http://localhost:5173 and proxies /api to the API on API_PORT (default 8787).
import { spawn } from 'node:child_process'

const API_PORT = process.env.API_PORT ?? '8787'
const procs = [
  spawn(process.execPath, ['--env-file-if-exists=.env', '--watch', 'server/index.ts'], {
    stdio: 'inherit',
    env: { ...process.env, PORT: API_PORT },
  }),
  spawn('npx', ['vp', 'dev'], { stdio: 'inherit', env: { ...process.env, API_PORT } }),
]
const stop = () => procs.forEach((p) => p.kill('SIGTERM'))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const p of procs)
  p.on('exit', (code) => {
    stop()
    process.exitCode = code ?? 0
  })
