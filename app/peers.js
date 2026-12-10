// Other players: what each phone has published (remembered while it sleeps), cleaned before use,
// and the list of everyone in the game.
import {clamp} from '../rules.js'
import {$, DEFAULT_LIFE, HIST_PEER_MAX, cleanColor, cleanText, listOf, ms, shortCmd, store} from './env.js'
import {myArt} from './prefs.js'
import {RIDS_MAX, RID_RE, forgetQueues, project} from './queues.js'
import {FUTURE_MS, art, cleanRestore, cleanRevert, game, hist, me, okLife, players, queued, redraw, role, room, roomCode, saneStamp, selfUserId, tseats} from './sync.js'
import {isLocal, tableGame} from './table.js'

// Trystero forgets everything a phone published (its Log, art, role, the table's seats) as soon
// as that phone drops off, e.g. when it sleeps. So the last value seen from each phone is kept,
// per room and across refreshes, like `known` keeps player records, until it leaves for good.
export const PEER_STATES = ['hist', 'art', 'role', 'tseats', 'queued']
export const PEERS_SEEN_MAX = 16 // phones remembered per kind; the first ones seen win (M4)
export const emptySeen = () => Object.fromEntries(PEER_STATES.map(n => [n, {}]))
export let lastSeen = emptySeen()
export let lastSeenTimer = null
export const forgetAllPeers = () => { lastSeen = emptySeen() }
export const lastSeenKey = () => `biorhythm:peers:${roomCode}`
export const liveState = name => ({hist, art, role, tseats, queued})[name]
export function loadLastSeen() {
  const o = store.get(lastSeenKey(), null)
  lastSeen = Object.fromEntries(PEER_STATES.map(n => [n, o?.[n] && typeof o[n] === 'object' && !Array.isArray(o[n]) ? o[n] : {}]))
}
export function rememberPeer(name, v, ctx) {
  const id = ctx?.userId
  if (ctx?.self || ctx?.removed || v === undefined || typeof id !== 'string' || id === selfUserId) return
  const seen = lastSeen[name]
  if (v === null) delete seen[id] // they cleared it themselves
  else if (seen[id] !== undefined || Object.keys(seen).length < PEERS_SEEN_MAX) seen[id] = v
  else return
  clearTimeout(lastSeenTimer)
  lastSeenTimer = setTimeout(() => { if (roomCode) store.set(lastSeenKey(), lastSeen) }, ms(1000))
}
// keep: values still needed after they've gone (what they queued for others is still delivered)
export function forgetPeer(id, keep = []) {
  for (const n of PEER_STATES) if (!keep.includes(n)) delete lastSeen[n][id]
  if (roomCode) store.set(lastSeenKey(), lastSeen)
}
export function forgetSeen(name, id) {
  if (lastSeen[name]?.[id] === undefined) return
  delete lastSeen[name][id]
  if (roomCode) store.set(lastSeenKey(), lastSeen)
}
// A phone's published value: live if it's here, else the last one seen
export function peerVal(name, id) {
  // Gone for good (see markGone): what they published still lingers until their connection closes,
  // but counts for nothing; only what they queued for others is still delivered
  if (gone[id] !== undefined && name !== 'queued') return undefined
  const st = liveState(name)
  if (st && (st.has ? st.has(id) : st.get(id) != null)) return st.get(id)
  return id === selfUserId ? st?.get(id) : lastSeen[name][id]
}
export const peerIds = name => [...new Set([...Object.keys(liveState(name)?.getAll() ?? {}), ...Object.keys(lastSeen[name])])].filter(id => name === 'queued' || gone[id] === undefined)
export const isTable = id => peerVal('role', id) === 'table'

export function histOf(id) {
  let list = listOf(peerVal('hist', id))
  // Asleep through a reset: their Log is still the game before it, so show it as that
  const rec = id === selfUserId || isTable(id) ? null : cleanRec(players?.get(id) ?? known[id])
  if (rec?.epoch && rec.epoch < currentEpoch()) list = list.filter(e => !e.p).map(e => ({...e, p: 1}))
  return list
    .filter(e => Number.isFinite(e.t) && e.t > 0 && e.t < Date.now() + FUTURE_MS)
    .slice(-HIST_PEER_MAX)
    .map(e => ({...e, d: clamp(e.d, -9999, 9999), af: clamp(e.af, -9999, 9999), by: cleanText(e.by), who: cleanText(e.who),
      color: cleanColor(e.color), txt: cleanText(e.txt, 120), ...(e.from != null ? {from: cleanText(e.from, 80)} : {})}))
}
// The table's own seats (people without a phone), as a table display published them (L4)
export const tableSeatsOf = id => !isTable(id) ? [] : listOf(peerVal('tseats', id)).slice(0, 12)
  .map(t => ({id: cleanText(t.id, 12), name: cleanText(t.name) || 'Seat', color: cleanColor(t.color)}))
  .filter(t => isLocal(t.id))
// Every table's own seats, once each (a phone sees them as players without a phone)
export function allTableSeats() {
  const out = new Map()
  for (const id of peerIds('tseats')) for (const t of tableSeatsOf(id)) if (!out.has(t.id)) out.set(t.id, t)
  return [...out.values()]
}
export const allHists = () => Object.fromEntries(peerIds('hist').map(id => [id, histOf(id)]))
// Another phone's published art (Scryfall image addresses; older versions send small pictures), always a list
export const artOf = id => { const a = peerVal('art', id); return Array.isArray(a) ? a.slice(0, 2) : [] }
export const cmdArt = (id, i) => id === selfUserId ? myArt[i]?.thumb : artOf(id)[i]
export const cmdLabel = (names, i, count) => shortCmd(names?.[i]) || (count === 2 ? (i ? 'B' : 'A') : '')

// ---------- Other players ----------
export const recentDelta = new Map() // userId -> {sum, timer}

// Players whose phone sleeps drop off the network, so remember everyone we've seen in this
// room (also across refreshes) and keep showing them, dimmed, until they come back.
export let known = {}
export const setKnown = v => { known = v }
export const knownKey = () => `biorhythm:known:${roomCode}`
export const saveKnown = () => store.set(knownKey(), known)
// Everyone else in the game. A sleeping player whose record predates the latest reset is shown
// as reset (#4); a table display phone is never a player (#11).
export const gameEpoch = g => saneStamp(g?.epoch) ? g.epoch : 0 // a wild epoch counts as none (H1)
export const currentEpoch = () => Math.max(me?.epoch ?? 0, tableGame?.epoch ?? 0, gameEpoch(game?.get()))
export function asOfNow(p) {
  const ep = currentEpoch()
  if (!p || !ep || !(p.epoch < ep)) return p
  const g = gameEpoch(game?.get()) ? game.get() : null
  const start = g?.epoch === ep && okLife(g.start) ? g.start : tableGame?.epoch === ep ? tableGame.start : me?.start ?? p.start
  // After a reset everyone is at the start; after a restore their total is only known once
  // their phone wakes and works it out (#7)
  const restored = (g?.epoch === ep && g.restore) || (me?.epoch === ep && me.restoreOf)
  return {...p, life: start, start, epoch: ep, cmd: {}, poison: 0, tax: [0, 0], stale: restored ? 'restore' : 'reset'}
}
// Records come from other phones: anything missing or malformed gets a safe value, so one bad
// record can't break rendering for everyone (#12)
export const num = (v, d = 0) => Number.isFinite(v) ? v : d
export const nums2 = a => Array.isArray(a) ? [num(a[0]), num(a[1])] : [0, 0]
// Only the fields the app uses are kept (M4), each in its expected shape and range (L2)
export const CMD_SOURCES_MAX = 16
export const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)
export function cleanRec(p) {
  if (!isObj(p)) return null
  const cmd = {}
  if (isObj(p.cmd)) for (const [k, v] of Object.entries(p.cmd).slice(0, CMD_SOURCES_MAX)) if (k.length <= 40) cmd[k] = nums2(v).map(n => clamp(n, 0, 999))
  const calls = {}
  if (isObj(p.calls)) for (const [k, v] of Object.entries(p.calls).slice(0, 16)) if (k.length <= 40 && Number.isFinite(v)) calls[k] = v
  return {
    name: cleanText(p.name) || '?',
    color: cleanColor(p.color),
    commanders: p.commanders === 2 ? 2 : 1,
    cmdNames: Array.isArray(p.cmdNames) ? p.cmdNames.slice(0, 2).map(n => cleanText(n, 80) || null) : [],
    life: clamp(p.life, -999, 9999), start: okLife(p.start) ? p.start : DEFAULT_LIFE, epoch: saneStamp(p.epoch) ? p.epoch : 0,
    poison: clamp(p.poison, 0, 99), tax: nums2(p.tax).map(n => clamp(n, 0, 99)), cmd,
    ledger: p.ledger === true, ledgerAt: saneStamp(p.ledgerAt) ? p.ledgerAt : 0,
    restoreOf: cleanRestore(p.restoreOf), revert: cleanRevert(p.revert),
    rids: Array.isArray(p.rids) ? p.rids.filter(r => RID_RE.test(r)).slice(-RIDS_MAX) : [],
    calls, brk: saneStamp(p.brk) ? p.brk : null,
    brkCalled: cleanText(p.brkCalled) || null,
  }
}
// At most this many other players are shown (and remembered): made-up ids can't flood the
// screen or the phone's storage (M4). The first ones seen win.
export const OTHERS_MAX = 8
export const KNOWN_MAX = 12
export function allPlayers() {
  const live = players?.getAll() ?? {}
  const out = {}
  for (const [id, p] of Object.entries(known)) out[id] = cleanRec(p)
  for (const [id, p] of Object.entries(live)) if (p) out[id] = cleanRec(p)
  delete out[selfUserId]
  for (const id of Object.keys(gone)) delete out[id] // a leaver's record lingers until they've gone
  for (const id of Object.keys(out)) {
    if (!out[id] || isTable(id)) { delete out[id]; continue }
    out[id] = project(id, asOfNow(out[id]))
  }
  return Object.fromEntries(Object.entries(out).slice(0, OTHERS_MAX))
}
export const playerRec = id => asOfNow(cleanRec(players?.get(id) ?? known[id]))
// Players who left on purpose. Their goodbye only reaches the phones connected at that moment,
// so each phone keeps the list (per room) and passes it on to every phone that joins or wakes up.
// A player who comes back (same browser, same id) shows up live again and clears it.
export const GONE_MAX = 32
export let gone = {}
const liveAt = new Map() // when each player was last seen live, by this phone's clock
export const goneKey = () => `biorhythm:gone:${roomCode}`
export function loadGone() {
  const o = store.get(goneKey(), {})
  gone = o && typeof o === 'object' && !Array.isArray(o) ? o : {}
  liveAt.clear()
}
const onlineIds = () => new Set(Object.values(room?.getPeers() ?? {}).map(p => p.userId))
// direct: the goodbye came from the player themselves (they're still connected as they send it)
export function markGone(id, t, direct = false) {
  if (typeof id !== 'string' || !id || id.length > 64 || id === selfUserId || !saneStamp(t)) return false
  if (!direct && (onlineIds().has(id) || (liveAt.get(id) ?? 0) > t)) return false
  const had = !!known[id] || PEER_STATES.some(n => n !== 'queued' && lastSeen[n][id] !== undefined)
  forgetQueues(id)
  forgetPeer(id, ['queued'])
  delete known[id]
  saveKnown()
  if (!(gone[id] >= t)) {
    gone[id] = t
    const ids = Object.keys(gone).sort((a, b) => gone[b] - gone[a])
    for (const old of ids.slice(GONE_MAX)) delete gone[old]
    if (roomCode) store.set(goneKey(), gone)
  }
  return had || direct
}
export function noteLive(id) {
  liveAt.set(id, Date.now())
  if (gone[id] === undefined) return
  delete gone[id]
  if (roomCode) store.set(goneKey(), gone)
}
export function takeGone(list) {
  if (!selfUserId || !list || typeof list !== 'object' || Array.isArray(list)) return false
  let changed = false
  for (const [id, t] of Object.entries(list).slice(0, GONE_MAX)) if (markGone(id, t)) changed = true
  return changed
}
// Table display phones that are online
export const onlineTables = () => Object.values(room?.getPeers() ?? {}).filter(p => role?.get(p.userId) === 'table').length
// Online players, not counting a table display phone
export const onlineUsers = () => new Set(Object.values(room?.getPeers() ?? {}).map(p => p.userId)
  .filter(id => role?.get(id) !== 'table'))
