// The Log sheet, and reverting or restoring the game from it. The server keeps one Log for the
// whole game (server/game.js): every change to anyone, resets, reverts, rolls and picks.
import {$, obs} from './env.js'
import * as St from './store.js'
import {me, restoreTo, revertTo, selfUserId} from './sync.js'
import {cmdLabel, isTable} from './peers.js'
import {tableMode} from './table.js'

const timeOf = t => new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
// A player's name now (or as it was, if they've left), and their colour
const nameOf = (id, then) => id === selfUserId && me ? me.name : St.S.players[id]?.name ?? then ?? '?'
const colorOf = id => id === selfUserId && me ? me.color : St.S.players[id]?.color
// Whose commander: their name, and which of their partners
function cmdFrom(e) {
  const p = St.S.players[e.from]
  const name = nameOf(e.from, e.fn)
  return p?.commanders === 2 && p.cmdNames?.[e.i] ? `${name} (${cmdLabel(p.cmdNames, e.i, 2)})` : name
}
// A roll or pick, in words
export function rollText(e) {
  const r = e.roll ?? {}
  const by = nameOf(e.by, e.bn)
  if (r.kind === 'die') return `${by} ${r.sides === 2 ? 'flipped a coin' : 'rolled d' + r.sides}: ${r.result}`
  const name = nameOf(r.id, r.name)
  return r.mode === 'opp' ? `Random opponent for ${nameOf(r.asker, r.an)}: ${name}` : `${by} picked a random player: ${name}`
}

// ---------- History ----------
export function renderHistory() {
  const rows = St.logRows().filter(e => ['l', 'c', 'r', 'rs', 'v', 'x'].includes(e.k))
    .sort((a, b) => (b.p ? 0 : 1) - (a.p ? 0 : 1) || b.n - a.n || (b.tt ?? b.at) - (a.tt ?? a.at))
  const list = $('hist-list')
  if (!rows.length) { list.innerHTML = '<p class="hint">No changes yet.</p>'; return }
  list.replaceChildren(...rows.slice(0, 120).map(e => {
    const row = document.createElement('div')
    row.className = 'hist-row' + (e.x ? ' undone' : '') + (e.p ? ' prev' : '')
    row.style.setProperty('--c', ['l', 'c'].includes(e.k) ? colorOf(e.who) || 'var(--muted)' : 'var(--muted)')
    const t = e.tt ?? e.at
    // Tap a change to put the game back to just after it (not a revert marker itself). Rows from
    // before the last reset restore that game instead.
    if (!['v', 'rs', 'x'].includes(e.k) && Number.isFinite(e.n) && !(e.p && e.k === 'r')) {
      row.classList.add('tappable')
      row.tap = () => e.p ? openRestore(e.n, t) : openRevert(e.n, t)
    }
    const main = document.createElement('div'); main.className = 'hist-main'
    const sub = document.createElement('div'); sub.className = 'hist-sub'
    const by = nameOf(e.by, e.bn)
    if (e.k === 'r') {
      main.textContent = e.by ? `Game reset by ${by} · everyone at ${e.af}` : `New game · everyone at ${e.af}`
      sub.textContent = timeOf(t)
    } else if (e.k === 'rs') {
      main.textContent = `↺ ${isTable(e.by) ? 'The table' : by} restored the game from ${timeOf(e.toAt)}`
      sub.textContent = timeOf(t)
    } else if (e.k === 'x') {
      main.textContent = rollText(e)
      sub.textContent = timeOf(t)
    } else if (e.k === 'v') {
      main.textContent = `↺ ${isTable(e.by) ? 'The table' : by} reverted to ${timeOf(e.toAt)}`
      sub.textContent = timeOf(t)
    } else {
      const d = document.createElement('b')
      d.className = e.d > 0 ? 'pos' : 'neg'
      d.textContent = (e.d > 0 ? '+' : '−') + Math.abs(e.d)
      main.append(`${nameOf(e.who, e.wn)} `, d, ` → ${e.af}`)
      const parts = []
      if (e.k === 'c') parts.push(`commander damage from ${cmdFrom(e)}`)
      if (e.by && e.by !== e.who) parts.push(`by ${by}`)
      parts.push(timeOf(t))
      sub.textContent = parts.join(' · ')
    }
    row.append(main, sub)
    return row
  }))
}
// The rows are rebuilt on every update while the Log is open, so a row can be replaced between
// finger down and up and its click lost. Remember the row's action on pointerdown and run it on
// pointerup anywhere in the list instead (as #7 does for call-backs).
export function tapRows(list) {
  let down = null
  list.addEventListener('pointerdown', e => { down = e.button === 0 ? e.target.closest?.('.tappable')?.tap ?? null : null })
  window.addEventListener('pointercancel', () => { down = null })
  window.addEventListener('pointerup', e => {
    const tap = down
    down = null
    if (tap && list.contains(e.target)) tap()
  })
}
tapRows($('hist-list'))
$('hist-open').onclick = () => { renderHistory(); $('hist-sheet').showModal() }
$('close-hist').onclick = () => $('hist-sheet').close()

// ---------- Revert and restore (from the Log) ----------
// Tap a Log line to put the whole game back to just after it: the server sets everyone's life,
// commander damage, poison and tax to what they were then (asleep or not), and greys out what
// came after. Lines from before the last reset bring that game back instead (undo a reset).
let pick = null // {n, restore}
export function openRevert(n, t) {
  pick = {n, restore: false}
  $('revert-go').textContent = 'Revert'
  $('revert-text').textContent = `Go back to ${timeOf(t)}? Everyone's life, commander damage, poison and tax return to what they were then. Later changes stay in the Log, greyed out.`
  $('revert-sheet').showModal()
}
export function openRestore(n, t) {
  pick = {n, restore: true}
  $('revert-text').textContent = `Restore the game from before the reset, at ${timeOf(t)}? Everyone's life, commander damage, poison and tax go back to what they were then.`
  $('revert-go').textContent = 'Restore'
  $('revert-sheet').showModal()
}
$('revert-cancel').onclick = () => $('revert-sheet').close()
$('revert-go').onclick = () => {
  $('revert-sheet').close()
  $('hist-sheet').close()
  if (!pick) return
  if (pick.restore) restoreTo(pick.n); else revertTo(pick.n)
  obs.log('info', pick.restore ? 'game restored' : 'game reverted', {'app.mode': tableMode ? 'table' : 'player'})
  pick = null
}
