// The game as this phone knows it: what the server last said (the game, every player, the Log),
// with this phone's own changes drawn on top until the server has them. The server carries out
// every change (server/game.js), so there is one total per player, the same everywhere; this
// only makes taps show at once, keeps them through a dropped connection or a refresh, and keeps
// a copy of the game so it shows straight away (and can come back if the server deleted it).
//
// My changes: each tap goes in the outbox, quick taps on one counter adding up, and goes out
// every OPS_MS. A change is 'new' (not sent), 'sent' (no answer yet) or 'acked' (in the server's
// state; kept until the server says it's saved, so a server restart can't lose it). Only new and
// sent ones are drawn on top of the server's state: an acked one is already in it. A change that
// has ever been sent never takes more taps: the server may have it already, and would count the
// grown one as a repeat, losing the extra taps.
//
// Everything else I do (a reset, a roll, my name…) is a control: kept on the phone with its own
// id until the server answers, sent before my changes, and sent again (same id, so it runs once)
// on every connection and whenever an answer is overdue.
import {applyChange, countersOf, maxD, validChange} from '../server/rules.js'
import {undoneSet} from '../server/game.js'
import {ms, store as ls} from './env.js'

export const OPS_MS = 300 // taps go out this often at most
export const RESEND_MS = 4000 // a change with no answer by then goes again (same id: it counts once)
// Just after a welcome, a change to a player the server's game doesn't have waits this long for
// them to appear: after a server restart that lost their joining, my changes to them (sent again)
// can reach the room before they have reconnected, and the server would refuse them for good.
// Past it the change goes anyway (refused if they really left, as before).
export const ABSENT_MS = 10000
export const SNAP_LOG = 120 // Log lines kept in the phone's copy
const KIND = {life: 'l', cmd: 'c'}
// Quick taps on one counter join one Log line within this (as the server groups them; the test
// server's window is half a second, matching the test pages' faster timers)
const GROUP_MS = Math.max(500, ms(2500))

export const S = {code: null, self: null, game: null, players: {}, log: [], offset: 0, welcomed: false}
// {id, to, kind, d, set?, src?, i?, base, tt, st, sent?, at?, mark?, run?, took?}. base: the reset or
// revert it was made after (null: made before this phone had ever heard the game, filled in when sent).
// run: the run of the game it was made in (base is one of its numbers); once acked, the one it's in.
// took: the ids of the changes joined into it (see merge)
let outbox = []
let welcomedAt = 0 // when the latest welcome (or reload) came (see ABSENT_MS)
// Controls: {id, msg, st: 'new'|'sent'|'acked', made, run?, went?, at?, wait?, base?}. An acked one is
// kept until the server says it has saved (it saves most in batches, so a restart could lose one
// it has answered). went: it has been sent at least once, so it may have landed. base (a reset,
// revert or restore): what my taps were made after before it, theirs again if it never lands.
let ctls = []
let sendFn = () => false
let flushTimer = null, saveTimer = null, resendTimer = null
const listeners = new Set()
export const onChange = cb => listeners.add(cb)
const notify = what => listeners.forEach(cb => cb(what))

// This page's id: entries it saves carry it, so two tabs on one game don't wipe each other's
// (see saveNow)
const TAB = Math.random().toString(36).slice(2, 10)
const opsKey = () => `biorhythm:ops:${S.code}`
const ctlKey = () => `biorhythm:ctl:${S.code}`
export const snapKey = code => `biorhythm:snap:${code}`
const uid = () => [...crypto.getRandomValues(new Uint8Array(9))].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 12)
export const serverNow = () => Date.now() + S.offset
const REWIND = new Set(['reset', 'revert', 'restore'])
// Only the newest of these means anything: an older one still waiting is replaced
const LATEST = new Set(['profile', 'mode', 'break', 'push', 'order'])
// Done in the moment: one pressed offline and still not sent a minute later is dropped (a roll
// or a revert arriving an hour later, when the game has moved on, would only confuse)
const MOMENT = new Set(['roll', 'pick', 'revert', 'restore', 'call', 'kick'])
export const MOMENT_MS = 60000
// At most one of these waiting: pressed again while the first hasn't been answered (nothing
// seemed to happen, offline), it's the same press
const ONCE = new Set(['roll', 'pick'])
// The id of my newest reset, revert or restore the server hasn't answered: my taps after it are
// made after it (the server knows where it landed). They go once it has answered: one refused
// 'busy' never ran, so the server wouldn't know it, and would refuse them as made before it.
const myRewind = () => ctls.findLast(c => c.st !== 'acked' && REWIND.has(c.msg.type))?.id ?? null

// How fast changes go to one player: the server takes about 40 in 10 s from one sender to one
// player and refuses the rest as 'busy' (server/game.js). A long backlog (a phone offline through
// half a game) goes out a little slower than that, so it's never refused; one that is refused
// anyway is kept and tried again later. Real time, also in tests: the server's budget is.
const PACE_PER_S = 3, PACE_BURST = 30
const MAX_OPS = 50, MAX_BYTES = 40 * 1024 // one message (the server takes 50 ops, 48 KB)
const pace = {} // to -> {left, at}
function paced(to, now) {
  const b = pace[to] ??= {left: PACE_BURST, at: now}
  b.left = Math.min(PACE_BURST, b.left + (now - b.at) * PACE_PER_S / 1000)
  b.at = now
  return b
}

// ---------- Opening and closing ----------
// Before the server answers, the phone's copy of the game is shown (and my unsent changes)
export function openStore(code, send) {
  S.code = code
  sendFn = send
  const snap = ls.get(snapKey(code), null)
  S.game = snap?.game ?? null
  S.players = snap?.players ?? {}
  S.log = Array.isArray(snap?.log) ? snap.log : []
  S.self = snap?.self ?? null
  S.offset = 0
  S.welcomed = false
  const saved = ls.get(opsKey(), [])
  outbox = Array.isArray(saved) ? saved.filter(o => o && typeof o.id === 'string') : []
  // Anything not known to be saved goes again once connected (the server drops repeats). It keeps
  // its sent flag: it may have landed, so it takes no more taps.
  for (const o of outbox) if (o.st === 'sent') o.st = 'new'
  const savedCtls = ls.get(ctlKey(), [])
  ctls = Array.isArray(savedCtls) ? savedCtls.filter(c => c && typeof c.id === 'string' && c.msg && typeof c.msg.type === 'string') : []
  for (const c of ctls) if (c.st === 'sent') { c.st = 'new'; c.went = true }
  for (const k of Object.keys(pace)) delete pace[k]
  clearInterval(resendTimer)
  resendTimer = setInterval(resend, ms(1000))
  saveNow() // what this page read is its own now (see saveNow)
}
export function closeStore() {
  clearTimeout(flushTimer); flushTimer = null; clearInterval(resendTimer)
  if (S.code) saveNow()
  sendFn = () => false
  S.code = null; S.game = null; S.players = {}; S.log = []; S.self = null; S.welcomed = false
  outbox = []; ctls = []
}
// The connection dropped: nothing goes on the next one until its welcome (the server then says
// which of mine it has, and a reset of mine goes again before the taps made after it)
export function connectionDown() { S.welcomed = false }
export function forgetStore(code) { ls.del(snapKey(code)); ls.del(`biorhythm:ops:${code}`); ls.del(`biorhythm:ctl:${code}`); ls.del(newKey(code)); ls.del(wentKey(code)) }
// The changes sent from this browser, by any of its tabs: id -> the run of the game it went to (null:
// it went as part of another one). Another tab may hold it too and not know it went (see receive).
// The last WENT_MAX, as many as the server remembers.
const wentKey = code => `biorhythm:went:${code}`
const WENT_MAX = 300
const went = () => { const list = ls.get(wentKey(S.code), []); return new Map(Array.isArray(list) ? list.filter(Array.isArray) : []) }
const noteWent = list => { if (list.length) ls.set(wentKey(S.code), [...new Map([...went(), ...list])].slice(-WENT_MAX)) }
// A game this phone is starting that the server hasn't made yet ({start, ledger}): kept until
// the first welcome, so a reload (or Join after a start was refused) starts it again rather than
// asking for a code nobody made, which the server would answer 'No game' (and forget my taps)
const newKey = code => `biorhythm:new:${code}`
export const starting = code => ls.get(newKey(code), null)
export const noteStarting = (code, opts) => ls.set(newKey(code), opts)
export const hasCopy = code => !!ls.get(snapKey(code), null)?.game

// ---------- What the server says ----------
// Returns, for an update, each changed player's record as it was before it
export function receive(m) {
  let before = null
  if (m.type === 'welcome' || m.type === 'reload') {
    // A reload is usually a reset or restore; one that brings a different run of the game (the
    // room was rebuilt from a newer phone's copy) is like a fresh welcome for what it has of mine
    const rebuilt = m.type === 'reload' && !m.ack && S.game?.run && m.game?.run !== S.game.run
    S.game = m.game; S.players = m.players ?? {}; S.log = Array.isArray(m.log) ? m.log : []
    S.self = m.self; S.offset = m.now - Date.now(); S.welcomed = true; welcomedAt = Date.now()
    if (m.type === 'welcome') ls.del(newKey(S.code)) // made: from now on it's joined
    if (m.type === 'welcome' || rebuilt) {
      // Which of mine the server has (it may have restarted and lost some): the rest go again.
      // A game that came back from a phone's copy (it had expired) is a new run: what the old one
      // had confirmed is in that copy already, so it isn't sent again. Nor is a change that went
      // there and had no answer, from this tab or another: it may have landed before the room was
      // lost, and be in the copy (sent again, it would count twice). One that never went is in no
      // copy: it goes now, with the run it was made in, and the server counts it if nothing was
      // reset or reverted since (see baseOf in server/game.js).
      const mine = new Set(m.mine ?? []), gone = went()
      const past = x => x.st === 'acked' && madeBefore(x)
      outbox = outbox.filter(o => !past(o)); ctls = ctls.filter(c => !past(c))
      // It lists only my latest ids: one it answered that was sent before one it lists is in its
      // state too (carried out first), its id only dropped off the list. Sent again, the server
      // couldn't tell it's a repeat and would count it twice.
      const seen = Math.max(0, ...[...outbox, ...ctls].filter(x => mine.has(x.id)).map(x => x.at ?? 0))
      const kept = x => x.st === 'acked' && (x.at ?? Infinity) < seen
      for (const o of outbox) {
        if (mine.has(o.id)) { if (o.st !== 'acked') { o.st = 'acked'; o.mark = m.game.mark; landed(o) } }
        else if (madeBefore(o) && (o.sent || gone.has(o.id)) && gone.get(o.id) !== m.game.run) o.drop = true
        else if (o.st !== 'new' && !kept(o)) o.st = 'new'
      }
      // Controls the server doesn't have go again, first (a repeat is answered without running
      // again). They never landed, so one done in the moment can expire as one never sent.
      for (const c of ctls) if (mine.has(c.id) || kept(c)) { c.st = 'acked'; landed(c) } else { c.st = 'new'; c.went = false }
      // A reset goes as the changes do. A revert or restore made in another run can't be carried
      // out: this one can't go back to that one's lines. What was made after it still counts.
      for (const c of ctls) if (c.st === 'new' && ['revert', 'restore'].includes(c.msg.type) && madeBefore(c)) { c.drop = true; unrewind(c) }
      ctls = ctls.filter(c => !c.drop)
    }
    if (m.ack) acks(m.ack)
    // Changes made before a reset or revert that hasn't reached them: the server will refuse them
    // (it alone can tell for one made in another run, numbered otherwise)
    for (const o of outbox) if (o.st !== 'acked' && Number.isInteger(o.base) && !madeBefore(o) && o.base < (S.game?.rewind ?? 0)) o.drop = true
    outbox = outbox.filter(o => !o.drop)
    notify(m.type)
    flush()
  } else if (m.type === 'upd') {
    before = {}
    for (const [id, p] of Object.entries(m.players ?? {})) {
      before[id] = S.players[id]
      if (p) S.players[id] = p; else delete S.players[id]
    }
    if (m.game) S.game = m.game
    for (const e of m.log ?? []) {
      const k = S.log.findIndex(x => x.n === e.n && !x.p)
      if (k >= 0) S.log[k] = e; else S.log.push(e)
    }
    if (m.dropped) S.log = S.log.filter(e => e.p || !m.dropped.includes(e.n))
    if (m.ack) acks(m.ack)
    // A player back in the game: my changes to them that were waiting for them go now (see ABSENT_MS)
    if (Object.entries(m.players ?? {}).some(([id, p]) => p && !before[id]) && outbox.some(o => o.st === 'new')) later()
    notify({type: 'upd', before})
  } else if (m.type === 'saved') {
    const n = outbox.length + ctls.length
    outbox = outbox.filter(o => !(o.st === 'acked' && o.mark <= m.mark))
    ctls = ctls.filter(c => c.st !== 'acked') // any save after its answer includes it
    if (outbox.length + ctls.length !== n) saveSoon()
    return null
  }
  saveSoon()
  return before
}
// Made in another run of the game than this one: it has come back from a copy since
const madeBefore = x => !!x.run && x.run !== S.game?.run
// The server has it: from now on it's in this run, made after what this one was last reset or
// reverted to (if a restart there loses it, it goes again as that)
const landed = x => { if (x.run !== S.game?.run) { x.run = S.game?.run; if (x.base !== undefined) x.base = S.game?.rewind } }
// The server's answers to my messages: a change it has (kept until saved), or one it refused
// (made before a reset, or not allowed): gone, and the screen shows what's true. One refused
// only because too many came at once ('busy') is kept, and goes again more slowly.
function acks(list) {
  const now = Date.now()
  let anyBusy = false
  for (const a of list) {
    if (!a || typeof a.id !== 'string') continue
    const busy = !a.ok && a.why === 'busy'
    const c = ctls.find(x => x.id === a.id)
    if (c) {
      // Too many at once (resets, rolls…): not carried out, so it goes again a little later, and
      // until it has landed it can still expire like one never sent
      // (when the server says it will be let in, if it says)
      if (busy) {
        c.st = 'new'; c.went = false; c.busy = (c.busy ?? 0) + 1
        c.wait = now + (Number.isFinite(a.retryMs) && a.retryMs >= 0 ? Math.min(a.retryMs, 120000) + 250 : ms(2000) * (1 + Math.min(4, c.busy)))
        anyBusy = true
      }
      else if (a.ok) { c.st = 'acked'; landed(c) }
      else {
        ctls = ctls.filter(x => x !== c)
        // Never ran: taps made after it were made after what came before it. (The server maps a
        // refused one to where the game is now, which may be a reset made meanwhile; the taps'
        // own base lets a reset they never saw drop them.)
        unrewind(c)
      }
      continue
    }
    const o = outbox.find(x => x.id === a.id)
    if (!o) continue
    if (a.ok) { o.st = 'acked'; o.mark = a.mark ?? S.game?.mark ?? 0; landed(o) }
    else if (busy) { o.st = 'new'; paced(o.to, now).left = -1 }
    else outbox = outbox.filter(x => x !== o)
  }
  if (outbox.some(o => o.st === 'new') || ctls.some(c => c.st === 'new')) later()
  if (anyBusy) notify('busy')
}
// A roll, pick, reset, revert or restore of mine waiting because too many came at once: which,
// and when it goes again (ms from now), or null
export function heldBack() {
  const c = ctls.findLast(c => c.st === 'new' && c.busy && (c.wait ?? 0) > Date.now())
  return c ? {type: c.msg.type, sides: c.msg.sides, count: c.msg.count ?? 1, inMs: c.wait - Date.now()} : null
}

// ---------- My changes ----------
// Which counter a change is to (changes to one counter must keep their order; to different ones, needn't)
const counterOf = o => [o.to, o.kind || 'life', o.src ?? '', o.i ?? ''].join('|')
// One that can still take taps: it has never gone, from this tab or another (gone: went()), and was
// made by this page (another tab may hold one read from storage too, and send it as it was)
const canTake = (o, gone) => o.st === 'new' && !o.sent && !o.tab && !gone.has(o.id)
// A change to anyone's counters (mine included): shown at once, sent within OPS_MS
export function change(to, op) {
  if (!validChange(op)) return false
  const base = myRewind() ?? S.game?.rewind ?? null
  const o = {to, kind: op.kind || 'life', d: op.d, ...(op.set !== undefined ? {set: op.set} : {}), ...(op.kind === 'cmd' ? {src: op.src, i: op.i} : {}), ...(op.kind === 'tax' ? {i: op.i} : {}), base, run: S.game?.run}
  // A change that would do nothing (− on poison at 0) isn't kept: it would only cancel a later +
  const shown = S.players[to] ? view(to) : null
  if (shown && sameCounters(applyChange(shown, o), countersOf(shown))) return false
  // Quick taps on the same counter add up into one change (while it has never gone)
  const last = outbox.findLast(x => x.st === 'new')
  if (last && canTake(last, went()) && joins(last, o)) {
    last.d += o.d; last.tt = Date.now()
    if (!last.d) outbox = outbox.filter(x => x !== last)
  } else outbox.push({id: uid(), ...o, tt: Date.now(), st: 'new'})
  if (!flushTimer) flushTimer = setTimeout(flush, ms(OPS_MS))
  saveNow() // at once: a tap just before the page closes must not be lost
  notify('mine')
  return true
}
// (commander damage from a source never counted yet is 0, listed or not)
const flat = c => JSON.stringify([c.life, c.poison, [c.tax[0] || 0, c.tax[1] || 0],
  Object.entries(c.cmd).map(([k, v]) => [k, v?.[0] || 0, v?.[1] || 0]).filter(([, x, y]) => x || y).sort()])
const sameCounters = (a, b) => flat(a) === flat(b)
// Two changes to one counter, made after the same reset, can be one only if that comes to the
// same as making them one after the other. Counters that stop at 0 (poison, commander damage,
// tax) don't add up across a change of direction: at 0, − then + is 1, but −1+1 is nothing. Life
// has no floor that matters (−999), so its taps both ways add up.
// (a life total typed in stays a change of its own: taps before it don't count after it, and taps
// after it go after it)
const joins = (a, b) => counterOf(a) === counterOf(b) && a.base === b.base && a.run === b.run && Math.abs(a.d + b.d) <= maxD(a) && a.set === undefined && b.set === undefined &&
  ((a.kind || 'life') === 'life' || Math.sign(a.d) === Math.sign(b.d))
// Unsent changes to one counter, made after the same reset, become one change before they go,
// even with changes to other counters between them (a long offline backlog: fewer to send)
function merge() {
  const open = new Map() // counter -> the change still taking taps
  const out = [], gone = went()
  for (const o of outbox) {
    const k = counterOf(o), into = open.get(k)
    if (into && canTake(o, gone) && joins(into, o)) {
      into.d += o.d; into.tt = Math.max(into.tt ?? 0, o.tt ?? 0)
      into.took = [...(into.took ?? []), o.id, ...(o.took ?? [])]
      continue
    }
    open.set(k, canTake(o, gone) ? o : null)
    // A life total typed in is also where commander damage to that player stops adding up: the
    // damage takes life too, so one after it can't be moved in front of it
    if (o.set !== undefined) for (const [c, x] of open) if (x && x.to === o.to && x.kind === 'cmd') open.set(c, null)
    out.push(o)
  }
  outbox = out.filter(o => o.d || !canTake(o, gone))
}
function later() { if (!flushTimer) flushTimer = setTimeout(flush, Math.max(ms(OPS_MS), 400)) }
export function flush() {
  clearTimeout(flushTimer); flushTimer = null
  expire()
  merge()
  // Nothing goes on a connection before its welcome (S.welcomed is cleared when one drops)
  if (!S.welcomed) { saveSoon(); return }
  const now = Date.now()
  // Controls first: a reset must reach the server before the taps made after it
  for (const c of ctls) {
    if (c.st !== 'new') continue
    // Held back (busy): a reset, revert or restore holds back what came after it too, or the
    // server would refuse my taps made after it as made before
    if ((c.wait ?? 0) > now) { if (REWIND.has(c.msg.type)) { later(); saveSoon(); return } continue }
    // (a reset says which game it was pressed in: the server refuses one meant for a game since replaced)
    if (!sendFn(c.msg.type === 'reset' ? {...c.msg, base: c.base ?? null, run: c.run} : c.msg)) return
    c.st = 'sent'; c.at = now; c.went = true
  }
  // Pace is spent only on changes that went (one that couldn't go costs nothing)
  let batch = [], bytes = 0, held = false, inBatch = {}
  const send = () => {
    if (!batch.length) return true
    if (!sendFn({type: 'ops', ops: batch.map(({st, sent, mark, at, tab, took, ...o}) => o)})) return false
    noteWent([...batch.flatMap(o => o.took ?? []).map(id => [id, null]), ...batch.map(o => [o.id, S.game?.run])])
    for (const o of batch) { o.st = 'sent'; o.sent = true; o.at = now; paced(o.to, now).left -= 1 }
    batch = []; bytes = 0; inBatch = {}
    return true
  }
  // (made after a reset, revert or restore of mine with no answer yet: they wait for it)
  const unanswered = new Set(ctls.filter(c => c.st !== 'acked' && REWIND.has(c.msg.type)).map(c => c.id))
  // (to a player the game doesn't have, just after a welcome: they wait a little, see ABSENT_MS)
  const absentWait = now - welcomedAt < ms(ABSENT_MS)
  for (const o of outbox) {
    if (o.st !== 'new' || unanswered.has(o.base)) continue
    if (absentWait && !S.players[o.to]) { held = true; continue }
    const b = paced(o.to, now)
    if (b.left - (inBatch[o.to] ?? 0) < 1) { held = true; continue }
    if (o.base == null) { o.base = S.game?.rewind ?? 0; o.run = S.game?.run } // made before this phone had heard the game: after what it says now
    const size = JSON.stringify(o).length + 1
    if (batch.length >= MAX_OPS || bytes + size > MAX_BYTES) if (!send()) break
    batch.push(o); bytes += size; inBatch[o.to] = (inBatch[o.to] ?? 0) + 1
  }
  send()
  if (held || ctls.some(c => c.st === 'new')) later()
  saveSoon()
}
// No answer for a while (a lost answer, or a connection that died quietly): send again
function resend() {
  const now = Date.now()
  let again = expire()
  for (const x of [...ctls, ...outbox]) if (x.st === 'sent' && now - (x.at ?? 0) > ms(RESEND_MS)) { x.st = 'new'; again = true }
  if (again) flush()
}
// In-the-moment controls never sent within MOMENT_MS are dropped (one that went may have landed:
// it's sent again, and the server answers a repeat without carrying it out twice)
function expire() {
  const now = Date.now()
  const gone = ctls.filter(c => MOMENT.has(c.msg.type) && c.st === 'new' && !c.went && now - (c.made ?? now) > ms(MOMENT_MS))
  if (!gone.length) return false
  ctls = ctls.filter(c => !gone.includes(c))
  gone.forEach(unrewind)
  notify('expired')
  saveSoon()
  return true
}
// A reset, revert or restore of mine that never ran: what was made after it was made after what
// came before it (else the server would refuse those taps as made before a reset it never saw)
function unrewind(c) {
  if (!REWIND.has(c.msg.type)) return
  const {base, run} = c.base != null ? c : {base: S.game?.rewind ?? null, run: S.game?.run}
  for (const x of [...outbox, ...ctls]) if (x.base === c.id) { x.base = base; x.run = run }
}
// Anything else (a reset, a roll, my name…): kept until the server answers, and sent now if
// there's a connection (else on the next one). Returns false if it was a repeat and dropped.
export function control(msg) {
  const id = typeof msg.id === 'string' ? msg.id : uid()
  const waiting = ctls.filter(c => c.st !== 'acked')
  // Reset pressed again while my last reset, revert or restore hasn't been answered, with nothing
  // done since (nothing seemed to happen, offline): the same reset, not a second one (which would
  // leave only an empty game to undo back to)
  const rewind = waiting.findLast(c => REWIND.has(c.msg.type))
  if (msg.type === 'reset' && rewind?.msg.type === 'reset' && rewind.msg.start === msg.start && !outbox.some(o => o.base === rewind.id)) return false
  if (ONCE.has(msg.type)) {
    const same = waiting.find(c => c.msg.type === msg.type)
    // (one never sent is replaced by the newer press: the die chosen last)
    if (same?.went) return false
    if (same) ctls = ctls.filter(c => c !== same)
  }
  if (LATEST.has(msg.type)) {
    const old = waiting.filter(c => c.msg.type === msg.type)
    // (back from a break I was called back from, then on another: the end of the first goes too,
    // or to the server they'd be one break, and nobody could call me back from it again)
    const end = msg.type === 'break' && msg.on && S.players[S.self]?.brkCalled && old.findLast(c => !c.msg.on)
    ctls = ctls.filter(c => c === end || !old.includes(c))
    // A break turned on and off again before anything went: nothing to send (one that went may
    // have landed, so the newest still goes)
    if (msg.type === 'break' && !end && old.length && !old.some(c => c.went) && !!S.players[S.self]?.brk === !!msg.on) { saveNow(); notify('mine'); return true }
  }
  ctls.push({id, msg: {...msg, id}, st: 'new', made: Date.now(), run: S.game?.run, ...(REWIND.has(msg.type) ? {base: myRewind() ?? S.game?.rewind ?? null} : {})})
  saveNow()
  flush()
  return true
}
// Leaving: my changes the server may not have yet, to go with the leave (or the goodbye said
// later), so changes I made to other players aren't lost with the rest of the game on this phone.
// Sent ones go too: one that landed is answered as a repeat. (One that never went says its run, in
// case the game has come back as another by the time this is said: see receive.)
export const leftover = () => {
  const gone = went()
  return outbox.filter(o => o.st !== 'acked' && o.d && o.to !== S.self).slice(0, MAX_OPS)
    .map(({st, sent, mark, at, run, tab, took, drop, ...o}) => ({...o, base: o.base ?? S.game?.rewind ?? 0, ...(sent || gone.has(o.id) ? {} : {run})}))
}
// My controls the server hasn't answered yet
export const pending = pred => ctls.filter(c => c.st !== 'acked' && pred(c.msg)).map(c => c.msg)
// A reset, revert or restore of mine that hasn't reached the server
export const rewindPending = () => !!myRewind()
// ---------- Reading the game ----------
// Changes of mine the server doesn't have yet (drawn on top of its state)
const pendingOps = () => outbox.filter(o => o.st !== 'acked')
// A change of mine made after serverAt (the server's clock) still on its way to the server
export const changedSince = serverAt => pendingOps().some(o => (o.tt ?? 0) + S.offset > serverAt)
// Commander damage from this source still on its way to the server
export const dealtPending = src => pendingOps().some(o => o.kind === 'cmd' && o.src === src)
export const sending = () => outbox.some(o => o.st === 'sent' || (o.st === 'new' && S.welcomed)) || ctls.some(c => c.st === 'sent' || (c.st === 'new' && S.welcomed))
export const unsent = () => outbox.some(o => o.st !== 'acked') || ctls.some(c => c.st !== 'acked')
// A player as everyone will see them once my changes land
export function view(id) {
  const p = S.players[id]
  if (!p) return null
  let c = countersOf(p), pend = 0
  for (const o of pendingOps()) if (o.to === id) { c = applyChange(c, o); pend++ }
  return {...p, ...c, pend}
}
// Counters with my changes on their way, from any starting record (mine before the server has it)
export function overlay(id, base) {
  let c = countersOf(base)
  for (const o of pendingOps()) if (o.to === id) c = applyChange(c, o)
  return c
}
export function players() {
  const out = {}
  for (const id of Object.keys(S.players)) out[id] = view(id)
  return out
}
// The Log, newest last: the server's lines, my changes still on their way (provisional), and
// which lines a revert has undone
export function logRows() {
  const undone = undoneSet(S.log.filter(e => !e.p))
  const rows = S.log.map(e => undone.has(e.n) && !e.p ? {...e, x: 1} : {...e})
  const state = {}
  for (const o of pendingOps()) {
    if (!KIND[o.kind]) continue
    const before = state[o.to] ?? countersOf(S.players[o.to] ?? {life: 0})
    const after = applyChange(before, o)
    state[o.to] = after
    const d = after.life - before.life
    if (!d) continue
    const row = {n: Infinity, tt: o.tt, at: serverNow(), k: KIND[o.kind], who: o.to, by: S.self, d, af: after.life,
      wn: S.players[o.to]?.name ?? '', bn: S.players[S.self]?.name ?? '', ...(o.kind === 'cmd' ? {from: o.src, i: o.i} : {}), provisional: true}
    // The server will add it to the newest line if that's mine, on the same counter, moments ago
    // (server/game.js logChange): show it there now, not as a second line for a moment
    const last = rows.findLast(e => !e.p)
    if (last && last.k === row.k && last.who === row.who && last.by === row.by && last.from === row.from && last.i === row.i &&
        !last.x && row.at - last.at < GROUP_MS) Object.assign(last, {d: last.d + d, af: row.af, tt: row.tt, at: row.at})
    else rows.push(row)
  }
  return rows.filter(e => e.p || e.d || !['l', 'c'].includes(e.k))
}

// ---------- The phone's copy ----------
function saveSoon() { if (!saveTimer) saveTimer = setTimeout(saveNow, ms(500)) }
// Two tabs on one game (the server gives the connection to the newest): each saves its own
// changes and controls without dropping the other's. An entry this page made or read at opening
// is its own (written as it has it, or left out once done); any other in the saved list is
// another tab's, and stays. A repeat of one both tabs have is harmless: the server knows the id.
// The copy of the game is only replaced by one at least as recent.
const merged = (key, mine) => {
  const ids = new Set(mine.map(x => x.id))
  const saved = ls.get(key, [])
  const theirs = Array.isArray(saved) ? saved.filter(x => x && x.tab && x.tab !== TAB && !ids.has(x.id)) : []
  return [...mine.map(x => x.tab === TAB ? x : {...x, tab: TAB}), ...theirs]
}
function saveNow() {
  clearTimeout(saveTimer); saveTimer = null
  if (!S.code) return
  ls.set(opsKey(), merged(opsKey(), outbox))
  ls.set(ctlKey(), merged(ctlKey(), ctls))
  const old = ls.get(snapKey(S.code), null)?.game
  const newer = !old || !S.game || old.run !== S.game.run || !(old.seq > S.game.seq)
  if (S.game && newer) ls.set(snapKey(S.code), {game: S.game, players: S.players, log: S.log.filter(e => !e.p).slice(-SNAP_LOG), self: S.self, at: Date.now()})
}
// What brings the game back if the server deleted it: the game and the players, as last seen
// (the game, its players, and the most recent of its Log to read)
export const SEED_LOG = 100
export function seed() {
  const snap = S.code ? ls.get(snapKey(S.code), null) : null
  if (!snap?.game) return null
  const g = snap.game
  const log = (Array.isArray(snap.log) ? snap.log : []).filter(e => e && !e.p).slice(-SEED_LOG).map(({s, ...e}) => e)
  const out = {game: {id: g.id, run: g.run, start: g.start, ledger: g.ledger, seq: g.seq, rewind: g.rewind}, players: snap.players, log}
  // The hello carrying it must fit one message (48 KB): fewer Log lines if need be
  while (log.length && JSON.stringify(out).length > 36 * 1024) log.shift()
  return out
}
// Saved at once when the page goes away or out of sight (the phone may never come back to it)
addEventListener('pagehide', () => saveNow())
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow() })
