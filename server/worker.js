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
// address, or an IPv6 /48) that asks for 30 games that don't exist in a minute waits a minute,
// and it may start 20 games an hour. Only phones that aren't already in the game are limited.
import {DurableObject} from 'cloudflare:workers'
import {RoomCore, ROOM_TTL_MS} from './room-core.js'
import {vapidPush} from './push.js'

const CODE_RE = /^\/room\/([A-Z0-9]{4,8})$/
// While phones are connected: close connections that stopped pinging. Setting an alarm is billed
// as a row written, so the alarm only comes every 3 minutes; any message in the room also looks
// (see reap), so in a game being played a dead phone is noticed within REAP_MS of DEAD_MS.
const SWEEP_MS = 3 * 60 * 1000
const REAP_MS = 30 * 1000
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
// The network a phone is on, for limits: its IPv4 address, or the /48 of an IPv6 address. A
// single address or /64 would be easy to change: a home is often routed a /56 and a free tunnel
// or a server a whole /48, and each /64 in it would get limits of its own.
export function netOf(ip) {
  // An IPv4 address, also when written in IPv6 form (::ffff:203.0.113.7): its own network.
  // Read as IPv6 every one of those would share 0:0:0::/48, and so one limit.
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1)
  if (!ip.includes(':')) return ip
  const [head, tail = ''] = ip.split('::')
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : []
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  return groups.slice(0, 3).map(g => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/48'
}
const limiterFor = (env, net) => env.LIMITER.get(env.LIMITER.idFromName(net || 'unknown'))

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    const sql = ctx.storage.sql
    // (reads of a room with no table yet find nothing: only a write makes the table, see ensure)
    const store = {
      get: k => { if (!this.ensure(false)) return undefined; const r = sql.exec('SELECT v FROM kv2 WHERE k = ?', k).toArray()[0]; return r ? JSON.parse(r.v) : undefined },
      put: (k, v, text) => { this.ensure(); sql.exec('INSERT OR REPLACE INTO kv2 (k, v) VALUES (?, ?)', k, text ?? JSON.stringify(v)) },
      delete: k => { if (this.ensure(false)) sql.exec('DELETE FROM kv2 WHERE k = ?', k) },
      keys: p => this.ensure(false) ? sql.exec('SELECT k FROM kv2 WHERE k >= ? AND k < ?', p, p + '\uffff').toArray().map(r => r.k) : [],
      // A save's rows all together or not at all (a failed write leaves the last save as it was)
      batch: fn => { this.ensure(); return ctx.storage.transactionSync(fn) },
    }
    this.conns = new WeakMap() // WebSocket -> connection object (the same one each time)
    const limiter = conn => limiterFor(env, conn.meta?.net)
    this.core = new RoomCore({
      store,
      conns: () => ctx.getWebSockets().map(ws => this.conn(ws)),
      gate: {
        blocked: async conn => { const ms = await limiter(conn).blocked(); return ms > 0 ? {retryMs: ms, why: 'guesses'} : null },
        // A wrong guess, counted and checked in one call (a burst of guesses mustn't all pass first)
        strike: async conn => { const ms = await limiter(conn).strike(); return ms > 0 ? {retryMs: ms, why: 'guesses'} : null },
        create: async conn => { const ms = await limiter(conn).create(); return ms > 0 ? {retryMs: ms} : null },
      },
      // A call-back to a phone on a break: a push with no text through its browser's push service
      // (signed with the secret VAPID_PRIVATE_KEY: npx wrangler secret put VAPID_PRIVATE_KEY).
      // Without the secret, call-backs reach only phones whose app is still running.
      push: env.VAPID_PRIVATE_KEY ? async endpoint => {
        const subject = (env.ALLOWED_ORIGINS || '').split(',')[0].trim() || 'https://wmak.github.io'
        const status = await vapidPush(endpoint, {privateJwk: env.VAPID_PRIVATE_KEY, subject})
        if (status >= 300) console.warn('push', status)
      } : null,
      // Usage counts (see RoomCore.note), to Workers Analytics Engine's dataset biorhythm_usage
      // (wrangler.toml). One row per event, nothing that names a game or a person:
      //   index1, blob1 event · blob2 detail (new/resumed, phone/table) · blob3 commander or 1v1
      //   double1 phones · double2 table displays · double3 table seats · double4 game age, minutes
      // Without the binding (wrangler dev without it, an older deploy) nothing is counted.
      count: env.USAGE ? (event, s) => env.USAGE.writeDataPoint({
        indexes: [event],
        blobs: [event, s.detail || '', s.ledger ? '1v1' : 'commander'],
        doubles: [s.phones, s.tables, s.seats, s.minutes],
      }) : null,
    })
    this.queue = Promise.resolve()
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  // The room's table. Deleting an expired room (see alarm) removes it too, and this object can be
  // used again before Cloudflare unloads it, so it's checked on every new connection. WITHOUT
  // ROWID: the key is the table itself, with no separate index to update, so a write is billed
  // as one row, not two. Rooms saved in the first table (kv, with an index) are moved over once.
  // Creating the table is billed as rows written, and anyone can open a connection to any code,
  // so it's only made for a write (write false: true if the room has a table, else nothing done).
  ensure(write = true) {
    if (this.ready) return true
    const sql = this.ctx.storage.sql
    // (no table is remembered: only this object's own write makes one, below)
    if (!write && (this.absent || !sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('kv2', 'kv')").toArray().length)) { this.absent = true; return false }
    this.absent = false
    sql.exec('CREATE TABLE IF NOT EXISTS kv2 (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID')
    try {
      this.ctx.storage.transactionSync(() => { sql.exec('INSERT OR REPLACE INTO kv2 (k, v) SELECT k, v FROM kv'); sql.exec('DROP TABLE kv') })
    } catch {} // (no kv table: nothing to move. Writes refused: tried again next time.)
    this.ready = true
    return true
  }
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
    this.ensure(false)
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({net: req.headers.get('X-Client-Net') || 'unknown', code: req.headers.get('X-Room-Code') || null, at: Date.now()})
    this.helloCheck()
    return new Response(null, {status: 101, webSocket: client})
  }
  async webSocketMessage(ws, msg) {
    const was = !!(ws.deserializeAttachment() ?? {}).uid
    await this.run(() => this.core.message(this.conn(ws), msg))
    // In the game now (its hello was let in): the room sweeps for dead phones from now on
    if (!was && (ws.deserializeAttachment() ?? {}).uid) await this.schedule()
    await this.reap()
  }
  // (and the room's alarm set again if a refused write left it with none: see schedule)
  async webSocketClose(ws) { await this.run(() => this.core.closed(this.conn(ws))); await this.schedule() }
  async webSocketError(ws) { await this.run(() => this.core.closed(this.conn(ws))); await this.schedule() }

  // A connection that hasn't said hello yet is closed if it doesn't within HELLO_MS: by a timer
  // in memory, not the alarm. Setting an alarm is billed as a row written, and a stranger's
  // connection (anyone can open one, to any code) mustn't cost a row before any limit applies.
  // The timer keeps the room awake that long (it would stay awake about that long anyway). A room
  // left with no game and nobody in it is deleted, as the alarm would.
  helloCheck() {
    if (this.helloTimer) return
    const now = Date.now()
    let due = Infinity
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() ?? {}
      // (past its deadline: already closed, see reap, maybe still waiting for the other end)
      if (!a.uid && now - (a.at ?? 0) < HELLO_MS - 1000) due = Math.min(due, (a.at ?? now) + HELLO_MS)
    }
    if (due === Infinity) return
    this.helloTimer = setTimeout(async () => {
      this.helloTimer = null
      await this.reap(true)
      this.helloCheck()
      // (after any hello still being answered: it may make the game)
      await this.run(async () => {
        const now = Date.now()
        const open = this.ctx.getWebSockets().some(ws => { const a = ws.deserializeAttachment() ?? {}; return a.uid || now - (a.at ?? 0) < HELLO_MS - 1000 })
        if (open || this.helloTimer || !this.ready || this.core.meta()) return
        this.core.discard()
        try { await this.ctx.storage.deleteAll(); this.ready = false } catch (err) { console.warn('room not deleted', err?.message) }
      })
    }, Math.max(0, due - now))
  }
  // The next alarm: every SWEEP_MS while phones are in the room (to notice dead ones), else when
  // the room expires. A room nobody ever got into needs no alarm (see alarm). Each setAlarm is
  // billed as a row written, so an alarm already due by then isn't set again, and a new
  // connection to a room already sweeping waits for that sweep (within SWEEP_MS) rather than one
  // of its own. Connections that haven't said hello have a timer of their own (helloCheck).
  // Never throws, but from the alarm: a refused write leaves the alarm as it was, and the alarm it
  // was setting the next one from has been used, so it fails for the runtime to run it again.
  async schedule(fromAlarm = false) {
    try {
      const now = Date.now()
      let want = Infinity
      for (const ws of this.ctx.getWebSockets()) {
        const a = ws.deserializeAttachment() ?? {}
        if (a.uid) want = Math.min(want, now + SWEEP_MS)
      }
      if (want === Infinity) {
        const meta = this.core.meta()
        if (!meta) return
        // (never in the past: an expired room kept by a connection yet to say hello would have its
        // alarm run again at once, again and again, until that connection is closed)
        want = Math.max((meta.active ?? now) + ROOM_TTL_MS, now + HELLO_MS)
      }
      // Never push a nearer alarm back: phones that keep reconnecting mustn't put the sweep off forever
      const cur = fromAlarm ? null : await this.ctx.storage.getAlarm()
      if (cur != null && (cur <= want || (!fromAlarm && cur <= now + SWEEP_MS))) return
      await this.ctx.storage.setAlarm(want)
    } catch (err) { console.warn('alarm not set', err?.message); if (fromAlarm) throw err }
  }
  // Close connections that went quiet: opened but never said hello (a stranger's idle socket,
  // closed so it costs nothing), or a phone that went to sleep without closing its connection
  // (so the others see it go). From the alarm, and at most every REAP_MS from messages.
  async reap(force = false) {
    const now = Date.now()
    if (!force && now - (this.reaped ?? 0) < REAP_MS) return
    this.reaped = now
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() ?? {}
      // (>=, less a second: the alarm may fire a moment early)
      if (!a.uid) { if (now - (a.at ?? 0) >= HELLO_MS - 1000) { try { ws.close(4408, 'no hello') } catch {} } continue }
      const seen = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, a.at ?? 0)
      if (now - seen > DEAD_MS) { try { ws.close(4408, 'silent') } catch {} await this.run(() => this.core.closed(this.conn(ws))) }
    }
  }
  async alarm() {
    const now = Date.now()
    await this.reap(true)
    this.ensure(false)
    const open = this.ctx.getWebSockets().filter(ws => (ws.deserializeAttachment() ?? {}).uid || now - ((ws.deserializeAttachment() ?? {}).at ?? 0) < HELLO_MS - 1000)
    if (!open.length && this.core.expired()) {
      // (counted as it was at the end: how many played it, and for how long)
      try { if (this.core.exists() && this.core.load()) this.core.note('end') } catch {}
      this.core.discard()
      try { await this.ctx.storage.deleteAll(); this.ready = false } catch (err) { console.warn('room not deleted', err?.message); await this.retryAlarm() }
      return
    }
    await this.schedule(true)
  }
  // (refused too: the alarm fails, for the runtime to run it again)
  async retryAlarm() { await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000) }
}

// Limits per network, saved in the limiter's own storage (it's unloaded when idle, and in-memory
// counts would start again each time). Wrong guesses are only counted in memory, and saved when
// they start a block: a row written per guess would let a guessing script use up the account's
// rows for the day (and every room's saves with them). A count lost to unloading is of guesses
// far enough apart for the limiter to go idle in between.
const GUESSES = 30, GUESS_WINDOW_MS = 60 * 1000, BLOCK_MS = 60 * 1000
const CREATES = 20, CREATE_WINDOW_MS = 60 * 60 * 1000
export class Limiter extends DurableObject {
  async load() {
    if (this.s) return this.s
    const s = (await this.ctx.storage.get('s')) ?? {fails: [], creates: [], blockedUntil: 0}
    return this.s ??= s
  }
  // How long this network must wait before joining a game it isn't in (0: it needn't)
  async blocked() { const s = await this.load(); return Math.max(0, s.blockedUntil - Date.now()) }
  // A wrong guess. Too many in a minute: blocked for a while. While blocked it isn't counted, and
  // the answer is how long to wait (else 0: this guess may go ahead).
  async strike() {
    const now = Date.now(), s = await this.load()
    if (s.blockedUntil > now) return s.blockedUntil - now
    s.fails = s.fails.filter(t => now - t < GUESS_WINDOW_MS)
    s.fails.push(now)
    if (s.fails.length >= GUESSES) { s.blockedUntil = now + BLOCK_MS; s.fails = []; await this.save(s) }
    return 0
  }
  // A new game: 0 if this network may start one (and counts it), else how long until it may
  async create() {
    const now = Date.now(), s = await this.load()
    s.creates = s.creates.filter(t => now - t < CREATE_WINDOW_MS)
    if (s.creates.length >= CREATES) return s.creates[0] + CREATE_WINDOW_MS - now
    s.creates.push(now)
    await this.save(s)
    return 0
  }
  // A write that fails (the day's rows used up) leaves the counts in memory, where they still
  // hold while the limiter is loaded: the answer must still come, or the phone would wait on it
  async save(s) { try { await this.ctx.storage.put('s', s) } catch (err) { console.warn('limits not saved', err?.message) } }
}
