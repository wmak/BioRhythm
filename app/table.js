// The table display: a phone in the middle of the table showing every seat. Its own seats (people
// without a phone) are players in the server's game like any other, so any phone can change them
// and they stay when the table sleeps; the table only keeps where each seat sits and faces.
import qrcode from '../vendor/qrcode.js'
import {renderArtStrip} from './art.js'
import {applyFirstMarks, firstMark, openRng} from './dice.js'
import {ask} from './ask.js'
import {$, CMD_LETHAL, COLORS, DEFAULT_LIFE, POISON_LETHAL, artBg, CODE_LEN, demo, ms, showCode, store, touchRoom} from './env.js'
import {bindHold, tileTap} from './input.js'
import {cleanCode, lobbyByLink, randomCode, wantTable} from './lobby.js'
import {renderHistory} from './log.js'
import {openReset, openShare} from './menu.js'
import {allPlayers, artOf, cmdLabel, onlineUsers, tableSeatsOf} from './peers.js'
import {updatePoisonFlag} from './player.js'
import {newGameLife} from './prefs.js'
import * as St from './store.js'
import {closeRoom, keepAwake, networkDown, openRoom, releaseWake, room, roomCode, roomUrl, selfUserId, sendAdjust, sendOp, setRoomCode} from './sync.js'

// ---------- Table display ----------
// A phone that sits in the middle of the table: hosts the game, shows every player's life,
// and lets you arrange seats so each total faces the person sitting there. It isn't a player.
export let tableMode = false
export let seats = [] // a phone's or seat's id (or null while a new seat is being made) per place, in grid order
export let seatRot = {} // place -> rotation in degrees
export let arranging = false
export let swapFrom = null
// Places the table shows; null until chosen: four, or just the phones in a 1v1 game that already
// has its two (seats of the table's would count as more players and end its ledger)
export let seatCount = null
// The table's seats someone has used, remembered with the layout: a reset puts every seat back to
// the starting counters and a new Log, but a seat people sat at all evening is still in use
let used = new Set()
// Seats asked of the server that haven't arrived yet (kept with the request, so a reload while
// one is on its way doesn't ask again)
const adding = () => St.pending(m => m.type === 'seat' && m.act === 'add').length
// The table phone lies flat on its side by default: two rows of seats along the long edges,
// the far row facing away. On a phone held upright the whole view is turned to match.
export const tableLandscape = true // always; players turn individual seats with ⟳
export const tableTurned = () => tableLandscape && matchMedia('(orientation: portrait)').matches
// A computer (mouse and a screen standing up): every seat faces the same way, and ⛶ goes full screen
export const onDesktop = () => matchMedia('(hover: hover) and (pointer: fine)').matches
export const layoutKey = () => `biorhythm:layout:${roomCode}`
export const saveTable = () => {
  touchRoom(roomCode) // this game is in use: keep its saved data (see forgetOldRooms)
  return store.set(layoutKey(), {seats, rot: seatRot, seatCount, odd: oddLayout, used: [...used].filter(id => seats.includes(id))})
}
export const tableStart = () => St.S.game?.start ?? DEFAULT_LIFE
const ledger = () => !!St.S.game?.ledger
// Seats this table has asked the server to remove: gone already as far as the table is concerned
// (never put back in a place, nor asked to go twice)
const removing = () => new Set(St.pending(m => m.type === 'seat' && m.act === 'remove').map(m => m.seat))
// This table's own seats, as everyone will see them once its changes land
export const mySeats = () => { const gone = removing(); return Object.fromEntries(tableSeatsOf(selfUserId).filter(t => !gone.has(t.id)).map(t => [t.id, t])) }
// A seat nobody has used yet: its default name, the starting counters, nothing in the Log (this
// game's or the one before), no commander damage dealt (removing it would wipe that from
// everyone's counters) and never seen used before (a seat someone tapped stays used, even
// through a reset, so it's never handed to a phone or trimmed)
export function untouched(id) {
  const t = mySeats()[id]
  if (!t || used.has(id)) return false
  if (!/^Seat \d+$/.test(t.name) || t.life !== tableStart() || t.poison || t.tax?.some(Boolean) || Object.keys(t.cmd ?? {}).length ||
      St.S.log.some(e => e.who === id || e.from === id) || Object.values(St.S.players).some(p => Object.hasOwn(p?.cmd ?? {}, id)) || St.dealtPending(id)) {
    used.add(id)
    return false
  }
  return true
}
function addSeat() {
  const names = new Set(Object.values(mySeats()).map(t => t.name))
  let k = 1
  while (names.has(`Seat ${k}`) || addSeat.asked?.has(k)) k++
  ;(addSeat.asked ??= new Set()).add(k)
  setTimeout(() => addSeat.asked.delete(k), ms(3000))
  St.control({type: 'seat', act: 'add', name: `Seat ${k}`, color: COLORS[(k + 3) % COLORS.length]})
}
const removeSeat = id => { if (!removing().has(id)) St.control({type: 'seat', act: 'remove', seat: id}) }

export function startTable(code, startLife, {rejoin = false} = {}) {
  lobbyByLink(null)
  tableMode = true
  lastOwn = new Set()
  setRoomCode(code)
  history.replaceState(null, '', '#' + code)
  if (!demo) store.set('biorhythm:tableRoom', code) // a demo visit never changes what a real table phone reopens as
  const saved = store.get(layoutKey(), {})
  // (an empty place stays where it was: the facing of each place is kept by its number)
  seats = Array.isArray(saved.seats) ? saved.seats.map(x => typeof x === 'string' ? x : null) : []
  seatRot = saved.rot ?? {}
  seatCount = saved.seatCount ?? (demo ? 0 : null)
  oddLayout = saved.odd === 'rows' ? 'rows' : 'end'
  used = new Set(Array.isArray(saved.used) ? saved.used : [])
  screen.orientation?.lock?.('landscape').catch(() => {})
  // A game this table started that the server hasn't made yet (reloaded before it answered): start it again
  const made = startLife == null && !St.hasCopy(code) ? St.starting(code) : null
  if (made) startLife = made.start; else if (startLife != null) St.noteStarting(code, {start: startLife, ledger: false})
  openRoom(code, {create: startLife != null, resume: startLife == null && St.hasCopy(code), rejoin, start: startLife, ledger: false})
  $('lobby').hidden = true
  $('game').hidden = true
  $('table').hidden = false
  $('t-code').textContent = showCode(code)
  $('t-code').dataset.code = code
  renderTable()
  keepAwake()
  // Open the connection page when the table starts a new game, not on every reload or wake-up
  if (!demo && startLife) openShare()
}

// leave: Exit pressed, which takes the table's seats out of the game, so the phones stop showing
// them. Refused by the server instead (leave false), the table just stops; forget: and forgets
// the game (it doesn't exist). Removed by a player, it keeps its layout and copy, like a phone,
// so joining again carries on as it was.
export async function leaveTable({leave = true, forget = true} = {}) {
  if (leave) {
    St.flush()
    await new Promise(r => setTimeout(r, ms(300))) // let the last changes go out before the goodbye
  }
  const code = roomCode
  if (forget) {
    store.del('biorhythm:tableRoom')
    store.del(layoutKey())
  }
  await closeRoom({leave})
  if (forget) St.forgetStore(code)
  tableMode = false
  arranging = false
  setRoomCode(null)
  history.replaceState(null, '', location.pathname)
  releaseWake()
  // The table locked the screen to landscape; the rest of the app is a portrait phone again
  try { screen.orientation?.unlock?.() } catch {}
  $('table').hidden = true
  $('lobby').hidden = false
}

// Default facing: top row faces away (180°), bottom row faces you, middle rows face the sides.
// On a computer the screen stands up in front of everyone, so all seats face the same way.
export const tableGrid = n => ({cols: n <= 2 ? 1 : Math.ceil(n / 2), rows: n <= 2 ? Math.max(n, 1) : 2})
// An odd number of seats (3 or more): 'end', one seat across both rows at the right-hand end of
// the table, facing in; or 'rows', the shorter row's seats stretched to fill it. Chosen in Seats.
export let oddLayout = 'end'
const endSeat = n => n >= 3 && n % 2 === 1 && oddLayout === 'end'
// The grid's columns, and where place i goes in it ('' for the next free cell)
export function seatGrid(n) {
  const {cols, rows} = tableGrid(n)
  const even = {template: `repeat(${cols}, minmax(0, 1fr))`, rows, place: () => ({col: '', row: ''})}
  if (n < 3 || n % 2 === 0) return even
  const top = Math.ceil(n / 2), bot = n - top
  if (!endSeat(n)) return {template: `repeat(${top * bot}, minmax(0, 1fr))`, rows, place: i => ({col: `span ${i < top ? bot : top}`, row: ''})}
  const side = (n - 1) / 2
  return {
    template: `repeat(${side}, minmax(0, 1fr)) minmax(0, ${n === 3 ? .7 : 1}fr)`, rows, // as wide as the others, but for 3 (half the table)
    place: i => i === n - 1 ? {col: `${side + 1}`, row: '1 / 3'} : {col: `${i % side + 1}`, row: `${i < side ? 1 : 2}`},
  }
}
export function defaultRot(i, n) {
  if (onDesktop()) return 0
  if (tableLandscape) {
    if (endSeat(n)) return i === n - 1 ? 270 : i < (n - 1) / 2 ? 180 : 0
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

// The table's own seats as the server last had them, to notice them all going at once
let lastOwn = new Set()
// Whether the seats can be placed now. Not while the table itself is out of the game (removed by
// a player: the update taking it and its seats out comes just before the word that it was), nor
// when every one of its seats vanished in one update: that's the table going, not seats to fill
// again, and the layout is kept for when it comes back.
function seatsKnown() {
  const all = tableSeatsOf(selfUserId).map(t => t.id)
  const gone = St.S.welcomed && !St.S.players[selfUserId]
  const vanished = lastOwn.size > 0 && !all.length && ![...lastOwn].every(id => removing().has(id))
  lastOwn = new Set(all)
  return !gone && !vanished
}
export function syncSeats(ids) {
  const own = mySeats()
  for (const id of Object.keys(own)) untouched(id) // notes the ones in use, before a reset hides it
  // A phone that left frees its place; a seat removed from the game leaves its place empty
  seats = seats.map(id => (!id ? null : own[id] || ids.includes(id) ? id : null))
  // New phones take the first untouched seat of the table's (or an empty place), else a new one
  for (const id of ids) {
    if (seats.includes(id)) continue
    const k = seats.findIndex(x => x === null || untouched(x))
    if (k >= 0) { if (own[seats[k]]) removeSeat(seats[k]); seats[k] = id }
    else seats.push(id)
  }
  // The table's seats the server has that aren't placed yet (just made, or after a reload)
  for (const id of Object.keys(own)) {
    if (seats.includes(id)) continue
    const k = seats.indexOf(null)
    if (k >= 0) seats[k] = id; else seats.push(id)
  }
  // Fill to the chosen number of places with seats of the table's own; trim untouched extras
  const want = seatCount ?? (ledger() && ids.length >= 2 ? 0 : 4)
  while (seats.length < Math.max(want, 1)) seats.push(null)
  for (let missing = seats.filter(x => x === null).length - adding(); missing > 0 && St.S.welcomed; missing--) addSeat()
  while (seats.length > Math.max(want, ids.length, 1) && (seats.at(-1) === null || untouched(seats.at(-1)))) {
    const id = seats.pop()
    if (id) removeSeat(id)
  }
}


// The join link as an SVG QR code, made once per game
let qrSvg = {url: '', svg: ''}
function joinQr(code) {
  const url = roomUrl(code)
  if (qrSvg.url !== url) {
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    qrSvg = {url, svg: qr.createSvgTag({cellSize: 4, margin: 2, scalable: true})}
  }
  return qrSvg.svg
}

export function renderTable() {
  if (!tableMode || !room) return
  const phones = allPlayers()
  const ids = Object.keys(phones)
  // Not before this table knows its own id (a real phone works it out from its secret, a moment
  // after opening): until then none of the seats look like its own, and the layout would be lost
  if (selfUserId && seatsKnown()) { syncSeats(ids); saveTable() }
  const own = mySeats()
  const all = {...phones}
  for (const [id, t] of Object.entries(own)) all[id] = {...t, local: true}
  const online = onlineUsers()
  const down = networkDown()
  $('t-dot').classList.toggle('live', !down && online.size > 0)
  $('t-dot').classList.toggle('down', down)
  $('t-count').textContent = ids.length ? `${ids.length}` : ''
  $('t-dot').classList.toggle('sending', down ? St.rewindPending() : St.sending()) // a reset waiting while offline shows too
  // No connection is on the dot, and explained on the connection page (tap the code), not written here
  $('t-status').textContent = down || ids.length ? '' : 'Scan to join'
  $('t-seats').textContent = arranging ? 'Done' : 'Seats'
  $('t-seatbar').hidden = !arranging
  $('t-status').hidden = arranging
  $('t-seat-n').textContent = seats.length

  const n = seats.length
  const box = $('seats')
  const grid = seatGrid(n)
  box.style.gridTemplateColumns = grid.template
  box.style.setProperty('--rows', grid.rows)
  $('t-odd').hidden = !(arranging && n >= 3 && n % 2 === 1)
  for (const b of $('t-odd').children) b.classList.toggle('on', b.dataset.odd === oddLayout)
  $('table').classList.toggle('landscape', tableLandscape)
  box.classList.toggle('arranging', arranging)
  box.replaceChildren(...seats.map((id, i) => {
    const p = id ? all[id] : null
    const seat = document.createElement('div')
    seat.className = 'seat' + (swapFrom === i ? ' picked' : '') + (p ? '' : ' empty') + (p?.local ? ' own-seat' : '')
    seat.dataset.i = i
    const at = grid.place(i)
    seat.style.gridColumn = at.col
    seat.style.gridRow = at.row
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
      const nm = document.createElement('div'); nm.className = 'seat-name'; nm.textContent = p.name
      const lf = document.createElement('div'); lf.className = 'seat-life' + (p.life <= 0 || lethal ? ' dead' : ''); lf.textContent = p.life
      tile.append(lf)
      inner.append(nm, tile)
      if (!arranging) {
        const more = document.createElement('button')
        more.className = 'seat-more'
        more.dataset.id = id
        more.setAttribute('aria-label', `Commander damage, poison and tax for ${p.name}`)
        more.textContent = ledger() ? '☠' : '⚔ ☠'
        inner.append(more)
        const lo = document.createElement('span'); lo.className = 'seat-h minus'; lo.textContent = '−'
        const hi = document.createElement('span'); hi.className = 'seat-h plus'; hi.textContent = '+'
        tile.append(lo, hi)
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
      if (!ledger()) for (const [src, arr] of Object.entries(p.cmd || {})) {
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
      if (own[id]) {
        const ed = document.createElement('button')
        ed.className = 'seat-rename'
        ed.textContent = '✎'
        ed.setAttribute('aria-label', 'Rename this seat')
        ed.onclick = async e => {
          e.stopPropagation()
          const name = (await ask({title: 'Name for this seat', value: own[id].name, ok: 'Save'}))?.trim()
          if (name) St.control({type: 'seat', act: 'rename', seat: id, name: name.slice(0, 16)})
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
  // The QR code to join by, in the middle until the game starts: the first change to anyone's
  // counters (a roll for who goes first doesn't count; a reset brings it back). Not while
  // arranging, nor before the server has made the game. Taps go through it to the seats under it.
  const started = St.S.log.slice(Math.max(0, St.S.log.findLastIndex(e => e.k === 'r'))).some(e => ['l', 'c', 'p', 't'].includes(e.k))
  if (!started && !arranging && (room?.isReady?.() ?? true)) {
    const q = document.createElement('div')
    q.id = 't-qr'
    q.dataset.url = roomUrl(roomCode)
    q.innerHTML = joinQr(roomCode)
    const c = document.createElement('span'); c.textContent = showCode(roomCode)
    q.append(c)
    box.append(q)
  }
  updatePoisonFlag()
  sizeSeats()
  if (editSeat && !$('seat-overlay').hidden) buildSeatPanel()
  if (firstMark) applyFirstMarks()
}

// ---------- Editing a seat's counters from the table ----------
// ⚔ on a seat opens a panel turned to face that player: commander damage per opponent
// (partners A/B; tap halves ±1, hold ±5), poison and tax, for a phone's player or a seat alike.
export let editSeat = null
export function seatRecord(id) {
  return allPlayers()[id] ?? mySeats()[id] ?? null
}
export function editSeatOp(id, op) {
  sendOp(id, op)
  navigator.vibrate?.(8)
}
export function openSeatPanel(id) {
  editSeat = id
  buildSeatPanel()
  $('seat-overlay').hidden = false
}
export function buildSeatPanel() {
  const id = editSeat
  const p = seatRecord(id)
  if (!p) { $('seat-overlay').hidden = true; return }
  // Turned to face the seat's player on every redraw, so it follows the phone turning over
  // (the tap handlers below judge halves by the same angle)
  const i = seats.indexOf(id)
  const rot = ((seatRot[i] ?? defaultRot(i, seats.length)) + (tableTurned() ? 90 : 0)) % 360
  const panel = $('seat-panel')
  const side = rot === 90 || rot === 270
  panel.style.width = side ? '100vh' : '100vw'
  panel.style.height = side ? '100vw' : '100vh'
  panel.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`
  const oneVsOne = ledger()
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
      artBg(chip, artOf(src)[k])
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
  const {src} = chip.dataset, k = +chip.dataset.i
  return n => editSeatOp(editSeat, {kind: 'cmd', src, i: k, d: sign * n})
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
  if (!id || !e.target.closest?.('#seats')) return
  openSeatPanel(id)
  // The tap's click comes after this and would land on whatever part of the panel is now under
  // the finger (e.g. "add poison"), so swallow it
  const eat = ev => { ev.stopPropagation(); ev.preventDefault() }
  window.addEventListener('click', eat, {capture: true, once: true})
  setTimeout(() => window.removeEventListener('click', eat, {capture: true}), 500)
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
  // No code yet: the code, once typed, joins as the table display
  if (code.length !== CODE_LEN) { wantTable(true); $('code').focus(); return }
  wantTable(false)
  startTable(code, null, {rejoin: true}) // (pressing Join is choosing to come back, if removed)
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
  const mine = mySeats()
  const own = seats.map((id, k) => mine[id] ? k : -1).filter(k => k >= 0)
  const k = own.findLast(i => untouched(seats[i])) ?? own.at(-1)
  if (k === undefined || seats.length <= 1) return
  removeSeat(seats[k])
  seats.splice(k, 1)
  // Seats after it move up one place and keep facing the way they did
  seatRot = Object.fromEntries(Object.entries(seatRot).filter(([i]) => +i !== k).map(([i, r]) => [+i > k ? +i - 1 : +i, r]))
  seatCount = Math.max(1, seats.length)
  saveTable(); renderTable()
}
// The layout for an odd number of seats: the seats' default facings change with it, so turns
// made for the other one go
$('t-odd').onclick = e => {
  const b = e.target.closest('button[data-odd]')
  if (!b || b.dataset.odd === oddLayout) return
  oddLayout = b.dataset.odd
  seatRot = {}
  saveTable()
  renderTable()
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
  return n => { sendAdjust(id, sign * n); navigator.vibrate?.(8) }
}, {multi: true}) // the table is shared: everyone round it can tap their own seat at once
$('t-log').onclick = () => { renderHistory(); $('hist-sheet').showModal() }
$('t-reset').onclick = () => openReset()
$('t-first').onclick = () => openRng()
$('t-exit').onclick = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); leaveTable() }
// Full screen: on a computer, and on a table phone too (hides the phone's own bars). Browsers
// without it (Safari on an iPhone) get no button
const paintFull = () => {
  const on = !!document.fullscreenElement
  $('t-full').textContent = on ? '⤓' : '⛶'
  $('t-full').setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen')
}
$('t-full').hidden = !document.fullscreenEnabled
$('t-full').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  else document.documentElement.requestFullscreen().catch(() => {})
}
document.addEventListener('fullscreenchange', paintFull)
paintFull()
