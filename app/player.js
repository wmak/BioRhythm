// The player's screen: my life, the other players' cards, 1v1, counters, commander damage, breaks.
import {clamp} from '../rules.js'
import {renderArtStrip} from './art.js'
import {applyFirstMarks, firstMark} from './dice.js'
import {$, CMD_LETHAL, POISON_LETHAL, artBg, store} from './env.js'
import {bindHold, tileTap} from './input.js'
import {openRevert} from './log.js'
import {allPlayers, allTableSeats, artOf, cleanRec, cmdArt, cmdLabel, currentEpoch, histOf, known, onlineTables, onlineUsers, playerRec, recentDelta} from './peers.js'
import {myArt} from './prefs.js'
import {sendAdjust, sendOp} from './queues.js'
import {catchingUp, changeCmd, changeLife, connect, deltaSum, game, isStandIn, me, myHist, networkDown, players, publish, redraw, room, roomCode, selfUserId} from './sync.js'
import {locals, tableMode} from './table.js'

export function renderMe() {
  if (!me) return
  $('me-life').textContent = me.life
  $('me-name').textContent = me.name
  $('me').style.setProperty('--me', me.color)
  renderArtStrip($('me-art'), myArt.slice(0, me.commanders === 2 ? 2 : 1).map(a => a?.full), true)
  // Only count Partner B damage while that opponent still has partners
  renderCmdBox()
  // 1v1 isn't a commander game: no commander damage there
  $('game').classList.toggle('mode-1v1', !!me.ledger)
  const worst = me.ledger ? 0 : Math.max(0, ...Object.entries(me.cmd).flatMap(([id, arr]) =>
    playerRec(id)?.commanders === 2 ? arr : arr.slice(0, 1)))
  $('me').classList.toggle('dead', me.life <= 0 || worst >= CMD_LETHAL || me.poison >= POISON_LETHAL)
  renderCounters()
  $('me-cmd').textContent = worst >= CMD_LETHAL ? `${worst} commander damage` : ''
  const d = $('me-delta')
  d.textContent = deltaSum ? (deltaSum > 0 ? '+' : '−') + Math.abs(deltaSum) : ''
  d.className = 'me-delta ' + (deltaSum > 0 ? 'pos' : 'neg')
  renderBreak()
  renderDuel()
}

// ---------- 1v1 ledger ----------
// Chosen when the room is made. With at most one opponent the game screen becomes a ledger:
// both totals pinned at the top (each with − / +, hold for ±5), and every change to either
// total listed underneath, newest first, with the running total after it.
export const fmtD = d => (d > 0 ? '+' : '−') + Math.abs(d)
export function renderDuel() {
  if (!me) return
  const opps = Object.keys(allPlayers())
  const on = !!me.ledger && opps.length <= 1
  const was = $('game').classList.contains('duel-on')
  $('game').classList.toggle('duel-on', on)
  $('duel').hidden = !on
  // Commander damage box and the break screen live in whichever panel is showing
  const home = on ? $('duel-slot') : $('me-extra')
  if ($('me-cmdbox').parentElement !== home) home.append($('me-cmdbox'))
  if ($('me-counters').parentElement !== home) home.append($('me-counters'))
  const breakHome = on ? $('duel') : $('me')
  if ($('me-break').parentElement !== breakHome) breakHome.append($('me-break'))
  if (on !== was) renderOthers()
  if (!on) return

  const oid = opps[0]
  const o = oid ? allPlayers()[oid] : null
  $('duel-me').style.setProperty('--c', me.color)
  $('duel-me-name').textContent = me.name
  $('duel-me-life').textContent = me.life
  $('duel-me').classList.toggle('dead', me.life <= 0 || me.poison >= POISON_LETHAL)
  $('duel-opp').style.setProperty('--c', o?.color ?? 'var(--muted)')
  $('duel-opp-name').textContent = o ? o.name : 'Waiting for opponent…'
  $('duel-opp-life').textContent = o ? o.life : '–'
  $('duel-opp').classList.toggle('dead', !!o && (o.life <= 0 || o.poison >= POISON_LETHAL))
  if (o?.poison) $('duel-opp-name').textContent += ` · ☠ ${o.poison}`
  $('duel-opp').classList.toggle('empty', !o)

  const mine = myHist.map(e => ({...e, side: 'me'}))
  const theirs = (oid ? histOf(oid) : []).filter(e => !e.p).map(e => ({...e, side: 'opp'}))
  let rows = [...mine, ...theirs].sort((a, b) => b.t - a.t)
  // Both phones log the same reset; show it once
  rows = rows.filter((e, i) => e.k === 'r' ? !rows.slice(0, i).some(x => x.k === 'r' && Math.abs(x.t - e.t) < 10000)
    : e.k === 'v' ? !rows.slice(0, i).some(x => x.k === 'v' && x.to === e.to) : true)
  if (!rows.some(e => e.k === 'r')) rows.push({t: me.epoch || 0, d: 0, af: me.start, k: 'r'})
  const cell = e => {
    const c = document.createElement('div')
    c.className = 'duel-cell'
    if (!e) return c
    const d = document.createElement('span'); d.className = 'duel-d ' + (e.d > 0 ? 'pos' : 'neg'); d.textContent = fmtD(e.d)
    const af = document.createElement('span'); af.className = 'duel-af'; af.textContent = e.af
    c.append(d, af)
    const who = e.side === 'me' ? me.name : o?.name
    const notes = []
    if (e.k === 'c' && !me.ledger) notes.push(`⚔ ${e.from}`)
    if (e.by && e.by !== who) notes.push(`by ${e.by}`)
    if (notes.length) { const n = document.createElement('span'); n.className = 'duel-note'; n.textContent = notes.join(' · '); c.append(n) }
    return c
  }
  $('duel-list').replaceChildren(...rows.map((e, i) => {
    const row = document.createElement('div')
    const time = new Date(e.t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
    if (e.k === 'v' || e.k === 'rs') {
      row.className = 'duel-row reset'
      row.textContent = `↺ ${e.by || 'Someone'} ${e.k === 'rs' ? 'restored the game from' : 'reverted to'} ${new Date(e.to).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`
      return row
    }
    if (e.k === 'x') {
      row.className = 'duel-row reset'
      row.textContent = e.txt
      return row
    }
    if (e.k === 'r') {
      row.className = 'duel-row reset'
      row.textContent = e.t ? `Start · ${e.af} each · ${time}` : `Start · ${e.af} each`
      return row
    }
    row.className = 'duel-row' + (i === 0 ? ' latest' : '') + (e.x ? ' undone' : '')
    row.onclick = () => openRevert(e.t + 300)
    const t = document.createElement('div'); t.className = 'duel-time'; t.textContent = time
    row.append(cell(e.side === 'me' ? e : null), t, cell(e.side === 'opp' ? e : null))
    return row
  }))
}
bindHold($('duel-me-minus'), () => n => changeLife(-n))
bindHold($('duel-me-plus'), () => n => changeLife(n))
export const duelOpp = sign => () => {
  const oid = Object.keys(allPlayers())[0]
  return oid ? n => { sendAdjust(oid, sign * n); navigator.vibrate?.(8) } : null
}
bindHold($('duel-opp-minus'), duelOpp(-1))
bindHold($('duel-opp-plus'), duelOpp(1))

// ---------- Poison and commander tax ----------
// Poison stays out of sight until someone in the game has some; a quiet ☠ adds the first one
export let poisonEpoch = store.get('biorhythm:poisonEpoch', 0) // the game in which poison was first used
export function updatePoisonFlag() {
  const recs = [me, ...Object.values(allPlayers()), ...(tableMode ? Object.values(locals) : [])]
  const ep = currentEpoch()
  // Once anyone has had poison this game it stays visible (so − can take it back to 0)
  if (recs.some(p => p?.poison > 0) && poisonEpoch !== ep) { poisonEpoch = ep; store.set('biorhythm:poisonEpoch', ep) }
  const on = poisonEpoch === ep && ep !== 0 || recs.some(p => p?.poison > 0)
  document.body.classList.toggle('poison-on', on)
  return on
}
// The card under my life can be folded down to a one-line summary (remembered on this phone)
export let extraCollapsed = store.get('biorhythm:extraCollapsed', false)
export function paintExtra() {
  $('me-extra').classList.toggle('collapsed', extraCollapsed)
  $('extra-toggle').setAttribute('aria-expanded', String(!extraCollapsed))
  if (!me) return
  const worst = me.ledger ? 0 : Math.max(0, ...Object.values(me.cmd).flat())
  updatePoisonFlag()
  $('extra-summary').textContent = me.ledger ? 'Poison' : 'Commander damage, poison & tax' // the same title open or folded
  // Close to lethal while folded away: make the summary stand out
  $('me-extra').classList.toggle('danger', worst >= CMD_LETHAL - 6 || me.poison >= POISON_LETHAL - 3)
}
$('extra-toggle').onclick = () => {
  extraCollapsed = !extraCollapsed
  store.set('biorhythm:extraCollapsed', extraCollapsed)
  paintExtra()
}
export function renderCounters() {
  updatePoisonFlag()
  paintExtra()
  if (!me) return
  $('poison-v').textContent = me.poison
  $('me-counters').querySelector('.poison').classList.toggle('lethal', me.poison >= POISON_LETHAL)
  const partners = me.commanders === 2
  $('tax0-l').textContent = partners ? `Tax · ${cmdLabel(me.cmdNames, 0, 2)}` : 'Tax'
  $('tax1-l').textContent = `Tax · ${cmdLabel(me.cmdNames, 1, 2)}`
  $('ctr-tax1').hidden = !partners
  for (const i of [0, 1]) {
    $(`tax${i}-v`).textContent = me.tax[i] ?? 0
    $(`tax${i}-undo`).disabled = !(me.tax[i] > 0)
  }
}
export function setPoison(n) {
  if (!me) return
  me.poison = Math.max(0, Math.min(99, me.poison + n))
  publish()
  navigator.vibrate?.(8)
}
export function castCommander(i, n) {
  if (!me) return
  const tax = [...me.tax]
  tax[i] = clamp((tax[i] ?? 0) + n, 0, 99)
  me.tax = tax
  publish()
  navigator.vibrate?.(8)
}
// Poison and tax tiles work like the life panel: tap the left half to lower, the right to raise
// (tax moves by 2). Holding repeats.
tileTap($('me-counters'), () => 0, op => op.kind === 'tax' ? castCommander(op.i, op.d) : setPoison(op.d))
$('poison-minus').onclick = () => setPoison(-1)
$('poison-start').onclick = () => setPoison(1)
$('poison-plus').onclick = () => setPoison(1)
for (const i of [0, 1]) {
  $(`tax${i}-cast`).onclick = () => castCommander(i, 2)
  $(`tax${i}-undo`).onclick = () => castCommander(i, -2)
}

// ---------- Breaks ----------
// A player on a break can be called back once per break. The call lives in the caller's own
// player state ({calls: {[me]: myBreak}}), so it still reaches a phone that was asleep:
// my phone notices it whenever it next hears from the caller.
export function renderBreak() {
  const on = !!me?.brk
  $('me-break').hidden = !on
  $('menu-break-label').textContent = on ? "I'm back" : 'Take a break'
  $('menu-break-sub').textContent = on ? 'End your break' : 'Others can call you back once'
  if (!on) return
  $('me-break-sub').textContent = me.brkCalled
    ? `${me.brkCalled} called you back to the table`
    : 'Others can call you back once.'
  $('me-break').classList.toggle('called', !!me.brkCalled)
}

export function setBreak(on) {
  me.brk = on ? Date.now() : null
  me.brkCalled = null
  if (on && 'Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {})
  }
  publish()
  redraw()
}
$('menu-break').onclick = () => { $('menu-sheet').close(); setBreak(!me?.brk) }
$('me-back').onclick = () => setBreak(false)

// Delegated so a re-render between finger down and up can't swallow the tap (#7)
export let callbackDown = null
$('others').addEventListener('pointerdown', e => { callbackDown = e.target.closest('.callback')?.dataset.callback ?? null })
window.addEventListener('pointerup', e => {
  const id = callbackDown
  callbackDown = null
  if (id && e.target.closest?.('#others')) callBack(id)
})

export function callBack(id) {
  const p = playerRec(id)
  if (!p?.brk || p.brkCalled || me.calls[id] === p.brk) return
  // Keep only calls for breaks that are still going
  const calls = Object.fromEntries(Object.entries(me.calls).filter(([uid, b]) => playerRec(uid)?.brk === b))
  me.calls = {...calls, [id]: p.brk}
  publish()
  redraw()
  navigator.vibrate?.(15)
}

export function checkCallback() {
  if (!me?.brk || me.brkCalled || !selfUserId) return
  const recs = {...known, ...Object.fromEntries(Object.entries(players?.getAll() ?? {}).map(([id, p]) => [id, cleanRec(p)]).filter(([, p]) => p))}
  for (const [id, p] of Object.entries(recs)) {
    if (id !== selfUserId && p?.calls?.[selfUserId] === me.brk) { breakCalled(p.name); return }
  }
}

export function breakCalled(name) {
  me.brkCalled = name
  publish()
  const msg = `${name} is calling you back to the table`
  navigator.vibrate?.([300, 150, 300, 150, 300])
  beep()
  if ('Notification' in window && Notification.permission === 'granted') {
    // Android Chrome only allows notifications through a service worker
    const opts = {body: msg, tag: 'biorhythm-break', renotify: true, vibrate: [300, 150, 300, 150, 300],
      icon: 'icon.svg', data: {url: location.href}}
    navigator.serviceWorker?.getRegistration?.().then(reg => reg
      ? reg.showNotification('BioRhythm', opts)
      : new Notification('BioRhythm', opts)).catch(() => {})
  }
}

// iOS only lets a page make sound from an AudioContext started during a tap, so make one on the
// first tap and reuse it for the call-back beep.
export let audioCtx = null
window.addEventListener('pointerdown', () => {
  if (audioCtx) return
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume?.() } catch {}
}, {capture: true})
export function beep() {
  try {
    const ctx = audioCtx || new (window.AudioContext || window.webkitAudioContext)()
    ctx.resume?.()
    for (const [i, f] of [880, 660, 880].entries()) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.25)
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + i * 0.25 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.25 + 0.2)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + i * 0.25)
      o.stop(ctx.currentTime + i * 0.25 + 0.22)
    }
  } catch {}
}

// Tap = ±1, hold = ±5 repeating. pick(e) returns a function to apply n, or null to ignore.
// Listens on window for the release so it still stops if the element re-renders mid-hold.
bindHold($('tap-minus'), () => n => changeLife(-n))
bindHold($('tap-plus'), () => n => changeLife(n))

// Tapping the left/right half of an opponent's card asks their phone to change their life
bindHold($('others'), e => {
  if (e.target.closest('.callback')) return null
  const card = e.target.closest('.other[data-id]')
  if (!card) return null
  const r = card.getBoundingClientRect()
  const sign = e.clientX < r.left + r.width / 2 ? -1 : 1
  const id = card.dataset.id
  return n => {
    sendAdjust(id, sign * n)
    navigator.vibrate?.(8)
  }
})

export function renderOthers() {
  if (!players) return
  renderDuel()
  const all = allPlayers()
  const online = onlineUsers()
  const ids = Object.keys(all).filter(id => id !== selfUserId && all[id])
  const box = $('others')
  showStatus()
  // Lay out up to 3 opponents (a 4-player table) in one row; more wrap into rows of 3
  box.style.setProperty('--cols', Math.max(1, Math.min(ids.length, 3)))
  box.classList.toggle('compact', ids.length >= 3)
  if (!ids.length) {
    const msg = document.createElement('div')
    msg.className = 'empty'
    const atTable = onlineTables() ? allTableSeats().map(t => t.name) : []
    msg.textContent = networkDown() ? "Can't reach the network. Check Wi-Fi or mobile data: your changes are kept here and sent when you're back."
      : atTable.length ? `Everyone else is on the table display (${atTable.join(', ')}). Tap the code above to invite more phones.`
      : isStandIn() ? `Nobody has started game ${roomCode} yet. Check the code, or tap it above to invite others.`
      : 'Waiting for other players… tap the code above to invite them.'
    box.replaceChildren(msg)
    return
  }
  box.replaceChildren(...ids.map(id => {
    const p = all[id]
    const el = document.createElement('div')
    el.className = 'other' + (online.has(id) ? '' : ' offline') + (p.life <= 0 || p.poison >= POISON_LETHAL || (!me.ledger && Object.values(p.cmd || {}).flat().some(v => v >= CMD_LETHAL)) ? ' dead' : '')
    el.style.setProperty('--c', p.color)
    el.dataset.id = id
    const n = document.createElement('span'); n.className = 'n'; n.textContent = p.name
    const queued = p.queuedLife ?? 0, waiting = p.pend?.length ?? 0
    const l = document.createElement('span'); l.className = 'l'; l.textContent = p.stale === 'restore' ? '?' : p.life
    // Like a commander damage card: the name is a header on the card, and the commander art sits
    // only behind the number, in a tile of its own
    const tile = document.createElement('div'); tile.className = 'card-tile'
    const thumbs = artOf(id).slice(0, p.commanders === 2 ? 2 : 1)
    if (thumbs.some(Boolean)) {
      const bg = document.createElement('div')
      bg.className = 'other-art'
      renderArtStrip(bg, thumbs)
      tile.append(bg)
    }
    tile.append(l)
    el.append(n, tile)
    // Every card has the same rows: name, then the tile with life and one status line that
    // truncates. Break, queued and poison all share that line so no card grows.
    const st = document.createElement('span'); st.className = 'st'
    const bits = []
    if (p.poison) {
      const pz = document.createElement('b'); pz.className = 'pz' + (p.poison >= POISON_LETHAL ? ' lethal' : ''); pz.textContent = `☠${p.poison}`
      bits.push(pz)
    }
    if (p.brk) {
      el.classList.add('on-break')
      const called = p.brkCalled || me.calls[id] === p.brk
      const b = document.createElement('button')
      b.className = 'callback'
      b.disabled = !!called
      b.textContent = p.brkCalled ? `☕ ${p.brkCalled} called` : called ? '☕ Called' : '☕ Call back'
      b.dataset.callback = id
      bits.push(b)
    } else if (waiting && !online.has(id)) {
      // Changes waiting for that phone to come back (while it's here, the dot's spinner shows them)
      bits.push(queued ? `${queued > 0 ? '+' : '−'}${Math.abs(queued)} queued` : 'queued')
    }
    bits.forEach((b, k) => { if (k) st.append(' · '); st.append(b) })
    tile.append(st)
    const r = recentDelta.get(id)
    if (r?.sum) {
      const d = document.createElement('span')
      d.className = 'd ' + (r.sum > 0 ? 'pos' : 'neg')
      d.textContent = (r.sum > 0 ? '+' : '−') + Math.abs(r.sum)
      el.append(d)
    }
    return el
  }))
  if (firstMark) applyFirstMarks()
  updatePoisonFlag()
  renderDealt()
}

// ---------- My commander damage, dealt to others ----------
// A card above the opponents, folded by default: tap an opponent's tile to record damage my
// commander did to them. It goes to their phone (which owns their total and logs "by me"),
// the same way as any change from another phone. Values come from their published state, plus
// my changes still on their way.
export let dealtOpen = store.get('biorhythm:dealtOpen', false)
export function renderDealt() {
  const box = $('dealt')
  if (!me) { box.hidden = true; return }
  const all = allPlayers()
  const ids = Object.keys(all)
  box.hidden = !!me.ledger || !ids.length || $('game').classList.contains('duel-on')
  if (box.hidden) return
  box.classList.toggle('collapsed', !dealtOpen)
  $('dealt-toggle').setAttribute('aria-expanded', String(dealtOpen))
  const mine = me.commanders === 2 ? 2 : 1
  const dealt = id => {
    const vals = (all[id].cmd?.[selfUserId] || []).slice(0, mine)
    while (vals.length < mine) vals.push(0)
    // Values already include my changes on their way (project); say so while they're asleep
    const queued = !onlineUsers().has(id) && !!all[id].pend?.some(op => op.kind === 'cmd' && op.src === selfUserId)
    return {vals, queued}
  }
  $('dealt-summary').textContent = "⚔ My Commander's Damage" // the same title open or folded
  if (!dealtOpen) return
  const grid = $('dealt-grid')
  grid.style.setProperty('--cols', Math.max(1, Math.min(ids.length, 3)))
  grid.replaceChildren(...ids.map(id => {
    const p = all[id]
    const {vals, queued} = dealt(id)
    const cell = document.createElement('div')
    cell.className = 'cmd-cell' + (mine === 2 ? ' partners' : '')
    cell.style.setProperty('--c', p.color)
    const nm = document.createElement('span'); nm.className = 'cmd-cell-name'; nm.textContent = p.name + (queued ? ' · queued' : '')
    cell.append(nm)
    vals.forEach((v, i) => {
      const chip = document.createElement('div')
      chip.className = 'cmd-chip' + (v >= CMD_LETHAL ? ' lethal' : '')
      chip.dataset.id = id
      chip.dataset.i = i
      const lo = document.createElement('span'); lo.className = 'cmd-chip-h minus'; lo.textContent = '−'
      const val = document.createElement('span'); val.className = 'cmd-chip-val'; val.textContent = v
      const lbl = mine === 2 ? cmdLabel(me.cmdNames, i, mine) : ''
      artBg(chip, myArt[i]?.thumb, true)
      if (lbl) { const l = document.createElement('span'); l.className = 'cmd-chip-lbl'; l.textContent = lbl; chip.append(l) }
      const hi = document.createElement('span'); hi.className = 'cmd-chip-h plus'; hi.textContent = '+'
      chip.append(lo, val, hi)
      cell.append(chip)
    })
    return cell
  }))
}
$('dealt-toggle').onclick = () => { dealtOpen = !dealtOpen; store.set('biorhythm:dealtOpen', dealtOpen); renderDealt() }
bindHold($('dealt-grid'), e => {
  const chip = e.target.closest('.cmd-chip[data-id]')
  if (!chip || !me) return null
  const r = chip.getBoundingClientRect()
  const sign = e.clientX < r.left + r.width / 2 ? -1 : 1
  const {id} = chip.dataset, i = +chip.dataset.i
  return n => { sendOp(id, {kind: 'cmd', src: selfUserId, i, d: sign * n, srcName: me.name}); renderDealt(); navigator.vibrate?.(8) }
})

export function updateStatus() {
  if (!room) return
  const users = onlineUsers().size
  // A table display counts as company: its own seats are players too
  const table = onlineTables() > 0
  const live = users > 0 || table
  const down = !live && networkDown()
  $('status-dot').classList.toggle('live', live)
  $('status-dot').classList.toggle('down', down)
  // Player count sits in the code chip so the top bar fits small phones
  $('peer-count').textContent = live ? `${users + 1 + (table ? allTableSeats().length : 0)}` : ''
  renderOthers() // sets the status text too (see showStatus)
}
// Where this phone (or table) stands with the game, most important first. The header's dot and
// the invite sheet's explanation both read it, so they always agree. kind:
//   down        no way to reach anyone (offline, or no connection to the game server)
//   connecting  reaching the game server (a new game isn't made until the server has agreed)
//   catching    just opened or woke up: hearing the others' latest totals first
//   sending     changes on their way to phones that are here
//   live        connected, with other phones (or a table display) in the game
//   waiting     connected, and nobody else is here yet
export function connectionState() {
  const phones = onlineUsers(), tables = onlineTables()
  const live = phones.size > 0 || tables > 0
  const all = allPlayers()
  const sending = Object.keys(all).some(id => phones.has(id) && all[id].pend?.length)
  // Changes kept for players whose phones are asleep, delivered when they're back
  const queuedFor = Object.keys(all).filter(id => !phones.has(id) && all[id].pend?.length).map(id => all[id].name)
  const down = !live && networkDown()
  // Catching up means something only with players to hear from (a new game alone has none)
  const catching = catchingUp() && Object.keys(all).length > 0
  const kind = down ? 'down' : room?.isReady?.() === false ? 'connecting' : catching ? 'catching'
    : sending ? 'sending' : live ? 'live' : 'waiting'
  return {kind, phones: phones.size, tables, queuedFor, offline: navigator.onLine === false}
}
// The status can change with nothing to redraw (catching up ends, a connection drops, the game
// is made on the server): keep the dot current, as the invite sheet keeps its explanation
setInterval(() => { if (me && !tableMode) showStatus() }, 500)
// The top bar's one line of status
function showStatus() {
  const {kind} = connectionState()
  const down = kind === 'down'
  // Only "No connection" is written in the header (it's crowded); the rest is on the dot, and
  // tapping the code explains it (the invite sheet)
  $('status-text').textContent = down ? 'No connection' : ''
  $('status-text').classList.toggle('down', down)
  // Spinners round the dot (they take no room in the header): yellow while catching up, green
  // while sending, grey and slow while connecting or waiting for anyone else to join
  const waiting = kind === 'waiting' || kind === 'connecting'
  $('status-dot').classList.toggle('catching', kind === 'catching')
  $('status-dot').classList.toggle('sending', kind === 'sending')
  $('status-dot').classList.toggle('waiting', waiting)
  $('share').setAttribute('aria-label', 'Show room code and connection' + (kind === 'catching' ? ' (catching up)' : kind === 'sending' ? ' (sending changes)' : waiting ? ' (waiting for players)' : ''))
}

// ---------- Commander damage ----------
// Box under my life: one chip per opponent showing damage their commander(s) dealt me
export function renderCmdBox() {
  const box = $('me-cmdbox')
  const all = {...allPlayers()}
  // The table's own seats (players without a phone) can deal commander damage too
  for (const t of allTableSeats()) if (!all[t.id]) all[t.id] = {name: t.name, color: t.color, commanders: 1, cmdNames: []}
  const ids = Object.keys(all).filter(id => id !== selfUserId && all[id])
  if (!ids.length) { box.hidden = true; return }
  box.hidden = false
  const title = document.createElement('div')
  title.className = 'cmdbox-title'
  title.textContent = 'Commander damage'
  // One cell per opponent, in the same columns and order as their cards above. A partner
  // opponent's cell has a row per commander. Each row: tap left −1, right +1, hold ±5.
  box.style.setProperty('--cols', Math.max(1, Math.min(ids.length, 3)))
  box.replaceChildren(title, ...ids.map(id => {
    const p = all[id]
    const count = p.commanders === 2 ? 2 : 1
    const cell = document.createElement('div')
    cell.className = 'cmd-cell'
    cell.style.setProperty('--c', p.color)
    const nm = document.createElement('span'); nm.className = 'cmd-cell-name'; nm.textContent = p.name
    cell.append(nm)
    for (let i = 0; i < count; i++) {
      const v = me.cmd[id]?.[i] || 0
      const chip = document.createElement('div')
      chip.className = 'cmd-chip' + (v >= CMD_LETHAL ? ' lethal' : '')
      chip.dataset.id = id
      chip.dataset.i = i
      chip.setAttribute('role', 'group')
      chip.setAttribute('aria-label', `Commander damage from ${p.name}${count === 2 ? (i ? ' B' : ' A') : ''}: ${v}`)
      const lo = document.createElement('span'); lo.className = 'cmd-chip-h minus'; lo.textContent = '−'
      const val = document.createElement('span'); val.className = 'cmd-chip-val'
      const lbl = count === 2 ? cmdLabel(p.cmdNames, i, count) : ''
      val.textContent = v
      artBg(chip, cmdArt(id, i), id === selfUserId)
      if (lbl) { const l = document.createElement('span'); l.className = 'cmd-chip-lbl'; l.textContent = lbl; chip.append(l) }
      const hi = document.createElement('span'); hi.className = 'cmd-chip-h plus'; hi.textContent = '+'
      chip.append(lo, val, hi)
      cell.append(chip)
    }
    return cell
  }))
}
bindHold($('me-cmdbox'), e => {
  const chip = e.target.closest('.cmd-chip[data-id]')
  if (!chip) return null
  const r = chip.getBoundingClientRect()
  const sign = e.clientX < r.left + r.width / 2 ? -1 : 1
  const {id} = chip.dataset, i = +chip.dataset.i
  return n => { changeCmd(id, i, sign * n); navigator.vibrate?.(8) }
})

export let cmdSource = null

export function renderCmd() {
  const p = playerRec(cmdSource)
  if (!p) { $('cmd-sheet').close(); return }
  $('cmd-title').textContent = `Damage from ${p.name}`
  const arr = me.cmd[cmdSource] || [0, 0]
  const count = p.commanders === 2 ? 2 : 1
  $('cmd-rows').replaceChildren(...Array.from({length: count}, (_, i) => {
    const row = document.createElement('div')
    row.className = 'cmd-row' + ((arr[i] || 0) >= CMD_LETHAL ? ' lethal' : '')
    const label = document.createElement('span')
    label.className = 'cmd-label'
    label.textContent = count === 2 ? `Partner ${i ? 'B' : 'A'}` : 'Commander'
    const minus = document.createElement('button'); minus.textContent = '−'
    const val = document.createElement('span'); val.className = 'cmd-val'; val.textContent = arr[i] || 0
    const plus = document.createElement('button'); plus.textContent = '+'
    minus.onclick = () => changeCmd(cmdSource, i, -1)
    plus.onclick = () => changeCmd(cmdSource, i, 1)
    row.append(label, minus, val, plus)
    return row
  }))
}
$('close-cmd').onclick = () => $('cmd-sheet').close()
