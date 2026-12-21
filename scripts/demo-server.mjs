// Demo-only static server with live reload. Serves this folder, never caches, and when any
// file changes tells every open demo window to reload. Only the demo uses it: the real app is
// served as plain static files (GitHub Pages) and never gets the reload script.
// Usage: node scripts/demo-server.mjs [port=8090] [--split] [--no-reload]
// To try the local build on a real phone, reach this server through another address that forwards
// to it (a tunnel or a reverse proxy to 127.0.0.1:PORT), and start this with DEMO_ORIGINS set to
// that address (comma-separated for more) so its pages may connect. It still listens only on
// 127.0.0.1. Pages it serves are marked as the dev server's (DEV_MARK), so the app runs as it does
// locally there: the demo, ?debug, and this server's sync.
import {createServer} from 'node:http'
import {readFile, stat} from 'node:fs/promises'
import {watch} from 'node:fs'
import {join, extname, normalize, dirname, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {accept} from './ws-server.mjs'
import {RoomCore} from '../server/room-core.js'
import {DEMO_RE, demoRoom} from './demo-bots.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = +(process.argv[2] || 8090)
// --no-reload: the test server. Editing a file mid-run must not reload the pages under test.
const LIVE_RELOAD = !process.argv.includes('--no-reload')
// --split: the bare home address opens the side-by-side demo (split.html) instead of the app
const SPLIT = process.argv.includes('--split')
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json'}
const RELOAD = `<script>(() => { const es = new EventSource('/__livereload'); es.onmessage = () => location.reload() })()</script>`
// Every page from here says so (app/env.js): the real site, plain static files, never does
const DEV_MARK = '<meta name="biorhythm-dev-server" content="1">'
const clients = new Set()
// Pages from these addresses may connect (a check other websites' pages can't pass): this
// machine, and any https addresses named in DEMO_ORIGINS (https only: a phone treats a plain http
// address that isn't localhost as not secure, and the app's hashing and wake lock need a secure one)
const HERE_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`])
const ORIGINS = new Set([...HERE_ORIGINS,
  ...(process.env.DEMO_ORIGINS ?? '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(s => /^https:\/\/[\w.-]+(:\d+)?$/.test(s))])
const okOrigin = o => ORIGINS.has(o)
// The test endpoints (/__demo/â€¦: restart or forget rooms, force limits) from this machine only
const testOrigin = o => HERE_ORIGINS.has(o)

const server = createServer(async (req, res) => {
  // A malformed address (a lone %, a target the URL parser rejects) is refused, not thrown
  let path
  try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { res.writeHead(400).end(); return }
  if (path === '/__livereload') {
    res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive'})
    res.write('retry: 1000\n\n')
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  // Tests: the next phone that isn't in the game yet is turned away as the real server does when
  // its network has guessed or created too much: ?ms=N&why=guesses|creates[&room=CODE]
  if (path === '/__demo/limit' && req.method === 'POST') {
    if (!testOrigin(req.headers.origin)) { res.writeHead(403).end(); return }
    const q = new URL(req.url, 'http://x').searchParams
    forcedLimit.set(q.get('room') || '*', {retryMs: +q.get('ms') || 0, why: q.get('why') === 'creates' ? 'creates' : 'guesses'})
    res.writeHead(204).end()
    return
  }
  // Tests: the pushes a room has sent (it records them instead of reaching a push service), as
  // JSON [endpoint, â€¦] (?room=CODE)
  if (path === '/__demo/pushes' && req.method === 'POST') {
    if (!testOrigin(req.headers.origin)) { res.writeHead(403).end(); return }
    const code = new URL(req.url, 'http://x').searchParams.get('room')
    res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(pushes.get(code) ?? []))
    return
  }
  // Tests: a room deleted as the real server does 24 hours after its last activity (?room=CODE)
  if (path === '/__demo/forget' && req.method === 'POST') {
    if (!testOrigin(req.headers.origin)) { res.writeHead(403).end(); return }
    const code = new URL(req.url, 'http://x').searchParams.get('room')
    const r = rooms.get(code)
    if (r) { rooms.delete(code); for (const c of [...r.conns]) c.close(1001, 'room deleted') }
    res.writeHead(204).end()
    return
  }
  // Tests: drop every sync connection at once, as a deploy of the real server does (rooms keep
  // what they saved, like a Durable Object's storage)
  if (path === '/__demo/drop-all' && req.method === 'POST') {
    if (!testOrigin(req.headers.origin)) { res.writeHead(403).end(); return }
    const room = new URL(req.url, 'http://x').searchParams.get('room')
    for (const [code, r] of rooms) if (!room || code === room) for (const c of [...r.conns]) c.close(1012, 'restarting')
    res.writeHead(204).end()
    return
  }
  // Tests: the real server restarting before it saved (a deploy mid-game): what wasn't saved yet
  // is lost and every connection drops (?room=CODE)
  if (path === '/__demo/restart' && req.method === 'POST') {
    if (!testOrigin(req.headers.origin)) { res.writeHead(403).end(); return }
    const room = new URL(req.url, 'http://x').searchParams.get('room')
    for (const [code, r] of rooms) if (!room || code === room) { r.core.discard(); for (const c of [...r.conns]) c.close(1012, 'restarting') }
    res.writeHead(204).end()
    return
  }
  // The side-by-side demo page lives with the demo scripts, not in the app. With --split it is
  // also the home page; the phones inside it still get the app, since their addresses carry ?demoâ€¦
  const splitHome = SPLIT && path === '/' && !new URL(req.url, 'http://x').search
  let file = path === '/split.html' || splitHome ? join(ROOT, 'scripts', 'split.html') : normalize(join(ROOT, path))
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return } // stay inside the app folder
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html') } catch {}
  try {
    let body = await readFile(file)
    const type = TYPES[extname(file)] || 'application/octet-stream'
    if (extname(file) === '.html') body = Buffer.from(body.toString().replace('</head>', DEV_MARK + '</head>'))
    if (LIVE_RELOAD && extname(file) === '.html') body = Buffer.from(body.toString().replace('</body>', RELOAD + '</body>'))
    res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-store'})
    res.end(body)
  } catch {
    res.writeHead(404).end('not found')
  }
})
server.listen(PORT, '127.0.0.1', () => console.log(`demo server on http://127.0.0.1:${PORT}/ (live reload ${LIVE_RELOAD ? 'on' : 'off'})`))

// The sync server, run locally: the same room code as the Cloudflare Worker (server/room-core.js),
// at ws://127.0.0.1:PORT/room/CODE, with rooms kept in memory. Tests and local runs use it.
const rooms = new Map() // code -> {core, conns, queue}
const forcedLimit = new Map() // room code (or '*') -> {retryMs, why}, from /__demo/limit
const pushes = new Map() // room code -> [endpoint, â€¦]: pushes the room would have sent (see /__demo/pushes)
function roomFor(code) {
  let r = rooms.get(code)
  if (r && r.core.expired() && !r.conns.size) { rooms.delete(code); r = null }
  if (r) return r
  const data = new Map(), conns = new Set()
  const store = {get: k => data.get(k), put: (k, v) => data.set(k, structuredClone(v)), delete: k => data.delete(k),
    keys: prefix => [...data.keys()].filter(k => k.startsWith(prefix))}
  // Strangers aren't limited here (every test runs from one address), except when a test asks
  // for it once with /__demo/limit
  const blocked = async () => { const f = forcedLimit.get(code) ?? forcedLimit.get('*'); forcedLimit.delete(code); forcedLimit.delete('*'); return f ?? null }
  const gate = {blocked, strike: blocked} // (a wrong guess is checked the same way)
  // The test server (--no-reload): quick taps join one Log line within half a second, matching
  // the test pages' faster timers (tests/helpers.mjs LOG_GROUP_MS)
  const push = async endpoint => { pushes.set(code, [...(pushes.get(code) ?? []), endpoint]) }
  r = {core: new RoomCore({store, conns: () => [...conns], code, trustUid: true, gate, push, groupMs: LIVE_RELOAD ? null : 500}), conns, queue: Promise.resolve()}
  rooms.set(code, r)
  return r
}
server.on('upgrade', (req, socket) => {
  let m = null
  try { m = new URL(req.url, 'http://x').pathname.match(/^\/room\/([A-Z0-9]{4,8})$/) } catch {}
  if (!m || !okOrigin(req.headers.origin)) { socket.destroy(); return }
  const ws = accept(req, socket)
  if (!ws) { socket.destroy(); return }
  const room = roomFor(m[1])
  const conn = {send: t => ws.send(t), close: (c, why) => ws.close(c, why), meta: {at: Date.now()}}
  room.conns.add(conn)
  // One message at a time per room, in arrival order (a hello waits on hashing)
  const run = fn => { room.queue = room.queue.then(fn).catch(err => console.warn('room error', err)) }
  ws.onmessage = text => {
    if (text === 'ping') { ws.send('pong'); return }
    // The local demo's game is made, with its simulated players, when its first window says hello
    if (DEMO_RE.test(m[1]) && !room.demo) run(() => {
      if (room.demo) return
      let setup = null
      try { const msg = JSON.parse(text); if (msg.type === 'hello') setup = msg.demo } catch {}
      demoRoom(room.core, m[1], setup); room.demo = true
    })
    run(() => room.core.message(conn, text))
  }
  ws.onclose = () => run(() => { room.conns.delete(conn); room.core.closed(conn) })
})

// Reload all demo windows shortly after any change (debounced, ignoring screenshots and deps)
let timer = null
if (LIVE_RELOAD) watch(ROOT, {recursive: true}, (_, name) => {
  if (!name || /^(screenshots|node_modules|test-results|playwright-report|tests|\.git)\//.test(name) || name.startsWith('.')) return
  clearTimeout(timer)
  timer = setTimeout(() => { for (const c of clients) c.write(`data: ${name}\n\n`) }, 150)
})
