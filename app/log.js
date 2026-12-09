// The Log sheet, and reverting or restoring the game from it.
import {everyone, myRollName} from './dice.js'
import {$, DEFAULT_LIFE, obs} from './env.js'
import {allHists, allPlayers, currentEpoch, isTable, tableSeatsOf} from './peers.js'
import {adoptEpoch, applyRevert, game, gameBase, me, myPrev, myRevert, nextStamp, redraw, selfUserId, setGame} from './sync.js'
import {locals, tableAdopt, tableGame, tableMode} from './table.js'

// ---------- History ----------
export function renderHistory() {
  const all = allPlayers()
  const hists = allHists()
  const rows = []
  for (const [id, entries] of Object.entries(hists)) {
    if (isTable(id)) {
      // M3: a table only logs changes to its own seats (named from its published seats, never
      // from the entry) and its own events; anything else could be a line forged in a player's name
      const seatsHere = new Map(tableSeatsOf(id).map(t => [t.id, t]))
      for (const e of entries) {
        if (e.seat != null) { const t = seatsHere.get(e.seat); if (t) rows.push({...e, who: t.name, color: t.color}) }
        else if (['x', 'r', 'rs', 'v'].includes(e.k)) rows.push({...e, who: 'Table', color: 'var(--muted)'}) // events, resets, reverts
      }
      continue
    }
    const who = id === selfUserId ? me?.name : all[id]?.name ?? '?'
    const color = id === selfUserId ? me?.color : all[id]?.color
    for (const e of entries) rows.push({...e, who, color})
  }
  rows.sort((a, b) => b.t - a.t)
  // Every phone logs the same reset and the same revert; show each once
  const deduped = rows.filter((e, i) => {
    if (e.k === 'r') {
      // Same reset logged by every phone: keep one, preferring the one that knows who did it
      const twins = rows.filter(o => o.k === 'r' && o.af === e.af && Math.abs(o.t - e.t) < 10000)
      return (twins.find(o => o.by) ?? twins[0]) === e
    }
    if (e.k === 'v' || e.k === 'rs') return !rows.slice(0, i).some(o => o.k === e.k && o.to === e.to)
    return true
  })
  const list = $('hist-list')
  if (!rows.length) { list.innerHTML = '<p class="hint">No changes yet.</p>'; return }
  list.replaceChildren(...deduped.slice(0, 120).map(e => {
    const row = document.createElement('div')
    row.className = 'hist-row' + (e.x ? ' undone' : '') + (e.p ? ' prev' : '')
    row.style.setProperty('--c', e.color || 'var(--muted)')
    // Tap a change to put the game back to just after it (not a revert marker itself). Rows from
    // before the last reset restore that game instead.
    if (e.k !== 'v' && e.k !== 'rs' && e.k !== 'x') {
      row.classList.add('tappable')
      row.onclick = () => e.p && e.k !== 'r' ? openRestore(e.t + 300) : !e.p ? openRevert(e.t + 300) : null
    }
    const time = new Date(e.t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
    const main = document.createElement('div'); main.className = 'hist-main'
    const sub = document.createElement('div'); sub.className = 'hist-sub'
    if (e.k === 'r') {
      main.textContent = e.by ? `Game reset by ${e.by} · everyone at ${e.af}` : `New game · everyone at ${e.af}`
      sub.textContent = time
    } else if (e.k === 'rs') {
      const to = new Date(e.to).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
      main.textContent = `↺ ${e.by || 'Someone'} restored the game from ${to}`
      sub.textContent = time
    } else if (e.k === 'x') {
      main.textContent = e.txt
      sub.textContent = time
    } else if (e.k === 'v') {
      const to = new Date(e.to).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
      main.textContent = `↺ ${e.by || 'Someone'} reverted to ${to}`
      sub.textContent = time
    } else {
      const d = document.createElement('b')
      d.className = e.d > 0 ? 'pos' : 'neg'
      d.textContent = (e.d > 0 ? '+' : '−') + Math.abs(e.d)
      main.append(`${e.who} `, d, ` → ${e.af}`)
      const parts = []
      if (e.k === 'c') parts.push(`commander damage from ${e.from}`)
      if (e.by && e.by !== e.who) parts.push(`by ${e.by}`)
      parts.push(time)
      sub.textContent = parts.join(' · ')
    }
    row.append(main, sub)
    return row
  }))
}
$('hist-open').onclick = () => { renderHistory(); $('hist-sheet').showModal() }
$('close-hist').onclick = () => $('hist-sheet').close()

// ---------- Revert (from the Log) ----------
// Tap a Log entry to put the whole game back to that moment. The request goes into the shared
// game state (like a reset), so a sleeping phone applies it when it wakes. Each phone restores
// its own life, commander damage, poison and tax from its own snapshots.
export let revertTo = null
export function openRevert(t) {
  revertTo = t
  restoreTo = null
  $('revert-go').textContent = 'Revert'
  const time = new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
  $('revert-text').textContent = `Go back to ${time}? Everyone's life, commander damage, poison and tax return to what they were then. Later changes stay in the Log, greyed out.`
  $('revert-sheet').showModal()
}
$('revert-cancel').onclick = () => $('revert-sheet').close()
$('revert-go').onclick = () => {
  $('revert-sheet').close()
  $('hist-sheet').close()
  if (restoreTo != null) { doRestore(); restoreTo = null; $('revert-go').textContent = 'Revert'; return }
  if (!game || revertTo == null) return
  const epoch = tableMode ? tableGame?.epoch : me?.epoch
  if (!epoch) return
  const r = {t: revertTo, at: nextStamp(myRevert()?.at), by: tableMode ? 'The table' : me.name, epoch}
  setGame({revert: r})
  obs.log('info', 'game reverted', {'app.mode': tableMode ? 'table' : 'player'})
  applyRevert(r)
}
// Undo a reset: start a new game whose state is the previous game's at that moment
export let restoreTo = null
export function openRestore(t) {
  restoreTo = t
  const time = new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
  $('revert-text').textContent = `Restore the game from before the reset, at ${time}? Everyone's life, commander damage, poison and tax go back to what they were then.`
  $('revert-go').textContent = 'Restore'
  $('revert-sheet').showModal()
}
export function doRestore() {
  const g = gameBase()
  const fromEpoch = tableMode ? (Object.values(locals)[0]?.prev?.epoch ?? g.prevEpoch) : myPrev?.epoch ?? g.prevEpoch
  if (!game || restoreTo == null || fromEpoch == null) return
  const epoch = nextStamp(currentEpoch())
  const start = (tableMode ? Object.values(locals)[0]?.prev?.start : myPrev?.start) ?? g.prevStart ?? g.start ?? DEFAULT_LIFE
  const r = {t: restoreTo, fromEpoch, by: myRollName(), at: epoch, start}
  setGame({epoch, start, restore: r, by: r.by, revert: null})
  obs.log('info', 'game restored', {'app.mode': tableMode ? 'table' : 'player', 'game.start': start})
  if (tableMode) { tableAdopt(epoch, start, g.ledger, r); redraw() }
  else adoptEpoch(epoch, start, r, r.by)
}
