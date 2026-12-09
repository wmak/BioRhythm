// Demo-only static server with live reload. Serves this folder, never caches, and when any
// file changes tells every open demo window to reload. Only the demo uses it: the real app is
// served as plain static files (GitHub Pages) and never gets the reload script.
// Usage: node scripts/demo-server.mjs [port=8090]
import {createServer} from 'node:http'
import {readFile, stat} from 'node:fs/promises'
import {watch} from 'node:fs'
import {join, extname, normalize, dirname, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = +(process.argv[2] || 8090)
// --no-reload: the test server. Editing a file mid-run must not reload the pages under test.
const LIVE_RELOAD = !process.argv.includes('--no-reload')
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json'}
const RELOAD = `<script>(() => { const es = new EventSource('/__livereload'); es.onmessage = () => location.reload() })()</script>`
const clients = new Set()
const bus = new Set() // {res, room}: demo windows and test pages talking to each other

createServer(async (req, res) => {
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
  // The side-by-side demo page lives with the demo scripts, not in the app
  let file = path === '/split.html' ? join(ROOT, 'scripts', 'split.html') : normalize(join(ROOT, path))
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
}).listen(PORT, '127.0.0.1', () => console.log(`demo server on http://127.0.0.1:${PORT}/ (live reload ${LIVE_RELOAD ? 'on' : 'off'})`))

// Reload all demo windows shortly after any change (debounced, ignoring screenshots and deps)
let timer = null
if (LIVE_RELOAD) watch(ROOT, {recursive: true}, (_, name) => {
  if (!name || /^(screenshots|node_modules|test-results|playwright-report|tests|\.git)\//.test(name) || name.startsWith('.')) return
  clearTimeout(timer)
  timer = setTimeout(() => { for (const c of clients) c.write(`data: ${name}\n\n`) }, 150)
})
