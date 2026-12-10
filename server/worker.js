// BioRhythm's sync server: a Cloudflare Worker with one Durable Object per game code. Phones
// connect to wss://<worker>/room/CODE and the room code (room-core.js, shared with the local
// test server) does the rest. Deploy from this folder: npx wrangler deploy (see wrangler.toml).
//
// Rooms use the WebSocket Hibernation API: between messages the Durable Object sleeps and isn't
// billed, while phones stay connected. Pings are answered without waking it. Everything a room
// needs lives in its SQLite storage, so waking (or a restart) loses nothing. A room is deleted
// 24 hours after its last activity.
//
// Strangers: only creating makes a room and codes are 6 characters. A network (an IPv4
// address, or an IPv6 /64) that asks for 30 games that don't exist in a minute waits a minute,
// and it may start 20 games an hour. Only phones that aren't already in the game are limited.
import {DurableObject} from 'cloudflare:workers'
import {RoomCore, ROOM_TTL_MS} from './room-core.js'

const CODE_RE = /^\/room\/([A-Z0-9]{4,8})$/
const SWEEP_MS = 60 * 1000 // while phones are connected: close connections that stopped pinging
const DEAD_MS = 75 * 1000 // phones ping every 20 s
const HELLO_MS = 10 * 1000 // a connection that hasn't said hello by then is closed

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(CODE_RE)
    if (!m) return new Response('BioRhythm sync server', {status: 404})
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket only', {status: 426})
    // Only the app's own pages (scripts can fake this; the limits in the room are the real protection)
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
    if (!allowed.includes(req.headers.get('Origin'))) return new Response('Forbidden', {status: 403})
    // Limits are checked in the room, after the connection opens: a browser can't read an HTTP
    // refusal of a WebSocket, so the room says 'limited' and how long to wait instead
    const headers = new Headers(req.headers)
    headers.set('X-Client-Net', netOf(req.headers.get('CF-Connecting-IP') || 'unknown'))
    headers.set('X-Room-Code', m[1])
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(new Request(req, {headers}))
  },
}
// The network a phone is on, for limits: its IPv4 address, or the /64 of an IPv6 address (one
// home or phone gets a whole /64, so a single address would be easy to change)
export function netOf(ip) {
  // An IPv4 address, also when written in IPv6 form (::ffff:203.0.113.7): its own network.
  // Read as IPv6 every one of those would share 0:0:0:0::/64, and so one limit.
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1)
  if (!ip.includes(':')) return ip
  const [head, tail = ''] = ip.split('::')
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : []
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64'
}
const limiterFor = (env, net) => env.LIMITER.get(env.LIMITER.idFromName(net || 'unknown'))

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    const sql = ctx.storage.sql
    this.ensure()
    const store = {
      get: k => { const r = sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray()[0]; return r ? JSON.parse(r.v) : undefined },
      put: (k, v) => { sql.exec('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, JSON.stringify(v)) },
      delete: k => { sql.exec('DELETE FROM kv WHERE k = ?', k) },
      keys: p => sql.exec('SELECT k FROM kv WHERE k >= ? AND k < ?', p, p + '\uffff').toArray().map(r => r.k),
    }
    this.conns = new WeakMap() // WebSocket -> connection object (the same one each time)
    const limiter = conn => limiterFor(env, conn.meta?.net)
    this.core = new RoomCore({
      store,
      conns: () => ctx.getWebSockets().map(ws => this.conn(ws)),
      gate: {
        blocked: async conn => { const ms = await limiter(conn).blocked(); return ms > 0 ? {retryMs: ms, why: 'guesses'} : null },
        strike: conn => { limiter(conn).strike().catch(() => {}) },
        create: async conn => { const ms = await limiter(conn).create(); return ms > 0 ? {retryMs: ms} : null },
      },
    })
    this.queue = Promise.resolve()
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  // The room's table. Deleting an expired room (see alarm) removes it too, and this object can be
  // used again before Cloudflare unloads it, so it's checked on every new connection.
  ensure() { this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)') }
  // What the room knows about a connection (its id, network, code and start) is kept on the
  // WebSocket itself, so it survives hibernation
  conn(ws) {
    let c = this.conns.get(ws)
    if (!c) {
      c = {
        send: t => ws.send(t),
        close: (code, why) => { try { ws.close(code, why) } catch {} },
        get meta() { return ws.deserializeAttachment() ?? {} },
        set meta(v) { try { ws.serializeAttachment(v) } catch {} },
      }
      this.conns.set(ws, c)
    }
    return c
  }
  // One message at a time, in order (a hello waits on hashing and the limiter)
  run(fn) { this.queue = this.queue.then(fn).catch(err => console.error('room error', err?.message)); return this.queue }

  async fetch(req) {
    this.ensure()
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({net: req.headers.get('X-Client-Net') || 'unknown', code: req.headers.get('X-Room-Code') || null, at: Date.now()})
    await this.schedule()
    return new Response(null, {status: 101, webSocket: client})
  }
  async webSocketMessage(ws, msg) { await this.run(() => this.core.message(this.conn(ws), msg)) }
  async webSocketClose(ws) { await this.run(() => this.core.closed(this.conn(ws))) }
  async webSocketError(ws) { await this.run(() => this.core.closed(this.conn(ws))) }

  // The next alarm: soon after a connection that hasn't said hello yet opened (to close it if it
  // never does), every minute while phones are in the room (to notice dead ones), else when the
  // room expires. A room nobody ever got into needs no alarm (see alarm).
  async schedule(fromAlarm = false) {
    const now = Date.now()
    let want = Infinity
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() ?? {}
      want = Math.min(want, a.uid ? now + SWEEP_MS : (a.at ?? now) + HELLO_MS)
    }
    if (want === Infinity) {
      const meta = this.ctx.storage.sql.exec("SELECT v FROM kv WHERE k = 'meta'").toArray()[0]
      if (!meta) return
      want = (JSON.parse(meta.v).active ?? now) + ROOM_TTL_MS
    }
    // Never push a nearer alarm back: phones that keep reconnecting mustn't put the sweep off forever
    const cur = fromAlarm ? null : await this.ctx.storage.getAlarm()
    if (cur == null || cur > want) await this.ctx.storage.setAlarm(want)
  }
  async alarm() {
    const now = Date.now()
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() ?? {}
      // Opened but never said hello: a stranger's idle socket, closed so it costs nothing
      // (>=, less a second: the alarm may fire a moment early)
      if (!a.uid) { if (now - (a.at ?? 0) >= HELLO_MS - 1000) { try { ws.close(4408, 'no hello') } catch {} } continue }
      // A phone that went to sleep without closing its connection: close it, so the others see it go
      const seen = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, a.at ?? 0)
      if (now - seen > DEAD_MS) { try { ws.close(4408, 'silent') } catch {} await this.run(() => this.core.closed(this.conn(ws))) }
    }
    this.ensure()
    await this.run(() => this.core.sweep())
    const open = this.ctx.getWebSockets().filter(ws => (ws.deserializeAttachment() ?? {}).uid || now - ((ws.deserializeAttachment() ?? {}).at ?? 0) < HELLO_MS - 1000)
    if (!open.length && this.core.expired()) { this.core.discard(); await this.ctx.storage.deleteAll(); return }
    await this.schedule(true)
  }
}

// Limits per network, saved in the limiter's own storage (it's unloaded when idle, and in-memory
// counts would start again each time)
const GUESSES = 30, GUESS_WINDOW_MS = 60 * 1000, BLOCK_MS = 60 * 1000
const CREATES = 20, CREATE_WINDOW_MS = 60 * 60 * 1000
export class Limiter extends DurableObject {
  async load() { return (await this.ctx.storage.get('s')) ?? {fails: [], creates: [], blockedUntil: 0} }
  // How long this network must wait before joining a game it isn't in (0: it needn't)
  async blocked() { const s = await this.load(); return Math.max(0, s.blockedUntil - Date.now()) }
  // A wrong guess. Too many in a minute: blocked for a while.
  async strike() {
    const now = Date.now(), s = await this.load()
    s.fails = s.fails.filter(t => now - t < GUESS_WINDOW_MS)
    s.fails.push(now)
    if (s.fails.length >= GUESSES) { s.blockedUntil = now + BLOCK_MS; s.fails = [] }
    await this.ctx.storage.put('s', s)
  }
  // A new game: 0 if this network may start one (and counts it), else how long until it may
  async create() {
    const now = Date.now(), s = await this.load()
    s.creates = s.creates.filter(t => now - t < CREATE_WINDOW_MS)
    if (s.creates.length >= CREATES) return s.creates[0] + CREATE_WINDOW_MS - now
    s.creates.push(now)
    await this.ctx.storage.put('s', s)
    return 0
  }
}
