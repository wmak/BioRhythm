// BioRhythm's sync server: a Cloudflare Worker with one Durable Object per game code. Phones
// connect to wss://<worker>/room/CODE and the room code (room-core.js, shared with the local
// test server) does the rest. Deploy from this folder: npx wrangler deploy (see wrangler.toml).
//
// Rooms use the WebSocket Hibernation API: between messages the Durable Object sleeps and isn't
// billed, while phones stay connected. Pings are answered without waking it. Everything a room
// needs lives in its SQLite storage, so waking (or a restart) loses nothing. A room is deleted
// 24 hours after its last activity.
//
// Strangers: only creating makes a room, codes are 6 characters, and each IP may ask for at most
// 10 games that don't exist a minute (then it waits 10 minutes) and create 20 games an hour.
import {DurableObject} from 'cloudflare:workers'
import {RoomCore, ROOM_TTL_MS} from './room-core.js'

const CODE_RE = /^\/room\/([A-Z0-9]{4,8})$/
const SWEEP_MS = 60 * 1000 // while phones are connected: close connections that stopped pinging
const DEAD_MS = 75 * 1000 // phones ping every 20 s

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(CODE_RE)
    if (!m) return new Response('BioRhythm sync server', {status: 404})
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket only', {status: 426})
    // Only the app's own pages (scripts can fake this; the IP limits are the real protection)
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
    if (!allowed.includes(req.headers.get('Origin'))) return new Response('Forbidden', {status: 403})
    const ip = req.headers.get('CF-Connecting-IP') || 'unknown'
    if (!(await limiterFor(env, ip).allowed())) return new Response('Too many attempts', {status: 429})
    const headers = new Headers(req.headers)
    headers.set('X-Client-IP', ip)
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(new Request(req, {headers}))
  },
}
const limiterFor = (env, ip) => env.LIMITER.get(env.LIMITER.idFromName(ip))

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    const sql = ctx.storage.sql
    this.ensure()
    const store = {
      get: k => { const r = sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray()[0]; return r ? JSON.parse(r.v) : undefined },
      put: (k, v) => { sql.exec('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, JSON.stringify(v)) },
      delete: k => { sql.exec('DELETE FROM kv WHERE k = ?', k) },
      keys: p => sql.exec('SELECT k FROM kv WHERE k >= ? AND k < ?', p, p + '￿').toArray().map(r => r.k),
    }
    this.conns = new WeakMap() // WebSocket -> connection object (the same one each time)
    this.core = new RoomCore({
      store,
      conns: () => ctx.getWebSockets().map(ws => this.conn(ws)),
      mayCreate: conn => limiterFor(env, conn.meta?.ip ?? 'unknown').mayCreate(),
      refused: conn => { limiterFor(env, conn.meta?.ip ?? 'unknown').failed().catch(() => {}) },
    })
    this.queue = Promise.resolve()
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  // The room's table. Deleting an expired room (see alarm) removes it too, and this object can be
  // used again before Cloudflare unloads it, so it's checked on every new connection.
  ensure() { this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)') }
  // What the room knows about a connection (its id, IP and start) is kept on the WebSocket itself,
  // so it survives hibernation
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
    server.serializeAttachment({ip: req.headers.get('X-Client-IP') || 'unknown', at: Date.now()})
    await this.schedule()
    return new Response(null, {status: 101, webSocket: client})
  }
  async webSocketMessage(ws, msg) { await this.run(() => this.core.message(this.conn(ws), msg)) }
  async webSocketClose(ws) { await this.run(() => this.core.closed(this.conn(ws))) }
  async webSocketError(ws) { await this.run(() => this.core.closed(this.conn(ws))) }

  // The next alarm: soon while phones are connected (to notice dead ones), else when the room expires
  async schedule(fromAlarm = false) {
    const meta = this.ctx.storage.sql.exec("SELECT v FROM kv WHERE k = 'meta'").toArray()[0]
    const active = meta ? JSON.parse(meta.v).active ?? Date.now() : Date.now()
    const want = this.ctx.getWebSockets().length ? Date.now() + SWEEP_MS : active + ROOM_TTL_MS
    // Never push a nearer alarm back: phones that keep reconnecting mustn't put the sweep off forever
    const cur = fromAlarm ? null : await this.ctx.storage.getAlarm()
    if (cur == null || cur > want) await this.ctx.storage.setAlarm(want)
  }
  async alarm() {
    // A phone that went to sleep without closing its connection: close it, so the others see it go
    for (const ws of this.ctx.getWebSockets()) {
      const seen = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, ws.deserializeAttachment()?.at ?? 0)
      if (Date.now() - seen > DEAD_MS) { try { ws.close(4408, 'silent') } catch {} await this.run(() => this.core.closed(this.conn(ws))) }
    }
    this.ensure()
    await this.run(() => this.core.sweep())
    if (!this.ctx.getWebSockets().length && this.core.expired()) { await this.ctx.storage.deleteAll(); return }
    await this.schedule(true)
  }
}

// Per-IP limits, kept in memory (they reset if Cloudflare moves the object, which is fine for this)
export class Limiter extends DurableObject {
  fails = []; creates = []; blockedUntil = 0
  allowed() { return Date.now() >= this.blockedUntil }
  failed() {
    const now = Date.now()
    this.fails = this.fails.filter(t => now - t < 60 * 1000)
    this.fails.push(now)
    if (this.fails.length >= 10) { this.blockedUntil = now + 10 * 60 * 1000; this.fails = [] }
  }
  mayCreate() {
    const now = Date.now()
    this.creates = this.creates.filter(t => now - t < 60 * 60 * 1000)
    if (this.creates.length >= 20) return false
    this.creates.push(now)
    return true
  }
}
