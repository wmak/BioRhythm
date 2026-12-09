// Phone-sized screenshot of a page with headless Chrome (deviceScaleFactor 2).
// Usage: node scripts/shot.mjs <url> <out.png> [width=390] [height=844] [waitMs=2500]
import {spawn} from 'node:child_process'
import {writeFileSync, mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const [url, out, w = '390', h = '844', wait = '2500'] = process.argv.slice(2)
if (!url || !out) { console.error('usage: node scripts/shot.mjs <url> <out.png> [w] [h] [waitMs]'); process.exit(1) }
const port = 9400 + Math.floor(Math.random() * 400)
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'bio-shot-'))}`, 'about:blank'], {stdio: 'ignore'})
try {
  let ver
  for (let i = 0; i < 50 && !ver; i++) {
    try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() } catch { await new Promise(r => setTimeout(r, 100)) }
  }
  const ws = new WebSocket(ver.webSocketDebuggerUrl)
  let id = 0
  const waiting = {}
  ws.onmessage = e => { const m = JSON.parse(e.data); waiting[m.id]?.(m) }
  await new Promise(r => { ws.onopen = r })
  const send = (method, params = {}, sessionId) => new Promise(r => { const i = ++id; waiting[i] = r; ws.send(JSON.stringify({id: i, method, params, sessionId})) })
  const {result: {targetId}} = await send('Target.createTarget', {url: 'about:blank'})
  const {result: {sessionId}} = await send('Target.attachToTarget', {targetId, flatten: true})
  await send('Emulation.setDeviceMetricsOverride', {width: +w, height: +h, deviceScaleFactor: 2, mobile: true}, sessionId)
  await send('Page.navigate', {url}, sessionId)
  await new Promise(r => setTimeout(r, +wait))
  const shot = await send('Page.captureScreenshot', {format: 'png'}, sessionId)
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
  console.log(out)
} finally {
  chrome.kill()
}
process.exit(0)
