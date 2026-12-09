// Changes to other players: queued, sent to the phone that owns the total, retried, and
// shown at once. Also the other direction: requests from other phones to change mine.
import {CHANGES, kindOf, validChange, applyChange} from '../rules.js'
import {$, ms, obs, store} from './env.js'
import {CMD_SOURCES_MAX, currentEpoch, playerRec, tableSeatsOf} from './peers.js'
import {adjust, applyOp, applyRevert, cleanRevert, me, myRevert, redraw, role, room, roomCode, selfUserId} from './sync.js'
import {isLocal, tableMode} from './table.js'

// Life changes for other players. A change waits in `pending` (and is batched with more taps)
// until it can be sent; then it moves to `outbox` with a fixed request id. The owner's phone
// applies each id once, so a retry after a lost reply can't double-apply it (#2). Anything
// unconfirmed survives a refresh (#3) and is retried until confirmed or refused (#10).
// The rules for every kind of change (CHANGES, validChange, applyChange) live in rules.js,
// shared with the demo's simulated players.

export const pending = new Map() // userId -> sum not yet sent
export const outbox = new Map() // userId -> {d, rid, epoch, rv, sending}
export const settled = new Map() // userId -> [{rid, op, at}] confirmed changes not yet in their published record
// Counter changes (commander damage, poison, tax) sent to a player's phone, one at a time
export const ops = new Map() // userId -> [{kind, d, src, i, rid, epoch, rv}]
// Every change I've asked of a player that their published record doesn't include yet, oldest
// first. A change whose reply hasn't arrived may already be in their record (the record can
// overtake the reply), so each counts only while their record doesn't list its id.
export function unconfirmed(id) {
  const seen = playerRec(id)?.rids || []
  const done = (settled.get(id) || []).filter(x => !seen.includes(x.rid) && Date.now() - x.at < 15000)
  if (done.length) settled.set(id, done); else settled.delete(id)
  const out = done.map(x => x.op)
  const o = outbox.get(id)
  if (o && !seen.includes(o.rid)) out.push({kind: 'life', d: o.d})
  for (const op of ops.get(id) || []) if (!seen.includes(op.rid)) out.push(op)
  if (pending.get(id)) out.push({kind: 'life', d: pending.get(id)})
  return out
}
// A player's record as it will be once my changes land, so taps show at once and never jump
// back while the network catches up. pend: those changes; queuedLife: their net life change.
export function project(id, p) {
  if (!p) return p
  const pend = unconfirmed(id)
  if (!pend.length) return p
  const s = pend.reduce(applyChange, p)
  return {...p, ...s, pend, queuedLife: pend.filter(op => kindOf(op) === 'life').reduce((n, op) => n + op.d, 0)}
}
export const outboxKey = () => `biorhythm:outbox:${roomCode}`
export function saveOutbox() {
  if (!roomCode) return
  store.set(outboxKey(), {pending: [...pending], outbox: [...outbox].map(([id, o]) => [id, {...o, sending: false}]),
    ops: [...ops].map(([id, list]) => [id, [...list]])})
}
// Everything queued for other players belongs to the game it was made in
export function clearQueues() {
  pending.clear(); outbox.clear(); ops.clear(); settled.clear(); saveOutbox()
}
// A player who left for good: drop what was queued for them
export function forgetQueues(id) {
  pending.delete(id); outbox.delete(id); ops.delete(id); settled.delete(id); saveOutbox()
}
export function loadOutbox() {
  const o = store.get(outboxKey(), null)
  pending.clear(); outbox.clear(); ops.clear(); settled.clear()
  for (const [id, d] of o?.pending ?? []) pending.set(id, d)
  for (const [id, x] of o?.outbox ?? []) outbox.set(id, x)
  for (const [id, list] of o?.ops ?? []) ops.set(id, list)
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
// The phone that owns a player's total, as Trystero addresses it
export const peerOf = id => Object.entries(room?.getPeers() ?? {}).filter(([, p]) => p.userId === id).map(([pid]) => pid).at(-1)

export function sendAdjust(id, d) {
  if (!Number.isInteger(d) || !d) return
  pending.set(id, (pending.get(id) ?? 0) + d)
  saveOutbox()
  redraw()
  flushPending(id)
}
export async function flushPending(id) {
  if (!adjust || (!me && !tableMode)) return
  let o = outbox.get(id)
  if (o?.sending) return // one request at a time per player; new taps batch up in pending
  if (!o) {
    const d = pending.get(id)
    if (!d) return
    // Never ask for more than the receiver accepts in one go; the rest waits its turn
    const part = Math.max(-200, Math.min(200, d))
    pending.set(id, d - part)
    if (!pending.get(id)) pending.delete(id)
    o = {d: part, ...stamp()}
    outbox.set(id, o)
    saveOutbox()
  }
  // Their record already lists it: it landed, even if the reply was lost or late
  const landed = () => (playerRec(id)?.rids || []).includes(o.rid)
  const peer = peerOf(id)
  if (!peer && !landed()) return
  o.sending = true
  let res
  if (landed()) res = true
  else try { res = await askPeer('life', () => adjust.request({to: id, d: o.d, rid: o.rid, epoch: o.epoch, rv: o.rv}, {target: peer, timeoutMs: ms(3000)})) } catch {}
  if (res !== true && res !== false && landed()) res = true
  o.sending = false
  if (outbox.get(id) !== o) return // cleared by a reset or revert meanwhile
  // true = applied (or already applied); false = refused for good; anything else = try again later
  if (res === true) {
    // Confirmed, but the owner's new total may arrive a moment later: keep showing it until then
    settled.set(id, [...(settled.get(id) || []), {rid: o.rid, op: {kind: 'life', d: o.d}, at: Date.now()}])
  }
  if (res === true || res === false) outbox.delete(id)
  saveOutbox()
  redraw()
  if (res === true && (pending.get(id) || outbox.get(id))) flushPending(id)
}
export function sendOp(id, op) {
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
  const landed = () => (playerRec(id)?.rids || []).includes(op.rid) // see flushPending
  const peer = peerOf(id)
  if (!peer && !landed()) return
  list.sending = true
  let res
  if (landed()) res = true
  else try { res = await askPeer(kindOf(op), () => adjust.request({to: id, ...op}, {target: peer, timeoutMs: ms(3000)})) } catch {}
  if (res !== true && res !== false && landed()) res = true
  list.sending = false
  if (ops.get(id) !== list) return // replaced by a reset, revert or reload meanwhile (#3)
  // Confirmed: keep showing it until their record includes it, like a life change
  if (res === true) settled.set(id, [...(settled.get(id) || []), {rid: op.rid, op, at: Date.now()}])
  if (res === true || res === false) list.shift()
  if (!list.length) ops.delete(id)
  else if (res === true) flushOps(id)
  saveOutbox()
  redraw()
}

// Retry queued changes every few seconds (covers a peer that dropped mid-request)
setInterval(() => {
  if (!room) return
  for (const id of new Set([...pending.keys(), ...outbox.keys()])) flushPending(id)
  for (const id of ops.keys()) flushOps(id)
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
  const by = role?.get(ctx.userId) === 'table' ? 'Table' : playerRec(ctx.userId)?.name ?? 'Someone'
  // Published with my record, so the sender knows when my total includes its change
  noteRid(ctx.userId, msg.rid)
  applyOp({kind: msg.kind, d: msg.d, src: msg.src, i: msg.i, srcName: typeof msg.srcName === 'string' ? msg.srcName.slice(0, 40) : undefined}, by)
  return true
}
