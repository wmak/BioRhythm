// The game itself: joining and leaving a room, my own record and Log, resets, restores,
// reverts, the shared game state, and staying connected.
import {joinServerRoom} from './serverroom.js'
import {clamp, validChange, countersOf, applyChange} from '../rules.js'
import {publishArt} from './art.js'
import {loadSeen, showFirst, showRoll} from './dice.js'
import {$, DEFAULT_LIFE, SPEED, SYNC_URL, demo, ms, obs, shortCmd, showCode, shortCode, store, testroom, touchRoom} from './env.js'
import {lobbyByLink} from './lobby.js'
import {renderHistory} from './log.js'
import {KNOWN_MAX, PEER_STATES, gone, goneKey, loadGone, markGone, noteLive, takeGone, allTableSeats, cleanRec, currentEpoch, forgetAllPeers, forgetPeer, gameEpoch, known, knownKey, lastSeenKey, lastSeenTimer, liveState, loadLastSeen, onlineUsers, playerRec, recentDelta, rememberPeer, saveKnown, setKnown} from './peers.js'
import {breakCalled, checkCallback, renderCmd, renderDuel, renderMe, renderOthers, updateStatus} from './player.js'
import {myArt, myColor, myCommanders, myName, setMyName} from './prefs.js'
import {appliedKey, clearQueues, flushOps, flushPending, forgetQueues, loadOutbox, onAdjustRequest, ops, outboxKey, pending, ridLog, sealAndPublish, setRidLog, settled} from './queues.js'
import {leaveTable, localSnap, locals, logTable, renderTable, saveTable, setTableRevert, startTable, tableEvents, tableGame, tableMode, tableRevert, tableStart} from './table.js'

// create: this phone is starting the game. Only creating makes a game on the server; joining a
// code nobody created gets "no such game" (roomMissing). resume: this phone has a saved game for
// this code, so if the server has deleted it (a day after its last use) it is made again.
export const connect = (code, create = false, resume = false) => demo
  ? demo.demoJoinRoom({asTable: tableMode, busy: new URLSearchParams(location.search).has('busy')})
  : joinServerRoom({url: SYNC_URL, code, create, resume, speed: SPEED, test: !!testroom, onRoomError: (kind, info) => roomMissing(code, kind, info)})

// The server needs newer code than this page has: refresh. By itself only when nothing is waiting
// to be sent and no tap is adding up; otherwise the banner asks (what's queued is saved on the
// phone and survives the refresh, but a refresh mid-tap would surprise).
let outdatedTimer = null
export function outdated() {
  obs.log('info', 'app outdated', {'app.mode': tableMode ? 'table' : 'player'})
  $('update-banner').hidden = false
  clearInterval(outdatedTimer)
  const idle = () => !pending.size && !ops.size && !deltaSum
  const tryReload = () => { if (idle()) { clearInterval(outdatedTimer); location.reload() } }
  outdatedTimer = setInterval(tryReload, ms(1000))
  tryReload()
}
$('update-banner').onclick = () => location.reload()

// The server won't have this phone in the game: no such game, a new game's code already in use,
// removed by another player, or too many wrong codes or new games from this network (limited,
// info = {retryMs, why}). Back to the home page, with the code and the reason.
export async function roomMissing(code, kind, info = {}) {
  if (roomCode !== code) return
  if (kind === 'outdated') return outdated()
  obs.log('info', 'room refused', {'room.error': kind, 'app.mode': tableMode ? 'table' : 'player'})
  const wasTable = tableMode
  // What this phone saved for the game, named while roomCode is still this game's
  const savedKeys = [myKey(), knownKey(), outboxKey(), gameKey(), appliedKey(), lastSeenKey(), goneKey()]
  if ($('share-sheet').open) $('share-sheet').close()
  if (wasTable) await leaveTable(); else { await closeRoom(); me = null; roomCode = null; history.replaceState(null, '', location.pathname) }
  // Only a game that doesn't exist (or was never this phone's) is forgotten. Removed or held
  // back for a minute: keep what this phone saved, so trying again carries on where it was.
  if (kind === 'nogame' || kind === 'taken') for (const k of savedKeys) store.del(k)
  $('game').hidden = true; $('table').hidden = true; $('lobby').hidden = false
  $('code').value = showCode(code)
  const mins = Math.ceil((info.retryMs ?? 60000) / 60000)
  const later = mins <= 1 ? 'a minute' : `${mins} minutes`
  $('code-error').textContent = kind === 'taken' ? 'That code was already in use. Start the game again.'
    : kind === 'kicked' ? `You were removed from game ${showCode(code)}. Join again to get back in.`
    : kind === 'limited' && info.why === 'creates' ? `Too many new games from this network. Try again in ${later}.`
    : kind === 'limited' ? `Too many wrong codes from this network. Try again in ${later}.`
    : `No game ${showCode(code)}. Check the code, or start a new game.`
  $('code-error').hidden = false
}

// ---------- Game ----------
export let room = null
export let players = null // per-user state: {name, color, life, epoch}
export let game = null // shared state: {start, epoch}
export let art = null // per-user state: [artA | null, artB | null], Scryfall image addresses
export let hist = null // per-user state: my life history
export let adjust = null // action: ask another phone to change its own life
let goneNews = null // action: pass on who left the game, to phones that missed their goodbye
// Called whenever someone joins (or wakes up): tell them who has left the game
export function greet() {
  const tell = () => {
    if (goneNews && Object.keys(gone).length) Promise.resolve(goneNews.send(gone)).catch(() => {})
  }
  tell()
  setTimeout(tell, ms(2000)) // once more, in case the newcomer wasn't listening yet
}
export let bye = null // action: tell others I left on purpose (vs. phone asleep)
export let role = null // per-user state: 'table' for a table display phone
export let tseats = null // per-user state: the table's own seats (people without a phone)
export let queued = null // per-user state: changes this phone has queued for other players (see queues.js)
export let roomCode = null
export let me = null
export let selfUserId = null // this phone's id in the room, once the network has said what it is
export let wakeLock = null
export const setRoomCode = code => { roomCode = code }
export const releaseWake = () => { wakeLock?.release?.(); wakeLock = null }

// The invite link
export const roomUrl = code => `${location.origin}${location.pathname}#${code}`
export const myKey = () => `biorhythm:room:${roomCode}`

// Stamps where the newest wins (epochs, mode switches, reverts) are never behind the current
// one, so a phone whose clock runs slow can't be ignored; stamps far in the future are refused,
// so a phone with a wild clock (or a hostile peer) can't freeze the game.
export const FUTURE_MS = 24 * 60 * 60 * 1000
export const nextStamp = cur => Math.max(Date.now(), (Number.isInteger(cur) ? cur : 0) + 1)
export const saneStamp = v => Number.isInteger(v) && v > 0 && v < Date.now() + FUTURE_MS
export const validRevert = r => !!r && typeof r === 'object' && typeof r.t === 'number' && saneStamp(r.at) && saneStamp(r.epoch)
export const cleanRevert = r => validRevert(r) ? {t: r.t, at: r.at, epoch: r.epoch, by: String(r.by ?? '').slice(0, 40)} : null

// A write to shared state that fails (e.g. over its size limit) is logged, not lost silently
export function put(st, v) {
  const failed = err => { console.warn('state write failed', err); obs.error(err, {what: 'state write'}) }
  try { Promise.resolve(st?.set(v)).catch(failed) } catch (err) { failed(err) }
}

// The shared game state (resets, mode, rolls, picks, the last revert). A phone that has just
// opened the room hasn't heard it yet, so it waits until it has (or a few seconds pass) before
// writing any: otherwise its empty default would overwrite everyone's newer state.
export const GAME_GRACE_MS = ms(4000)
export let gameReady = false
export let readyTimer = null
export let onGameReady = null
export const gameKey = () => `biorhythm:game:${roomCode}`
export function markGameReady() {
  if (gameReady) return
  gameReady = true
  clearTimeout(readyTimer)
  onGameReady?.()
}
// A room nobody has started (everyone tapped Join, or a mistyped code) has no game, so changes
// to other players and reverts would all be refused. Once the grace period passes with no game
// heard, phones play in a stand-in game, epoch 1: any real game is newer and replaces it. It is
// never written to the shared state on its own (only by a roll, revert or mode switch), so a
// phone that is slow to reach a real game can't overwrite it.
export const STANDIN_EPOCH = 1
export const isStandIn = () => currentEpoch() === STANDIN_EPOCH
// The newest game state I know of: the live one, or the last one seen before a refresh
export function gameBase() {
  const live = gameEpoch(game?.get()) ? game.get() : {}
  const saved = roomCode ? store.get(gameKey(), null) : null
  const base = gameEpoch(saved) > gameEpoch(live) ? saved : live
  if (gameEpoch(base) || !isStandIn()) return base
  return {start: tableMode ? tableStart() : me?.start ?? DEFAULT_LIFE, epoch: STANDIN_EPOCH}
}
// Every write keeps the fields it doesn't change
export const setGame = patch => put(game, {...gameBase(), ...patch})

// Catching up. Right after opening a game or waking up, this phone may not have the others'
// latest totals yet, so changes to other players (taps on their cards, the table's seats for
// phones, commander damage dealt) wait until it has heard from another device, or CATCHUP_MS has
// passed (it may be alone). There's no way to know it has heard everything, since another phone
// may be asleep with news, but this covers the moment it plainly hasn't. My own life never waits.
export const CATCHUP_MS = 2500
let catchupFrom = 0, catchupDone = true, catchupTimer = null
export const catchingUp = () => !catchupDone && Date.now() - catchupFrom < ms(CATCHUP_MS)
export function startCatchingUp() {
  catchupFrom = Date.now(); catchupDone = false
  clearTimeout(catchupTimer)
  catchupTimer = setTimeout(doneCatchingUp, ms(CATCHUP_MS) + 20)
  document.body.classList.add('catching-up')
}
export function doneCatchingUp() {
  if (catchupDone) return
  catchupDone = true
  clearTimeout(catchupTimer)
  document.body.classList.remove('catching-up')
  redraw()
}
// A tap that has to wait: say why
let heldTimer = null
export function heldTap() {
  navigator.vibrate?.([15, 40, 15])
  for (const el of [$('status-dot'), $('t-dot')]) el?.classList.add('held')
  clearTimeout(heldTimer)
  heldTimer = setTimeout(() => { for (const el of [$('status-dot'), $('t-dot')]) el?.classList.remove('held') }, 700)
}

// Joining a room: the same shared states for a player and for a table display
export function openRoom(code, readyCb, create = false, resume = false) {
  startCatchingUp()
  room = connect(code, create, resume)
  $('code-error').hidden = true
  roomOpenedAt = Date.now()
  // validate: a remote value that fails it is dropped before anything here sees it.
  // The app still checks every value it reads; this is the first line.
  const obj = v => !!v && typeof v === 'object' && !Array.isArray(v)
  game = room.makeState('game', {start: 20, epoch: 0}, {validate: g => obj(g) && saneStamp(g.epoch)})
  players = room.makeUserState('player', null, {validate: v => v === null || obj(v)})
  // Art is sent as Scryfall addresses now; the size limit still lets older phones' pictures through
  art = room.makeUserState('art', null, {maxBytes: 42000, validate: v => v === null || (Array.isArray(v) && v.length <= 2)})
  hist = room.makeUserState('hist', [], {maxBytes: 14000, validate: v => Array.isArray(v)})
  role = room.makeUserState('role', null, {validate: v => v === null || v === 'table'})
  tseats = room.makeUserState('tseats', null, {validate: v => v === null || (Array.isArray(v) && v.length <= 12)})
  queued = room.makeUserState('queued', null, {maxBytes: 12000, validate: v => v === null || obj(v)})
  queued.onChange((_, ctx) => { if (!ctx.self) redraw() })
  bye = room.makeAction('bye')
  adjust = room.makeAction('adjust', {kind: 'request'})
  goneNews = room.makeAction('gone')
  loadGone()
  bye.onMessage((_, ctx) => { if (markGone(ctx.userId, Date.now(), true)) redraw() })
  goneNews.onMessage(list => { if (roomCode === code && takeGone(list)) redraw() })
  const seenLive = (v, ctx) => { if (v && !ctx.self && !ctx.removed && typeof ctx.userId === 'string') { noteLive(ctx.userId); doneCatchingUp() } }
  players.onChange(seenLive)
  role.onChange(seenLive) // a table publishes no player record, only its role
  loadLastSeen()
  for (const name of PEER_STATES) liveState(name).onChange((v, ctx) => rememberPeer(name, v, ctx))
  gameReady = false
  loadSeen()
  const opened = Date.now()
  obs.log('info', 'room opened', {'app.mode': tableMode ? 'table' : 'player'})
  onGameReady = () => {
    obs.log('info', 'game state ready', {'app.mode': tableMode ? 'table' : 'player', 'ready.ms': Date.now() - opened, 'peers': Object.keys(room?.getPeers?.() ?? {}).length})
    readyCb?.()
  }
  clearTimeout(readyTimer)
  readyTimer = setTimeout(markGameReady, GAME_GRACE_MS)
  game.onChange(g => {
    if (!saneStamp(g?.epoch)) return
    // Never replace a newer saved game with an older one (it would lose fields like prevEpoch)
    if (roomCode === code && gameEpoch(g) >= gameEpoch(store.get(gameKey(), null))) store.set(gameKey(), g)
    markGameReady()
  })
  return room.getSelf().then(s => { if (room) selfUserId = s.userId })
}

export function startGame(code, startLife, ledger = false) {
  lobbyByLink(null)
  if (!myName) { setMyName('Player'); store.set('biorhythm:name', myName) }
  roomCode = code
  history.replaceState(null, '', '#' + code)

  // Restore my own total if I'm rejoining the same room (e.g. after a refresh)
  const saved = store.get(myKey(), null)
  me = {
    name: myName,
    color: myColor,
    commanders: myCommanders,
    life: saved?.life ?? startLife ?? DEFAULT_LIFE,
    epoch: saved?.epoch ?? 0,
    start: saved?.start ?? startLife ?? DEFAULT_LIFE, // starting life of the game epoch I'm in
    cmd: saved?.cmd ?? {}, // damage I've taken: {[sourceUserId]: [fromCommander1, fromCommander2]}
    brk: saved?.brk ?? null, // when I went on a break (null = playing)
    brkCalled: saved?.brkCalled ?? null, // name of whoever called me back this break
    calls: saved?.calls ?? {}, // {[userId]: their break I called them back from}
    ledger: saved?.ledger ?? (startLife ? !!ledger : false), // room is in 1v1 ledger mode
    ledgerAt: saved?.ledgerAt ?? 0, // when the mode was last chosen; the newest choice wins
    restoreOf: saved?.restoreOf ?? null, // set when this game is a restore of the one before a reset
    cmdNames: myArt.map(a => a?.name ?? null),
    poison: saved?.poison ?? 0,
    tax: saved?.tax ?? [0, 0], // commander tax per commander (partners tracked separately)
    revertAt: saved?.revertAt ?? 0, // when the last revert this phone applied was made
    revert: cleanRevert(saved?.revert), // that revert, published so phones that missed it still get it
    rids: [], // request ids already in my total, so senders know their change has landed
  }
  setRidLog(saved?.ridLog && typeof saved.ridLog === 'object' ? saved.ridLog : {})
  me.rids = Object.values(ridLog).flat()
  myHist = saved?.hist ?? []
  myPrev = saved?.prev ?? null
  snaps = saved?.snaps ?? []
  loadOutbox()
  setKnown(store.get(knownKey(), {}))

  openRoom(code, () => {
    // Nobody has started this game: play in the stand-in game until a real one turns up
    if (me && !me.epoch && !gameEpoch(game?.get())) { me.epoch = STANDIN_EPOCH; publish(); redraw() }
    reassertGame()
  }, startLife != null, saved?.epoch > STANDIN_EPOCH).then(checkCallback) // a real game saved here: resume it
  hist.onChange(() => { if ($('hist-sheet').open) renderHistory(); renderDuel() })
  // A table's seats count only once its role is known; the two can arrive in either order
  role.onChange(() => redraw())
  tseats.onChange(() => redraw()) // the table's own seats: status, commander damage tiles
  // Opponents can change my life by tapping my card; my phone applies it so my total stays mine
  adjust.onRequest(onAdjustRequest)
  art.onChange((_, ctx) => { if (!ctx.self) redraw() })
  publishArt()

  // A fresh game (or a reset) bumps the epoch; everyone resets their own life to match.
  // The epoch travels both in the shared game state and in every player's record, so a
  // joiner still picks it up if the shared state was lost (e.g. the host refreshed alone).
  game.onChange(g => {
    if (!g) return
    adoptEpoch(g.epoch, g.start, g.restore, g.by)
    adoptMode(g.ledger, g.ledgerAt)
    showFirst(g.first)
    showRoll(g.roll)
    applyRevert(g.revert)
    if (gameEpoch(g) < me.epoch) reassertGame() // someone wrote an older (or a wild) game: put mine back
  })

  if (startLife && !saved) {
    me.epoch = Date.now()
    me.start = startLife
    me.ledgerAt = me.epoch
    myHist = [{t: me.epoch, d: 0, af: startLife, by: '', k: 'r'}]
    markGameReady() // a brand-new game: there's no older shared state to lose
  }

  if (demo) {
    let applied = 0
    room._onYouEvents = events => {
      for (const e of events) {
        if (e.t <= Math.max(applied, me.epoch)) continue
        applied = e.t
        applyOp(demo.scriptOp(e)) // the same path as any real change
      }
    }
  }

  players.onChange(onPlayerChange)
  room.onUserJoin(({userId}) => { greet(); reassertGame(); flushPending(userId); flushOps(userId); updateStatus() })
  room.onUserLeave(updateStatus)
  room.onError?.(err => console.warn('room error', err))

  publish()

  $('lobby').hidden = true
  $('game').hidden = false
  $('room-label').textContent = shortCode(code)
  $('room-label').dataset.code = code
  redraw()
  keepAwake()
  checkClock()
}

// The room's mode (normal / 1v1 ledger) can be switched mid-game from the menu. It travels in
// the shared game state and in every player's record; the most recent choice wins.
export function adoptMode(ledger, at) {
  if (!me || typeof ledger !== 'boolean' || !saneStamp(at) || !(at > (me.ledgerAt ?? 0))) return
  me.ledger = ledger
  me.ledgerAt = at
  publish()
  redraw()
}

export function setMode(ledger) {
  if (!me || !!me.ledger === ledger) return
  me.ledger = ledger
  me.ledgerAt = nextStamp(me.ledgerAt)
  if (gameReady) setGame({start: me.start, epoch: me.epoch, ledger, ledgerAt: me.ledgerAt}) // else: travels in my record
  publish()
  redraw()
}

// A new game: either a reset (everyone back to start) or a restore of the game from before
// the last reset (restore = {t, fromEpoch, by}), where each phone takes its own state at t.
export let myPrev = null // {epoch, hist, snaps} of the game before the last reset
export const okLife = n => Number.isInteger(n) && n > 0 && n <= 999
export const cleanRestore = r => r && typeof r === 'object' && typeof r.t === 'number' && saneStamp(r.fromEpoch)
  ? {t: r.t, fromEpoch: r.fromEpoch, by: String(r.by ?? '').slice(0, 40), ...(saneStamp(r.at) ? {at: r.at} : {}), ...(okLife(r.start) ? {start: r.start} : {})} : null
export function adoptEpoch(epoch, start, restore, by) {
  if (!me) return
  restore = cleanRestore(restore)
  if (restore?.start) start = restore.start
  if (!saneStamp(epoch) || epoch <= me.epoch || !okLife(start)) return
  const source = !restore ? null
    : restore.fromEpoch === me.epoch ? snaps
    : myPrev?.epoch === restore.fromEpoch ? myPrev.snaps : null
  const snap = source ? [...source].reverse().find(x => x.t <= restore.t) : null
  if (!restore || source) myPrev = {epoch: me.epoch, start: me.start, hist: myHist.slice(-40), snaps: snaps.slice(-200)}
  const st = snap?.s ?? {life: start, cmd: {}, poison: 0, tax: [0, 0]}
  me.life = st.life
  me.start = start
  me.epoch = epoch
  me.cmd = JSON.parse(JSON.stringify(st.cmd || {}))
  me.poison = st.poison || 0
  me.tax = [...(st.tax || [0, 0])]
  me.restoreOf = restore || null
  deltaSum = 0
  myHist = [restore
    ? {t: Date.now(), d: 0, af: me.life, by: restore.by || '', k: 'rs', to: restore.t}
    : {t: Date.now(), d: 0, af: start, by: String(by || '').slice(0, 40), k: 'r'}]
  snaps = []
  // A revert made in this game before I caught up isn't mine to apply (I have nothing to undo)
  const gr = cleanRevert(game?.get()?.revert)
  me.revert = gr?.epoch === epoch ? gr : null
  me.revertAt = me.revert?.at ?? 0
  // #3: changes queued for other players belong to the old game
  clearQueues()
  publish()
  redraw() // sleeping players' cards follow the new game too
}

// Make sure the shared game state is at least as new as the game I'm in
export function reassertGame() {
  if (!game || !gameReady || !(me?.epoch > STANDIN_EPOCH) || gameEpoch(game.get()) >= me.epoch) return
  const base = gameBase()
  const same = base.epoch === me.epoch
  setGame({start: me.start, epoch: me.epoch, ledger: !!me.ledger, ledgerAt: me.ledgerAt, restore: me.restoreOf ?? null,
    by: same ? base.by : '', revert: me.revert ?? (same ? cleanRevert(base.revert) : null)})
}

// The one place to redraw after the game's state changes: whichever screen this phone is
// showing (the table, or the player's own view). Anything that changes state calls this rather
// than picking render functions itself. It redraws at once, so the screen is current on return.
// No way to reach anyone: the phone is offline, or (after a few seconds to connect) it has no
// connection to the sync server. Shown as "No connection" instead of "Waiting…", which means
// the connection is fine and nobody else is here.
const CONNECT_GRACE_MS = 4000
let roomOpenedAt = 0
export function networkDown() {
  if (!room) return false
  if (navigator.onLine === false) return true
  if (demo || Date.now() - roomOpenedAt < ms(CONNECT_GRACE_MS)) return false
  return !room.isConnected?.()
}
// Redraw only when it changes
let netWasDown = false
function watchNetwork() {
  const down = networkDown()
  if (down !== netWasDown) { netWasDown = down; redraw() }
}
setInterval(watchNetwork, ms(3000))
window.addEventListener('online', watchNetwork)
window.addEventListener('offline', watchNetwork)

export function redraw() {
  if (tableMode) { renderTable(); return }
  if (!me) return
  renderOthers()
  renderMe()
  updateStatus()
}

export function publish() {
  snapshot()
  put(players, {...me}) // send first: other phones must get my total even if saving it fails
  publishHist()
  touchRoom(roomCode) // this game is in use: keep its saved data (see forgetOldRooms)
  store.set(myKey(), {life: me.life, epoch: me.epoch, start: me.start, cmd: me.cmd, hist: myHist, brk: me.brk, brkCalled: me.brkCalled, calls: me.calls, ledger: me.ledger, ledgerAt: me.ledgerAt, poison: me.poison, tax: me.tax, snaps, revertAt: me.revertAt, revert: me.revert, ridLog, prev: myPrev, restoreOf: me.restoreOf ?? null})
  renderMe()
}

// Leaving a room (as a player or the table): nothing of it should linger or write to it again
export async function closeRoom() {
  rejoining = false
  const r = room
  room = players = game = art = hist = adjust = bye = role = tseats = queued = goneNews = null
  clearTimeout(readyTimer)
  gameReady = false
  pending.clear(); ops.clear(); settled.clear()
  setKnown({})
  clearTimeout(lastSeenTimer)
  forgetAllPeers()
  try { await r?.leave() } catch {}
}
// Leave for another game without forgetting this one
export async function switchGame() {
  await closeRoom()
  me = null
  roomCode = null
}
// Saying goodbye: what I queued for others is published first, so the others can still deliver it
export async function sayBye() {
  try {
    await sealAndPublish()
    await bye?.send({})
    await new Promise(r => setTimeout(r, ms(400))) // let the goodbye go out before the connections close
  } catch {}
}
// Remove a player who isn't coming back (e.g. they cleared their browser and rejoined) from this
// game on every phone, not just this one (#11)
// Take a player out of the game, for everyone. Connected: the server disconnects them (they can
// join again). Asleep or gone: every phone drops them, and they show up again if they come back.
export function removePlayer(id) {
  const t = Date.now()
  if (Object.values(room?.getPeers() ?? {}).some(p => p.userId === id)) room.kick?.(id)
  markGone(id, t, true)
  if (goneNews) Promise.resolve(goneNews.send({[id]: t})).catch(() => {})
  redraw()
}
export async function leaveGame() {
  $('menu-sheet').close()
  await sayBye()
  for (const k of [myKey(), knownKey(), outboxKey(), gameKey(), appliedKey(), lastSeenKey(), goneKey()]) store.del(k)
  await closeRoom()
  me = null // #12: nothing should write to the old room after leaving
  roomCode = null
  history.replaceState(null, '', location.pathname)
  releaseWake()
  $('clock-warn').hidden = true
  $('game').hidden = true
  $('lobby').hidden = false
}

// ---------- My panel ----------
export let deltaSum = 0
export let deltaTimer = null

// History: each phone records changes to its own life, grouping rapid taps by the same person
export const HIST_MAX = 60
// Snapshots of my full state (life, commander damage, poison, tax) after every change, kept on
// this phone only, so the Log can revert the game to any moment.
export let snaps = []
export const SNAP_MAX = 300
export function snapshot() {
  if (!me) return
  const st = JSON.parse(JSON.stringify({life: me.life, cmd: me.cmd, poison: me.poison, tax: me.tax}))
  if (snaps.length && JSON.stringify(snaps.at(-1).s) === JSON.stringify(st)) return
  snaps.push({t: Date.now(), s: st})
  if (snaps.length > SNAP_MAX) snaps = snaps.slice(-SNAP_MAX)
}
// Quick taps join one Log line (each within this of the last). It's compared with real taps, so
// in tests it shrinks only to 500 ms: the gap between two test clicks stays well under that.
export const HIST_GROUP_MS = Math.max(500, ms(2500))
export let myHist = []
export const logMine = e => { myHist.push(e); myHist = myHist.slice(-HIST_MAX) }

export function addHistory(entry) {
  const last = myHist[myHist.length - 1]
  if (last && entry.k !== 'r' && last.k === entry.k && last.by === entry.by && last.from === entry.from &&
      entry.t - last.t < HIST_GROUP_MS) {
    last.d += entry.d
    last.af = entry.af
    last.t = entry.t
    if (last.d === 0) myHist.pop()
  } else {
    myHist.push(entry)
  }
  myHist = myHist.slice(-HIST_MAX)
  if ($('hist-sheet').open) renderHistory()
}

// The Log also shows the previous game (before the last reset), so a reset can be undone
export function publishHist() {
  const prev = (myPrev?.hist ?? []).slice(-25).map(e => ({...e, p: 1}))
  put(hist, [...prev, ...myHist.map(e => ({...e}))])
}

// by: name of whoever made the change (me unless an opponent tapped my card)
// from: for commander damage, whose commander dealt it
export function changeLife(n, {by = me.name, k = 'l', from} = {}) {
  n = clamp(me.life + n, -999, 9999) - me.life
  if (!n) return
  me.life += n
  addHistory({t: Date.now(), d: n, af: me.life, by, k, ...(from ? {from} : {})})
  deltaSum += n
  clearTimeout(deltaTimer)
  deltaTimer = setTimeout(() => { deltaSum = 0; renderMe() }, ms(1600))
  navigator.vibrate?.(8)
  publish()
}

export function onPlayerChange(value, ctx) {
  if (ctx.self) { selfUserId = ctx.userId; return }
  if (!me) return
  value = cleanRec(value)
  if (me?.brk && !me.brkCalled && value?.calls?.[selfUserId] === me.brk) breakCalled(value.name)
  if (value && (known[ctx.userId] || Object.keys(known).length < KNOWN_MAX)) { known[ctx.userId] = value; saveKnown() }
  if (value?.epoch > me.epoch) adoptEpoch(value.epoch, value.start, value.restoreOf, value.restoreOf?.by)
  if (value?.epoch === me.epoch) {
    for (const id of new Set([...pending.keys(), ...ops.keys()])) flushPending(id)
  }
  if (value) adoptMode(value.ledger, value.ledgerAt)
  if (value?.revert) applyRevert(value.revert) // a revert I missed in the shared state (#1)
  const prevLife = ctx.prev?.life
  if (value && typeof prevLife === 'number' && value.life !== prevLife && value.epoch === ctx.prev?.epoch) {
    const r = recentDelta.get(ctx.userId) ?? {sum: 0}
    r.sum += value.life - prevLife
    clearTimeout(r.timer)
    r.timer = setTimeout(() => { recentDelta.delete(ctx.userId); renderOthers() }, ms(1600))
    recentDelta.set(ctx.userId, r)
  }
  redraw()
}

// A change to my own counters asked for by someone else (another phone or the table)
// Uses the shared rules in CHANGES; only the Log entry is specific to the kind of change.
export function applyOp(msg, by) {
  if (!validChange(msg)) return
  const before = countersOf(me)
  const after = applyChange(me, msg)
  me.cmd = after.cmd; me.poison = after.poison; me.tax = after.tax
  const d = after.life - before.life
  const cmd = msg.kind === 'cmd'
  if (d) changeLife(d, cmd ? {k: 'c', from: cmdFrom(msg.src, msg.i, msg.srcName), by} : {by}) // publishes
  else publish()
  if (cmd) { renderCmd(); redraw() }
}
export function cmdFrom(id, i, srcName) {
  const p = playerRec(id)
  return (p?.name ?? srcName ?? allTableSeats().find(t => t.id === id)?.name ?? '?') + (p?.commanders === 2 && p?.cmdNames?.[i] ? ` (${shortCmd(p.cmdNames[i])})` : '')
}

export function changeCmd(id, i, n, by, srcName) {
  applyOp({kind: 'cmd', src: id, i, d: n, srcName}, by)
}

// The last revert this phone applied (stamped on every change it sends, see onAdjustRequest)
export const myRevert = () => tableMode ? tableRevert : me?.revert ?? null
export function applyRevert(r) {
  r = cleanRevert(r)
  if (!r) return
  if (tableMode) {
    // Local seats on the table phone go back too
    if (r.at > (tableRevert?.at ?? 0) && r.epoch === tableGame?.epoch) {
      setTableRevert(r)
      for (const l of Object.values(locals)) {
        const snap = [...l.snaps].reverse().find(x => x.t <= r.t)
        l.life = snap?.life ?? tableStart()
        l.cmd = JSON.parse(JSON.stringify(snap?.cmd ?? {}))
        l.poison = snap?.poison ?? 0
        l.tax = [...(snap?.tax ?? [0, 0])]
        l.snaps.push(localSnap(l))
      }
      // The Log: later seat changes are greyed out, under a "reverted to" line
      for (const e of tableEvents) if (e.t > r.t && e.seat != null && !e.p) e.x = 1
      logTable({t: Date.now(), d: 0, af: 0, by: r.by, k: 'v', to: r.t})
      put(hist, tableEvents.map(e => ({...e})))
      clearQueues(); saveTable()
    }
    redraw(); return
  }
  if (!me || r.epoch !== me.epoch || r.at <= (me.revertAt ?? 0)) return
  me.revertAt = r.at
  me.revert = r
  const snap = [...snaps].reverse().find(x => x.t <= r.t)
  const st = snap?.s ?? {life: me.start, cmd: {}, poison: 0, tax: [0, 0]}
  const d = st.life - me.life
  me.life = st.life
  me.cmd = JSON.parse(JSON.stringify(st.cmd || {}))
  me.poison = st.poison || 0
  me.tax = [...(st.tax || [0, 0])]
  for (const e of myHist) if (e.t > r.t && e.k !== 'r') e.x = 1
  myHist.push({t: Date.now(), d, af: me.life, by: r.by, k: 'v', to: r.t})
  myHist = myHist.slice(-HIST_MAX)
  deltaSum = 0
  clearQueues()
  publish()
  redraw()
}

// ---------- Clock check ----------
// The sync server stamps shared state with its own clock, but game epochs, reverts, mode switches
// and Log entries still carry this phone's time, and phones drop stamps far in their future. So
// a phone whose clock is far off still gets things wrong. Comparing with other phones can't tell
// which one is wrong, so
// compare with the web server's clock: the Date header of a fresh response (a unique query, so
// no cache answers). Phones on automatic time are within a second of it.
export const CLOCK_WARN_MS = 5000
export let clockChecked = false
export async function checkClock() {
  if (clockChecked || demo) return
  clockChecked = true
  try {
    const t0 = Date.now()
    const res = await fetch(`manifest.webmanifest?clock=${t0}`, {method: 'HEAD', cache: 'no-store'})
    const t1 = Date.now()
    const server = Date.parse(res.headers.get('date') ?? '')
    if (!Number.isFinite(server) || t1 - t0 > 3000) { clockChecked = false; return } // can't tell: try again later
    showClockWarning(Math.round((t0 + t1) / 2 - (server + 500))) // the header counts whole seconds
  } catch { clockChecked = false }
}
export function showClockWarning(skew) {
  const el = $('clock-warn')
  if (Math.abs(skew) < CLOCK_WARN_MS || !room) { el.hidden = true; return }
  const s = Math.round(Math.abs(skew) / 1000)
  const by = s >= 120 ? `${Math.round(s / 60)} min` : `${s} s`
  $('clock-warn-text').textContent = skew > 0
    ? `This phone's clock is ${by} fast, so other phones may not see your changes. Turn on automatic date & time in Settings.`
    : `This phone's clock is ${by} slow, so you may not see other phones' changes. Turn on automatic date & time in Settings.`
  ;(tableMode ? $('table') : $('game')).querySelector('.bar').after(el)
  el.hidden = false
}
$('clock-warn-x').onclick = () => { $('clock-warn').hidden = true }

// ---------- Keep the screen on ----------
// Keep the screen on during a game (and always on a table display). If the system drops the
// lock (e.g. the tab was hidden), take it again as soon as we're visible.
export async function keepAwake() {
  if (wakeLock && !wakeLock.released) return
  try {
    wakeLock = await navigator.wakeLock?.request('screen')
    wakeLock?.addEventListener('release', () => {
      if (room && document.visibilityState === 'visible') setTimeout(keepAwake, 1000)
    })
  } catch {}
}
// When the phone wakes up, rejoin the room if the connection didn't come back by itself
export let hiddenAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
  if (!room) return
  keepAwake()
  // Back from Settings (perhaps after fixing the clock): check again
  if (!$('clock-warn').hidden) { clockChecked = false; checkClock() }
  if (Date.now() - hiddenAt < 5000) return
  startCatchingUp()
  redraw()
  setTimeout(() => {
    if (room && onlineUsers().size === 0 && (tableMode || Object.keys(known).length)) rejoin()
  }, 4000)
})

// #11: one rejoin at a time, and none after the user left (or switched games) meanwhile
export let rejoining = false
export async function rejoin() {
  if (rejoining || !room) return
  rejoining = true
  const code = roomCode
  const asTable = tableMode // #1: a table phone must come back as the table, never as a player
  const r = room
  room = null
  try { await r.leave() } catch {}
  if (!rejoining || roomCode !== code) return
  rejoining = false
  if (asTable) startTable(code, null)
  else startGame(code, null)
}
