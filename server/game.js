// The game itself, kept by the sync server: every player's counters, the game's Log, and every
// change anyone makes. Phones send what the user did and draw what this says, so a player whose
// phone is asleep is changed at once, for everyone, and simply reads the result when it wakes.
// Plain JavaScript with no I/O: the room (server/room-core.js) feeds it messages and saves what
// it returns, on Cloudflare and in the local test server alike.
//
// A room holds:
//   game     {id, run, start, ledger, seq, rewind, mark, roll}
//            run: this copy of the game (a new one when it comes back from a phone's copy, so
//            phones know changes the old one had aren't to be sent again)
//            seq: the last event's number (numbers only grow, across games, in one room)
//            rewind: the number of the last reset, revert or restore. A change made before it
//            (op.base) arrives too late and is dropped, as it would have been undone.
//            mark: counts every change applied, so phones know when theirs has been saved
//   players  {[id]: {kind: 'phone'|'table'|'seat', table?, name, color, commanders, cmdNames,
//            art, life, cmd, poison, tax, brk, brkCalled, hidden, hiddenAt?, joined?, nextSeat?,
//            played?, left?}}
//            joined: the game's seq when this player joined (its Log records from before are an
//            earlier visit's, see recordAt). A table has counters too, kept in step with resets
//            and reverts but never changed otherwise, so it has the game's if it turns into a phone.
//            played: the name of a player who is a table now. left: hidden since they left as
//            that table, not removed by anyone (see leave)
//   log      the current game's events, oldest first (see ev below)
//   prev     the game before the last reset {id, start, log, floor}, so a reset can be undone
//   floor    {n, s} the counters at the oldest event dropped from a very long Log
//   ids      {[sender]: [ids]} the change and message ids recently carried out, so anything sent
//            twice (an answer was lost) counts once
//   rew      {[sender]: {[op id]: rewind}} where each of their resets and reverts landed, so
//            their own taps right after one count as after it
//   built    {run, seq, rewind?, over?} a game brought back from a phone's copy: the copy's run,
//            last event and last reset, revert or restore, to judge changes made in that run by
//            (see baseOf). over: [{run, rewind?}] the games it replaced (see room-core newerCopy),
//            with a rewind if what was done in them counts here too
//   untouched  true from being brought back until anything at all happens (see room-core hello),
//            other than changes made before that, on their way since:
//   carried  [{uid, op}] those, for a newer copy that replaces this one (see carry)
//   push     {[id]: endpoint} where to send a phone a push when it's called back from a break
//            (its browser's push service: see cleanPush). Kept here only, never sent to phones.
//
// An event: {n, at, k, who, by, d, af, ...}
//   k: 'l' life, 'c' commander damage, 'p' poison, 't' tax, 'r' new game or reset, 'rs' restore,
//      'v' revert, 'x' a roll or pick. at: server time. tt: when it was tapped (for the Log).
//   who/wn: whose counters (id and name then), by/bn: who did it, d: the change (life for l and
//   c), af: life after, from/fn and i: the commander that dealt it, to/toAt: a revert's target.
//   s: {[id]: counters} after the event for each player it touched (a restore: everyone; a revert:
//   everyone whose counters it changed;
//   the 'r' of a game brought back: everyone, as the copy had them)
//   old: a line from a phone's copy of the game before it came back. Read only: its counters
//   aren't known, so nothing can go back to it.
//   An event is undone (greyed out in the Log) when a later revert went back past it.
import {LIFE_HI, LIFE_LO, MAX_D, ROLL_DICE_MAX, applyChange, clamp, cleanSpin, countersOf, validChange} from './rules.js'

export const GROUP_MS = 2500 // quick taps on one counter by one person join one Log line
export const LOG_MAX = 3000 // events kept per game; older ones fold into the floor
// Counter records kept in one game's Log (an event holds one per player it touched): past this,
// the oldest events fold into the floor too, so many reverts in a big game can't fill memory
export const RECORDS_MAX = 6000
export const IDS_MAX = 300 // change ids remembered per sender
export const REW_MAX = 20
export const BUDGET = 40, BUDGET_MS = 10000 // changes per sender and target
export const PLAYERS_MAX = 24 // phones, tables and seats shown in one room
// Players kept, removed ones included (they come back with their totals). Past this, the one
// removed longest ago is forgotten for good to make room (see makeRoom).
export const PLAYERS_KEPT = 48
export const SEATS_MAX = 12 // seats per table (shown ones)
export const CMD_MAX = 16 // commanders that have dealt damage to one player
export const LIFE_MIN = 1, LIFE_MAX = 999
export const WELCOME_LOG = 150, WELCOME_PREV = 25
export const SEED_LOG = 100 // Log lines kept from a phone's copy when a game comes back
const CARRIED_MAX = BUDGET // changes kept for a newer copy (see carry): few enough to make them all at once

const ID_RE = /^[\w.-]{1,40}$/
const KIND_OF = {life: 'l', cmd: 'c', poison: 'p', tax: 't'}
// Refusals that say "not now" rather than "no": the phone keeps the change or message and sends
// it again later, so it mustn't be remembered as done (it would be answered dup and never happen)
export const TRANSIENT = new Set(['busy'])
const EVENT_KINDS = new Set(['l', 'c', 'p', 't', 'r', 'rs', 'v', 'x'])

// ---------- Cleaning what phones send ----------
// Names and Log text: no control, zero-width or direction-changing characters
export const cleanText = (s, max = 40) => typeof s === 'string'
  ? s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim().slice(0, max) : ''
export const cleanColor = c => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#9a93ad'
// A phone's push address: only on the browsers' own push services (Chrome, Firefox, Safari,
// Edge), so the server never sends a request anywhere else a phone names
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.notify\.windows\.com)$/
export const cleanPush = e => {
  if (typeof e !== 'string' || e.length > 600) return null
  try { const u = new URL(e); return u.protocol === 'https:' && !u.username && !u.password && !u.port && PUSH_HOSTS.test(u.hostname) ? u.href : null } catch { return null }
}
// Commander art: only an address on Scryfall's image server (phones load the picture from there)
export const scryfallArt = u => typeof u === 'string' && u.length <= 300 && /^https:\/\/cards\.scryfall\.io\/[\w\-./?=&]+$/.test(u) ? u : null
export const okLife = n => Number.isInteger(n) && n >= LIFE_MIN && n <= LIFE_MAX
// Ids index plain objects (players, ids, rew, cmd), so a name every object already has
// (__proto__, constructor, toString…) is never one: as a key it would reach the object's insides
export const okId = id => typeof id === 'string' && ID_RE.test(id) && !(id in Object.prototype) && id !== 'prototype'
const num = (v, lo, hi, d = 0) => Number.isFinite(v) ? clamp(v, lo, hi) : d
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)
// Looking something up by a name a phone sent: only the object's own entries count
const own = (o, k) => isObj(o) && typeof k === 'string' && Object.hasOwn(o, k)

export function cleanProfile(p, kind = 'phone') {
  p = isObj(p) ? p : {}
  const commanders = p.commanders === 2 ? 2 : 1
  const names = Array.isArray(p.cmdNames) ? p.cmdNames : []
  const art = Array.isArray(p.art) ? p.art : []
  return {
    name: cleanText(p.name) || (kind === 'table' ? 'Table' : 'Player'),
    color: cleanColor(p.color),
    commanders,
    cmdNames: [0, 1].map(i => cleanText(names[i], 80) || null),
    art: [0, 1].map(i => scryfallArt(art[i])),
  }
}
// A table display's seating, clockwise around the table: the ids of the phones and seats at it
export const cleanOrder = ids => Array.isArray(ids) ? [...new Set(ids.filter(okId))].slice(0, PLAYERS_MAX) : []
export function cleanCounters(c, start) {
  c = isObj(c) ? c : {}
  const cmd = {}
  if (isObj(c.cmd)) for (const [k, v] of Object.entries(c.cmd).slice(0, CMD_MAX)) {
    if (okId(k)) cmd[k] = [0, 1].map(i => num(Array.isArray(v) ? v[i] : 0, 0, 999))
  }
  return {life: num(c.life, LIFE_LO, LIFE_HI, start), cmd, poison: num(c.poison, 0, 99), tax: [0, 1].map(i => num(Array.isArray(c.tax) ? c.tax[i] : 0, 0, 99))}
}
// A roll or pick in a Log line from a phone's copy
function cleanRoll(r) {
  if (!isObj(r)) return null
  if (r.kind === 'die') {
    const sides = Number.isInteger(r.sides) && r.sides >= 2 && r.sides <= 100 ? r.sides : null
    if (!sides) return null
    const face = x => sides === 2 ? (x === 'Heads' ? 'Heads' : 'Tails') : num(x, 1, sides, 1)
    const count = Number.isInteger(r.count) && r.count >= 2 && r.count <= ROLL_DICE_MAX ? r.count : 1
    const spin = cleanSpin(r.spin), sp = spin ? {spin} : {}
    if (count === 1) return {kind: 'die', sides, result: face(r.result), ...sp}
    if (!Array.isArray(r.results) || r.results.length !== count) return null
    const results = r.results.map(face)
    return {kind: 'die', sides, count, results, result: sides === 2 ? results.filter(x => x === 'Heads').length : results.reduce((a, b) => a + b, 0), ...sp}
  }
  if (r.kind === 'pick') {
    return {kind: 'pick', mode: r.mode === 'opp' ? 'opp' : 'any', id: okId(r.id) ? r.id : '', name: cleanText(r.name),
      ids: Array.isArray(r.ids) ? r.ids.filter(okId).slice(0, PLAYERS_MAX) : [], label: r.label === 'goes first' ? 'goes first' : 'picked',
      ...(okId(r.asker) ? {asker: r.asker, an: cleanText(r.an)} : {})}
  }
  return null
}
// One Log line from a phone's copy (sent without its counters): only known kinds and fields, and
// numbers from before the game came back (seq: the copy's last)
function cleanOldEvent(e, seq) {
  if (!isObj(e) || e.p || !EVENT_KINDS.has(e.k) || !Number.isInteger(e.n) || e.n < 1 || e.n > seq) return null
  const id = v => okId(v) ? v : ''
  const time = v => num(v, 0, 1e14)
  const ev = {n: e.n, at: time(e.at), k: e.k, who: id(e.who), wn: cleanText(e.wn), by: id(e.by), bn: cleanText(e.bn),
    d: num(e.d, -MAX_D, MAX_D), af: num(e.af, LIFE_LO, LIFE_HI), old: 1}
  if (Number.isFinite(e.tt)) ev.tt = time(e.tt)
  if (e.k === 'c') Object.assign(ev, {from: id(e.from), fn: cleanText(e.fn), i: e.i === 1 ? 1 : 0})
  if (e.k === 't') ev.i = e.i === 1 ? 1 : 0
  if (e.k === 'v' || e.k === 'rs') Object.assign(ev, {to: num(e.to, 0, seq), toAt: time(e.toAt)})
  if (e.k === 'x') { const roll = cleanRoll(e.roll); if (!roll) return null; ev.roll = roll }
  if (e.back) ev.back = 1
  return ev
}
const startCounters = start => ({life: start, cmd: {}, poison: 0, tax: [0, 0]})
const copy = c => JSON.parse(JSON.stringify(c))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Which events a later revert went back past (shown greyed out in the Log)
// The Log doesn't list poison and tax lines (nor offer rolls to go back to): going back to just
// after a line keeps those made right after it, up to the next line it does offer
function through(log, to) {
  let k = log.findIndex(e => e.n === to)
  if (k < 0) return to
  while (k + 1 < log.length && ['p', 't', 'x'].includes(log[k + 1].k)) k++
  return log[k].n
}
// A revert puts back the game as it was just after its target, greyed lines included: those it
// went back past are undone, and a line undone before but at or before the target (reverted
// forward to) isn't any more, unless it was already undone just after the target.
export function undoneSet(log) {
  const targets = new Set(log.filter(e => e.k === 'v').map(e => e.to))
  if (!targets.size) return new Set()
  let out = new Set()
  const after = new Map() // target -> what was undone just after it
  for (const e of log) {
    for (const t of targets) if (!after.has(t) && t < e.n) after.set(t, new Set(out))
    if (e.k === 'v') {
      const was = after.get(e.to) ?? new Set()
      out = new Set([...was, ...log.filter(x => x.n > e.to && x.n < e.n).map(x => x.n)])
    }
    for (const t of targets) if (t === e.n) after.set(t, new Set(out))
  }
  return out
}

export class Game {
  // state: what a room saved (or a new game's). Budgets are kept in memory only.
  constructor(state) {
    this.s = state
    this.budgets = new Map()
  }
  static create({id, start, ledger = false, now}) {
    start = okLife(start) ? start : 40
    const game = {id, run: [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(36)).join(''), start, ledger: !!ledger, seq: 1, rewind: 1, mark: 0, roll: null}
    return new Game({game, players: {}, log: [{n: 1, at: now, k: 'r', by: '', bn: '', d: 0, af: start}], prev: null, floor: null, ids: {}, rew: {}, no: {}})
  }
  // What one message (or a join) changed, for the room to send and save:
  //   acks: [{id, ok, mark?, why?, dup?}], players: Set of ids, log: [events added or grown],
  //   removed: [ids], dropped?: [event numbers], game: bool, reset: bool (a new game: everyone
  //   reloads), store: bool (stored before anyone hears of it: it rewrites history, or it's a
  //   roll nobody may see rolled again), now: bool
  //   (saved soon, not with the next batch)
  static out() { return {acks: [], players: new Set(), log: [], game: false, now: false, removed: []} }
  get game() { return this.s.game }
  get players() { return this.s.players }
  get log() { return this.s.log }
  player(id) { return own(this.players, id) ? this.players[id] : undefined }
  idsOf(uid) { return own(this.s.ids, uid) ? this.s.ids[uid] : [] }
  // Why a message of this sender's was refused (no: {uid: {id: why}}), so a resend is told the same
  refusedWhy(uid, id) { const no = this.s.no; return isObj(no) && own(no, uid) && isObj(no[uid]) && own(no[uid], id) ? no[uid][id] : null }
  // A resend of one already answered: answered the same again, never carried out twice
  again(uid, id) { const why = this.refusedWhy(uid, id); return why ? {id, ok: false, why} : {id, ok: true, dup: true} }
  // A message id this sender's already had answered (a resend is answered dup, see apply)
  done(uid, id) { return okId(id) && (this.idsOf(uid).includes(id) || (own(this.s.rew, uid) && own(this.s.rew[uid], id))) }

  // ---------- Players ----------
  // A phone or table connecting: added at the game's starting life, or shown again (with its
  // totals) if it was removed. Its profile (name, colour, art) is updated either way. Returns
  // null when there's no room (PLAYERS_MAX shown). out collects other players it changed.
  join(uid, kind, profile, out = Game.out()) {
    if (!okId(uid)) return null
    kind = kind === 'table' ? 'table' : 'phone'
    const p = this.player(uid)
    if (p) {
      if (p.hidden && this.shownCount() >= PLAYERS_MAX) return null
      // The same browser can be a player in one visit and the table display in another. Its
      // counters were kept in step with resets either way, so as a phone again it has this game's.
      this.turn(p, kind)
      if (isObj(profile)) Object.assign(p, cleanProfile(profile, p.kind))
      p.hidden = false
      delete p.hiddenAt; delete p.left
    } else {
      if (this.shownCount() >= PLAYERS_MAX || !this.makeRoom(out)) return null
      this.fresh(uid, {kind, ...cleanProfile(profile, kind), ...startCounters(this.game.start), brk: null, brkCalled: null, hidden: false, ...(kind === 'table' ? {nextSeat: 1} : {})})
    }
    // A removed table comes back with its seats (as many as there's room for)
    if (this.players[uid].kind === 'table') {
      for (const [id, s] of Object.entries(this.players)) {
        if (s.kind !== 'seat' || s.table !== uid || !s.hidden) continue
        if (this.shownCount() >= PLAYERS_MAX || this.seatsOf(uid).length >= SEATS_MAX) break
        s.hidden = false; delete s.hiddenAt
        out.players.add(id)
      }
    }
    return this.players[uid]
  }
  // A phone that's the table display now, or the other way round
  turn(p, kind) {
    if (p.kind === 'seat') return
    if (p.kind === 'phone' && kind === 'table') p.played = p.name
    p.kind = kind
    if (kind === 'table' && !(Number.isInteger(p.nextSeat) && p.nextSeat > 0)) p.nextSeat = 1
  }
  // A new player (or seat). Records from an earlier visit under the same id (left, then joined
  // again) aren't theirs: joined marks where theirs start.
  fresh(id, p) {
    this.players[id] = {...p, joined: this.game.seq}
    if (this.s.floor?.s && own(this.s.floor.s, id)) delete this.s.floor.s[id]
  }
  shownCount() { return Object.values(this.players).filter(p => !p.hidden).length }
  seatsOf(table) { return Object.values(this.players).filter(p => p.kind === 'seat' && p.table === table && !p.hidden) }
  seatIds(table) { return Object.keys(this.players).filter(k => this.players[k].kind === 'seat' && this.players[k].table === table) }
  // Room for one more: removed players are kept so they come back with their totals, but not
  // without end. The one removed longest ago is forgotten (if they come back, they start afresh).
  makeRoom(out) {
    if (Object.keys(this.players).length < PLAYERS_KEPT) return true
    const hidden = Object.entries(this.players).filter(([, p]) => p.hidden).sort((a, b) => (a[1].hiddenAt ?? 0) - (b[1].hiddenAt ?? 0))
    if (!hidden.length) return false
    this.forget(hidden[0][0], out)
    return Object.keys(this.players).length < PLAYERS_KEPT
  }
  // Gone for good: a player (with a table's seats), what was remembered of their messages, and
  // the commander damage they dealt, from everyone's counters (the life it cost stays lost)
  // (only a table's: one that's a player now leaves its seats, whose players are still at the table)
  forget(id, out) {
    const gone = [id, ...(this.player(id)?.kind === 'table' ? this.seatIds(id) : [])]
    for (const k of gone) {
      if (!own(this.players, k)) continue
      delete this.players[k]
      if (own(this.s.ids, k)) delete this.s.ids[k]
      if (own(this.s.rew, k)) delete this.s.rew[k]
      if (isObj(this.s.no) && own(this.s.no, k)) delete this.s.no[k]
      if (this.s.push && own(this.s.push, k)) delete this.s.push[k]
      if (this.s.floor?.s && own(this.s.floor.s, k)) delete this.s.floor.s[k]
      out.removed.push(k)
    }
    // (a new cmd object: the old one may also be a Log record's, which must keep what it was)
    for (const [pid, p] of Object.entries(this.players)) {
      if (!gone.some(k => own(p.cmd, k))) continue
      p.cmd = Object.fromEntries(Object.entries(p.cmd).filter(([k]) => !gone.includes(k)))
      if (!p.hidden) out.players.add(pid)
    }
  }
  hide(id, now, out) {
    const p = this.players[id]
    p.hidden = true
    p.hiddenAt = now
    out.removed.push(id)
  }
  // Players everyone sees (removed ones are hidden until they come back)
  visible() {
    const out = {}
    for (const [id, p] of Object.entries(this.players)) if (!p.hidden) out[id] = this.view(id)
    return out
  }
  view(id) {
    const p = this.player(id)
    if (!p || p.hidden) return null
    const {nextSeat, hidden, hiddenAt, joined, played, left, ...rest} = p
    // (a table's played goes along for the phones' copies: the game may come back from one)
    return copy(played && p.kind === 'table' ? {...rest, played} : rest)
  }

  // ---------- Messages ----------
  // One message from a connected phone. Returns what changed (see Game.out). A message with an id
  // (every one but ops, whose changes carry their own) is answered with an ack, and if it comes
  // again (its answer was lost) it's answered again without being carried out twice.
  apply(uid, msg, now) {
    const out = Game.out()
    const me = this.player(uid)
    if (!me || !isObj(msg)) return out
    const id = msg.type !== 'ops' && okId(msg.id) ? msg.id : null
    if (id && this.idsOf(uid).includes(id)) { out.acks.push(this.again(uid, id)); return out }
    // Each returns true when done, or why it was refused
    let res
    try {
      switch (msg.type) {
        case 'ops': for (const op of (Array.isArray(msg.ops) ? msg.ops : []).slice(0, 50)) this.op(uid, op, now, out); res = true; break
        case 'profile': res = isObj(msg.profile) ? (Object.assign(me, cleanProfile(msg.profile, me.kind)), out.players.add(uid), true) : 'invalid'; break
        case 'break': res = this.setBreak(uid, !!msg.on, now, out); break
        case 'call': res = this.call(uid, msg.to, out); break
        case 'push': res = this.setPush(uid, msg.endpoint); break
        case 'reset': res = this.rewindOp(uid, id, () => this.reset(uid, msg.start, now, out, msg.base, msg.run), out); break
        case 'revert': res = this.rewindOp(uid, id, () => this.revert(uid, msg.to, now, out), out); break
        case 'restore': res = this.rewindOp(uid, id, () => this.restore(uid, msg.to, now, out), out); break
        case 'mode': this.game.ledger = !!msg.ledger; out.game = true; res = true; break
        case 'roll': res = this.roll(uid, msg, now, out); break
        case 'pick': res = this.pick(uid, msg, now, out); break
        case 'seat': res = this.seat(uid, msg, now, out); break
        // A table's seating, clockwise: phones put their opponents in this order (only a table has one)
        // (only players in the game: phones, and its own seats, not another table's)
        case 'order': res = me.kind === 'table' ? (me.order = cleanOrder(msg.ids).filter(id => {
          const q = this.player(id)
          return q && q.kind !== 'table' && (q.kind !== 'seat' || q.table === uid)
        }), out.players.add(uid), true) : 'invalid'; break
        case 'kick': res = this.kick(uid, msg.to, now, out); break
        // (with the leaver's changes still on their way, carried out first: leaving forgets them on their phone)
        case 'leave': for (const op of (Array.isArray(msg.ops) ? msg.ops : []).slice(0, 50)) this.op(uid, op, now, out); res = this.leave(uid, msg.as, now, out); break
        default: res = 'invalid'
      }
    } catch (err) {
      // Never leave a phone resending something for ever: say it was refused
      out.error = err
      res = 'error'
    }
    if (id) {
      // (leaving forgets the sender's ids along with the sender; a refusal that may not hold
      // later, see TRANSIENT, isn't remembered, so the phone's resend is carried out then)
      if (res !== 'error' && !TRANSIENT.has(res) && this.player(uid)) this.remember(uid, id, res === true ? null : typeof res === 'string' ? res : 'invalid')
      if (!out.acks.some(a => a.id === id)) out.acks.push(res === true ? {id, ok: true} : {id, ok: false, why: typeof res === 'string' ? res : 'invalid'})
    }
    // A game brought back from a copy stays replaceable by a newer copy only until anything happens
    // (for changes, see carry)
    if (this.s.untouched && msg.type !== 'ops' && (out.players.size || out.log.length || out.removed.length || out.game || out.acks.some(a => a.ok && !a.dup))) this.settle()
    return out
  }

  // ---------- Changes to counters ----------
  op(uid, op, now, out) {
    if (!isObj(op) || !okId(op.id)) return
    if (this.idsOf(uid).includes(op.id)) { out.acks.push(this.again(uid, op.id)); return }
    // A refusal is remembered, so the change can never land later (the target back in the game,
    // say) after its phone was told no; except busy, which only means "send it again later"
    const refuse = why => { if (!TRANSIENT.has(why)) this.remember(uid, op.id, why); out.acks.push({id: op.id, ok: false, why}) }
    const to = this.player(op.to)
    const change = {kind: op.kind, d: op.d, ...(op.set !== undefined ? {set: op.set} : {}), ...(op.kind === 'cmd' ? {src: op.src, i: op.i} : {}), ...(op.kind === 'tax' ? {i: op.i} : {})}
    if (!to || to.hidden || to.kind === 'table' || !validChange(change)) return refuse('invalid')
    if (op.kind === 'cmd' && !this.mayDealCmd(uid, op.to, op.src)) return refuse('forbidden')
    // One player's commander damage comes from a bounded number of commanders
    if (op.kind === 'cmd' && !own(to.cmd, op.src) && Object.keys(to.cmd ?? {}).length >= CMD_MAX) return refuse('invalid')
    // Made before the latest reset or revert: it would have been undone, so it doesn't count
    if (this.baseOf(uid, op.base, op.run) < this.game.rewind) return refuse('stale')
    // Too many too fast: the phone keeps it and sends it again later
    if (!this.spend(uid, op.to, now)) return refuse('busy')
    this.remember(uid, op.id)
    this.carry(uid, op)
    const before = countersOf(to)
    const after = applyChange(to, change)
    this.game.mark++
    if (same(before, after)) { out.acks.push({id: op.id, ok: true, mark: this.game.mark}); return }
    Object.assign(to, after)
    out.players.add(op.to)
    const k = KIND_OF[op.kind || 'life']
    const d = k === 'p' ? after.poison - before.poison : k === 't' ? after.tax[op.i] - before.tax[op.i] : after.life - before.life
    const tt = Number.isFinite(op.tt) && Math.abs(op.tt - now) < 86400000 ? op.tt : now
    this.logChange({k, who: op.to, by: uid, d, src: change.src, i: change.i, tt, s: copy(after)}, now, out)
    out.acks.push({id: op.id, ok: true, mark: this.game.mark})
  }
  // Commander damage: dealt by the sender's own commander, recorded on the sender's own counters,
  // or entered by a table; any phone may record it for a seat (a player without a phone)
  mayDealCmd(uid, to, src) {
    const source = this.player(src)
    if (!source || source.kind === 'table') return false
    return src === uid || to === uid || this.player(uid)?.kind === 'table' || source.kind === 'seat'
  }
  // run: the run of the game it was made in (older pages don't say). When that's another, this one
  // has come back from a copy since, and base is a number of that run's. It counts if the copy was
  // of that run (or this game replaced that one: its phone may not have heard) and nothing was
  // reset, reverted or restored after it, in the copy or here since.
  baseOf(uid, base, run) {
    if (typeof base === 'string' && own(this.s.rew, uid) && own(this.s.rew[uid], base)) return this.s.rew[uid][base]
    if (!Number.isInteger(base)) return -1
    if (run == null || run === this.game.run) return base
    const b = this.s.built, from = b && [b, ...(b.over ?? [])].find(x => x.run === run)
    return from && base === from.rewind && this.game.rewind === b.seq + 1 ? this.game.rewind : -1
  }
  // A change to a game that a newer copy may still replace (untouched): one made before it came
  // back leaves it so (else a phone with an old copy and one tap waiting would shut the newer copy
  // out), and is kept, to be made in the newer one too. Any other settles it: this game stays.
  carry(uid, op) {
    if (!this.s.untouched) return
    if (op.run == null || op.run === this.game.run || (this.s.carried?.length ?? 0) >= CARRIED_MAX) { this.settle(); return }
    const {id, to, kind, d, set, src, i, base, run, tt} = op
    ;(this.s.carried ??= []).push({uid, op: {id, to, kind, d, set, src, i, base, run, tt}})
  }
  settle() { this.s.untouched = false; delete this.s.carried }
  // why: it was refused (kept as long as its id is)
  remember(uid, id, why = null) {
    if (!own(this.s.ids, uid)) this.s.ids[uid] = []
    const seen = this.s.ids[uid]
    seen.push(id)
    if (!isObj(this.s.no)) this.s.no = {}
    const no = this.s.no
    if (why) { if (!own(no, uid) || !isObj(no[uid])) no[uid] = {}; no[uid][id] = why }
    else if (own(no, uid) && isObj(no[uid]) && own(no[uid], id)) delete no[uid][id]
    if (seen.length > IDS_MAX) {
      const gone = seen.splice(0, seen.length - IDS_MAX)
      // (a reset, revert or restore's refusal stays while its id is kept there: see rewindOp)
      const rew = own(this.s.rew, uid) ? this.s.rew[uid] : null
      if (own(no, uid) && isObj(no[uid])) for (const x of gone) if (own(no[uid], x) && !seen.includes(x) && !(rew && own(rew, x))) delete no[uid][x]
    }
  }
  spend(uid, to, now) {
    const key = uid + '>' + to
    const b = this.budgets.get(key) ?? {left: BUDGET, at: now}
    b.left = Math.min(BUDGET, b.left + (now - b.at) * BUDGET / BUDGET_MS)
    b.at = now
    // (senders and targets whose budget is full again need no entry: seats come and go)
    if (this.budgets.size > 1000) for (const [k, v] of this.budgets) if (Math.min(BUDGET, v.left + (now - v.at) * BUDGET / BUDGET_MS) >= BUDGET) this.budgets.delete(k)
    this.budgets.set(key, b)
    if (b.left < 1) return false
    b.left -= 1
    return true
  }
  // A new Log line, or the newest one grown when it's the same person tapping the same counter
  // again within moments (nothing else logged in between, so a revert to any line stays exact)
  logChange(e, now, out) {
    const last = this.log.at(-1)
    const names = {wn: this.player(e.who)?.name ?? '', bn: this.player(e.by)?.name ?? ''}
    const from = e.k === 'c' ? {from: e.src, fn: this.player(e.src)?.name ?? '', i: e.i} : e.k === 't' ? {i: e.i} : {}
    // (never into a line from before someone in it joined: that was an earlier visit's)
    const since = id => this.player(id)?.joined ?? -1
    if (last && !last.old && last.k === e.k && last.who === e.who && last.by === e.by && last.from === from.from && last.i === from.i &&
        now - last.at < (this.groupMs ?? GROUP_MS) && last.n > this.game.rewind &&
        last.n > since(e.who) && last.n > since(e.by) && (e.k !== 'c' || last.n > since(e.src))) {
      last.d += e.d
      last.af = e.s.life
      last.at = now
      last.tt = e.tt
      last.s = {[e.who]: e.s}
      // Taps that cancel out leave no line, but only when the counters really are as they were
      // before it (at -999 life, commander damage changes the damage but not the life: d is 0
      // and yet something changed)
      if (!last.d && same(this.recordAt(this.log, this.s.floor, this.game.start, e.who, last.n - 1), e.s)) {
        this.log.pop(); out.dropped = [...(out.dropped ?? []), last.n]; return
      }
      out.log.push(last)
      return
    }
    const ev = {n: ++this.game.seq, at: now, tt: e.tt, k: e.k, who: e.who, by: e.by, ...names, d: e.d, af: e.s.life, ...from, s: {[e.who]: e.s}}
    this.log.push(ev)
    this.trim()
    out.log.push(ev)
    out.game = true
  }
  // A very long game: the oldest lines fold into the floor (their counters are what a revert
  // that far back would need; an earlier visit's records of a player who joined again aren't)
  trim() {
    let cut = this.log.length > LOG_MAX ? this.log.length - LOG_MAX + 100 : 0
    for (let k = this.log.length - 1, recs = 0; k > cut; k--) {
      recs += Object.keys(this.log[k].s ?? {}).length
      if (recs > RECORDS_MAX) { cut = k + 1; break }
    }
    if (!cut) return
    const drop = this.log.splice(0, cut)
    const floor = this.s.floor ?? {n: 0, s: {}}
    for (const e of drop) {
      // (none for a player no longer in the game: forgotten, they'd start afresh if they came back)
      for (const [id, c] of Object.entries(e.s ?? {})) if (this.player(id) && !(e.n <= (this.player(id).joined ?? -1))) floor.s[id] = this.fresher(copy(c), e.n)
      floor.n = e.n
    }
    this.s.floor = floor
  }

  // ---------- Counters at a moment ----------
  // One player's counters just after event n of a game's Log: their latest record at or before n,
  // else the game's start. Only records from since they joined count: a player who left and
  // joined again started afresh at the game's start, so going back to before that gives them the
  // start, not the counters they had on their earlier visit. Commander damage is kept only from
  // sources still in the game, and only what they dealt on their current visit (see fresher).
  // Always a new object, shared with nothing: the same in memory as after a save and load.
  recordAt(log, floor, start, id, n) {
    const since = this.player(id)?.joined ?? -1
    let c = null, at = 0
    for (let k = log.length - 1; k >= 0 && !c; k--) { const e = log[k]; if (e.n <= n && e.n > since && own(e.s, id)) { c = e.s[id]; at = e.n } }
    if (!c && floor && floor.n <= n && floor.n > since && own(floor.s, id)) { c = floor.s[id]; at = floor.n }
    return this.fresher(copy(c ?? startCounters(start)), at)
  }
  // Commander damage in a record made just after event n: only from sources in the game now, who
  // were already in it then. One who left (forgotten, their damage wiped from everyone) and
  // joined again since is a new player: the damage in older records was their earlier visit's.
  fresher(c, n) {
    c.cmd = Object.fromEntries(Object.entries(isObj(c.cmd) ? c.cmd : {}).filter(([k]) => own(this.players, k) && (this.players[k].joined ?? -1) < n))
    return c
  }
  // Every player's counters just after event n (tables included, see players above)
  stateAt(log, floor, start, n) {
    const result = {}
    for (const id of Object.keys(this.players)) result[id] = this.recordAt(log, floor, start, id, n)
    return result
  }

  // ---------- Reset, revert, restore ----------
  // Resets and reverts remember where they landed for their sender, so the sender's own taps
  // sent right after (before hearing back) count as made after it. They rewrite history, so the
  // room stores them before anyone hears of them (out.store).
  rewindOp(uid, id, run, out) {
    // (answered as it was the first time: done, or refused and why)
    if (id && own(this.s.rew, uid) && own(this.s.rew[uid], id)) { const a = this.again(uid, id); out.acks.push(a); return a.ok || a.why }
    const ok = run()
    if (id) {
      if (!own(this.s.rew, uid)) this.s.rew[uid] = {}
      const rew = this.s.rew[uid]
      rew[id] = this.game.rewind
      const keys = Object.keys(rew)
      const no = isObj(this.s.no) && own(this.s.no, uid) && isObj(this.s.no[uid]) ? this.s.no[uid] : null
      if (keys.length > REW_MAX) for (const k of keys.slice(0, keys.length - REW_MAX)) {
        delete rew[k]
        if (no && own(no, k) && !this.idsOf(uid).includes(k)) delete no[k]
      }
    }
    if (ok) out.store = true
    return ok ? true : 'invalid'
  }
  // base: the game the reset was pressed in (as a change's base). Pressed before a reset, revert or
  // restore it hadn't heard of (offline a while, or two players at once), it's refused: it would
  // wipe a game nobody meant to reset.
  reset(uid, start, now, out, base, run) {
    if (base != null && this.baseOf(uid, base, run) < this.game.rewind) return false
    start = okLife(start) ? start : this.game.start
    this.s.prev = {id: this.game.id, start: this.game.start, log: this.log, floor: this.s.floor}
    const n = ++this.game.seq
    this.game.id = now > this.game.id ? now : this.game.id + 1
    this.game.start = start
    this.game.rewind = n
    this.game.roll = null
    for (const [id, p] of Object.entries(this.players)) { Object.assign(p, startCounters(start)); out.players.add(id) }
    this.s.log = [{n, at: now, k: 'r', by: uid, bn: this.player(uid)?.name ?? '', d: 0, af: start}]
    this.s.floor = null
    out.log.push(this.log[0]); out.game = true; out.reset = true
    // A new game: who goes first, picked straight away (two players or more). Every phone shows it
    // as a pick, and marks them until the next thing that happens in the game (app/dice.js)
    this.pickAny(uid, now, out)
    return true
  }
  revert(uid, to, now, out) {
    // Lines from a phone's copy (old) have no counters to go back to
    const first = this.log.find(e => !e.old)?.n ?? 0
    if (!Number.isInteger(to) || to < first || to > this.game.seq || (this.s.floor && to < this.s.floor.n)) return false
    const target = this.log.find(e => e.n === to)
    to = through(this.log, to)
    const state = this.stateAt(this.log, this.s.floor, this.game.start, to)
    // The revert's line keeps only the records it changed: for anyone else, their record from
    // before it still holds (and 48 players' records on every revert would fill memory)
    const s = {}
    for (const [id, c] of Object.entries(state)) if (!same(c, this.recordAt(this.log, this.s.floor, this.game.start, id, this.game.seq))) s[id] = c
    // (players get copies: the Log's record must not change when their counters do)
    for (const [id, c] of Object.entries(state)) { Object.assign(this.players[id], copy(c)); out.players.add(id) }
    const n = ++this.game.seq
    const ev = {n, at: now, k: 'v', by: uid, bn: this.player(uid)?.name ?? '', d: 0, af: 0, to, toAt: target?.tt ?? target?.at ?? now, s}
    this.log.push(ev)
    this.trim()
    this.game.rewind = n
    out.log.push(ev); out.game = true
    return true
  }
  restore(uid, to, now, out) {
    const prev = this.s.prev
    const target = prev && Number.isInteger(to) ? prev.log.find(e => e.n === to) : null
    if (!target || target.old) return false
    to = through(prev.log, to)
    const state = this.stateAt(prev.log, prev.floor, prev.start, to)
    // The game being replaced becomes the one a reset can be undone to
    this.s.prev = {id: this.game.id, start: this.game.start, log: this.log, floor: this.s.floor}
    const n = ++this.game.seq
    this.game.id = now > this.game.id ? now : this.game.id + 1
    this.game.start = prev.start
    this.game.rewind = n
    this.game.roll = null
    for (const [id, c] of Object.entries(state)) { Object.assign(this.players[id], copy(c)); out.players.add(id) }
    this.s.log = [{n, at: now, k: 'rs', by: uid, bn: this.player(uid)?.name ?? '', d: 0, af: 0, to, toAt: target.tt ?? target.at, s: state}]
    this.s.floor = null
    out.log.push(this.log[0]); out.game = true; out.reset = true
    return true
  }

  // ---------- Breaks ----------
  setBreak(uid, on, now, out) {
    const p = this.players[uid]
    if (p.kind === 'table') return 'invalid'
    p.brk = on ? (p.brk ?? now) : null
    p.brkCalled = null
    out.players.add(uid)
    return true
  }
  // Calling someone back from their break: once per break. Their phone also gets a push if it
  // signed up for one (out.push: its address), so it hears of it even locked, with the app paused
  call(uid, to, out) {
    const p = this.player(to)
    if (!p || p.hidden || !p.brk || p.brkCalled || to === uid) return 'invalid'
    p.brkCalled = this.players[uid].name
    out.players.add(to)
    if (this.s.push && own(this.s.push, to)) out.push = this.s.push[to]
    return true
  }
  // A phone's push address (sent when it takes a break, see app/player.js pushSignup)
  setPush(uid, endpoint) {
    const e = cleanPush(endpoint)
    if (!e || this.players[uid].kind !== 'phone') return 'invalid'
    ;(this.s.push ??= {})[uid] = e
    return true
  }

  // ---------- Rolls and picks (the server rolls, so every phone shows the same) ----------
  // Stored before anyone hears the result (out.store), like a reset.
  roll(uid, msg, now, out) {
    const sides = Number.isInteger(msg.sides) && msg.sides >= 2 && msg.sides <= 100 ? msg.sides : null
    // Several at once (count): one roll, the result their total (for coins, how many came up Heads)
    const count = msg.count ?? 1
    if (!sides || !Number.isInteger(count) || count < 1 || count > ROLL_DICE_MAX) return 'invalid'
    const one = () => { const r = rand(sides); return sides === 2 ? (r ? 'Heads' : 'Tails') : 1 + r }
    const results = Array.from({length: count}, one)
    const roll = count === 1 ? {kind: 'die', sides, result: results[0]}
      : {kind: 'die', sides, count, results, result: sides === 2 ? results.filter(x => x === 'Heads').length : results.reduce((a, b) => a + b, 0)}
    // A shorter spin (rolls in a row from the Menu's sheet), so every phone spins as long as the roller's
    const spin = cleanSpin(msg.spin)
    if (spin) roll.spin = spin
    this.logRoll(uid, roll, now, out)
    return true
  }
  // Who goes first after a reset: anyone playing, when there's more than one
  pickAny(uid, now, out) {
    if (this.pickable(null).length >= 2) this.pick(uid, {mode: 'any'}, now, out)
  }
  pickable(asker) {
    return Object.entries(this.players).filter(([id, p]) => !p.hidden && p.kind !== 'table' && id !== asker).map(([id]) => id)
  }
  pick(uid, msg, now, out) {
    const mode = msg.mode === 'opp' ? 'opp' : 'any'
    const asker = mode === 'opp' ? (this.player(msg.asker) ? msg.asker : uid) : null
    const ids = this.pickable(asker)
    if (!ids.length) return 'invalid'
    const id = ids[rand(ids.length)]
    // Before anyone's life has changed, a random player is who goes first
    const label = mode === 'any' && !this.log.some(e => ['l', 'c', 'v'].includes(e.k)) ? 'goes first' : 'picked'
    this.logRoll(uid, {kind: 'pick', mode, id, ids, label, ...(asker ? {asker, an: this.player(asker)?.name ?? ''} : {})}, now, out)
    return true
  }
  logRoll(uid, roll, now, out) {
    const ev = {n: ++this.game.seq, at: now, k: 'x', by: uid, bn: this.player(uid)?.name ?? '', d: 0, af: 0, roll: {...roll, ...(roll.id ? {name: this.player(roll.id)?.name ?? ''} : {})}}
    this.log.push(ev)
    this.trim()
    this.game.roll = ev.n
    // Stored before anyone sees it: a restart in between would roll again, differently
    out.log.push(ev); out.game = true; out.store = true
  }

  // ---------- A table's own seats (players without a phone) ----------
  seat(uid, msg, now, out) {
    const t = this.players[uid]
    if (msg.act === 'add') {
      if (t.kind !== 'table') return 'forbidden'
      if (this.seatsOf(uid).length >= SEATS_MAX || this.shownCount() >= PLAYERS_MAX || !this.makeRoom(out)) return 'full'
      // A new number each time (a seat's id is never used again: the Log's records under it are
      // the old seat's), and never one in use, even if the count went missing
      let k = Number.isInteger(t.nextSeat) && t.nextSeat > 0 ? t.nextSeat : 1
      while (own(this.players, `${uid}.s${k}`)) k++
      t.nextSeat = k + 1
      const id = `${uid}.s${k}`
      this.fresh(id, {kind: 'seat', table: uid, ...cleanProfile({name: msg.name, color: msg.color}), ...startCounters(this.game.start), brk: null, brkCalled: null, hidden: false})
      out.players.add(id); out.added = id
      return true
    }
    // A seat is its table's: the browser that added it may rename or remove it, also after it
    // has come back as a phone (or its seats could never go)
    const s = this.player(msg.seat)
    if (s?.kind !== 'seat' || s.table !== uid) return 'forbidden'
    if (msg.act === 'rename') { s.name = cleanText(msg.name, 16) || s.name; out.players.add(msg.seat) }
    else if (msg.act === 'color') { s.color = cleanColor(msg.color); out.players.add(msg.seat) }
    else if (msg.act === 'remove') this.forget(msg.seat, out)
    else return 'invalid'
    return true
  }

  // ---------- Leaving ----------
  // Removed by another player: hidden everywhere; if they come back they show up again
  kick(uid, to, now, out) {
    const p = this.player(to)
    if (!p || to === uid || p.hidden) return 'invalid'
    // A table's seats are its own to remove, unless it's gone (removed, left, or a phone now)
    if (p.kind === 'seat') { const t = this.player(p.table); if (t && !t.hidden && t.kind === 'table') return 'forbidden' }
    this.hide(to, now, out)
    if (p.kind === 'table') for (const [id, s] of Object.entries(this.players)) if (s.kind === 'seat' && s.table === to && !s.hidden) this.hide(id, now, out)
    return true
  }
  // Leaving on purpose: gone for good (a table takes its seats with it). Saved soon: a player who
  // left mustn't come back through a restart. But a table that was a player before only stops being
  // the table: it's hidden, as if removed, so as a player again they have their totals.
  // as: what the phone was as it left, if it couldn't say so then (a goodbye, see room-core bye)
  leave(uid, as, now, out) {
    const p = this.players[uid]
    if (as === 'phone' || as === 'table') this.turn(p, as)
    if (p.kind === 'table' && p.played) {
      for (const id of this.seatIds(uid)) this.forget(id, out)
      Object.assign(p, {kind: 'phone', name: p.played, left: true})
      this.hide(uid, now, out)
    } else this.forget(uid, out)
    out.now = true
    return true
  }

  // ---------- What a phone is sent when it connects ----------
  welcome(uid) {
    const strip = e => { const {s, ...rest} = e; return rest }
    const prev = (this.s.prev?.log ?? []).filter(e => e.k !== 'p' && e.k !== 't').slice(-WELCOME_PREV).map(e => ({...strip(e), p: 1}))
    return {
      game: {...this.game, prevId: this.s.prev?.id ?? null, prevStart: this.s.prev?.start ?? null, floor: this.s.floor?.n ?? 0},
      players: this.visible(),
      log: [...prev, ...this.log.slice(-WELCOME_LOG).map(strip)],
      mine: [...this.idsOf(uid)].slice(-100),
    }
  }

  // ---------- Coming back from a phone's copy (the room expired) ----------
  // seed: {game: {id, run, start, ledger, seq, rewind}, players, log (recent lines, without counters)}.
  // Only checked values are kept; anything odd falls back to a fresh game's. was: the game this
  // one replaces (from an older copy): its players the copy hasn't got are added, and the changes
  // carried into it (see carry) are made in this one too.
  static fromSeed(seed, now, was = null) {
    seed = isObj(seed) ? seed : {}
    const g = isObj(seed.game) ? seed.game : {}
    const start = okLife(g.start) ? g.start : 40
    const game = Game.create({id: Number.isFinite(g.id) && g.id > 0 ? g.id : now, start, ledger: !!g.ledger, now})
    const players = isObj(seed.players) ? Object.entries(seed.players).slice(0, PLAYERS_MAX) : []
    // A seat stays with the browser that added it, also when that's a phone now (see seat), or one
    // that has left (see leave): its id starts with that browser's
    const owners = new Set(players.filter(([id, p]) => okId(id) && isObj(p) && p.kind !== 'seat').map(([id]) => id))
    for (const [id, p] of players) {
      if (!okId(id) || !isObj(p)) continue
      const kind = ['phone', 'table', 'seat'].includes(p.kind) ? p.kind : 'phone'
      if (kind === 'seat' && !owners.has(p.table) && !(okId(p.table) && id.startsWith(p.table + '.s'))) continue
      game.players[id] = {kind, ...(kind === 'seat' ? {table: p.table} : {}), ...cleanProfile(p, kind), ...cleanCounters(p, start),
        brk: Number.isFinite(p.brk) ? p.brk : null, brkCalled: cleanText(p.brkCalled) || null, hidden: false,
        ...(kind === 'table' ? {nextSeat: 100, ...(cleanText(p.played, 16) ? {played: cleanText(p.played, 16)} : {}), ...(Array.isArray(p.order) ? {order: cleanOrder(p.order)} : {})} : {})}
    }
    const added = new Set()
    for (const [id, p] of Object.entries(was?.players ?? {})) {
      // (in this game from its first line: their joined is the replaced game's numbering)
      if (okId(id) && isObj(p) && !own(game.players, id) && Object.keys(game.players).length < PLAYERS_KEPT) { const {joined, ...rest} = p; game.players[id] = rest; added.add(id) }
    }
    const seq = Number.isInteger(g.seq) && g.seq > 0 && g.seq < 1e9 ? g.seq : 1
    game.game.seq = seq + 1
    game.game.rewind = seq + 1
    // The copy's Log comes back as lines to read: their counters aren't known, so they can't be
    // gone back to. The new game's first line holds everyone's counters as the copy had them, so
    // a revert to it (or later) puts back those, not the starting life.
    const seen = new Set()
    // (only lines near the copy's end: the Log is saved 100 numbers to a row, so lines spread over
    // many numbers would each cost a row of their own)
    const old = (Array.isArray(seed.log) ? seed.log.slice(-SEED_LOG) : []).map(e => cleanOldEvent(e, seq))
      .filter(e => e && e.n > seq - 2 * SEED_LOG && !seen.has(e.n) && seen.add(e.n)).sort((a, b) => a.n - b.n)
    const s = {}
    for (const [id, p] of Object.entries(game.players)) s[id] = copy(countersOf(p))
    game.s.log = [...old, {n: seq + 1, at: now, k: 'r', by: '', bn: '', d: 0, af: start, back: 1, s}]
    // (a copy from an older page doesn't say its rewind: it's the newest such line, if that's in it)
    const rewind = Number.isInteger(g.rewind) && g.rewind > 0 && g.rewind <= seq ? g.rewind : old.findLast(e => ['r', 'v', 'rs'].includes(e.k))?.n
    game.s.built = {run: typeof g.run === 'string' ? g.run.slice(0, 40) : '', seq, rewind}
    game.s.untouched = true
    if (was) {
      // (nothing was reset, reverted or restored between its copy and this one)
      const b = was.s.built, same = rewind && b?.run === game.s.built.run && b.rewind === rewind
      game.s.built.over = [...(b?.over ?? []), {run: was.game.run, rewind: was.game.rewind}].slice(-20).map(o => same ? o : {run: o.run})
      // (to a player added from it above: in their counters already)
      for (const {uid, op} of was.s.carried ?? []) if (!added.has(op.to)) game.op(uid, op, now, Game.out())
    }
    return game
  }
}

const rand = n => crypto.getRandomValues(new Uint32Array(1))[0] % n
