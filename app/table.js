// The table display: a phone in the middle of the table showing every seat.
import {countersOf, applyChange} from '../rules.js'
import {renderArtStrip} from './art.js'
import {applyFirstMarks, firstMark, openRng, showFirst, showRoll} from './dice.js'
import {$, CMD_LETHAL, COLORS, DEFAULT_LIFE, POISON_LETHAL, artBg, CODE_LEN, cleanText, demo, showCode, shortCode, store, touchRoom} from './env.js'
import {bindHold, tileTap} from './input.js'
import {cleanCode, lobbyByLink, randomCode} from './lobby.js'
import {renderHistory} from './log.js'
import {openReset, openShare} from './menu.js'
import {KNOWN_MAX, allPlayers, artOf, cleanRec, cmdLabel, forgetPeer, gameEpoch, goneKey, known, knownKey, lastSeenKey, onlineUsers, saveKnown, setKnown} from './peers.js'
import {updatePoisonFlag} from './player.js'
import {newGameLife} from './prefs.js'
import {clearQueues, forgetQueues, loadOutbox, outboxKey, sendAdjust, sendOp} from './queues.js'
import {HIST_GROUP_MS, STANDIN_EPOCH, applyRevert, art, bye, checkClock, cleanRestore, cleanRevert, closeRoom, game, gameBase, gameReady, hist, keepAwake, markGameReady, networkDown, okLife, openRoom, players, put, releaseWake, role, room, roomCode, saneStamp, selfUserId, setGame, setRoomCode, snaps, tseats, greet, sayBye, catchingUp} from './sync.js'

// ---------- Table display ----------
// A phone that sits in the middle of the table: hosts the game, shows every player's life,
// and lets you arrange seats so each total faces the person sitting there. It isn't a player.
export let tableMode = false
export let tableGame = null // {start, epoch} of the game this table is showing
export let seats = [] // userId (or null for an empty seat) per seat, in grid order
export let seatRot = {} // seat index -> rotation in degrees
export let arranging = false
export let swapFrom = null
// Seats without a phone are local players kept on the table phone, so it also works as a
// one-device life counter. ids start with "L".
export let locals = {} // id -> {name, color, life, poison, snaps: [{t, life}]}
export let seatCount = 4
export let tableRevert = null // the last revert the table applied, in this game
export const setTableRevert = r => { tableRevert = r }
export let tableEvents = [] // the table's own Log: changes to its seats, rolls, resets
export const logTable = e => { tableEvents = [...tableEvents, e].slice(-60) }
// The table phone lies flat on its side by default: two rows of seats along the long edges,
// the far row facing away. On a phone held upright the whole view is turned to match.
export const tableLandscape = true // always; players turn individual seats with ⟳
export const tableTurned = () => tableLandscape && matchMedia('(orientation: portrait)').matches
// Seat ids are "L" and a number. User ids are 22 letters and digits, so one in 62 starts
// with "L" too: test the whole shape, or that player would be taken for a seat.
export const isLocal = id => typeof id === 'string' && /^L\d{1,3}$/.test(id)
export const tableKey = () => `biorhythm:table:${roomCode}`
export const saveTable = () => {
  touchRoom(roomCode) // this game is in use: keep its saved data (see forgetOldRooms)
  return store.set(tableKey(), {seats, rot: seatRot, game: tableGame, locals, seatCount, revert: tableRevert, events: tableEvents})
}
export const tableStart = () => tableGame?.start ?? game?.get()?.start ?? DEFAULT_LIFE
export function newLocal() {
  let k = 1
  while (locals['L' + k]) k++
  const id = 'L' + k
  locals[id] = {name: `Seat ${k}`, color: COLORS[(k + 3) % COLORS.length], life: tableStart(), poison: 0, cmd: {}, tax: [0, 0], commanders: 1, snaps: []}
  return id
}
export const untouched = id => isLocal(id) && locals[id] && locals[id].life === tableStart() && !locals[id].snaps.length && /^Seat \d+$/.test(locals[id].name)
export const localSnap = l => ({t: Date.now(), life: l.life, cmd: JSON.parse(JSON.stringify(l.cmd || {})), poison: l.poison || 0, tax: [...(l.tax || [0, 0])]})
// The table's own seats log their changes like a phone does, grouping quick taps
export function logLocal(id, d, k = 'l', from) {
  const l = locals[id]
  const last = tableEvents[tableEvents.length - 1]
  const now = Date.now()
  if (last && last.seat === id && last.k === k && last.from === from && now - last.t < HIST_GROUP_MS) {
    last.d += d; last.af = l.life; last.t = now
  } else tableEvents.push({t: now, d, af: l.life, by: 'Table', k, seat: id, who: l.name, color: l.color, ...(from ? {from} : {})})
  tableEvents = tableEvents.slice(-60)
  put(hist, tableEvents.map(e => ({...e})))
}
export function changeLocal(id, d) {
  const l = locals[id]
  if (!l) return
  l.life += d
  logLocal(id, d)
  l.snaps.push(localSnap(l))
  if (l.snaps.length > 300) l.snaps = l.snaps.slice(-300)
  saveTable()
  renderTable()
  navigator.vibrate?.(8)
}
export function resetLocals(start, oldEpoch) {
  for (const l of Object.values(locals)) {
    l.prev = {epoch: oldEpoch, start: tableGame?.start, snaps: (l.snaps || []).slice(-200)}
    l.life = start; l.poison = 0; l.cmd = {}; l.tax = [0, 0]; l.snaps = []
  }
}
export function restoreLocals(r) {
  for (const l of Object.values(locals)) {
    const src = l.prev?.epoch === r.fromEpoch ? l.prev.snaps : l.snaps
    const snap = [...(src || [])].reverse().find(x => x.t <= r.t)
    l.life = snap?.life ?? tableStart(); l.cmd = JSON.parse(JSON.stringify(snap?.cmd ?? {})); l.poison = snap?.poison ?? 0; l.tax = [...(snap?.tax ?? [0, 0])]
    l.snaps = [localSnap(l)]
  }
}
// The table moves to a new game: a reset, or a restore of the game before the last reset
export function tableAdopt(epoch, start, ledger, restore, ledgerAt, by) {
  restore = cleanRestore(restore)
  if (restore?.start) start = restore.start
  if (!saneStamp(epoch) || epoch <= (tableGame?.epoch ?? 0) || !okLife(start)) return
  const old = tableGame?.epoch
  tableGame = {start, epoch, ledger: !!ledger, ledgerAt: saneStamp(ledgerAt) ? ledgerAt : tableGame?.ledgerAt ?? 0}
  const gr = cleanRevert(game?.get()?.revert)
  tableRevert = gr?.epoch === epoch ? gr : null // a revert from before I caught up isn't mine to apply
  clearQueues()
  if (restore) restoreLocals(restore); else resetLocals(start, old)
  // The Log, as on a phone: this game's seat changes become the previous game (greyed, tap to
  // restore it) under a reset or restore line
  if (old) {
    const mark = restore ? {t: Date.now(), d: 0, af: start, by: restore.by || '', k: 'rs', to: restore.t}
      : {t: Date.now(), d: 0, af: start, by: cleanText(String(by ?? '')), k: 'r'}
    tableEvents = [...tableEvents.filter(e => !e.p).map(e => ({...e, p: 1})), mark].slice(-60)
    put(hist, tableEvents.map(e => ({...e})))
  }
  saveTable()
}

export function startTable(code, startLife) {
  lobbyByLink(null)
  tableMode = true
  setRoomCode(code)
  history.replaceState(null, '', '#' + code)
  if (!demo) store.set('biorhythm:tableRoom', code) // a demo visit never changes what a real table phone reopens as
  const saved = store.get(tableKey(), {})
  seats = saved.seats ?? []
  seatRot = saved.rot ?? {}
  tableGame = saved.game ?? (startLife ? {start: startLife, epoch: Date.now()} : null)
  locals = saved.locals ?? {}
  seatCount = saved.seatCount ?? (demo ? 0 : 4)
  tableRevert = cleanRevert(saved.revert)
  tableEvents = saved.events ?? []
  screen.orientation?.lock?.('landscape').catch(() => {})
  setKnown(store.get(knownKey(), {}))

  loadOutbox()
  // Make sure the shared game state is at least as new as the game this table is showing
  const reassert = () => {
    if (!game || !gameReady || !(tableGame?.epoch > STANDIN_EPOCH) || gameEpoch(game.get()) >= tableGame.epoch) return
    const base = gameBase()
    setGame({...tableGame, restore: null, revert: tableRevert ?? (base.epoch === tableGame.epoch ? cleanRevert(base.revert) : null)})
  }
  openRoom(code, () => {
    // Nobody has started this game: the stand-in game, as on a phone (see STANDIN_EPOCH)
    if (!tableGame && !gameEpoch(game?.get())) { tableGame = {start: tableStart(), epoch: STANDIN_EPOCH, ledger: false, ledgerAt: 0}; saveTable(); renderTable() }
    reassert()
  }, startLife != null, saved.game?.epoch > STANDIN_EPOCH) // a real game saved here: resume it
  hist.onChange(() => { if ($('hist-sheet').open) renderHistory() })
  put(role, 'table')
  if (startLife && !saved.game) markGameReady() // a brand-new game: there's no older shared state to lose

  const adoptLedger = (ledger, at) => {
    if (!tableGame || typeof ledger !== 'boolean' || !saneStamp(at) || at <= (tableGame.ledgerAt ?? 0)) return
    tableGame = {...tableGame, ledger, ledgerAt: at}; saveTable()
  }
  game.onChange(g => {
    if (!g) return
    showFirst(g.first)
    showRoll(g.roll)
    // Adopt a newer game first, so a revert made in it is applied to it (#8)
    tableAdopt(g.epoch, g.start, g.ledger, g.restore, g.ledgerAt, g.by)
    adoptLedger(g.ledger, g.ledgerAt)
    applyRevert(g.revert)
    if (tableGame && gameEpoch(g) < tableGame.epoch) reassert()
    renderTable()
  })
  players.onChange((v, ctx) => {
    v = cleanRec(v)
    if (v && !ctx.self && (known[ctx.userId] || Object.keys(known).length < KNOWN_MAX)) { known[ctx.userId] = v; saveKnown() }
    if (v) {
      tableAdopt(v.epoch, v.start, v.ledger, v.restoreOf, v.ledgerAt, v.restoreOf?.by)
      adoptLedger(v.ledger, v.ledgerAt)
      applyRevert(v.revert)
    }
    renderTable()
  })
  art.onChange(() => renderTable())
  role.onChange(() => renderTable())
  room.onUserJoin(() => { greet(); reassert(); renderTable() })
  room.onUserLeave(() => renderTable())

  $('lobby').hidden = true
  $('game').hidden = true
  $('table').hidden = false
  $('t-code').textContent = shortCode(code)
  $('t-code').dataset.code = code
  renderTable()
  keepAwake()
  checkClock()
  // Invite players when the table starts a new game, not on every reload or wake-up
  if (!demo && startLife && !saved.game) openShare()
}

export async function leaveTable() {
  await sayBye() // so the phones stop showing this table's seats
  store.del('biorhythm:tableRoom')
  store.del(outboxKey())
  store.del(lastSeenKey())
  store.del(goneKey())
  store.del(knownKey())
  await closeRoom()
  tableMode = false
  arranging = false
  setRoomCode(null)
  history.replaceState(null, '', location.pathname)
  releaseWake()
  // The table locked the screen to landscape; the rest of the app is a portrait phone again
  try { screen.orientation?.unlock?.() } catch {}
  $('clock-warn').hidden = true
  $('table').hidden = true
  $('lobby').hidden = false
}

// Default facing: top row faces away (180°), bottom row faces you, middle rows face the sides
export const tableGrid = n => ({cols: n <= 2 ? 1 : Math.ceil(n / 2), rows: n <= 2 ? Math.max(n, 1) : 2})
export function defaultRot(i, n) {
  if (tableLandscape) {
    const {cols, rows} = tableGrid(n)
    return Math.floor(i / cols) === 0 && rows > 1 ? 180 : 0
  }
  const cols = n <= 2 ? 1 : 2
  const rows = Math.ceil(n / cols)
  const row = Math.floor(i / cols)
  if (row === 0 && rows > 1) return 180
  if (row === rows - 1) return 0
  return i % cols === 0 ? 90 : 270
}

export function syncSeats(ids) {
  // A phone that left frees its seat for a local player; drop locals that no longer exist
  seats = seats.map(id => (!id ? null : isLocal(id) ? (locals[id] ? id : null) : ids.includes(id) ? id : null))
  // New phones take the first untouched local seat (or an empty one), else a new seat
  for (const id of ids) {
    if (seats.includes(id)) continue
    let k = seats.findIndex(x => x === null || untouched(x))
    if (k >= 0) { if (isLocal(seats[k])) delete locals[seats[k]]; seats[k] = id }
    else seats.push(id)
  }
  // Fill to the chosen number of seats with local players; trim untouched extras
  while (seats.length < Math.max(seatCount, 1)) seats.push(null)
  seats = seats.map(id => id ?? newLocal())
  while (seats.length > Math.max(seatCount, ids.length, 1) && untouched(seats.at(-1))) delete locals[seats.pop()]
  for (const id of Object.keys(locals)) if (!seats.includes(id)) delete locals[id]
}

export function renderTable() {
  if (!tableMode || !players) return
  const phones = allPlayers()
  const ids = Object.keys(phones)
  syncSeats(ids)
  saveTable()
  const all = {...phones}
  for (const [id, l] of Object.entries(locals)) all[id] = {...l, local: true}
  // Share the table's own seats so phones can include them in random picks
  const shared = Object.entries(locals).map(([id, l]) => ({id, name: l.name, color: l.color}))
  if (JSON.stringify(shared) !== JSON.stringify(tseats?.get(selfUserId) ?? null)) put(tseats, shared)
  const online = onlineUsers()
  const down = !online.size && networkDown()
  $('t-dot').classList.toggle('live', online.size > 0)
  $('t-dot').classList.toggle('down', down)
  $('t-count').textContent = ids.length ? `${ids.length}` : ''
  $('t-dot').classList.toggle('catching', catchingUp() && Object.keys(phones).length > 0) // a yellow spinner round the dot
  $('t-status').textContent = down ? 'No connection' : ids.length ? '' : 'Scan to join'
  $('t-status').classList.toggle('down', down)
  $('t-seats').textContent = arranging ? 'Done' : 'Seats'
  $('t-seatbar').hidden = !arranging
  $('t-status').hidden = arranging
  $('t-seat-n').textContent = seats.length

  const n = seats.length
  const box = $('seats')
  const grid = tableGrid(n)
  box.style.setProperty('--cols', grid.cols)
  box.style.setProperty('--rows', grid.rows)
  $('table').classList.toggle('landscape', tableLandscape)
  box.classList.toggle('arranging', arranging)
  box.replaceChildren(...seats.map((id, i) => {
    const p = id ? all[id] : null
    const seat = document.createElement('div')
    seat.className = 'seat' + (swapFrom === i ? ' picked' : '') + (p ? '' : ' empty') + (p?.local ? ' own-seat' : '')
    seat.dataset.i = i
    if (p) seat.style.setProperty('--c', p.color)
    const inner = document.createElement('div')
    inner.className = 'seat-inner'
    const rot = seatRot[i] ?? defaultRot(i, n)
    inner.dataset.rot = rot
    if (p) {
      // Like a commander damage card: the name is a header, and the commander art sits only
      // behind the life total and badges, in a tile of their own
      const tile = document.createElement('div'); tile.className = 'card-tile'
      const thumbs = artOf(id).slice(0, p.commanders === 2 ? 2 : 1)
      if (thumbs.some(Boolean)) {
        const bg = document.createElement('div'); bg.className = 'other-art'
        renderArtStrip(bg, thumbs)
        tile.append(bg)
      }
      const lethal = Object.values(p.cmd || {}).flat().some(v => v >= CMD_LETHAL) || p.poison >= POISON_LETHAL
      const queued = p.queuedLife ?? 0, waiting = p.pend?.length ?? 0
      const nm = document.createElement('div'); nm.className = 'seat-name'; nm.textContent = p.name
      const lf = document.createElement('div'); lf.className = 'seat-life' + (p.life <= 0 || lethal ? ' dead' : ''); lf.textContent = p.stale === 'restore' ? '?' : p.life
      tile.append(lf)
      inner.append(nm, tile)
      if (!arranging) {
        const more = document.createElement('button')
        more.className = 'seat-more'
        more.dataset.id = id
        more.setAttribute('aria-label', `Commander damage, poison and tax for ${p.name}`)
        more.textContent = tableGame?.ledger ? '☠' : '⚔ ☠'
        inner.append(more)
        const lo = document.createElement('span'); lo.className = 'seat-h minus'; lo.textContent = '−'
        const hi = document.createElement('span'); hi.className = 'seat-h plus'; hi.textContent = '+'
        tile.append(lo, hi)
      }
      if (waiting && !online.has(id) && !p.local) {
        const q = document.createElement('div'); q.className = 'seat-away'; q.textContent = queued ? `${queued > 0 ? '+' : '−'}${Math.abs(queued)} queued` : 'changes queued'
        tile.append(q)
      }
      // Compact icon + number badges in one row: worst commander damage (icon in the
      // source's colour), poison, break. The ⚔ ☠ panel has the full breakdown.
      const badges = document.createElement('div'); badges.className = 'seat-badges'
      const badge = (icon, text, cls = '', iconColor) => {
        const b = document.createElement('span'); b.className = 'seat-badge ' + cls
        const ic = document.createElement('i'); ic.textContent = icon
        if (iconColor) ic.style.color = iconColor
        b.append(ic)
        if (text !== '') b.append(String(text))
        badges.append(b)
      }
      let worstCmd = 0, worstColor = ''
      if (!tableGame?.ledger) for (const [src, arr] of Object.entries(p.cmd || {})) {
        for (const v of (arr || []).slice(0, all[src]?.commanders === 2 ? 2 : 1)) if (v > worstCmd) { worstCmd = v; worstColor = all[src]?.color }
      }
      if (worstCmd) badge('⚔', worstCmd, worstCmd >= CMD_LETHAL - 6 ? 'warn' : '', worstColor)
      if (p.poison) badge('☠', p.poison, p.poison >= POISON_LETHAL - 3 ? 'warn' : '')
      if (p.brk) badge('☕', '', 'muted')
      if (badges.childElementCount) tile.append(badges)
    } else {
      const e = document.createElement('div'); e.className = 'seat-empty'; e.textContent = arranging ? 'Empty seat' : ''
      inner.append(e)
    }
    seat.append(inner)
    if (arranging) {
      const r = document.createElement('button')
      r.className = 'seat-rot'
      r.textContent = '⟳'
      r.setAttribute('aria-label', 'Turn this seat')
      r.onclick = e => {
        e.stopPropagation()
        seatRot[i] = ((seatRot[i] ?? defaultRot(i, n)) + 90) % 360
        saveTable()
        renderTable()
      }
      seat.append(r)
      if (isLocal(id)) {
        const ed = document.createElement('button')
        ed.className = 'seat-rename'
        ed.textContent = '✎'
        ed.setAttribute('aria-label', 'Rename this seat')
        ed.onclick = e => {
          e.stopPropagation()
          const name = prompt('Name for this seat', locals[id].name)?.trim()
          if (name) { locals[id].name = name.slice(0, 16); saveTable(); renderTable() }
        }
        seat.append(ed)
      }
      seat.onclick = () => {
        if (swapFrom === null) { swapFrom = i }
        else {
          if (swapFrom !== i) {
            ;[seats[swapFrom], seats[i]] = [seats[i], seats[swapFrom]]
          }
          swapFrom = null
          saveTable()
        }
        renderTable()
      }
    }
    return seat
  }))
  updatePoisonFlag()
  sizeSeats()
  if (editSeat && !$('seat-overlay').hidden) buildSeatPanel()
  if (firstMark) applyFirstMarks()
}

// ---------- Editing a seat's counters from the table ----------
// ⚔ on a seat opens a panel turned to face that player: commander damage per opponent
// (partners A/B; tap halves ±1, hold ±5), poison and tax. Phone seats change through the
// player's phone, which stays the owner; seats without a phone change right here.
export let editSeat = null
export function seatRecord(id) {
  if (isLocal(id)) return locals[id] ? {...locals[id], local: true} : null
  return allPlayers()[id] ?? null
}
export function editSeatOp(id, op) {
  if (isLocal(id)) {
    const l = locals[id]
    if (!l) return
    const before = countersOf(l)
    const after = applyChange(l, op)
    if (JSON.stringify(after) === JSON.stringify(before)) return
    Object.assign(l, after)
    if (op.kind === 'cmd') logLocal(id, after.life - before.life, 'c', op.srcName)
    l.snaps.push(localSnap(l))
    saveTable()
    renderTable()
  } else {
    sendOp(id, op)
  }
  navigator.vibrate?.(8)
}
export function openSeatPanel(id) {
  editSeat = id
  const i = seats.indexOf(id)
  const rot = ((seatRot[i] ?? defaultRot(i, seats.length)) + (tableTurned() ? 90 : 0)) % 360
  const panel = $('seat-panel')
  const side = rot === 90 || rot === 270
  panel.style.width = side ? '100vh' : '100vw'
  panel.style.height = side ? '100vw' : '100vh'
  panel.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`
  buildSeatPanel()
  $('seat-overlay').hidden = false
}
export function buildSeatPanel() {
  const id = editSeat
  const p = seatRecord(id)
  if (!p) { $('seat-overlay').hidden = true; return }
  const oneVsOne = !!tableGame?.ledger
  $('seat-panel-name').textContent = p.name
  $('seat-panel-name').style.color = p.color
  const sources = seats.filter(x => x && x !== id).map(x => [x, seatRecord(x)]).filter(([, r]) => r)
  const grid = $('seat-panel-cmd')
  grid.hidden = oneVsOne
  $('seat-panel-cmd-label').hidden = oneVsOne
  grid.style.setProperty('--cols', Math.max(1, Math.min(sources.length, 3)))
  grid.replaceChildren(...sources.map(([src, r]) => {
    const cell = document.createElement('div')
    cell.className = 'cmd-cell'
    cell.style.setProperty('--c', r.color)
    const nm = document.createElement('span'); nm.className = 'cmd-cell-name'; nm.textContent = r.name
    cell.append(nm)
    const count = r.commanders === 2 ? 2 : 1
    for (let k = 0; k < count; k++) {
      const v = p.cmd?.[src]?.[k] || 0
      const chip = document.createElement('div')
      chip.className = 'cmd-chip' + (v >= CMD_LETHAL ? ' lethal' : '')
      chip.dataset.src = src
      chip.dataset.i = k
      chip.dataset.name = r.name
      const lo = document.createElement('span'); lo.className = 'cmd-chip-h minus'; lo.textContent = '−'
      const val = document.createElement('span'); val.className = 'cmd-chip-val'; val.textContent = v
      const lbl = count === 2 ? cmdLabel(r.cmdNames, k, count) : ''
      if (!isLocal(src)) artBg(chip, artOf(src)[k])
      if (lbl) { const l = document.createElement('span'); l.className = 'cmd-chip-lbl'; l.textContent = lbl; chip.append(l) }
      const hi = document.createElement('span'); hi.className = 'cmd-chip-h plus'; hi.textContent = '+'
      chip.append(lo, val, hi)
      cell.append(chip)
    }
    return cell
  }))
  $('seat-poison-v').textContent = p.poison || 0
  const partners = p.commanders === 2
  for (const k of [0, 1]) {
    $(`seat-tax${k}`).hidden = oneVsOne || (k === 1 && !partners)
    $(`seat-tax${k}-v`).textContent = p.tax?.[k] || 0
  }
  $('seat-tax0-l').textContent = partners ? `Tax · ${cmdLabel(p.cmdNames, 0, 2)}` : 'Tax'
  $('seat-tax1-l').textContent = `Tax · ${cmdLabel(p.cmdNames, 1, 2)}`
}
// Commander damage chips in the panel: which half was tapped, as seen by the seat's player
bindHold($('seat-panel-cmd'), e => {
  const chip = e.target.closest('.cmd-chip[data-src]')
  if (!chip || !editSeat) return null
  const r = chip.getBoundingClientRect()
  const i = seats.indexOf(editSeat)
  const a = ((seatRot[i] ?? defaultRot(i, seats.length)) + (tableTurned() ? 90 : 0)) * Math.PI / 180
  const vx = e.clientX - (r.left + r.width / 2), vy = e.clientY - (r.top + r.height / 2)
  const sign = vx * Math.cos(a) + vy * Math.sin(a) < 0 ? -1 : 1
  const {src, name} = chip.dataset, k = +chip.dataset.i
  return n => editSeatOp(editSeat, {kind: 'cmd', src, i: k, d: sign * n, srcName: name})
})
tileTap(document.querySelector('.seat-panel-ctrs'), () => {
  const i = seats.indexOf(editSeat)
  return (seatRot[i] ?? defaultRot(i, seats.length)) + (tableTurned() ? 90 : 0)
}, op => editSeat && editSeatOp(editSeat, op))
$('seat-poison-start').onclick = () => editSeatOp(editSeat, {kind: 'poison', d: 1})
$('seat-poison-minus').onclick = () => editSeatOp(editSeat, {kind: 'poison', d: -1})
$('seat-poison-plus').onclick = () => editSeatOp(editSeat, {kind: 'poison', d: 1})
for (const k of [0, 1]) {
  $(`seat-tax${k}-cast`).onclick = () => editSeatOp(editSeat, {kind: 'tax', i: k, d: 2})
  $(`seat-tax${k}-undo`).onclick = () => editSeatOp(editSeat, {kind: 'tax', i: k, d: -2})
}
$('seat-panel-close').onclick = () => { $('seat-overlay').hidden = true; editSeat = null }
// The ⚔ button on a seat: delegated, so a redraw between finger down and up can't eat the tap
export let seatMoreDown = null
$('seats').addEventListener('pointerdown', e => { seatMoreDown = e.target.closest('.seat-more')?.dataset.id ?? null })
window.addEventListener('pointerup', e => {
  const id = seatMoreDown
  seatMoreDown = null
  if (id && e.target.closest?.('#seats')) openSeatPanel(id)
})

// Sideways seats need their width and height swapped so text fits the cell
export function sizeSeats() {
  for (const seat of document.querySelectorAll('#seats .seat')) {
    const inner = seat.firstElementChild
    const width = seat.offsetWidth, height = seat.offsetHeight // layout size, before the view is turned
    const rot = +inner.dataset.rot
    const side = rot === 90 || rot === 270
    inner.style.width = (side ? height : width) + 'px'
    inner.style.height = (side ? width : height) + 'px'
    inner.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`
    inner.style.setProperty('--fit', Math.min(side ? height : width, side ? width : height) + 'px')
  }
}
window.addEventListener('resize', () => { if (tableMode) sizeSeats() })

$('create-table').onclick = () => startTable(randomCode(), newGameLife)
$('join-table').onclick = () => {
  const code = cleanCode($('code').value)
  if (code.length !== CODE_LEN) { $('code').focus(); return }
  startTable(code, null)
}
$('t-share').onclick = () => openShare()
$('t-seats').onclick = () => {
  arranging = !arranging; swapFrom = null; renderTable()
  // A short hint that fades by itself, so nothing pushes the seats around
  $('t-hint').hidden = !arranging
  clearTimeout($('t-hint')._t)
  if (arranging) $('t-hint')._t = setTimeout(() => { $('t-hint').hidden = true }, 3000)
}
matchMedia('(orientation: portrait)').addEventListener('change', () => { if (tableMode) renderTable() })
// − removes one of the table's own seats: an unused one if there is one, else the last used one
// (a seat someone tapped stays "used", so it's never handed to a phone or trimmed by itself).
// Seats that belong to a phone are never removed here.
$('t-seat-minus').onclick = () => {
  const own = seats.map((id, k) => isLocal(id) ? k : -1).filter(k => k >= 0)
  const k = own.findLast(i => untouched(seats[i])) ?? own.at(-1)
  if (k === undefined || seats.length <= 1) return
  delete locals[seats[k]]
  seats.splice(k, 1)
  // Seats after it move up one place and keep facing the way they did
  seatRot = Object.fromEntries(Object.entries(seatRot).filter(([i]) => +i !== k).map(([i, r]) => [+i > k ? +i - 1 : +i, r]))
  seatCount = Math.max(1, seats.length)
  saveTable(); renderTable()
}
$('t-seat-plus').onclick = () => { seatCount = Math.min(8, seats.length + 1); saveTable(); renderTable() }
// Tap a seat's left/right half (as its player sees it) for −1 / +1; hold for ±5
bindHold($('seats'), e => {
  if (arranging || e.target.closest('.seat-more')) return null
  const seatEl = e.target.closest('.seat[data-i]')
  const id = seatEl && seats[+seatEl.dataset.i]
  if (!id) return null
  const inner = seatEl.firstElementChild
  const r = seatEl.getBoundingClientRect()
  const a = ((+inner.dataset.rot || 0) + (tableTurned() ? 90 : 0)) * Math.PI / 180
  const vx = e.clientX - (r.left + r.width / 2), vy = e.clientY - (r.top + r.height / 2)
  const sign = vx * Math.cos(a) + vy * Math.sin(a) < 0 ? -1 : 1
  return n => isLocal(id) ? changeLocal(id, sign * n) : (sendAdjust(id, sign * n), navigator.vibrate?.(8))
})
$('t-log').onclick = () => { renderHistory(); $('hist-sheet').showModal() }
$('t-reset').onclick = () => openReset()
$('t-first').onclick = () => openRng()
$('t-exit').onclick = () => leaveTable()
