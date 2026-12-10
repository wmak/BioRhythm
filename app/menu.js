// The share sheet, the menu, reset, and sheet close buttons.
import qrcode from '../vendor/qrcode.js'
import {myRollName} from './dice.js'
import {$, DEFAULT_LIFE, obs, showCode} from './env.js'
import {bindSeg} from './input.js'
import {paintPartners} from './lobby.js'
import {allPlayers, currentEpoch, onlineUsers} from './peers.js'
import {adoptEpoch, game, leaveGame, me, nextStamp, redraw, removePlayer, roomCode, roomUrl, setGame, setMode, rejoin} from './sync.js'
import {tableAdopt, tableGame, tableMode} from './table.js'

// ---------- Share sheet ----------
export function openShare() {
  const url = roomUrl(roomCode)
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  $('qr').innerHTML = qr.createSvgTag({cellSize: 6, margin: 2, scalable: true})
  $('share-code').textContent = showCode(roomCode)
  $('share-url').textContent = url
  if (!$('share-sheet').open) $('share-sheet').showModal()
}

$('share').onclick = openShare
$('copy-link').onclick = async () => {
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
export function renderAsleep() {
  const online = onlineUsers()
  const away = Object.entries(allPlayers()).filter(([id]) => !online.has(id))
  $('menu-asleep-label').hidden = !away.length
  $('menu-asleep').replaceChildren(...away.map(([id, p]) => {
    const b = document.createElement('button')
    b.className = 'big'
    b.append(`Remove ${p.name}`)
    const sm = document.createElement('small'); sm.textContent = "Asleep or gone. Remove them if they're not coming back."
    b.append(sm)
    b.onclick = () => { if (confirm(`Remove ${p.name} from this game? Every phone will drop them.`)) { removePlayer(id); renderAsleep() } }
    return b
  }))
}
$('menu').onclick = () => {
  renderAsleep()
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
