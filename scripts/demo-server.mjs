// Demo-only static server with live reload. Serves this folder, never caches, and when any
// file changes tells every open demo window to reload. Only the demo uses it: the real app is
// served as plain static files (GitHub Pages) and never gets the reload script.
// Usage: node scripts/demo-server.mjs [port=8090] [--split] [--no-reload]
import {createServer} from 'node:http'
import {readFile, stat} from 'node:fs/promises'
import {watch} from 'node:fs'
import {join, extname, normalize, dirname, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {accept} from './ws-server.mjs'
import {RoomCore} from '../server/room-core.js'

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
const clients = new Set()
const bus = new Set() // {res, room}: demo windows and test pages talking to each other

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (path === '/__livereload') {
    res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive'})
    res.write('retry: 1000\n\n')
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  // A tiny message bus so the demo's table and player windows stay in step with each other
  // Each listener hears only its own room (?room=…; the demo's windows give none and hear each
  // other): with many test pages at once, sending everything to everyone swamped the server.
  if (path === '/__demo/bus') {
    res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive'})
    res.write('retry: 1000\n\n')
    const client = {res, room: new URL(req.url, 'http://x').searchParams.get('room')}
    bus.add(client)
    req.on('close', () => bus.delete(client))
    return
  }
  if (path === '/__demo/msg' && req.method === 'POST') {
    // Only the demo's own pages may post (blocks other web pages from talking to it)
    if (![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(req.headers.origin)) { res.writeHead(403).end(); return }
    let body = ''
    req.on('data', c => { body += c; if (body.length > 200000) req.destroy() })
    req.on('end', () => {
      let room = null
      try { const r = JSON.parse(body).room; if (typeof r === 'string') room = r } catch {}
      const line = `data: ${body.replace(/\n/g, ' ')}\n\n`
      for (const c of bus) if (c.room === room) c.res.write(line)
      res.writeHead(204).end()
    })
    return
  }
  // Tests: the next phone that isn't in the game yet is turned away as the real server does when
  // its network has guessed or created too much: ?ms=N&why=guesses|creates[&room=CODE]
  if (path === '/__demo/limit' && req.method === 'POST') {
    if (![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(req.headers.origin)) { res.writeHead(403).end(); return }
    const q = new URL(req.url, 'http://x').searchParams
    forcedLimit.set(q.get('room') || '*', {retryMs: +q.get('ms') || 0, why: q.get('why') === 'creates' ? 'creates' : 'guesses'})
    res.writeHead(204).end()
    return
  }
  // Tests: a room deleted as the real server does 24 hours after its last activity (?room=CODE)
  if (path === '/__demo/forget' && req.method === 'POST') {
    if (![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(req.headers.origin)) { res.writeHead(403).end(); return }
    const code = new URL(req.url, 'http://x').searchParams.get('room')
    const r = rooms.get(code)
    if (r) { rooms.delete(code); for (const c of [...r.conns]) c.close(1001, 'room deleted') }
    res.writeHead(204).end()
    return
  }
  // Tests: drop every sync connection at once, as a deploy of the real server does (rooms keep
  // what they saved, like a Durable Object's storage)
  if (path === '/__demo/drop-all' && req.method === 'POST') {
    if (![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(req.headers.origin)) { res.writeHead(403).end(); return }
    const room = new URL(req.url, 'http://x').searchParams.get('room')
    for (const [code, r] of rooms) if (!room || code === room) for (const c of [...r.conns]) c.close(1012, 'restarting')
    res.writeHead(204).end()
    return
  }
  // The side-by-side demo page lives with the demo scripts, not in the app. With --split it is
  // also the home page; the phones inside it still get the app, since their addresses carry ?demo…
  const splitHome = SPLIT && path === '/' && !new URL(req.url, 'http://x').search
  let file = path === '/split.html' || splitHome ? join(ROOT, 'scripts', 'split.html') : normalize(join(ROOT, path))
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return } // stay inside the app folder
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html') } catch {}
  try {
    let body = await readFile(file)
    const type = TYPES[extname(file)] || 'application/octet-stream'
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
function roomFor(code) {
  let r = rooms.get(code)
  if (r && r.core.expired() && !r.conns.size) { rooms.delete(code); r = null }
  if (r) return r
  const data = new Map(), conns = new Set()
  const store = {get: k => data.get(k), put: (k, v) => data.set(k, structuredClone(v)), delete: k => data.delete(k),
    keys: prefix => [...data.keys()].filter(k => k.startsWith(prefix))}
  // Strangers aren't limited here (every test runs from one address), except when a test asks
  // for it once with /__demo/limit
  const gate = {blocked: async () => { const f = forcedLimit.get(code) ?? forcedLimit.get('*'); forcedLimit.delete(code); forcedLimit.delete('*'); return f ?? null }}
  r = {core: new RoomCore({store, conns: () => [...conns], code, trustUid: true, gate}), conns, queue: Promise.resolve()}
  rooms.set(code, r)
  return r
}
server.on('upgrade', (req, socket) => {
  const m = new URL(req.url, 'http://x').pathname.match(/^\/room\/([A-Z0-9]{4,8})$/)
  if (!m || ![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(req.headers.origin)) { socket.destroy(); return }
  const ws = accept(req, socket)
  if (!ws) { socket.destroy(); return }
  const room = roomFor(m[1])
  const conn = {send: t => ws.send(t), close: (c, why) => ws.close(c, why), meta: {}}
  room.conns.add(conn)
  // One message at a time per room, in arrival order (a hello waits on hashing)
  const run = fn => { room.queue = room.queue.then(fn).catch(err => console.warn('room error', err)) }
  ws.onmessage = text => { if (text === 'ping') { ws.send('pong'); return } run(() => room.core.message(conn, text)) }
  ws.onclose = () => run(() => { room.conns.delete(conn); room.core.closed(conn) })
})

// Reload all demo windows shortly after any change (debounced, ignoring screenshots and deps)
let timer = null
if (LIVE_RELOAD) watch(ROOT, {recursive: true}, (_, name) => {
  if (!name || /^(screenshots|node_modules|test-results|playwright-report|tests|\.git)\//.test(name) || name.startsWith('.')) return
  clearTimeout(timer)
  timer = setTimeout(() => { for (const c of clients) c.write(`data: ${name}\n\n`) }, 150)
})
