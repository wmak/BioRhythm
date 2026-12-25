// One game room on the sync server. It keeps the game (server/game.js: every player's counters
// and the Log), carries out every change anyone sends, and tells every phone what changed. Phones
// send what the user did and draw what the room says, so a player whose phone is asleep is
// changed at once and reads the result when it wakes. Plain JavaScript with no Cloudflare APIs,
// so the Cloudflare Worker (server/worker.js) and the local test server (scripts/demo-server.mjs)
// run the same code.
//
// The host gives it:
//   store: {get(key), put(key, value, text?), delete(key), keys(prefix), batch?(fn)}, synchronous
//          and persistent (a Durable Object's SQLite storage, or a Map in tests). text: the value
//          as JSON, when the room has it already. batch: runs fn as one transaction (all of its
//          writes or none). Any write may throw (the day's rows used up): the room carries on and
//          tries again later (see save).
//   conns(): the open connections, each {send(text), close(code, reason), meta}, where meta is
//          what the room attached to it ({uid, v}; the host may add at, when it connected) and
//          is kept by the host across hibernation
//   trustUid: tests only. Accept the id a phone claims instead of deriving it from its secret.
//   code: this room's code (a code of the wrong length is never a game)
//   gate: the limits on strangers (blocked, strike, create; see Limiter in worker.js). strike
//          counts a wrong guess and, like blocked, answers with the block if there is one. Only
//          asked about phones that aren't already in this game: a player is never limited.
//   groupMs: tests only. Quick taps join one Log line within this (test pages run 10x faster).
//
// Phones send (JSON):
//   hello {pv, secret, as: 'phone'|'table', profile, create?, start?, ledger?, resume?, seed?, rejoin?}
//     rejoin (pv 3): a player who was removed chose to come back. Without it a removed player's
//     phone reconnecting by itself is refused (kicked {away: true}), and the phone asks them.
//          first on every connection. create: start this game. resume: join it, or bring it
//          back from seed (this phone's copy) if it has expired.
//          seed: {game: {id, run, start, ledger, seq, rewind}, players, log: [recent lines, without s]}
//   ops {ops: [{id, to, kind, d, set?, src?, i?, base, run?, tt}]} changes to anyone's counters
//          base: the number of the reset, revert or restore it was made after (or the id of the
//          sender's own). run: the run of the game it was made in, whose number base is: the game
//          may have come back from a copy since (see baseOf in game.js)
//   profile {profile} · break {on} · call {to} · push {endpoint} · mode {ledger} · roll {sides, count?, spin?} · pick {mode, asker?} · order {ids} (a table's seating, clockwise)
//   reset {start, base?, run?} (as a change's) · revert {to} · restore {to}   (to: a Log event's number)
//   Saying goodbye after leaving while offline: hello {pv, secret, bye: true, as?, leaveId, ops?} on
//   a connection of its own. The player (with a table's seats) leaves as with leave; the answer is
//   always bye, then the room closes the connection (see bye). as: what it was as it left (the
//   room may not have heard: a tablet opened offline as a player, and left, was last its table).
//   seat {act: add|rename|color|remove, seat?, name?, color?}   a table's own seats
//   kick {to} · leave {ops?}   (ops: the leaver's changes still on their way, carried out first)
//   Every message but ops and hello carries an id (as a change does). The room answers it with an
//   ack {id, ok, why?} and remembers it with the sender's changes: sent again (the answer was
//   lost), it's answered {ok: true, dup: true} and not carried out twice.
// The room sends:
//   welcome {v: 2, self, now, online, game, players, log, mine}   everything, on every connect.
//          mine: the ids (changes and messages) of this phone's that the room has carried out
//   reload {…same, ack?}   to everyone after a reset or restore, or when a newer copy of the game
//          replaced the one the room had brought back
//   upd {seq, game?, players?: {id: player|null}, log?, dropped?, ack?}   what one message changed
//   saved {mark}   everything up to that change is stored (phones keep theirs until then)
//   join {userId} / left {userId}   who is connected (players stay in the game either way)
//   nogame / taken / outdated / full / kicked {by | away} / limited {retryMs, why} / bye   then closes
//
// Pages from before the game server (protocol 1) are told to refresh, and a game that server saved
// is wiped the first time it's touched: games start fresh.
import {Game, okId, PLAYERS_MAX} from './game.js'

export const ROOM_TTL_MS = 24 * 60 * 60 * 1000 // a room is deleted this long after its last activity
// PROTOCOL (pv): the message format. A phone says which it speaks in hello. Raise MIN_PV only once
// the app that speaks the new one is live. SCHEMA: how a room is saved (a newer server must read
// what an older one saved, see load).
export const MIN_PV = 2
export const PROTOCOL = 3 // 3: rejoin, kicked {away}, and life changes past 200 or with set
export const SCHEMA = 2
export const MAX_MESSAGE_BYTES = 48 * 1024
export const CODE_LEN = 6 // older 4-letter codes can never be a game on the server
// Messages per connection, and per player (connecting again doesn't start afresh): a phone sends
// its taps every 300 ms at most, so about 34 in 10 s of holding a button; pings don't count (the
// Worker answers them)
const BUDGET = 150, BUDGET_MS = 10000
// Rows written cost (the free plan allows 100,000 a day), so a change, a roll, a new player… is
// saved with whatever else happens in the next few seconds: the room is two rows (its state and
// the Log's newest chunk), whatever the number of players. Phones keep their changes until they
// hear they were saved, and send them again if the room restarted first. A reset, revert or
// restore rewrites history, and a roll or pick mustn't come out differently after a restart, so
// those are stored before anyone hears of them; a new room, a rebuilt one and a player leaving
// are saved soon, never more than one save a second. Those stored first don't wait for that
// second (a roll would show up to a second late): they have limits of their own per room (see
// CAPS), which bound their rows. A save writes only the rows whose contents changed.
export const SAVE_MS = 5000
export const SAVE_GAP_MS = 1000
// A save that failed (the day's rows used up, or the storage briefly unavailable) is tried again
// after 2 s, then 4, 8… up to 5 minutes; never in a loop. What it held is kept until then.
export const RETRY_MS = 2000, RETRY_MAX_MS = 5 * 60 * 1000
// Rows one room may write, whatever its players send: every save spends from this, and a save
// that isn't stored-first (see CAPS) waits until there's some left. A sender with many targets
// (a table's seats) can fill several Log chunks between batches, and leaving and joining again
// over and over asks for a save every second; without this, one room could use up the day's
// rows. Nothing is refused: changes go out at once and are saved together a little later
// (phones keep theirs until then). Real play stays well inside it (about 21 rows a minute).
// Scaled with the room's batch interval (tests batch faster).
export const ROWS = {burst: 60, perMin: 30}
const CHUNK = 100 // Log events per saved row…
// …but never a row longer than this (Cloudflare refuses one over 2 MB): a chunk of long lines (a
// revert holds every player's counters, up to ~30 kB with 48 players and 16 commanders each) is
// split into parts. Counted in characters, so even all 3-byte characters stay under 800 kB.
export const ROW_CHARS = 256 * 1024
// Saves stored before anyone hears (above), per room: each costs a save of its own (2 or 3 rows),
// so one phone tapping reset or roll over and over could use up the day's rows. Beyond these
// they're refused 'busy' (the phone sends it again later). Real play never comes close: a reset or
// a revert now and then, a few rolls in a row for a coin-flip card. Rows written by one room
// (measured with the bench in tests/server.spec.mjs, a long game, a change every second): about
// 21 a minute from the 5-second batches alone; every kind flat out besides (resets and reverts 6
// a minute, rolls and picks 6 a minute), about 44, so under 64,000 a day for a room played
// non-stop for 24 hours. A newer copy replacing a rebuilt room counts as a reset (see hello).
// join: phones new to a game that already exists (its meta row at once, a save soon after); every
// player can join at the start, then one a minute, so fresh secrets can't write rows without end.
// Saved with the game's state (written by those saves anyway), so a room waking from hibernation
// carries on where it was rather than starting with a full burst.
// dice: rolls and picks stored before anyone hears of them. Past those, rolls and picks still go,
// up to one a second (rolls: a burst of 6 at most, then one a second), saved with the next batch
// instead: someone rolling a lot isn't kept waiting, and costs no rows of their own. The price: a
// room that restarts within a batch of one of those may roll it again, differently (rare: a
// restart is a deploy or a crash). Several dice in one roll are one roll.
export const CAPS = {rewind: {burst: 3, everyMs: 10000}, dice: {burst: 6, everyMs: 10000}, rolls: {burst: 6, everyMs: 1000}, join: {burst: PLAYERS_MAX, everyMs: 60000}}
const CAP_OF = {reset: 'rewind', revert: 'rewind', restore: 'rewind', roll: 'dice', pick: 'dice'}
const ID_RE = /^[\w.-]{1,40}$/
const strip = e => { const {s, ...rest} = e; return rest }
const chunkOf = n => Math.floor(n / CHUNK)
// A Log's saved rows: prefix + chunk + ':' + part, oldest first
const rowKey = (prefix, k, j) => `${prefix}${k}:${j}`
const rowOrder = (prefix, key) => key.slice(prefix.length).split(':').map(Number)
// One chunk's events as rows of at most ROW_CHARS ({value, text}), filled from the chunk's start,
// so a line added at the end changes only the last one
function parts(events) {
  const out = []
  let cur = [], texts = [], size = 2
  for (const e of events) {
    const t = JSON.stringify(e)
    if (cur.length && size + t.length + 1 > ROW_CHARS) { out.push({value: cur, text: '[' + texts.join(',') + ']'}); cur = []; texts = []; size = 2 }
    cur.push(e); texts.push(t); size += t.length + 1
  }
  if (cur.length) out.push({value: cur, text: '[' + texts.join(',') + ']'})
  return out
}
const clean = () => ({state: false, chunks: new Set(), prev: false, all: false})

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
  constructor({store, conns, code = null, trustUid = false, now = () => Date.now(), gate = {}, saveMs = SAVE_MS, groupMs = null, push = null, count = null}) {
    this.store = store
    // count(event, summary): usage counts, anonymous (see note). The Worker's writes them to
    // Cloudflare's Analytics Engine; the local server and the tests leave it out or record them.
    this.count = count
    // push(endpoint): sends a push with no text to a phone's push service (see Game.call). The
    // Worker's does it for real; the local test server's records it. A failed one is let go.
    this.push = push
    this.code = code
    this.gate = {blocked: async () => null, strike: () => {}, create: async () => null, ...gate}
    this.conns = conns
    this.trustUid = trustUid
    this.now = now
    this.saveMs = saveMs
    this.groupMs = groupMs
    this.budgets = new WeakMap()
    this.uidBudgets = new Map()
    this.g = null // the Game, read from the store when first needed
    this.dirty = clean()
    this.saveTimer = null
    this.saveDue = 0
    this.lastSave = -Infinity
    // What's stored, row by row (key -> JSON), so a save writes only what changed
    this.rows = new Map()
    // The room's meta when writing it failed: kept here, and written with the next save
    this.metaNext = null
    this.failures = 0 // saves that failed in a row (see RETRY_MS)
    this.retryAt = 0 // no save before this
    this.caps = {} // see CAPS
    this.rowBudget = null // see ROWS
    // Messages waiting for a save to finish (see hold), or null
    this.held = null
  }

  // ---------- Storage ----------
  meta() { return this.metaNext ?? this.store.get('meta') }
  // The room's members and last activity. A write that fails is kept and tried again with the
  // next save: it never stops a message from being answered.
  setMeta(m) {
    this.metaNext = m
    try { this.store.put('meta', m); this.metaNext = null; this.rowsLeft(); this.rowBudget.left -= 1 } catch (err) { this.failed(err) }
  }
  // Saved by the server before the game server (a plain relay between phones)
  isOld() { const m = this.meta(); return !!m && (m.schema ?? 1) < SCHEMA }
  load() {
    if (this.g) return this.g
    // Every row the game has, kept as stored (see rows)
    this.rows = new Map()
    for (const k of ['state', ...this.store.keys('log:'), ...this.store.keys('prev:')]) {
      const v = this.store.get(k)
      if (v !== undefined) this.rows.set(k, JSON.stringify(v))
    }
    const st = this.rows.has('state') ? JSON.parse(this.rows.get('state')) : null
    if (!st || this.isOld()) return null
    const log = this.readLog('log:'), prevLog = this.readLog('prev:')
    this.firstSaved = log[0]?.n ?? null
    if (st.caps && typeof st.caps === 'object') this.caps = st.caps
    if (!this.rowBudget && Number.isFinite(st.rows?.left) && Number.isFinite(st.rows?.at)) this.rowBudget = {left: st.rows.left, at: st.rows.at}
    this.g = new Game({game: st.game, players: st.players, log, floor: st.floor ?? null, ids: st.ids ?? {}, rew: st.rew ?? {}, no: st.no && typeof st.no === 'object' && !Array.isArray(st.no) ? st.no : {}, push: st.push ?? {},
      prev: st.prev ? {...st.prev, log: prevLog} : null, built: st.built ?? null, untouched: !!st.untouched, carried: Array.isArray(st.carried) ? st.carried : []})
    if (this.groupMs) this.g.groupMs = this.groupMs
    return this.g
  }
  readLog(prefix) {
    const keys = [...this.rows.keys()].filter(k => k.startsWith(prefix)).map(k => [k, rowOrder(prefix, k)])
    keys.sort(([, a], [, b]) => a[0] - b[0] || (a[1] || 0) - (b[1] || 0))
    return keys.flatMap(([k]) => JSON.parse(this.rows.get(k)))
  }
  // Save with the next batch, or (store, now) as soon as allowed
  changed(out) {
    this.dirty.state = true
    for (const e of out?.log ?? []) this.dirty.chunks.add(chunkOf(e.n))
    for (const n of out?.dropped ?? []) this.dirty.chunks.add(chunkOf(n))
    if (out?.reset) { this.dirty.prev = true; this.dirty.all = true }
    if (out?.store || out?.now) {
      // (stored first: tried at once even while a failed save's retry is due, as everything
      // waits for it; CAPS bound how often)
      const wait = (out?.store ? 0 : Math.max(this.lastSave + SAVE_GAP_MS, this.retryAt)) - this.now()
      if (wait <= 0) this.save(); else this.saveIn(wait)
      return
    }
    this.saveIn(this.saveMs)
  }
  // A save in ms (never before a failed one's retry is due), unless one is due sooner
  saveIn(ms) {
    const due = Math.max(this.now() + ms, this.retryAt)
    if (this.saveTimer && this.saveDue <= due) return
    clearTimeout(this.saveTimer)
    this.saveDue = due
    this.saveTimer = setTimeout(() => this.save(), due - this.now())
  }
  // A write failed: try again later, waiting longer each time
  failed(err) {
    this.failures++
    // (scaled with the save interval, as the rows are: the same in a real room, shorter in tests)
    const wait = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (this.failures - 1)) * this.saveMs / SAVE_MS
    console.warn(`room ${this.code ?? ''}: save failed (${err?.message}), trying again in ${wait / 1000} s`)
    this.retryAt = this.now() + wait
    this.saveIn(wait)
  }
  // Whatever is sent from now until the next save waits for it. For a reset, revert or restore
  // (and a roll or pick): it's saved at once (also while a failed save waits to be tried again), and
  // nobody may hear of it before it is stored (a restart in between would leave phones with a game that never was). Everything
  // after it waits too, so phones still hear things in order. A restart before the save drops
  // what waited along with the change (see discard). A save that fails still lets everything go
  // out: the change stays in the game and is stored by the next save that works (a restart
  // before then loses it, as it does any unsaved change). Holding it back instead would stall
  // the whole room, acks included, for as long as writes fail (until midnight UTC, when it's the
  // day's rows), and taking it back would need undoing it.
  hold() { this.held ??= [] }
  release() { const held = this.held; this.held = null; for (const go of held ?? []) go() }
  // Something to do once what's held has gone out (closing a connection after its last message)
  later(fn) { if (this.held) this.held.push(fn); else fn() }
  // Rows this room may still write now (see ROWS)
  rowsLeft() {
    const scale = SAVE_MS / this.saveMs, now = this.now()
    const b = this.rowBudget ??= {left: ROWS.burst * scale, at: now}
    b.left = Math.min(ROWS.burst * scale, b.left + Math.max(0, now - b.at) * ROWS.perMin * scale / 60000)
    b.at = now
    return b.left
  }
  // Never throws (it runs from timers too): a failure is retried later, see failed
  save() {
    clearTimeout(this.saveTimer); this.saveTimer = null
    const g = this.g, game = !!g && this.dirty.state
    if (!game && !this.metaNext) { this.release(); return }
    // Over the room's rows (see ROWS): later, unless something is waiting to be stored first (only
    // let in while there are rows left, see message)
    const left = this.held ? 1 : this.rowsLeft()
    if (left < 1) { this.saveIn((1 - left) * 60000 / (ROWS.perMin * SAVE_MS / this.saveMs)); return }
    this.lastSave = this.now()
    let writes, first
    try {
      writes = new Map() // key -> {value, text} to write, or null to delete
      if (this.metaNext) writes.set('meta', {value: this.metaNext})
      if (game) {
        const s = g.s
        const want = (key, value, text = JSON.stringify(value)) => { if (this.rows.get(key) !== text) writes.set(key, {value, text}) }
        // The Log's chunks: the ones that changed (the first one also when a very long Log drops
        // its oldest lines), and none left over from a reset or a trimmed start
        first = s.log[0]?.n ?? null
        const chunks = new Set(this.dirty.chunks)
        if (first !== this.firstSaved && first !== null) chunks.add(chunkOf(first))
        this.logRows('log:', s.log, this.dirty.all ? null : chunks, want, writes)
        if (this.dirty.prev) this.logRows('prev:', s.prev?.log ?? [], null, want, writes)
        // (written last, with the rows this save spends already taken from the budget, so a room
        // waking from hibernation doesn't start with a full one, see ROWS)
        const rows = {left: this.rowsLeft() - writes.size - 1, at: this.now()}
        want('state', {game: s.game, players: s.players, floor: s.floor, ids: s.ids, rew: s.rew, no: s.no ?? {}, push: s.push ?? {}, built: s.built ?? null, untouched: !!s.untouched, ...(s.carried?.length ? {carried: s.carried} : {}), caps: this.caps, rows,
          prev: s.prev ? {id: s.prev.id, start: s.prev.start, floor: s.prev.floor ?? null} : null})
      }
      const run = () => { for (const [k, w] of writes) { if (w) this.store.put(k, w.value, w.text); else this.store.delete(k) } }
      if (this.store.batch) this.store.batch(run); else run()
    } catch (err) {
      // Nothing is marked saved: it's all written again next time. What waited goes out (see hold).
      this.failed(err)
      this.release()
      return
    }
    for (const [k, w] of writes) { if (k === 'meta') this.metaNext = null; else if (w) this.rows.set(k, w.text); else this.rows.delete(k) }
    this.rowsLeft(); this.rowBudget.left -= writes.size
    this.failures = 0; this.retryAt = 0
    if (game) { this.firstSaved = first; this.dirty = clean() }
    this.release()
    if (game) this.toAll({type: 'saved', mark: g.game.mark})
  }
  // The rows of one Log (current or previous game) to write, for the chunks in only (all if null);
  // the other chunks' rows stay, and rows no longer needed are deleted
  logRows(prefix, log, only, want, writes) {
    const byChunk = new Map()
    for (const e of log) { const k = chunkOf(e.n); if (!byChunk.has(k)) byChunk.set(k, []); byChunk.get(k).push(e) }
    const keep = new Set()
    for (const [k, events] of byChunk) {
      if (only && !only.has(k)) { for (const key of this.rows.keys()) if (key.startsWith(prefix) && rowOrder(prefix, key)[0] === k) keep.add(key); continue }
      parts(events).forEach((part, j) => { const key = rowKey(prefix, k, j); keep.add(key); want(key, part.value, part.text) })
    }
    for (const key of this.rows.keys()) if (key.startsWith(prefix) && !keep.has(key)) writes.set(key, null)
  }
  // Forget what's waiting to be saved, and the messages waiting for it (the room is being
  // deleted, or restarting), or with keep just the timer
  discard(keep = false) {
    clearTimeout(this.saveTimer); this.saveTimer = null
    if (!keep) { this.g = null; this.dirty = clean(); this.held = null; this.metaNext = null; this.rows = new Map(); this.failures = 0; this.retryAt = 0 }
  }
  // Everything deleted; false if the storage refused
  wipe() {
    this.discard()
    try { for (const k of this.store.keys('')) this.store.delete(k); return true } catch (err) { console.warn('wipe failed', err?.message); return false }
  }
  exists() { return !!this.meta() }
  // How many games are played, by whom: one anonymous event at a time (no code, name, id or
  // address), with the game's shape at that moment. Never gets in the game's way: a failure is let go.
  // Events: game (made: new or resumed), join (a phone or table display new to the game),
  // reset, end (the room deleted after a day with nothing happening).
  note(event, detail = '') {
    if (!this.count) return
    try { this.count(event, {detail, ...this.summary()}) } catch (err) { console.warn('count not written', err?.message) }
  }
  // The game's shape: players with a phone, table displays, a table's own seats, 1v1 or not, and
  // its age in minutes: from the room being made to its last activity (not the day it then waits
  // before it's deleted)
  summary() {
    const players = this.g ? Object.values(this.g.players).filter(p => !p.hidden) : []
    const kinds = k => players.filter(p => (p.kind ?? 'phone') === k).length
    const meta = this.meta()
    return {phones: kinds('phone'), tables: kinds('table'), seats: kinds('seat'), ledger: !!this.g?.game?.ledger,
      minutes: meta?.created ? Math.max(0, Math.round(((meta.active ?? this.now()) - meta.created) / 60000)) : 0}
  }
  touch() {
    const meta = this.meta()
    if (meta && this.now() - (meta.active ?? 0) > 60000) this.setMeta({...meta, active: this.now()})
  }
  expired() {
    const meta = this.meta()
    return !meta || this.now() - (meta.active ?? 0) > ROOM_TTL_MS
  }
  // Room left for one more store-first save of this kind (see CAPS)
  cap(name) {
    const c = CAPS[name], now = this.now()
    const b = this.caps[name] ??= {left: c.burst, at: now}
    b.left = Math.min(c.burst, b.left + (now - b.at) / c.everyMs)
    b.at = now
    return b
  }

  // ---------- Connections ----------
  online() {
    const out = new Map() // uid -> conn
    for (const c of this.conns()) if (c.meta?.uid) out.set(c.meta.uid, c)
    return out
  }
  // Messages to players wait while a save is held (see hold); a connection not in the game yet
  // (refused before its hello finished) is answered at once, as it's closed straight after.
  // Recipients and text are fixed when sent, not when it goes out.
  send(conn, msg) { this.deliver(conn.meta?.uid ? [conn] : null, [conn], JSON.stringify(msg)) }
  toAll(msg, except) {
    const list = [...this.conns()].filter(c => c.meta?.uid && c !== except)
    this.deliver(list, list, JSON.stringify(msg))
  }
  deliver(holdable, list, text) {
    const go = () => { for (const c of list) { try { c.send(text) } catch {} } }
    if (this.held && holdable) this.held.push(go); else go()
  }
  spend(conn) {
    const b = this.refill(this.budgets.get(conn))
    this.budgets.set(conn, b)
    return this.take(b)
  }
  spendUid(uid) {
    const b = this.refill(this.uidBudgets.get(uid))
    this.uidBudgets.set(uid, b)
    // (players whose budget is full again need no entry)
    if (this.uidBudgets.size > 1000) for (const [k, v] of this.uidBudgets) if (this.refill(v).left >= BUDGET) this.uidBudgets.delete(k)
    return this.take(b)
  }
  refill(b) {
    const now = this.now()
    b ??= {left: BUDGET, at: now}
    b.left = Math.min(BUDGET, b.left + (now - b.at) * BUDGET / BUDGET_MS)
    b.at = now
    return b
  }
  take(b) {
    if (b.left < 1) return false
    b.left -= 1
    return true
  }
  // The game as phones see it
  gameView() { const g = this.g; return {...g.game, prevId: g.s.prev?.id ?? null, prevStart: g.s.prev?.start ?? null, floor: g.s.floor?.n ?? 0} }
  welcomeFor(uid, type = 'welcome') {
    return {type, v: PROTOCOL, self: uid, now: this.now(), online: [...this.online().keys()], ...this.g.welcome(uid), game: this.gameView()}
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
    if (!this.spendUid(uid)) { conn.close(4429, 'too many messages'); return }
    if (!this.load()) { conn.close(4404, 'no such game'); return }
    this.touch()
    // Too many saves of their own lately (see CAPS), or the room's rows spent (see ROWS: a save
    // stored first writes everything waiting, however many rows): not now (a resend of one
    // already carried out is still answered as one)
    const cap = CAP_OF[m.type], fresh = cap && !this.g.done(uid, m.id)
    // A roll or pick past the stored-first ones (see CAPS): saved with the next batch
    let batched = false
    if (fresh && cap === 'dice' && this.cap('rolls').left >= 1) batched = this.cap(cap).left < 1 || this.rowsLeft() < 1
    else if (fresh && (cap === 'dice' || this.cap(cap).left < 1 || this.rowsLeft() < 1)) {
      const out = Game.out()
      // (with when it would be let in, so the phone can say so and send it again then)
      const retryMs = cap === 'dice' ? Math.ceil((1 - this.cap('rolls').left) * CAPS.rolls.everyMs)
        : Math.ceil(Math.max((1 - this.cap(cap).left) * CAPS[cap].everyMs, (1 - this.rowsLeft()) * 60000 / (ROWS.perMin * SAVE_MS / this.saveMs), 0))
      if (okId(m.id)) out.acks.push({id: m.id, ok: false, why: 'busy', retryMs})
      this.publish(conn, uid, out)
      return
    }
    const out = this.g.apply(uid, m, this.now())
    if (out.error) console.warn('game error', out.error?.message)
    if (fresh && cap === 'dice' && out.log.some(e => e.k === 'x')) this.cap('rolls').left -= 1
    if (batched) out.store = false
    if (cap && out.store) this.cap(cap).left -= 1
    this.publish(conn, uid, out)
    if (out.reset && m.type === 'reset') this.note('reset')
    if (out.push && this.push) Promise.resolve().then(() => this.push(out.push)).catch(err => console.warn('push not sent', err?.message))
    if (m.type === 'kick' && out.removed.includes(m.to)) {
      const to = this.online().get(m.to)
      if (to) { this.send(to, {type: 'kicked', by: uid}); this.later(() => { to.close(4403, 'removed'); this.closed(to) }) }
    }
    if (m.type === 'leave') this.later(() => conn.close(1000, 'left'))
  }
  // Tell everyone what one message changed (the sender also hears which of its changes landed)
  publish(conn, uid, out) {
    // History rewritten: nobody hears of it (or of anything after it) until it's stored
    if (out.store) this.hold()
    if (out.reset) {
      // A new game (a reset or restore): everyone gets all of it again
      for (const [id, c] of this.online()) this.send(c, {...this.welcomeFor(id, 'reload'), ...(c === conn ? {ack: out.acks} : {})})
      this.changed(out)
      return
    }
    const players = {}
    for (const id of out.players) players[id] = this.g.view(id)
    for (const id of out.removed) players[id] = null
    const upd = {type: 'upd', seq: this.g.game.seq,
      ...(out.game ? {game: this.gameView()} : {}),
      ...(Object.keys(players).length ? {players} : {}),
      ...(out.log.length ? {log: out.log.map(strip)} : {}),
      ...(out.dropped?.length ? {dropped: out.dropped} : {})}
    const news = Object.keys(upd).length > 2
    if (news) this.toAll(upd, conn)
    if (conn && (news || out.acks.length)) this.send(conn, {...upd, ...(out.acks.length ? {ack: out.acks} : {})})
    if (news || out.acks.some(a => a.ok && !a.dup)) this.changed(out)
  }
  // A room brought back from a phone's copy, replaced by a newer copy: only while nothing at all
  // has happened in it (the copy would undo it), only by a later copy (seq), and never by a copy
  // of this very room (a phone that connected after it came back carries its run) or of one it
  // replaced (whose lines went on from its own copy's). A copy without a run can't be told apart
  // from this room's, so it never replaces it.
  newerCopy(seed) {
    const s = this.g.s, sg = seed?.game
    if (!s.untouched || !s.built || !sg || typeof sg !== 'object') return false
    return typeof sg.run === 'string' && sg.run !== this.g.game.run && !s.built.over?.some(o => o.run === sg.run) && Number.isInteger(sg.seq) && sg.seq > s.built.seq
  }

  async hello(conn, m) {
    let uid
    if (this.trustUid && typeof m.uid === 'string' && ID_RE.test(m.uid)) uid = m.uid
    else if (typeof m.secret === 'string' && m.secret.length >= 16 && m.secret.length <= 100) uid = await uidOf(m.secret)
    else { conn.close(4400, 'no secret'); return }
    if (!(Number.isInteger(m.pv) && m.pv >= MIN_PV)) { this.send(conn, {type: 'outdated'}); conn.close(4426, 'outdated'); return }
    // Reconnecting again and again doesn't refill a player's budget
    if (!this.spendUid(uid)) { conn.close(4429, 'too many messages'); return }
    if (m.bye) return this.bye(conn, uid, m)
    const nogame = () => { this.send(conn, {type: 'nogame'}); conn.close(4404, 'no such game') }
    const limited = (retryMs, why) => { this.send(conn, {type: 'limited', retryMs: Math.max(0, Math.round(retryMs)), why}); conn.close(4429, 'limited') }
    // The limits couldn't be checked (the limiter failed): closed, so the phone tries again
    // shortly, rather than left waiting for an answer that never comes
    const unsure = err => { console.warn('limits not checked', err?.message); conn.close(1013, 'try again later') }
    const code = this.code ?? conn.meta?.code
    if (code && code.length !== CODE_LEN) return nogame()
    // A game saved before the game server: it starts fresh (as if it had never been)
    if (this.isOld() && !this.wipe()) { conn.close(1013, 'try again later'); return }
    let meta = this.meta()
    const member = !!meta?.members?.includes(uid)
    // Strangers only: someone already in this game always gets back in. A hello that will be a
    // wrong guess (see below) is checked and counted in one call (strike), so a burst of guesses
    // to many codes at once can't all be let through before any of them is counted. A hello to a
    // code that isn't a game is always one, also when it creates: creating is limited to a few an
    // hour anyway, and past that limit a create would otherwise say whether a code is live without
    // ever counting the misses.
    let struck = false
    if (!member) {
      struck = this.load() ? !!(m.create && !m.resume) : true
      let block
      try { block = struck ? await this.gate.strike(conn) : await this.gate.blocked(conn) } catch (err) { return unsure(err) }
      if (block) return limited(block.retryMs, block.why ?? 'guesses')
      meta = this.meta() // the room may have changed while the limiter answered
    }
    // Removed while away (asleep, offline): their phone reconnecting by itself doesn't bring them
    // back; it's told, and asks them. Phones from before pv 3 can't ask, so they come back as before
    // (one that left as the table display wasn't removed by anyone: it's let in)
    if (this.load() && this.g.player(uid)?.hidden && !this.g.player(uid).left && m.pv >= 3 && !m.rejoin) {
      this.send(conn, {type: 'kicked', away: true}); conn.close(4403, 'removed'); return
    }
    const now = this.now()
    let made = false
    // A phone new to a game that exists (see CAPS: join)
    const newcomer = !member && !!this.load() && !this.g.player(uid)
    if (!this.load()) {
      // Only creating makes a room: a code nobody created is refused, so guessing codes finds
      // nothing. resume brings back a game that expired, from this phone's copy; either way it
      // counts against this network's new games. A resume that finds no game is a guess too (a
      // phone brings back few games; a script setting resume mustn't skip the limit on guesses).
      if (!m.create && !struck) this.gate.strike(conn)?.catch?.(() => {})
      if (!m.create && !m.resume) return nogame()
      let wait
      try { wait = await this.gate.create(conn) } catch (err) { return unsure(err) }
      if (wait) return limited(wait.retryMs, 'creates')
      if (!this.load()) {
        this.g = m.resume && m.seed ? Game.fromSeed(m.seed, now) : Game.create({id: now, start: m.start, ledger: m.ledger, now})
        if (this.groupMs) this.g.groupMs = this.groupMs
        this.dirty.all = true
        made = true
      }
    } else if (m.create && !m.resume && !member) {
      // Starting a game whose code is in use: refused, and a wrong guess (it says the code is live)
      if (!struck) this.gate.strike(conn)?.catch?.(() => {})
      this.send(conn, {type: 'taken'}); conn.close(4409, 'code in use'); return
    } else if (newcomer && this.cap('join').left < 1) {
      return limited((1 - this.cap('join').left) * CAPS.join.everyMs, 'joins')
    } else if (m.resume && this.newerCopy(m.seed) && this.cap('rewind').left >= 1 && this.rowsLeft() >= 1) {
      // Brought back from one phone's copy and nothing has happened since: a newer copy wins.
      // Players the room had that the copy hasn't stay, and changes carried into the room from
      // before it came back are carried into this one. Everyone connected gets the whole game
      // again, once it's stored (a save of its own, so it counts as a reset, see CAPS, and needs
      // the room's rows, see ROWS; past either the phone simply joins the game as it is).
      this.cap('rewind').left -= 1
      this.g = Game.fromSeed(m.seed, now, this.g)
      if (this.groupMs) this.g.groupMs = this.groupMs
      this.dirty.all = true; this.dirty.prev = true
      this.hold()
      for (const [id, c] of this.online()) this.send(c, this.welcomeFor(id, 'reload'))
      this.changed({store: true})
    }
    const before = JSON.stringify(this.g.player(uid) ?? null)
    const out = Game.out()
    const player = this.g.join(uid, m.as, m.profile, out)
    if (!player) {
      // A game made just now for this phone (brought back from its copy, without it): not kept,
      // or it would be a game with no members that nobody could start under this code
      if (made) this.discard()
      this.send(conn, {type: 'full'}); conn.close(4413, 'game full'); return
    }
    if (newcomer) this.cap('join').left -= 1
    // (counted once per player per game: a phone waking and reconnecting isn't a new one)
    const first = !(meta?.members ?? []).includes(uid)
    // The room's members and last activity: written only when they change (a phone waking up
    // and reconnecting costs nothing to store), and only for a phone that got in
    const members = meta?.members ?? []
    if (!meta || !members.includes(uid) || now - (meta.active ?? 0) > 60000) {
      if (!members.includes(uid)) members.push(uid)
      // At most 200: those no longer in the game go first, so its players stay members
      let extra = members.length - 200
      const kept = extra > 0 ? members.filter(id => this.g.player(id) || extra-- <= 0) : members
      this.setMeta({schema: SCHEMA, created: meta?.created ?? now, active: now, members: kept.slice(-200)})
    }
    // One connection per id: an older one (another tab, or a dropped connection not yet closed) goes
    const old = this.online().get(uid)
    // A hello held up on the way from a connection older than the one this id has now (one the
    // phone dropped for a new one): the newer one stays, so the phone isn't cut off by itself
    if (old && old !== conn && (old.meta?.at ?? 0) > (conn.meta?.at ?? 0)) { conn.close(4000, 'replaced'); return }
    conn.meta = {...conn.meta, uid}
    if (old && old !== conn) { old.meta = {...old.meta, uid: undefined}; try { old.close(4000, 'replaced') } catch {} }
    this.send(conn, this.welcomeFor(uid))
    if (made) this.note('game', m.resume ? 'resumed' : 'new')
    if (first) this.note('join', player.kind ?? 'phone')
    // The others hear of the player, and of anyone joining changed (a table's seats back, or a
    // long-removed player forgotten to make room)
    const players = {[uid]: this.g.view(uid)}
    for (const id of out.players) players[id] = this.g.view(id)
    for (const id of out.removed) players[id] = null
    this.toAll({type: 'upd', seq: this.g.game.seq, players}, conn)
    if (!old) this.toAll({type: 'join', userId: uid}, conn)
    // Saved only if joining changed anything (a new player, name or art, back after being
    // removed), with the next batch; a new or rebuilt room soon
    if (this.dirty.all || out.players.size || out.removed.length || JSON.stringify(player) !== before) this.changed({now: !!this.dirty.all})
  }

  // A phone that left while offline, saying goodbye: the player leaves as with leave (a table's
  // seats too). The answer is bye whatever happened, so it can't tell anyone whether a code is a
  // game. Never makes a room or welcomes anyone, and isn't a guess; strangers are still held to
  // their network's block, the same for a code that's a game and one that isn't.
  async bye(conn, uid, m) {
    const done = () => { this.send(conn, {type: 'bye'}); conn.close(1000, 'bye') }
    const code = this.code ?? conn.meta?.code
    if (code && code.length !== CODE_LEN) return done()
    if (!this.meta()?.members?.includes(uid)) {
      let block
      try { block = await this.gate.blocked(conn) } catch (err) { console.warn('limits not checked', err?.message); conn.close(1013, 'try again later'); return }
      if (block) { this.send(conn, {type: 'limited', retryMs: Math.max(0, Math.round(block.retryMs)), why: block.why ?? 'guesses'}); conn.close(4429, 'limited'); return }
    }
    if (this.isOld() || !this.load() || !this.g.player(uid)) return done()
    this.touch()
    this.publish(null, uid, this.g.apply(uid, {type: 'leave', as: m.as, ...(okId(m.leaveId) ? {id: m.leaveId} : {}), ...(Array.isArray(m.ops) ? {ops: m.ops} : {})}, this.now()))
    // Still in the game on another connection (another tab): that one's out too
    const other = this.online().get(uid)
    // (told so first: a close alone is a dropped connection to a phone, which joins again)
    if (other && other !== conn) { this.send(other, {type: 'youleft'}); this.later(() => { other.close(1000, 'left'); this.closed(other) }) }
    done()
  }

  // ---------- Players without a phone connection (the local demo's simulated players) ----------
  // They join and act exactly as a phone would, through the same game rules
  botJoin(uid, profile) {
    if (!this.load()) return
    const out = Game.out()
    if (!this.g.join(uid, 'phone', profile, out)) return
    out.players.add(uid)
    this.publish(null, uid, out)
  }
  botAct(uid, msg) {
    if (!this.load() || !this.g.players[uid]) return
    this.publish(null, uid, this.g.apply(uid, msg, this.now()))
  }

  // A connection closed. The player stays in the game; the others hear their phone has gone.
  closed(conn) {
    const uid = conn.meta?.uid
    if (!uid) return
    try { conn.meta = {...conn.meta, uid: undefined} } catch {}
    // They're still here on a newer connection
    if ([...this.conns()].some(c => c !== conn && c.meta?.uid === uid)) return
    this.toAll({type: 'left', userId: uid})
  }
}
