// The game on this phone: joining and leaving, my own changes, and staying connected. The sync
// server keeps the game itself (server/game.js) and carries out every change anyone makes;
// app/store.js holds what it last said, with my changes on their way drawn on top. This module
// turns what the user does into messages, and redraws whenever anything changes.
import {joinServerRoom} from './serverroom.js'
import {addGoodbye, dropGoodbye, sendGoodbyes} from './goodbyes.js'
import {ask} from './ask.js'
import {artUrl, fillArtUrls} from './art.js'
import {showNews} from './dice.js'
import {$, DEFAULT_LIFE, SPEED, SYNC_URL, demo, key, ms, obs, showCode, shortCode, store, testroom, touchRoom} from './env.js'
import {lobbyByLink, openCard, wantTable} from './lobby.js'
import {renderHistory} from './log.js'
import {recentDelta} from './peers.js'
import {breakCalled, changedByOther, renderCmd, renderMe, renderOthers, updateStatus} from './player.js'
import {myArt, myColor, myCommanders, myName, setMyName} from './prefs.js'
import * as St from './store.js'
import {leaveTable, renderTable, startTable, tableMode} from './table.js'

export let room = null
export let roomCode = null
export let me = null // my player, as everyone sees it (my changes on their way included)
export let selfUserId = null // this phone's id in the game (worked out from its secret)
export let wakeLock = null
export const setRoomCode = code => { roomCode = code }
export const releaseWake = () => { wakeLock?.release?.(); wakeLock = null }
export const roomUrl = code => `${location.origin}${location.pathname}#${code}`

// Saved games from before the game server (each phone kept its own counters then): they start
// fresh, so what the phone kept for them goes
for (const k of Object.keys(localStorage)) if (/^biorhythm:(room|known|outbox|game|applied|peers|gone|table|rollSeen|firstSeen):/.test(k)) localStorage.removeItem(k)
// A game left in a tab is marked for the other tabs (see noteLeft); after a day no tab still asleep
// with it open matters, so the mark goes (in any namespace: the key ends biorhythm:left:CODE)
for (const k of Object.keys(localStorage)) if (/(^|\|)biorhythm:left:/.test(k)) {
  try { if (!(Date.now() - JSON.parse(localStorage.getItem(k))?.at < 86400000)) localStorage.removeItem(k) } catch { localStorage.removeItem(k) }
}

// What other phones know about me: name, colour, commanders and their art
// (an emptied name box keeps the name the game has for me)
export const myProfile = () => ({name: myName || St.S.players[selfUserId]?.name || 'Player', color: myColor, commanders: myCommanders,
  cmdNames: myArt.map(a => a?.name ?? null), art: myArt.map(artUrl)})

// create: this phone is starting the game. Only creating makes a game on the server; joining a
// code nobody created gets "no such game" (roomMissing). resume: this phone has this game saved,
// so if the server has deleted it (a day after its last use) it comes back from that copy.
// rejoin: a player who was removed chose to come back (see roomMissing).
// onDown only from the room in use: one left on purpose can give up on its leave seconds later,
// after this game was opened again, and mustn't mark that new connection as down
export const connect = (code, {create = false, resume = false, rejoin = false, start, ledger} = {}) => { const r = joinServerRoom({
  url: SYNC_URL, code, create, resume, rejoin, speed: SPEED, test: !!testroom, uid: demo ? demo.demoUid(tableMode) : null,
  hello: () => ({as: tableMode ? 'table' : 'phone', profile: tableMode ? {name: 'Table'} : myProfile(),
    ...(create ? {start, ledger: !!ledger} : {}), seed: St.seed(), ...(demo ? {demo: demo.demoSetup()} : {})}),
  onMessage: m => { if (roomCode === code) heard(m) },
  onRoomError: (kind, info) => roomMissing(code, kind, info),
  onDown: () => { if (roomCode === code && room === r) St.connectionDown() },
}); return r }

// The server needs newer code than this page has: refresh. By itself only when none of my
// changes is still on its way and no tap is adding up; otherwise the banner asks (what's on its
// way is kept on the phone and survives the refresh, but a refresh mid-tap would surprise).
// A refresh by itself that brought back a page still too old (the server is deployed before the
// app, or the browser kept the old app in its cache) is followed by the next only after a wait,
// twice as long each time (30 s up to 10 minutes), or the page would reload over and over.
let outdatedTimer = null
const RELOADS = 'biorhythm:outdatedReloads' // {at, n}: this tab's refreshes by itself
const readReloads = () => { try { return JSON.parse(sessionStorage.getItem(RELOADS)) } catch { return null } }
export function outdated() {
  obs.log('info', 'app outdated', {'app.mode': tableMode ? 'table' : 'player'})
  $('update-banner').hidden = false
  clearInterval(outdatedTimer)
  const idle = () => !St.unsent() && !deltaSum
  const r = readReloads()
  const n = r && Number.isFinite(r.at) && Date.now() - r.at < ms(30 * 60000) ? r.n || 0 : 0
  const due = n ? r.at + ms(Math.min(600000, 30000 * 2 ** (n - 1))) : 0
  const tryReload = () => {
    if (!idle() || Date.now() < due) return
    clearInterval(outdatedTimer)
    try { sessionStorage.setItem(RELOADS, JSON.stringify({at: Date.now(), n: n + 1})) } catch {}
    location.reload()
  }
  outdatedTimer = setInterval(tryReload, ms(1000))
  tryReload()
}
$('update-banner').onclick = () => location.reload()

// The server won't have this phone in the game: no such game, a new game's code already in use,
// removed by another player, full, or too many wrong codes or new games from this network
// (limited, info = {retryMs, why}). Back to the home page, with the code and the reason.
let refusing = null // the game roomMissing is closing (a second refusal while it does is the same one)
export async function roomMissing(code, kind, info = {}) {
  if (roomCode !== code || refusing === code) return
  if (kind === 'outdated') return outdated()
  refusing = code
  obs.log('info', 'room refused', {'room.error': kind, 'app.mode': tableMode ? 'table' : 'player'})
  const wasTable = tableMode
  // Whatever was open was about this game: the sheets, the menu, a seat's panel on a table
  for (const d of document.querySelectorAll('dialog[open]')) d.close()
  $('seat-overlay').hidden = true
  // Only a game that doesn't exist (or was never this phone's) is forgotten. Removed or held
  // back for a minute: keep what this phone saved, so trying again carries on where it was.
  // Either way this phone doesn't say it's leaving: it was refused, it didn't choose to go.
  const forget = kind === 'nogame' || kind === 'taken' || kind === 'left'
  try {
    if (wasTable) await leaveTable({leave: false, forget})
    else { await closeRoom(); me = null; roomCode = null; history.replaceState(null, '', location.pathname); releaseWake() }
  } finally { refusing = null }
  if (forget) St.forgetStore(code)
  // (told here it was left: opening its link in this tab again is choosing to go back in)
  if (kind === 'left') try { sessionStorage.removeItem(tabKey(code)) } catch {}
  $('game').hidden = true; $('table').hidden = true; $('lobby').hidden = false
  $('code').value = showCode(code)
  // Join (as the message says) comes back as what this phone was: a table display with its seats,
  // or a player (not whatever the Player | Table display toggle last remembered)
  wantTable(wasTable, false)
  const mins = Math.ceil((info.retryMs ?? 60000) / 60000)
  const later = mins <= 1 ? 'a minute' : `${mins} minutes`
  $('code-error').textContent = kind === 'taken' ? 'That code was already in use. Start the game again.'
    : kind === 'kicked' ? `You were removed from game ${showCode(code)}. Join again to get back in.`
    : kind === 'left' ? `You left game ${showCode(code)} in another tab or window.`
    : kind === 'full' ? `Game ${showCode(code)} is full.`
    : kind === 'serverold' ? 'The game server is being updated. Try again in a minute.'
    : kind === 'limited' && info.why === 'creates' ? `Too many new games from this network. Try again in ${later}.`
    : kind === 'limited' ? `Too many wrong codes from this network. Try again in ${later}.`
    : `No game ${showCode(code)}. Check the code, or start a new game.`
  $('code-error').hidden = false
  openCard('join') // the reason shows on the Join tab, even for whoever started the game
  // Removed while this phone was away: it reconnected by itself, so ask whether to go back in
  if (kind === 'kicked' && info.away) {
    const yes = await ask({title: `You were removed from game ${showCode(code)}`, ok: 'Join again', cancel: 'Not now'})
    // (unless another game was opened meanwhile)
    if (yes && !room) wasTable ? startTable(code, null, {rejoin: true}) : startGame(code, null, false, {rejoin: true})
  }
}

// Left on purpose in another tab or window of this browser (the same player): this one leaves the
// game too, rather than putting the player back in it as a new one when it's next looked at
const leftKey = code => `biorhythm:left:${code}`
// When this tab opened the game (sessionStorage: kept when the browser reloads a tab it put to
// sleep, not given to a new tab), so a tab that had it open before it was left can be told apart
const tabKey = code => `biorhythm:tab:${code}`
const tabOpened = code => { try { return +sessionStorage.getItem(tabKey(code)) || null } catch { return null } }
export const noteLeft = code => {
  if (!code || !selfUserId) return
  store.set(leftKey(code), {uid: selfUserId, at: Date.now()})
  try { sessionStorage.removeItem(tabKey(code)) } catch {} // (this tab left: its own link opens it again)
}
function leftElsewhere() {
  if (!roomCode || !selfUserId) return
  const v = store.get(leftKey(roomCode), null)
  if (v?.uid === selfUserId) roomMissing(roomCode, 'left')
}
addEventListener('storage', e => { if (roomCode && e.key === key(leftKey(roomCode))) leftElsewhere() })
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') leftElsewhere() })

// ---------- Opening a game ----------
// The same for a player and for a table display
export function openRoom(code, opts = {}) {
  dropGoodbye(code) // back in this game: a goodbye still waiting for it must not take me out
  // Left in another tab after this one opened it, and opened here again without choosing to (the
  // browser reloading this tab from its address): leave it here too. Else opened again: not left.
  // (the marker is this browser's, so the same player's: this tab's id isn't known yet here)
  const left = store.get(leftKey(code), null), opened = tabOpened(code)
  if (!opts.create && !opts.rejoin && Number.isFinite(left?.at) && opened && opened < left.at) queueMicrotask(() => roomMissing(code, 'left'))
  else store.del(leftKey(code))
  try { sessionStorage.setItem(tabKey(code), String(Date.now())) } catch {}
  St.openStore(code, m => room?.send(m) ?? false)
  room = connect(code, opts)
  $('code-error').hidden = true
  // A real phone works its id out from its secret, which takes a moment: until then it's the one
  // in this phone's copy of the game (the same id), so the screen starts as it was left
  selfUserId = room.selfId() ?? St.S.self ?? null
  room.getSelf().then(s => { if (room && roomCode === code) { selfUserId = s.userId; refreshMe(); redraw() } })
  room.onUserJoin(() => redraw())
  room.onUserLeave(() => redraw())
  obs.log('info', 'room opened', {'app.mode': tableMode ? 'table' : 'player'})
}

export function startGame(code, startLife, ledger = false, {rejoin = false} = {}) {
  lobbyByLink(null)
  if (!myName) { setMyName('Player'); store.set('biorhythm:name', myName) }
  roomCode = code
  history.replaceState(null, '', '#' + code)
  // Playing this game as a phone now: a refresh must not bring it back as the table display it
  // once was here (removed, refused, or its tab closed without Exit)
  if (!demo && store.get('biorhythm:tableRoom', null) === code) store.del('biorhythm:tableRoom')
  // A game I started that the server hasn't made yet (reloaded before it answered): start it again
  const made = startLife == null && !St.hasCopy(code) ? St.starting(code) : null
  if (made) { startLife = made.start; ledger = !!made.ledger } else if (startLife != null) St.noteStarting(code, {start: startLife, ledger})
  pendingStart = startLife ?? null
  openRoom(code, {create: startLife != null, resume: startLife == null && St.hasCopy(code), rejoin, start: startLife, ledger})
  refreshMe()
  fillArtUrls() // art chosen before its address was kept reaches the other phones
  $('lobby').hidden = true
  $('game').hidden = false
  $('room-label').textContent = shortCode(code)
  $('room-label').dataset.code = code
  touchRoom(code)
  redraw()
  keepAwake()
}
let pendingStart = null // a game I'm starting: its life before the server has made it

// Everything the server says comes through here
function heard(m) {
  // Someone else changed my life (a tap, or commander damage), and nothing else did (a revert, or
  // being taken out of the game, isn't a tap): my panel shows it as it does my own taps
  const tapped = m.type === 'upd' && !!m.players?.[selfUserId] &&
    (m.log ?? []).some(e => ['l', 'c'].includes(e?.k) && e.who === selfUserId && e.by !== selfUserId) &&
    !(m.log ?? []).some(e => ['r', 'rs', 'v'].includes(e?.k))
  const lifeWas = tapped ? me?.life : null
  // Someone else changed my life, commander damage or poison: a chime, if I've turned it on
  const byOther = m.type === 'upd' && !tableMode &&
    (m.log ?? []).some(e => ['l', 'c', 'p'].includes(e?.k) && e.who === selfUserId && e.by && e.by !== selfUserId)
  const before = St.receive(m)
  if (m.self) selfUserId = m.self
  if (m.type === 'upd') noteDeltas(before)
  refreshMe()
  if (lifeWas != null && me && me.life !== lifeWas) showMyDelta(me.life - lifeWas)
  if (byOther) changedByOther()
  if (m.type === 'welcome') { try { sessionStorage.removeItem(RELOADS) } catch {} } // new enough again
  if (m.type === 'welcome' || m.type === 'reload') {
    const mine = St.S.players[selfUserId]
    // My name, colour and art might have changed while I was away
    if (!tableMode && mine && JSON.stringify(profileOf(mine)) !== JSON.stringify(myProfile())) publish()
  }
  if (m.type === 'saved') return
  touchRoom(roomCode)
  checkCalled()
  showNews()
  if ($('hist-sheet').open) renderHistory()
  if ($('cmd-sheet').open) renderCmd()
  redraw()
}
const profileOf = p => ({name: p.name, color: p.color, commanders: p.commanders, cmdNames: p.cmdNames, art: p.art})
St.onChange(what => { if (what === 'mine') { refreshMe(); redraw() } })

// Other players' cards say how much they just changed by, for a moment
function noteDeltas(before) {
  for (const [id, prev] of Object.entries(before ?? {})) {
    const now = St.S.players[id]
    if (id === selfUserId || !prev || !now || prev.life === now.life) continue
    const r = recentDelta.get(id) ?? {sum: 0}
    r.sum += now.life - prev.life
    clearTimeout(r.timer)
    r.timer = setTimeout(() => { recentDelta.delete(id); redraw() }, ms(1600))
    recentDelta.set(id, r)
  }
}

// My player: the server's record (or, before it has answered, the start), with my changes on
// their way, and my own name, colour and art as this phone has them
export function refreshMe() {
  if (!roomCode || tableMode) { me = null; return }
  const g = St.S.game
  const start = g?.start ?? pendingStart ?? DEFAULT_LIFE
  const rec = selfUserId ? St.S.players[selfUserId] : null
  const base = rec ?? {life: start, cmd: {}, poison: 0, tax: [0, 0], brk: null, brkCalled: null}
  const counters = selfUserId ? St.overlay(selfUserId, base) : base
  me = {...base, ...counters, name: myName || rec?.name || 'Player', color: myColor, commanders: myCommanders,
    cmdNames: myArt.map(a => a?.name ?? null), start, ledger: !!g?.ledger, epoch: g?.id ?? 0}
  // My break as I last set it, if the server doesn't have that yet. No call back shows with it
  // (or is announced, see checkCalled): a new break can't have had one, and one from a break I'm
  // back from is over.
  const brk = St.pending(m => m.type === 'break').at(-1)
  if (brk) { me.brk = brk.on ? me.brk ?? true : null; me.brkCalled = null }
}

// A call back from my break: say so once (also if it came while this phone was asleep)
function checkCalled() {
  if (!me?.brk || !me.brkCalled) return
  const k = `biorhythm:called:${roomCode}`
  if (store.get(k, 0) === me.brk) return
  store.set(k, me.brk)
  breakCalled(me.brkCalled)
}

// ---------- My changes ----------
export let deltaSum = 0
export let deltaTimer = null
// My own life: shown at once, with the running change beside it
export function changeLife(n) {
  if (!me || !selfUserId || !n) return
  // Counted before the change: it redraws my panel at once, delta included
  deltaSum += n
  if (!St.change(selfUserId, {kind: 'life', d: n})) { deltaSum -= n; return }
  showMyDelta(0)
}
// My life set to a number typed in: one change that makes it exactly n
export function setMyLife(n) {
  if (!me || !selfUserId || n === me.life) return
  const d = n - me.life
  deltaSum += d
  if (!St.change(selfUserId, {kind: 'life', d, set: n})) { deltaSum -= d; return }
  showMyDelta(0)
}
function showMyDelta(n) {
  deltaSum += n
  clearTimeout(deltaTimer)
  deltaTimer = setTimeout(() => { deltaSum = 0; renderMe() }, ms(1600))
  navigator.vibrate?.(8)
}
// Commander damage I took from another player's commander (src, its index i)
export function changeCmd(src, i, n) { if (selfUserId) St.change(selfUserId, {kind: 'cmd', src, i, d: n}) }
export function changeMine(op) { if (selfUserId) St.change(selfUserId, op) }
// A change to another player (or a table's seat): carried out by the server at once, for everyone
export function sendAdjust(id, d) { St.change(id, {kind: 'life', d}) }
export function sendOp(id, op) { St.change(id, op) }
// My name, colour, commanders or art changed
let profileTimer = null
export function publish() {
  refreshMe(); renderMe()
  if (!room || tableMode) return
  clearTimeout(profileTimer)
  profileTimer = setTimeout(() => St.control({type: 'profile', profile: myProfile()}), ms(200))
}
// The whole game: back to a starting life, back to a moment in the Log, the game from before
// the last reset, or 1v1
export const resetGame = start => St.control({type: 'reset', start})
export const revertTo = n => St.control({type: 'revert', to: n})
export const restoreTo = n => St.control({type: 'restore', to: n})
export const setMode = ledger => St.control({type: 'mode', ledger})
export const setBreakOn = on => { St.control({type: 'break', on}); refreshMe(); redraw() }
export const callBackTo = id => St.control({type: 'call', to: id})
// Where the server sends a push when I'm called back from a break (see app/player.js pushSignup)
export const sendPush = endpoint => St.control({type: 'push', endpoint})

// ---------- Connection ----------
// No way to reach anyone: the phone is offline, or it has had no connection to the sync server
// for a few seconds (to connect, or to reconnect after a blip, which changes nothing)
const CONNECT_GRACE_MS = 4000
export function networkDown() {
  if (!room) return false
  if (navigator.onLine === false) return true
  return (room.downFor?.() ?? 0) > ms(CONNECT_GRACE_MS)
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

// The one place to redraw after the game changes: whichever screen this phone is showing
export function redraw() {
  if (tableMode) { renderTable(); return }
  if (!me) return
  renderOthers()
  renderMe()
  updateStatus()
}

// ---------- Leaving ----------
// Closing a room (as a player or the table): nothing of it should linger or write to it again.
// leave: this phone is leaving the game on purpose, so the server takes it out. Only then: a
// phone switching to another game, or refused, stays in this one (and can come back to it).
// A leave the server can't hear now (no connection, or no answer in time) becomes a goodbye,
// said as soon as the phone can (app/goodbyes.js): it's noted first, so even closing the page
// straight away can't lose it. Either carries my changes still on their way (to other players:
// leaving forgets them on this phone), carried out just before I leave.
export async function closeRoom({leave = false} = {}) {
  const r = room, code = St.S.code
  const ops = leave && r ? St.leftover() : [] // (before the store closes)
  room = null
  // (closed here: this tab no longer has it open, see openRoom; a tab the browser put to sleep
  // with the game open never gets here, and keeps its stamp)
  if (code) try { sessionStorage.removeItem(tabKey(code)) } catch {}
  St.closeStore()
  selfUserId = null
  if (!r) return
  if (!leave) { try { r.close() } catch {} return }
  addGoodbye(code, r.testId?.(), ops, tableMode ? 'table' : 'phone')
  r.leave(ops).then(ok => { if (ok) dropGoodbye(code); else sendGoodbyes() }, () => sendGoodbyes())
}
// Leave for another game without forgetting this one
export async function switchGame() {
  await closeRoom()
  me = null
  roomCode = null
}
// Take a player out of the game, for everyone (they show up again if they come back)
export function removePlayer(id) { St.control({type: 'kick', to: id}) }
// Leave on purpose: gone from the game for good, and from this phone
export async function leaveGame() {
  $('menu-sheet').close()
  St.flush()
  await new Promise(r => setTimeout(r, ms(300))) // let my last changes go out before the goodbye
  const code = roomCode
  noteLeft(code)
  await closeRoom({leave: true})
  St.forgetStore(code)
  me = null // nothing should write to the old room after leaving
  roomCode = null
  history.replaceState(null, '', location.pathname)
  releaseWake()
  $('game').hidden = true
  $('lobby').hidden = false
}

// ---------- Keep the screen on ----------
// Keep the screen on during a game (and always on a table display). If the system drops the
// lock (e.g. the tab was hidden), take it again as soon as we're visible. Safari refuses it to a
// page nobody has tapped yet (opened by a link or a QR code, or refreshed), so a tap asks too.
// One request at a time: with two, one lock would be lost track of and never let go.
let asking = false, askAgain = false // askAgain: tapped since that request, which may be refused for want of a tap
export async function keepAwake() {
  if (!room || !navigator.wakeLock || (wakeLock && !wakeLock.released)) return
  if (asking) { askAgain = true; return }
  asking = true; askAgain = false
  try {
    wakeLock = await navigator.wakeLock.request('screen')
    // (the game closed while it was asked for, refused as it opened, say: not kept for the home page)
    if (!room) releaseWake()
    else wakeLock.addEventListener('release', () => {
      if (room && document.visibilityState === 'visible') setTimeout(keepAwake, 1000)
    })
  } catch {}
  asking = false
  if (askAgain) keepAwake()
}
// (for a finger, Safari counts it lifting as the tap, not it landing)
for (const type of ['pointerup', 'touchend', 'click']) window.addEventListener(type, () => keepAwake(), {capture: true})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && room) { keepAwake(); redraw() }
})
