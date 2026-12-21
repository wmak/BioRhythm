// The Log sheet, and reverting or restoring the game from it. The server keeps one Log for the
// whole game (server/game.js): every change to anyone, resets, reverts, rolls and picks.
import {$, obs, store} from './env.js'
import * as St from './store.js'
import {me, restoreTo, revertTo, selfUserId} from './sync.js'
import {cmdLabel, isTable} from './peers.js'
import {tableMode} from './table.js'

const timeOf = t => new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'})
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
  if (r.kind === 'die' && r.count > 1) return r.sides === 2
    ? `${by} flipped ${r.count} coins: ${r.result} Heads, ${r.count - r.result} Tails`
    : `${by} rolled ${r.count}d${r.sides}: ${r.result} (${r.results.join(' + ')})`
  if (r.kind === 'die') return `${by} ${r.sides === 2 ? 'flipped a coin' : 'rolled d' + r.sides}: ${r.result}`
  const name = nameOf(r.id, r.name)
  return r.mode === 'opp' ? `Random opponent for ${nameOf(r.asker, r.an)}: ${name}` : `${by} picked a random player: ${name}`
}

// ---------- History ----------
// The Log's lines, newest first (the game before the last reset after this one's)
const logLines = () => St.logRows().filter(e => ['l', 'c', 'r', 'rs', 'v', 'x'].includes(e.k))
  .sort((a, b) => (b.p ? 0 : 1) - (a.p ? 0 : 1) || b.n - a.n || (b.tt ?? b.at) - (a.tt ?? a.at))
// One Log line's text: main (a change shows its amount in a coloured <b>) and the small line under it
function fillLine(e, main, sub) {
  const t = e.tt ?? e.at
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
}
export function renderHistory() {
  const rows = logLines()
  const list = $('hist-list')
  if (!rows.length) { list.innerHTML = '<p class="hint">No changes yet.</p>'; return }
  list.replaceChildren(...rows.slice(0, 120).map(e => {
    const row = document.createElement('div')
    row.className = 'hist-row' + (e.x ? ' undone' : '') + (e.p ? ' prev' : '')
    row.style.setProperty('--c', ['l', 'c'].includes(e.k) ? colorOf(e.who) || 'var(--muted)' : 'var(--muted)')
    const t = e.tt ?? e.at
    // Tap a change to put the game back to just after it (not a revert marker itself). Rows from
    // before the last reset restore that game instead, its start too: poison and tax aren't
    // listed, so a game where only they changed is brought back from its first line (the server
    // keeps the poison and tax changes made right after the line tapped). Not a line from a phone's
    // copy of a game that came back (old): the server has no counters to go back to there.
    if (Number.isFinite(e.n) && !e.old && (e.p ? e.k !== 'x' : !['v', 'rs', 'x'].includes(e.k))) {
      row.classList.add('tappable')
      row.tap = () => e.p ? openRestore(e.n, t) : openRevert(e.n, t)
    }
    const main = document.createElement('div'); main.className = 'hist-main'
    const sub = document.createElement('div'); sub.className = 'hist-sub'
    fillLine(e, main, sub)
    row.append(main, sub)
    return row
  }))
}

// ---------- The newest Log line, under the Commander damage card ----------
// One line, cut short with … if it doesn't fit; tap it to open the Log. Hidden from the Menu, and
// left out on screens too short for it.
export let lastLogOn = store.get('biorhythm:lastLog', true)
export function setLastLogOn(on) { lastLogOn = on; store.set('biorhythm:lastLog', on); renderLastLog() }
export function renderLastLog() {
  const box = $('last-log')
  const e = lastLogOn && !$('dealt').hidden ? logLines().find(x => !x.p) : null
  box.hidden = !e
  if (!e) return
  const main = document.createElement('span'); main.className = 'last-log-main'
  const sub = document.createElement('span'); sub.className = 'last-log-sub'
  fillLine(e, main, sub)
  box.classList.toggle('undone', !!e.x)
  box.style.setProperty('--c', ['l', 'c'].includes(e.k) ? colorOf(e.who) || 'var(--muted)' : 'var(--muted)')
  box.replaceChildren(main, sub)
  // On a short screen it would push the counters card under my life, or the whole screen (with
  // the Commander damage card open), into a scroll bar: leave it out there (a screen that scrolls
  // anyway, as on a phone held sideways, isn't made worse by it)
  const extra = $('me-extra'), game = $('game')
  const over = () => Math.max(extra.scrollHeight - extra.clientHeight, game.scrollHeight - game.clientHeight)
  const withLine = over()
  if (withLine > 0) { box.hidden = true; if (over() > 0) box.hidden = false }
}
$('last-log').onclick = () => { renderHistory(); $('hist-sheet').showModal() }
addEventListener('resize', () => { if (!$('game').hidden) renderLastLog() })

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
    if (!tap || !list.contains(e.target)) return
    // The action opens a sheet under the finger, and on a touch screen the tap's click then lands
    // on it (straight on Revert, or on Cancel). Swallow that one click.
    const eat = c => { c.stopPropagation(); c.preventDefault(); off() }
    const off = () => { window.removeEventListener('click', eat, true); clearTimeout(timer) }
    const timer = setTimeout(off, 600)
    window.addEventListener('click', eat, true)
    tap()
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
