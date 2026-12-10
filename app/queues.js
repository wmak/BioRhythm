// Changes to other players: queued, sent to the phone that owns the total, retried, and
// shown at once. Also the other direction: requests from other phones to change mine.
import {CHANGES, kindOf, validChange, applyChange} from '../rules.js'
import {$, ms, obs, store} from './env.js'
import {CMD_SOURCES_MAX, currentEpoch, forgetSeen, peerIds, peerVal, playerRec, tableSeatsOf} from './peers.js'
import {adjust, applyOp, applyRevert, catchingUp, cleanRevert, heldTap, me, myRevert, queued, redraw, role, room, roomCode, selfUserId} from './sync.js'
import {isLocal, tableMode} from './table.js'

// Changes to other players. Life taps first add up in `pending` (so rapid taps go as one change);
// then every change waits in `ops`, in order, each with a fixed request id. The owner's phone
// applies each id once, so a retry after a lost reply can't double-apply it (#2), and another
// phone (or the table) can deliver it for me while I'm asleep (see relayQueued). Anything
// unconfirmed survives a refresh (#3) and is retried until confirmed or refused (#10).
// The rules for every kind of change (CHANGES, validChange, applyChange) live in rules.js,
// shared with the demo's simulated players.

export const pending = new Map() // userId -> life change not yet given an id
const pendingAt = new Map() // userId -> when the last tap was added
export const settled = new Map() // userId -> [{rid, op, at}] confirmed changes not yet in their published record
export const ops = new Map() // userId -> [{kind, d, src, i, rid, epoch, rv}], sent one at a time
// Every change I've asked of a player that their published record doesn't include yet, oldest
// first. A change whose reply hasn't arrived may already be in their record (the record can
// overtake the reply), so each counts only while their record doesn't list its id.
export function unconfirmed(id) {
  const seen = playerRec(id)?.rids || []
  const done = (settled.get(id) || []).filter(x => !seen.includes(x.rid) && Date.now() - x.at < 15000)
  if (done.length) settled.set(id, done); else settled.delete(id)
  const out = done.map(x => x.op)
  for (const op of ops.get(id) || []) if (!seen.includes(op.rid)) out.push(op)
  if (pending.get(id)) out.push({kind: 'life', d: pending.get(id)})
  return out
}
// A change as it travels: only the fields its kind uses
const wireOp = op => ({kind: kindOf(op), d: op.d, ...(op.kind === 'cmd' ? {src: op.src} : {}), ...(op.kind === 'cmd' || op.kind === 'tax' ? {i: op.i} : {})})
// Changes other phones (and the table) have queued for a player, as they published them. Without
// these, a change queued for a sleeping player shows only on the phone that made it; with them,
// every phone and the table shows it at once. Each counts until the player's record lists its id.
// The player's own phone never counts them: its total is the real one.
export const QUEUED_TARGETS = 8, QUEUED_PER_TARGET = 20
function othersQueue(from, id, p) {
  const list = peerVal('queued', from)?.[id]
  if (!Array.isArray(list)) return []
  const seen = p?.rids || []
  return list.slice(0, QUEUED_PER_TARGET).filter(op => op && typeof op === 'object' && validChange(op) &&
    (op.rid == null || (RID_RE.test(op.rid) && !seen.includes(op.rid))) &&
    (!p?.epoch || op.epoch === p.epoch)) // made in another game than the one they're in
}
export function queuedByOthers(id, p) {
  if (id === selfUserId) return []
  const out = [], rids = new Set()
  for (const from of peerIds('queued')) {
    if (from === selfUserId || from === id) continue
    for (const op of othersQueue(from, id, p)) {
      if (op.rid && rids.has(op.rid)) continue
      if (op.rid) rids.add(op.rid)
      out.push(wireOp(op))
    }
  }
  return out
}
// What I've queued for each player, published so the others can show it, and deliver it (see above)
function myQueued() {
  const out = {}, epoch = currentEpoch()
  const ids = [...new Set([...settled.keys(), ...ops.keys(), ...pending.keys()])].slice(0, QUEUED_TARGETS)
  for (const id of ids) {
    const list = []
    for (const x of settled.get(id) || []) if (Date.now() - x.at < 15000) list.push({...wireOp(x.op), rid: x.rid, epoch: x.op.epoch ?? epoch})
    for (const op of ops.get(id) || []) list.push({...wireOp(op), rid: op.rid, epoch: op.epoch, ...(op.rv ? {rv: op.rv} : {})})
    if (pending.get(id)) list.push({kind: 'life', d: pending.get(id), epoch})
    if (list.length) out[id] = list.slice(-QUEUED_PER_TARGET)
  }
  return Object.keys(out).length ? out : null
}
let queuedTimer = null
function putQueued() {
  if (!queued) return
  const v = myQueued()
  if (JSON.stringify(v) !== JSON.stringify(queued.get(selfUserId) ?? null)) return queued.set(v)
}
export function publishQueued() {
  clearTimeout(queuedTimer)
  queuedTimer = setTimeout(() => { Promise.resolve(putQueued()).catch(() => {}) }, ms(120))
}
// Leaving: give every waiting tap an id and publish at once, so the others can deliver them
export async function sealAndPublish() {
  for (const id of [...pending.keys()]) sealPending(id, true)
  saveOutbox()
  clearTimeout(queuedTimer)
  try { await putQueued() } catch {}
}
// A player's record as it will be once queued changes land (mine and other phones'), so taps show
// at once and never jump back while the network catches up. pend: those changes; queuedLife: their
// net life change.
export function project(id, p) {
  if (!p) return p
  const pend = [...queuedByOthers(id, p), ...unconfirmed(id)]
  if (!pend.length) return p
  const s = pend.reduce(applyChange, p)
  return {...p, ...s, pend, queuedLife: pend.filter(op => kindOf(op) === 'life').reduce((n, op) => n + op.d, 0)}
}
export const outboxKey = () => `biorhythm:outbox:${roomCode}`
export function saveOutbox() {
  if (!roomCode) return
  store.set(outboxKey(), {pending: [...pending], ops: [...ops].map(([id, list]) => [id, [...list]])})
  publishQueued()
}
// Everything queued for other players belongs to the game it was made in
export function clearQueues() {
  pending.clear(); pendingAt.clear(); ops.clear(); settled.clear(); saveOutbox()
}
// A player who left for good: drop what was queued for them
export function forgetQueues(id) {
  pending.delete(id); pendingAt.delete(id); ops.delete(id); settled.delete(id); saveOutbox()
}
export function loadOutbox() {
  const o = store.get(outboxKey(), null)
  pending.clear(); pendingAt.clear(); ops.clear(); settled.clear()
  for (const [id, d] of o?.pending ?? []) pending.set(id, d)
  for (const [id, list] of o?.ops ?? []) ops.set(id, list)
  // Saved by an older version: its one life change in flight goes first
  for (const [id, x] of o?.outbox ?? []) if (x?.rid) ops.set(id, [{kind: 'life', d: x.d, rid: x.rid, epoch: x.epoch, rv: x.rv}, ...(ops.get(id) ?? [])])
  publishQueued()
}
// One request to another phone, timed as a span: how long phone-to-phone changes take, and how
// they end (applied, refused, later, or no answer)
export const askPeer = (kind, send) => obs.span('adjust.request', {op: 'p2p.request', 'change.kind': kind, 'app.mode': tableMode ? 'table' : 'player'}, async span => {
  let res, outcome = 'timeout'
  try { res = await send(); outcome = res === true ? 'applied' : res === false ? 'refused' : res === 'later' ? 'later' : 'no_answer' }
  finally { span?.setAttribute?.('change.outcome', outcome) }
  return res
})
export const newRid = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('')
export const RID_RE = /^[0-9a-f]{16}$/
// Each change carries the game it was made in and the last revert its sender had applied, so
// the owner can refuse a change made before a reset or revert that it has since applied (#2)
export const stamp = () => ({rid: newRid(), epoch: me?.epoch || currentEpoch(), rv: myRevert()})
// The connection of the phone that owns a player's total (its user id, with the sync server)
export const peerOf = id => Object.entries(room?.getPeers() ?? {}).filter(([, p]) => p.userId === id).map(([pid]) => pid).at(-1)

// Both return false when the change has to wait because this phone is still catching up
export function sendAdjust(id, d) {
  if (!Number.isInteger(d) || !d) return
  if (catchingUp()) { heldTap(); return false }
  pending.set(id, (pending.get(id) ?? 0) + d)
  pendingAt.set(id, Date.now())
  saveOutbox()
  redraw()
  flushPending(id)
}
// Give the taps waiting for a player an id, so they can be sent (and delivered by others). While
// a change to them is on its way, more taps keep adding up and go next as one. While they're
// asleep, taps add up until there's a pause, then wait with an id.
function sealPending(id, force = false) {
  let d = pending.get(id)
  if (!d) return
  const list = ops.get(id) ?? []
  if (!force && (peerOf(id) ? list.sending : Date.now() - (pendingAt.get(id) ?? 0) < ms(1000))) return
  while (d) {
    // Never ask for more than the receiver accepts in one go; the rest goes as further changes
    const part = Math.max(-200, Math.min(200, d))
    list.push({kind: 'life', d: part, ...stamp()})
    d -= part
  }
  pending.delete(id); pendingAt.delete(id)
  ops.set(id, list)
  saveOutbox()
}
export function flushPending(id) {
  if (!adjust || (!me && !tableMode)) return
  sealPending(id)
  flushOps(id)
}
export function sendOp(id, op) {
  if (catchingUp()) { heldTap(); return false }
  sealPending(id, !ops.get(id)?.sending) // taps made before this change go before it
  const list = ops.get(id) ?? []
  list.push({...op, ...stamp()})
  ops.set(id, list)
  saveOutbox()
  redraw()
  flushOps(id)
}
export async function flushOps(id) {
  const list = ops.get(id)
  if (!list?.length || !adjust || list.sending) return
  const op = list[0]
  // Their record already lists it: it landed, even if the reply was lost or late, or another
  // phone delivered it for me
  const landed = () => (playerRec(id)?.rids || []).includes(op.rid)
  const peer = peerOf(id)
  if (!peer && !landed()) return
  list.sending = true
  let res
  if (landed()) res = true
  else try { res = await askPeer(kindOf(op), () => adjust.request({to: id, ...wireOp(op), rid: op.rid, epoch: op.epoch, rv: op.rv}, {target: peer, timeoutMs: ms(3000)})) } catch {}
  if (res !== true && res !== false && landed()) res = true
  list.sending = false
  if (ops.get(id) !== list) return // replaced by a reset, revert or reload meanwhile (#3)
  // true = applied (or already applied); false = refused for good; anything else = try again later.
  // Confirmed, but the owner's new total may arrive a moment later: keep showing it until then.
  if (res === true) settled.set(id, [...(settled.get(id) || []), {rid: op.rid, op, at: Date.now()}])
  if (res === true || res === false) list.shift()
  if (!list.length) ops.delete(id)
  saveOutbox()
  redraw()
  if (res === true) flushPending(id) // the next change, and any taps that added up meanwhile
}

// Delivering for others. A change waits for its sender and its player to be awake at the same
// time, which can take long at a real table where phones sleep all the time (or never happen, if
// the sender left). Every phone publishes its queue (see myQueued), so whoever is awake with the
// player delivers what an absent sender queued: the table if there is one, else any phone. Each
// change has its id, so the player applies it once however many phones deliver it. Commander
// damage from a phone can only come from that phone (see onAdjustRequest), so only the table,
// which may record damage for anyone, delivers it for others.
const relayTried = new Map() // rid -> when I last tried to deliver it (or Infinity: refused)
async function relayQueued() {
  if (!adjust || (!me && !tableMode) || !selfUserId) return
  const online = new Set(Object.values(room?.getPeers() ?? {}).map(p => p.userId))
  if (!tableMode && [...online].some(u => role?.get(u) === 'table')) return // the table does it
  const now = Date.now(), epoch = currentEpoch()
  for (const from of peerIds('queued')) {
    if (from === selfUserId || online.has(from)) continue // its sender is here and delivers its own
    const q = peerVal('queued', from)
    if (!q || typeof q !== 'object' || Array.isArray(q)) continue
    let waiting = 0
    for (const to of Object.keys(q).slice(0, QUEUED_TARGETS)) {
      const rec = playerRec(to)
      const list = othersQueue(from, to, rec).filter(op => op.rid && op.epoch >= epoch)
      waiting += list.length
      const peer = to !== selfUserId && peerOf(to)
      if (!peer) continue
      for (const op of list) {
        if (op.kind === 'cmd' && !tableMode) continue
        if (now - (relayTried.get(op.rid) ?? 0) < ms(6000)) continue
        relayTried.set(op.rid, now)
        let res
        try { res = await askPeer(kindOf(op), () => adjust.request({to, ...wireOp(op), rid: op.rid, epoch: op.epoch, rv: op.rv, for: from}, {target: peer, timeoutMs: ms(3000)})) } catch {}
        if (res === false) relayTried.set(op.rid, Infinity)
        if (res !== true && res !== false) break // they're busy or gone: keep the order, try again later
      }
    }
    // Everything it queued has landed (or belongs to an old game): stop remembering it
    if (!waiting) forgetSeen('queued', from)
  }
  if (relayTried.size > 500) for (const [rid, at] of relayTried) if (now - at > 60000) relayTried.delete(rid)
}

// Retry queued changes every few seconds (covers a peer that dropped mid-request)
setInterval(() => {
  if (!room) return
  for (const id of new Set([...pending.keys(), ...ops.keys()])) flushPending(id)
  relayQueued()
}, ms(3000))

// Request ids I've already applied, so a resent change is confirmed without applying it twice
export const appliedKey = () => `biorhythm:applied:${roomCode}`
export function alreadyApplied(rid, peek = false) {
  const list = store.get(appliedKey(), [])
  if (list.includes(rid)) return true
  if (peek) return false
  list.push(rid)
  store.set(appliedKey(), list.slice(-300))
  return false
}
// How many changes another phone may ask of me: BUDGET per BUDGET_MS, refilled steadily. Far
// above what fast tapping sends (taps are batched), far below what a script could.
export const BUDGET = 40, BUDGET_MS = 10000
export const budgets = new Map() // userId -> {left, at}
export function spendBudget(id) {
  const now = Date.now()
  const b = budgets.get(id) ?? {left: BUDGET, at: now}
  b.left = Math.min(BUDGET, b.left + (now - b.at) * BUDGET / BUDGET_MS)
  b.at = now
  budgets.set(id, b)
  if (b.left < 1) return false
  b.left -= 1
  return true
}
// The request ids in my published total, kept per sender (the last few each), so one busy
// sender can't push out another's before it has seen them. Saved, so a refresh keeps them.
// A sender stops counting a change once it sees its id here; an id that dropped out before the
// sender saw it would be counted again for a while, so each sender's list is kept well above
// what it can send between two of my records (its budget is 40 per 10 s).
export let ridLog = {}
export const setRidLog = v => { ridLog = v }
export const RIDS_PER_SENDER = 25
export const RIDS_MAX = 12 * RIDS_PER_SENDER
export function noteRid(from, rid) {
  const list = [...(ridLog[from] || []), rid].slice(-RIDS_PER_SENDER)
  ridLog = {...ridLog, [from]: list}
  const senders = Object.keys(ridLog)
  if (senders.length > 12) delete ridLog[senders[0]]
  me.rids = Object.values(ridLog).flat()
}

// Another phone (or the table) asks me to change my own total or counters.
// true = applied (or already applied), false = refused for good, 'later' = ask again later.
export function onAdjustRequest(msg, ctx) {
  if (!me || !msg || typeof msg !== 'object') return false
  if (!selfUserId) return 'later' // I don't know my own id yet (#9)
  if (msg.to !== selfUserId || (msg.kind && !Object.hasOwn(CHANGES, msg.kind)) || !validChange(msg)) return false
  if (!RID_RE.test(msg.rid ?? '')) return false // #5: ids are always 16 hex characters
  if (!Number.isInteger(msg.epoch) || msg.epoch <= 0) return false // #6
  if (msg.epoch < me.epoch) return false // made for a game that has since been reset
  if (msg.epoch > me.epoch) return 'later' // I haven't caught up with that reset yet
  if (msg.kind === 'cmd') {
    // #5, H2: a phone can only deal damage from its own commander. The table can record it for
    // any player, or for one of its own seats, but only a seat it has published.
    const fromTable = role?.get(ctx.userId) === 'table'
    const ok = msg.src === ctx.userId ||
      (fromTable && (isLocal(msg.src) ? tableSeatsOf(ctx.userId).some(t => t.id === msg.src) : !!playerRec(msg.src)))
    if (!ok) return false
    // A record can only hold so many sources: a new one past the limit is refused
    if (!me.cmd[msg.src] && Object.keys(me.cmd).length >= CMD_SOURCES_MAX) return false
  }
  // #2: the sender had seen a revert I haven't yet: apply it first. A change made before a
  // revert I've applied belongs to the game as it was, so it's refused.
  const rv = cleanRevert(msg.rv)
  const theirs = rv?.epoch === me.epoch ? rv : null
  if (theirs && theirs.at > (me.revertAt ?? 0)) applyRevert(theirs)
  if ((theirs?.at ?? 0) < (me.revertAt ?? 0)) return false
  if (alreadyApplied(msg.rid, true)) return true
  // M5: each phone gets a budget of changes per few seconds; past it, it's asked to wait
  if (!spendBudget(ctx.userId)) return 'later'
  alreadyApplied(msg.rid)
  // Delivered for an absent sender: their name goes in the Log
  const sender = typeof msg.for === 'string' && msg.for !== selfUserId && (role?.get(msg.for) === 'table' || peerVal('role', msg.for) === 'table' || playerRec(msg.for)) ? msg.for : ctx.userId
  const by = role?.get(sender) === 'table' || peerVal('role', sender) === 'table' ? 'Table' : playerRec(sender)?.name ?? 'Someone'

  // Published with my record, so the sender knows when my total includes its change
  noteRid(ctx.userId, msg.rid)
  applyOp({kind: msg.kind, d: msg.d, src: msg.src, i: msg.i, srcName: typeof msg.srcName === 'string' ? msg.srcName.slice(0, 40) : undefined}, by)
  return true
}
