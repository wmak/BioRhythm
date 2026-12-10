// One game room on the sync server: who is connected, the shared states, each player's own
// states, and passing actions and requests between phones. Plain JavaScript with no Cloudflare
// APIs, so the Cloudflare Worker (server/worker.js) and the local test server
// (scripts/demo-server.mjs) run the same code.
//
// The host gives it:
//   store: {get(key), put(key, value), delete(key), keys(prefix)}, synchronous and persistent
//          (a Durable Object's SQLite storage, or a Map in tests). A room survives the Durable
//          Object sleeping between messages (hibernation) because everything lives here.
//   conns(): the open connections, each {send(text), close(code, reason), meta}, where meta is
//          what the room attached to it ({uid}) and is kept by the host across hibernation.
//   trustUid: tests only. Accept the id a phone claims instead of deriving it from its secret.
//   mayCreate(conn): async, false refuses a new room (the Worker limits new rooms per IP).
//   refused(conn, kind): told when a phone asks for a game nobody created (the Worker counts
//          these per IP, to stop code guessing).
//
// What phones send (JSON):
//   hello {pv, secret, create?, uid? (tests)}   first message on every connection; pv is the
//                                          protocol version (see MIN_PV)
//   state {name, v, seq}                    a shared state (the game); stamped by the server
//   ustate {name, v}                        one of my own states (my record, my Log, my art…)
//   action {name, data}                     to everyone else
//   req {name, rid, to, data} / res {rid, to, value}   a request to one phone, and its answer
// What the room sends:
//   welcome {self, now, states, ustates, online}   a full snapshot, on every (re)connect
//   nogame / taken / outdated                      then closes: unknown code, a code in use, or
//                                                  a phone too old for this server (it refreshes)
//   state {name, v, at, by, seq} / ustate {from, name, v}
//   join {userId} / left {userId}
//   action {name, data, from} / req {name, rid, data, from} / res {rid, value, from}
//
// Like the peer-to-peer version it replaces, a player's own states last only while they're
// connected: when they drop off, the others are told they left and forget them.

export const ROOM_TTL_MS = 24 * 60 * 60 * 1000 // a room is deleted this long after its last activity

// Versions. Two separate things:
// - PROTOCOL (pv): the message format. A phone says which it speaks in hello. Raise MIN_PV only
//   once the app that speaks the new one is live (deploy the server first, accepting both); a
//   phone below it is told 'outdated' and refreshes. Bump the app's pv (app/serverroom.js) when
//   the messages change in a way older code can't handle, or when a game state's shape changes
//   in a way older phones can't read (so they must refresh before writing the old shape).
// - SCHEMA: how a room is saved. A room is kept up to 24 hours, so a newer server must read what
//   an older one saved: reads are tolerant, and upgrade() brings an older save up to date.
// The game states themselves pass through untouched; the app adds fields as optional and reads
// older shapes.
export const MIN_PV = 1
export const SCHEMA = 1
export const MAX_MESSAGE_BYTES = 48 * 1024 // the app's largest state (art) is 42 KB
const BUDGET = 400, BUDGET_MS = 10000 // messages per connection; taps send far fewer
const NAME_RE = /^[a-z]{1,16}$/i
const ID_RE = /^[\w.-]{1,40}$/

// A phone's id: the first 22 characters of base62(SHA-256(its secret)). Nobody can use someone
// else's id without their secret. The phone works out the same id itself (app/serverroom.js).
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
export async function uidOf(secret) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))
  let n = 0n
  for (const b of bytes) n = n * 256n + BigInt(b)
  let s = ''
  while (s.length < 22) { s += B62[Number(n % 62n)]; n /= 62n }
  return s
}

export class RoomCore {
  constructor({store, conns, trustUid = false, now = () => Date.now(), mayCreate = async () => true, refused = () => {}}) {
    this.store = store
    this.mayCreate = mayCreate
    this.refused = refused
    this.conns = conns
    this.trustUid = trustUid
    this.now = now
    this.budgets = new WeakMap()
  }

  exists() { return !!this.store.get('meta') }
  // A room saved by an older server: bring it up to date. (Schema 1 is the first; a future change
  // adds a step here, e.g. if (meta.schema < 2) { …move keys…; meta.schema = 2 }.)
  upgrade() {
    const meta = this.store.get('meta')
    if (!meta || (meta.schema ?? 1) >= SCHEMA) return
    this.store.put('meta', {...meta, schema: SCHEMA})
  }
  // Own states of phones that aren't connected (left behind if a restart lost their goodbye)
  sweep() {
    const online = this.online()
    for (const k of this.store.keys('u:')) if (!online.has(k.split(':')[1])) this.store.delete(k)
  }
  // The last time anything happened, for deleting idle rooms
  touch() {
    const meta = this.store.get('meta')
    if (meta && this.now() - (meta.active ?? 0) > 60000) this.store.put('meta', {...meta, active: this.now()})
  }
  expired() {
    const meta = this.store.get('meta')
    return !meta || this.now() - (meta.active ?? 0) > ROOM_TTL_MS
  }
  // Everything this room holds, gone
  wipe() { for (const k of this.store.keys('')) this.store.delete(k) }

  online() {
    const out = new Map() // uid -> conn
    for (const c of this.conns()) if (c.meta?.uid) out.set(c.meta.uid, c)
    return out
  }
  send(conn, msg) { try { conn.send(JSON.stringify(msg)) } catch {} }
  others(uid, msg) {
    const text = JSON.stringify(msg)
    for (const c of this.conns()) if (c.meta?.uid && c.meta.uid !== uid) { try { c.send(text) } catch {} }
  }

  // A message arrived. Returns nothing; problems close the connection.
  async message(conn, text) {
    if (typeof text !== 'string') { conn.close(1003, 'text only'); return }
    if (text.length > MAX_MESSAGE_BYTES) { conn.close(1009, 'too big'); return }
    if (!this.spend(conn)) { conn.close(4429, 'too many messages'); return }
    let m
    try { m = JSON.parse(text) } catch { conn.close(1003, 'bad message'); return }
    if (!m || typeof m !== 'object') return
    const uid = conn.meta?.uid
    if (!uid) { if (m.type === 'hello') await this.hello(conn, m); else conn.close(4400, 'hello first'); return }
    this.touch()
    if (m.type === 'state' && NAME_RE.test(m.name)) {
      const prev = this.store.get('s:' + m.name)
      const at = Math.max(this.now(), (prev?.at ?? 0) + 1)
      this.store.put('s:' + m.name, {v: m.v, at})
      // To everyone, the sender too: its copy waits for this to know where its write landed
      const out = JSON.stringify({type: 'state', name: m.name, v: m.v, at, by: uid, seq: m.seq})
      for (const c of this.conns()) if (c.meta?.uid) { try { c.send(out) } catch {} }
    } else if (m.type === 'ustate' && NAME_RE.test(m.name)) {
      this.store.put(`u:${uid}:${m.name}`, m.v)
      this.others(uid, {type: 'ustate', from: uid, name: m.name, v: m.v})
    } else if (m.type === 'action' && NAME_RE.test(m.name)) {
      this.others(uid, {type: 'action', name: m.name, data: m.data, from: uid})
    } else if ((m.type === 'req' || m.type === 'res') && ID_RE.test(m.to ?? '') && ID_RE.test(m.rid ?? '')) {
      const to = this.online().get(m.to)
      if (to) this.send(to, m.type === 'req' ? {type: 'req', name: m.name, rid: m.rid, data: m.data, from: uid} : {type: 'res', rid: m.rid, value: m.value, from: uid})
      else if (m.type === 'req') this.send(conn, {type: 'res', rid: m.rid, from: m.to}) // nobody to ask: no answer
    } else if (m.type === 'leave') {
      conn.close(1000, 'left')
    }
  }

  async hello(conn, m) {
    let uid
    if (this.trustUid && typeof m.uid === 'string' && ID_RE.test(m.uid)) uid = m.uid
    else if (typeof m.secret === 'string' && m.secret.length >= 16 && m.secret.length <= 100) uid = await uidOf(m.secret)
    else { conn.close(4400, 'no secret'); return }
    // Too old for this server: refresh first (missing pv: older than versioning)
    if (!(Number.isInteger(m.pv) && m.pv >= MIN_PV)) { this.send(conn, {type: 'outdated'}); conn.close(4426, 'outdated'); return }
    this.upgrade()
    const meta = this.store.get('meta')
    // Only creating makes a room: a code nobody created is refused, so guessing codes finds nothing
    if (!meta && !m.create) { this.send(conn, {type: 'nogame'}); conn.close(4404, 'no such game'); this.refused(conn, 'nogame'); return }
    if (!meta && !(await this.mayCreate(conn))) { conn.close(4429, 'too many new games'); return }
    if (meta && m.create && !meta.members?.includes(uid)) { this.send(conn, {type: 'taken'}); conn.close(4409, 'code in use'); return }
    const members = meta?.members ?? []
    if (!members.includes(uid)) members.push(uid)
    this.store.put('meta', {schema: SCHEMA, created: meta?.created ?? this.now(), active: this.now(), members: members.slice(-200)})
    // One connection per id: an older one (another tab, or a dropped connection not yet closed) goes
    const old = this.online().get(uid)
    conn.meta = {...conn.meta, uid}
    if (old && old !== conn) { old.meta = {...old.meta, uid: undefined}; try { old.close(4000, 'replaced') } catch {} }
    const online = [...this.online().keys()].filter(id => id !== uid)
    const states = {}, ustates = {}
    for (const k of this.store.keys('s:')) states[k.slice(2)] = this.store.get(k)
    for (const id of online) for (const k of this.store.keys(`u:${id}:`)) (ustates[k.slice(k.lastIndexOf(':') + 1)] ??= {})[id] = this.store.get(k)
    this.send(conn, {type: 'welcome', self: uid, now: this.now(), states, ustates, online})
    if (!old) this.others(uid, {type: 'join', userId: uid})
  }

  // A connection closed. Their own states go with them (see the top of this file).
  closed(conn) {
    const uid = conn.meta?.uid
    if (!uid) return
    try { conn.meta = {...conn.meta, uid: undefined} } catch {}
    // They're still here on a newer connection
    if ([...this.conns()].some(c => c !== conn && c.meta?.uid === uid)) return
    for (const k of this.store.keys(`u:${uid}:`)) this.store.delete(k)
    this.others(uid, {type: 'left', userId: uid})
  }

  spend(conn) {
    const now = this.now()
    const b = this.budgets.get(conn) ?? {left: BUDGET, at: now}
    b.left = Math.min(BUDGET, b.left + (now - b.at) * BUDGET / BUDGET_MS)
    b.at = now
    this.budgets.set(conn, b)
    if (b.left < 1) return false
    b.left -= 1
    return true
  }
}
