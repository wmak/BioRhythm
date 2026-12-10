// The share sheet, the menu, reset, and sheet close buttons.
import qrcode from '../vendor/qrcode.js'
import {myRollName} from './dice.js'
import {$, DEFAULT_LIFE, obs, showCode} from './env.js'
import {bindSeg} from './input.js'
import {paintPartners} from './lobby.js'
import {connectionState} from './player.js'
import {allPlayers, currentEpoch, onlineUsers, playerRec, tableSeatsOf} from './peers.js'
import {adoptEpoch, game, leaveGame, me, nextStamp, redraw, removePlayer, role, room, roomCode, roomUrl, setGame, setMode, rejoin} from './sync.js'
import {tableAdopt, tableGame, tableMode} from './table.js'

// ---------- Share sheet ----------
export function openShare() {
  paintConn()
  paintInvite()
  renderWho()
  if (!$('share-sheet').open) $('share-sheet').showModal()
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
  $('copy-link').disabled = !ready
  if (!ready) {
    $('qr').replaceChildren()
    $('share-code').textContent = 'Starting…'
    $('share-url').textContent = 'The code appears once the game is ready.'
    return
  }
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  $('qr').innerHTML = qr.createSvgTag({cellSize: 6, margin: 2, scalable: true})
  $('share-code').textContent = showCode(roomCode)
  $('share-url').textContent = url
}
// The connection in words, at the top of the invite sheet: what the dot by the code means now
const andList = names => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
function paintConn() {
  const s = connectionState()
  const company = [s.phones ? plural(s.phones, 'other phone', 'other phones') : '', s.tables ? 'the table display' : ''].filter(Boolean)
  const [title, detail] = {
    down: ['No connection', `${s.offline ? 'This phone is offline.' : "Can't reach the game server."} Check Wi-Fi or mobile data. Your changes are kept here and sent when you're back.`],
    connecting: ['Connecting…', 'Reaching the game server.'],
    catching: ['Catching up…', "Getting the other phones' latest totals. Taps on other players wait a moment until it's done."],
    sending: ['Sending…', `Your changes are on their way to ${andList(company)}.`],
    live: ['Connected', `In the game with ${andList(company)}.`],
    waiting: ['Connected', 'Nobody else is in this game yet. Share the code to invite them.'],
  }[s.kind]
  const kept = s.queuedFor.length && s.kind !== 'down'
    ? ` Changes for ${andList(s.queuedFor)} are kept until ${s.queuedFor.length === 1 ? 'their phone is' : 'their phones are'} back.` : ''
  $('conn-title').textContent = title
  $('conn-detail').textContent = detail + kept
  $('conn').classList.toggle('down', s.kind === 'down')
  // The same dot as the header's
  const dot = $('conn-dot')
  dot.classList.toggle('live', s.kind !== 'down' && s.phones + s.tables > 0)
  dot.classList.toggle('down', s.kind === 'down')
  dot.classList.toggle('catching', s.kind === 'catching')
  dot.classList.toggle('sending', s.kind === 'sending')
  dot.classList.toggle('waiting', s.kind === 'waiting' || s.kind === 'connecting')
}
// Everyone in the game, at the bottom of the invite sheet: this phone first, then the phones
// connected now (a table display with the seats it keeps for people without a phone), then
// players whose phone is asleep or gone. Anyone but me can be removed from here: a connected
// phone is disconnected by the server, and anyone removed can join again with the code.
function renderWho() {
  const row = (name, color, status, {off = false, remove = null} = {}) => {
    const li = document.createElement('li'); li.className = 'who' + (off ? ' off' : '')
    li.style.setProperty('--c', color || 'var(--muted)')
    const n = document.createElement('span'); n.className = 'who-n'; n.textContent = name
    const st = document.createElement('small'); st.className = 'who-st'; st.textContent = status
    li.append(n, st)
    if (remove) {
      const b = document.createElement('button'); b.className = 'who-rm'; b.textContent = 'Remove'
      b.setAttribute('aria-label', `Remove ${name}`)
      b.onclick = remove
      li.append(b)
    }
    return li
  }
  const seats = id => tableSeatsOf(id).map(t => t.name).join(', ')
  const remove = (id, name, here) => () => {
    const what = here ? `Their phone leaves the game; they can join again with the code.` : `Every phone will drop them. If they come back, they show up again.`
    if (!confirm(`Remove ${name} from this game? ${what}`)) return
    removePlayer(id)
    renderWho()
  }
  const out = [tableMode ? row('This table', null, 'You') : row(me?.name || 'You', me?.color, 'You')]
  const online = new Set()
  for (const {userId: id} of Object.values(room?.getPeers() ?? {})) {
    online.add(id)
    if (role?.get(id) === 'table') { const s = seats(id); out.push(row('Table', null, s ? `Connected · ${s}` : 'Connected', {remove: remove(id, 'the table', true)})) }
    else { const p = playerRec(id), name = p?.name || 'Joining…'; out.push(row(name, p?.color, 'Connected', {remove: remove(id, p?.name || 'this player', true)})) }
  }
  for (const [id, p] of Object.entries(allPlayers())) {
    if (online.has(id)) continue
    out.push(row(p.name, p.color, 'Asleep or gone', {off: true, remove: remove(id, p.name, false)}))
  }
  $('share-who').replaceChildren(...out)
}
// Kept current while the sheet is open: the game becoming ready (soon after it's made), and
// phones coming and going (less often, so a Remove button isn't redrawn under a finger)
setInterval(() => { if ($('share-sheet').open) { paintConn(); paintInvite() } }, 250)
setInterval(() => { if ($('share-sheet').open) renderWho() }, 1000)

$('share').onclick = openShare
$('copy-link').onclick = async () => {
  if (room?.isReady?.() === false) return
  const url = roomUrl(roomCode)
  if (navigator.share) {
    try { await navigator.share({title: 'Join my game', url}); return } catch {}
  }
  await navigator.clipboard?.writeText(url)
  $('copy-link').textContent = 'Copied!'
  setTimeout(() => { $('copy-link').textContent = 'Copy link' }, 1500)
}
$('close-share').onclick = () => $('share-sheet').close()

// ---------- Menu ----------
export let resetLife = DEFAULT_LIFE
export const paintReset = bindSeg($('reset-life'), () => resetLife, v => { resetLife = v; $('reset-n').textContent = v })
export function openReset() {
  $('menu-sheet').close()
  resetLife = me?.start ?? tableGame?.start ?? game?.get()?.start ?? DEFAULT_LIFE
  $('reset-n').textContent = resetLife
  paintReset()
  $('reset-sheet').showModal()
}
$('reset-open').onclick = openReset
$('menu-reset').onclick = openReset
$('reset-cancel').onclick = () => $('reset-sheet').close()
export const paintModeMenu = () => $('mode-menu').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.mode === '1') === !!me?.ledger))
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
  const crowd = Object.keys(allPlayers()).length + 1 > 2 && !me?.ledger
  $('mode-menu').hidden = $('mode-menu-label').hidden = crowd
  paintPartners()
  $('menu-sheet').showModal()
}
$('reset').onclick = () => {
  const epoch = nextStamp(currentEpoch())
  const ledger = tableMode ? !!tableGame?.ledger : !!me?.ledger
  const by = myRollName()
  setGame({start: resetLife, epoch, ledger, ledgerAt: tableMode ? tableGame?.ledgerAt ?? 0 : me?.ledgerAt ?? 0, by, restore: null, revert: null, prevEpoch: tableMode ? tableGame?.epoch : me?.epoch, prevStart: tableMode ? tableGame?.start : me?.start})
  if (tableMode) { tableAdopt(epoch, resetLife, ledger, null, tableGame?.ledgerAt ?? 0, by); redraw() }
  else adoptEpoch(epoch, resetLife, null, by)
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
