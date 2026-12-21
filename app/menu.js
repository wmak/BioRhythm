// The share sheet, the menu, reset, and sheet close buttons.
import {ask} from './ask.js'
import {$, DEFAULT_LIFE, obs, showCode} from './env.js'
import {bindSeg} from './input.js'
import {paintPartners} from './lobby.js'
import {lastLogOn, setLastLogOn} from './log.js'
import {changeSound, connectionState, setChangeSound} from './player.js'
import {allPlayers, allTableSeats, isTable, playerRec, tableSeatsOf} from './peers.js'
import {joinQrSvg} from './qr.js'
import * as St from './store.js'
import {leaveGame, me, removePlayer, resetGame, room, roomCode, roomUrl, selfUserId, setMode, setMyLife} from './sync.js'
import {tableMode} from './table.js'

// ---------- Share sheet ----------
export function openShare() {
  paintConn()
  paintInvite()
  renderWho()
  // (opened afresh: the picture again, the link under it only after a copy that fails)
  if (!$('share-sheet').open) { $('share-sheet').classList.remove('show-url'); $('share-sheet').showModal() }
}
// The code, link and QR code. A new game exists only once the server has agreed to it, so until
// then they wait: a friend who scanned early would be told there's no such game.
function paintInvite() {
  const ready = room?.isReady?.() ?? true // the demo's room has no server to wait for
  const url = roomUrl(roomCode)
  const showing = ready ? url : ''
  if ($('qr').dataset.url === showing) return
  $('qr').dataset.url = showing
  $('share-sheet').classList.toggle('starting', !ready)
  $('share-sheet').classList.remove('show-url') // (another game's link: copied by a tap again first)
  $('copy-link').disabled = !ready
  if (!ready) {
    $('qr').replaceChildren()
    $('share-code').textContent = 'Starting…'
    $('share-url').textContent = 'The code appears once the game is ready.'
    return
  }
  // The code and link are drawn into the QR picture (so a screenshot carries them); the lines
  // under it stay for the moment before the game is ready
  $('qr').innerHTML = joinQrSvg(url, roomCode)
  $('share-code').textContent = showCode(roomCode)
  $('share-url').textContent = url
}
// The connection in words, at the top of the connection page: what the dot by the code means now
const andList = names => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
function paintConn() {
  const s = connectionState()
  const company = [s.phones ? plural(s.phones, 'other phone', 'other phones') : '', s.tables ? 'the table display' : ''].filter(Boolean)
  const [title, detail] = {
    down: ['No connection', `${s.offline ? 'This phone is offline.' : "Can't reach the game server."} Check Wi-Fi or mobile data. ${s.rewind ? 'Your reset or revert is waiting here and is sent when you\'re back.' : "Your changes are kept here and sent when you're back."}`],
    connecting: ['Connecting…', 'Reaching the game server.'],
    sending: ['Sending…', company.length ? `Your changes are on their way to ${andList(company)}.` : 'Your changes are on their way to the game server.'],
    live: ['Connected', `In the game with ${andList(company)}.`],
    // (a table's own seats aren't anyone else: they're here from the start. Once it plays as a
    // phone, the seats it left behind are)
    waiting: ['Connected', Object.keys(allPlayers()).length + allTableSeats().filter(t => !tableMode || t.table !== selfUserId).length
      ? 'Everyone else is asleep or gone.'
      : 'Nobody else is in this game yet. Share the code to invite them.'],
  }[s.kind]
  $('conn-title').textContent = title
  $('conn-detail').textContent = detail
  $('conn').classList.toggle('down', s.kind === 'down')
  // The same dot as the header's
  const dot = $('conn-dot')
  dot.classList.toggle('live', s.kind !== 'down' && s.phones + s.tables > 0)
  dot.classList.toggle('down', s.kind === 'down')
  dot.classList.toggle('sending', s.kind === 'sending' || (s.kind === 'down' && s.rewind))
  dot.classList.toggle('waiting', s.kind === 'waiting' || s.kind === 'connecting')
}
// Everyone in the game, at the bottom of the connection page: this phone first, then the phones
// connected now (a table display with the seats it keeps for people without a phone), then
// players whose phone is asleep or gone. Anyone but me can be removed from here: a connected
// phone is disconnected by the server, and anyone removed can join again with the code.
// Each row's status as an icon too (the words stay, for screen readers and the one-column list):
// me, connected now, asleep or gone (a phone), not connected (a table)
const WHO_ICON = {
  you: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  on: '<path d="M4 20v-3M9 20v-7M14 20V9M19 20V4"/>',
  asleep: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  down: '<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5M3 3l18 18"/>',
}
const whoIcon = kind => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${WHO_ICON[kind]}</svg>`
function renderWho() {
  const row = (name, color, status, {off = false, remove = null} = {}) => {
    const li = document.createElement('li'); li.className = 'who' + (off ? ' off' : '')
    li.style.setProperty('--c', color || 'var(--muted)')
    const n = document.createElement('span'); n.className = 'who-n'; n.textContent = name
    const st = document.createElement('small'); st.className = 'who-st'; st.textContent = status
    const kind = status === 'You' ? 'you' : !off ? 'on' : /^Not connected/.test(status) ? 'down' : 'asleep'
    const ic = document.createElement('span'); ic.className = `who-ic ${kind}`; ic.title = status; ic.innerHTML = whoIcon(kind)
    li.append(n, ic, st)
    if (remove) {
      const b = document.createElement('button'); b.className = 'who-rm'; b.textContent = 'Remove'
      b.setAttribute('aria-label', `Remove ${name}`)
      b.onclick = remove
      li.append(b)
    }
    return li
  }
  const seats = id => tableSeatsOf(id).map(t => t.name).join(', ')
  const remove = (id, name, here) => async () => {
    const what = here ? `Their phone leaves the game; they can join again with the code.` : `Every phone will drop them. If they come back, they show up again.`
    if (!await ask({title: `Remove ${name}?`, text: what, ok: 'Remove', danger: true})) return
    removePlayer(id)
    renderWho()
  }
  const out = [tableMode ? row('This table', null, 'You') : row(me?.name || 'You', me?.color, 'You')]
  const online = new Set()
  for (const {userId: id} of Object.values(room?.getPeers() ?? {})) {
    online.add(id)
    if (isTable(id)) { const s = seats(id); out.push(row('Table', null, s ? `Connected · ${s}` : 'Connected', {remove: remove(id, 'the table', true)})) }
    else { const p = playerRec(id), name = p?.name || 'Joining…'; out.push(row(name, p?.color, 'Connected', {remove: remove(id, p?.name || 'this player', true)})) }
  }
  for (const [id, p] of Object.entries(allPlayers())) {
    if (online.has(id)) continue
    out.push(row(p.name, p.color, 'Asleep or gone', {off: true, remove: remove(id, p.name, false)}))
  }
  // A table display that isn't connected (asleep, or closed without Exit), with its seats: it can
  // be removed, seats and all, so a table that's gone doesn't leave its seats in the game for ever
  const tables = new Set(allTableSeats().map(t => t.table))
  for (const [id, p] of Object.entries(St.S.players)) if (p?.kind === 'table') tables.add(id)
  for (const id of tables) {
    // A table that has joined as a player since (its record is a phone's now), or one gone from the
    // game since (that player removed): its seats are left with no table to remove them, so each
    // can be removed here
    if (St.S.players[id]?.kind !== 'table') {
      for (const t of tableSeatsOf(id)) out.push(row(t.name, t.color, 'Seat · its table left', {off: true, remove: remove(t.id, t.name, false)}))
      continue
    }
    if (online.has(id) || id === selfUserId) continue
    const s = seats(id)
    out.push(row('Table', null, s ? `Not connected · ${s}` : 'Not connected', {off: true, remove: remove(id, 'the table', false)}))
  }
  $('share-who').replaceChildren(...out)
}
// Kept current while the sheet is open: the game becoming ready (soon after it's made), and
// phones coming and going (less often, so a Remove button isn't redrawn under a finger)
setInterval(() => { if ($('share-sheet').open) { paintConn(); paintInvite() } }, 250)
setInterval(() => { if ($('share-sheet').open) renderWho() }, 1000)

$('share').onclick = openShare
// The copy button on the QR picture's corner: the link to the clipboard, and a tick for a moment
$('copy-link').onclick = async () => {
  if (room?.isReady?.() === false) return
  const url = roomUrl(roomCode)
  try { await navigator.clipboard.writeText(url) } catch {
    // No clipboard here (or it was refused): the phone's share sheet if it has one, else the link
    // under the picture, shown and selected, ready to copy by hand
    // (the share sheet closed without sharing is the person's choice; refused or failing, the link)
    if (navigator.share) {
      try { await navigator.share({title: 'Join my game', url}); return } catch (e) { if (e?.name === 'AbortError') return }
    }
    $('share-sheet').classList.add('show-url')
    getSelection()?.selectAllChildren($('share-url'))
    return
  }
  $('share-sheet').classList.remove('show-url') // (copied after all: the picture is enough again)
  const b = $('copy-link')
  b.classList.add('copied'); b.setAttribute('aria-label', 'Link copied')
  clearTimeout(b._t)
  b._t = setTimeout(() => { b.classList.remove('copied'); b.setAttribute('aria-label', 'Copy link') }, 1500)
}
$('close-share').onclick = () => $('share-sheet').close()

// ---------- Menu ----------
export let resetLife = DEFAULT_LIFE
export const paintReset = bindSeg($('reset-life'), () => resetLife, v => { resetLife = v; $('reset-n').textContent = v })
export function openReset() {
  $('menu-sheet').close()
  resetLife = St.S.game?.start ?? me?.start ?? DEFAULT_LIFE
  $('reset-n').textContent = resetLife
  paintReset()
  $('reset-sheet').showModal()
}
$('menu-reset').onclick = openReset
$('reset-cancel').onclick = () => $('reset-sheet').close()
// The game's mode, or the one I just chose if the server hasn't answered yet; repainted when it
// answers, while the menu is open
const ledgerShown = () => St.pending(m => m.type === 'mode').at(-1)?.ledger ?? !!(St.S.game?.ledger ?? me?.ledger)
export const paintModeMenu = () => $('mode-menu').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.mode === '1') === !!ledgerShown()))
St.onChange(() => { if ($('menu-sheet').open) paintModeMenu() })
$('mode-menu').addEventListener('click', e => {
  const b = e.target.closest('button[data-mode]')
  if (!b) return
  setMode(b.dataset.mode === '1')
  paintModeMenu()
})
$('menu').onclick = () => {
  paintModeMenu()
  // 1v1 is for two players: with more in the game the choice is hidden (unless the game is
  // already in 1v1, so it can still be switched back)
  const crowd = Object.keys(allPlayers()).length + allTableSeats().length + 1 > 2 && !me?.ledger
  $('mode-menu').hidden = $('mode-menu-label').hidden = crowd
  paintPartners()
  paintLastLog()
  $('menu-sheet').showModal()
}
// Switches: the newest Log line under the Commander damage card (not in 1v1, which has no such card),
// and a sound when someone else changes my life, commander damage or poison (off at first)
const paintToggle = (id, on) => {
  $(id).classList.toggle('on', on)
  $(id).setAttribute('aria-pressed', String(on))
  $(id + '-label').textContent = on ? 'On' : 'Off'
}
const paintLastLog = () => {
  $('menu-last-log').hidden = !!me?.ledger
  paintToggle('menu-last-log', lastLogOn)
  paintToggle('menu-sound', changeSound)
}
$('menu-last-log').onclick = () => { setLastLogOn(!lastLogOn); paintLastLog() }
$('menu-sound').onclick = () => { setChangeSound(!changeSound); paintLastLog() }
$('reset').onclick = () => {
  resetGame(resetLife)
  $('reset-sheet').close()
}
$('leave').onclick = leaveGame
$('close-menu').onclick = () => $('menu-sheet').close()

// Sheets are full screen: each gets a ✕ in the corner (it replaces the old Done/Close buttons)
for (const d of document.querySelectorAll('dialog')) {
  // Sheets fill the screen, so a tap on empty space must not close them (#6); ✕ does
  if (!d.classList.contains('sheet')) { d.addEventListener('click', e => { if (e.target === d) d.close() }); continue }
  const x = document.createElement('button')
  x.className = 'sheet-x'
  x.setAttribute('aria-label', 'Close')
  x.textContent = '✕'
  x.onclick = () => d.close()
  d.prepend(x)
}

// ---------- Service worker ----------
// Only for system notifications (Android needs one to show them). It caches nothing.
// Relative path, so its scope is this folder both locally and under /biorhythm/ on GitHub Pages.
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('service worker', err))
}

// Set life total: my life typed in, from -999 to 9999 (the game's limits)
$('menu-set-life').onclick = async () => {
  $('menu-sheet').close()
  let text = '', value = String(me?.life ?? '')
  for (;;) {
    const v = await ask({title: 'Set life total', text, ok: 'Set', value, inputMode: 'numeric', sign: true})
    if (v === null || !me) return
    const n = Number(v.trim().replace('−', '-'))
    if (v.trim() && Number.isInteger(n) && n >= -999 && n <= 9999) { setMyLife(n); return }
    text = 'Enter a whole number from −999 to 9999'
    value = v // asked again with what was typed, to correct
  }
}
