// Drive a Chromium browser that is already running with --remote-debugging-port=9333.
// Start one: open -na Helium --args --remote-debugging-port=9333 --user-data-dir=/tmp/helium-debug --no-first-run http://localhost:5173/
// usage: SHOTS_DIR=/some/dir node scripts/browser.mjs steps.json   (steps: [{cdp,params},{nav},{eval},{wait:ms},{shot:name}])
import fs from 'node:fs'
const SCR = process.env.SHOTS_DIR ?? '/tmp/smart-line-shots'
const steps = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let targets
for (let i = 0; i < 40; i++) {
  try {
    targets = await (await fetch('http://127.0.0.1:9333/json')).json()
    break
  } catch {
    await sleep(250)
  }
}
// Always work in our own new tab, never in a tab the user is using.
const page = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json()
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id) {
    pending.get(d.id)?.(d)
    pending.delete(d.id)
  } else if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type))
    console.log('CONSOLE', d.params.type, d.params.args.map((a) => a.value ?? a.description).join(' '))
  else if (d.method === 'Runtime.exceptionThrown')
    console.log('EXCEPTION', d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text)
}
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id
    pending.set(i, r)
    ws.send(JSON.stringify({ id: i, method, params }))
  })
await send('Runtime.enable')
await send('Page.enable')
const [vw, vh] = (process.env.VIEWPORT ?? '390x844').split('x').map(Number)
await send('Emulation.setDeviceMetricsOverride', {
  width: vw,
  height: vh,
  deviceScaleFactor: vw > 800 ? 1 : 2,
  mobile: vw <= 800,
})
await send('Emulation.setGeolocationOverride', { latitude: 32.0753, longitude: 34.7748, accuracy: 20 })
await send('Browser.grantPermissions', {
  permissions: ['geolocation'],
  origin: process.env.ORIGIN ?? 'http://localhost:5173',
}).catch(() => {})
for (const s of steps) {
  if (s.cdp) {
    const r = await send(s.cdp, s.params ?? {})
    console.log('CDP', s.cdp, JSON.stringify(r.error ?? r.result ?? {}).slice(0, 300))
  }
  if (s.nav) await send('Page.navigate', { url: s.nav })
  if (s.eval) {
    const r = await send('Runtime.evaluate', { expression: s.eval, awaitPromise: true, returnByValue: true })
    if (r.result?.result?.value !== undefined) console.log('EVAL', JSON.stringify(r.result.result.value).slice(0, 1500))
    if (r.result?.exceptionDetails) console.log('EVAL-ERR', r.result.exceptionDetails.exception?.description)
  }
  if (s.wait) await sleep(s.wait)
  if (s.shot) {
    const r = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(`${SCR}/${s.shot}.png`, Buffer.from(r.result.data, 'base64'))
    console.log('SHOT', s.shot)
  }
}
await fetch(`http://127.0.0.1:9333/json/close/${page.id}`).catch(() => {})
ws.close()
process.exit(0)
