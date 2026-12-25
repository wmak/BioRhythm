// The table display: a phone in the middle of the table showing every seat. Its own seats (people
// without a phone) are players in the server's game like any other, so any phone can change them
// and they stay when the table sleeps; the table only keeps where each seat sits and faces.
import {joinQrSvg} from './qr.js'
import {renderArtStrip} from './art.js'
import {applyFirstMarks, openRng} from './dice.js'
import {ask} from './ask.js'
import {$, CMD_LETHAL, COLORS, DEFAULT_LIFE, POISON_LETHAL, artBg, demo, ms, showCode, store, touchRoom} from './env.js'
import {bindHold, swiped, tileTap} from './input.js'
import {lobbyByLink, onJoinTable, randomCode, wantTable} from './lobby.js'
import {renderHistory} from './log.js'
import {openReset, openShare} from './menu.js'
import {allPlayers, artOf, cmdLabel, goneSources, inGame, onlineUsers, tableSeatsOf, worstCmdOf} from './peers.js'
import {rowSpans, updatePoisonFlag} from './player.js'
import {newGameLife} from './prefs.js'
import * as St from './store.js'
import {closeRoom, keepAwake, networkDown, noteLeft, openRoom, releaseWake, room, roomCode, roomUrl, selfUserId, sendAdjust, sendOp, setRoomCode} from './sync.js'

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
// How much each seat's life just changed by, shown on the seat for a moment (as phones show it on
// their cards): from the life the table shows, so the table's own taps, phones' changes and going
// back all count, gathered while they keep coming. A new game (a reset) starts again.
const SEAT_DELTA_MS = 1600
const seatDelta = new Map() // id -> {sum, timer}
const seatLife = new Map() // id -> the life last shown
let deltaGame = null
// Starting again (a new game, or coming back: see below) forgets the lives last shown, so what
// changed meanwhile isn't shown as if it had just happened
function forgetSeatDeltas() {
  for (const r of seatDelta.values()) clearTimeout(r.timer)
  seatDelta.clear(); seatLife.clear()
}
// Away: the screen off or hidden, or the connection lost (the server's state is old until its
// next welcome)
document.addEventListener('visibilitychange', () => { if (document.hidden) forgetSeatDeltas() })
function noteSeatDeltas(all) {
  const game = St.S.game?.id ?? null
  if (game !== deltaGame) { deltaGame = game; forgetSeatDeltas() }
  // (nobody sees a hidden screen: changes then are what changed while away)
  if (!St.S.welcomed || document.hidden) { forgetSeatDeltas(); return }
  for (const [id, p] of Object.entries(all)) {
    const was = seatLife.get(id)
    seatLife.set(id, p.life)
    if (was == null || was === p.life) continue
    const r = seatDelta.get(id) ?? {sum: 0}
    r.sum += p.life - was
    clearTimeout(r.timer)
    r.timer = setTimeout(() => { seatDelta.delete(id); if (tableMode) renderTable() }, ms(SEAT_DELTA_MS))
    if (r.sum) seatDelta.set(id, r); else { clearTimeout(r.timer); seatDelta.delete(id) }
  }
}
// For the stylesheet, on <html>: table-turned while the table is drawn turned on an upright phone
// (its connection page turns with it), table-wide while it's sideways either way (the connection
// page then takes two columns)
function markTableShape() {
  const turned = tableMode && tableTurned()
  document.documentElement.classList.toggle('table-turned', turned)
  document.documentElement.classList.toggle('table-wide', tableMode && (turned || matchMedia('(orientation: landscape)').matches))
}
// The arranging buttons' icons: turn the seat a quarter clockwise, rename it
const seatIcon = path => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
const SEAT_ICON = {
  rot: seatIcon('<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4.5h-4.5"/>'),
  rename: seatIcon('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
}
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
  sentOrder = '' // (a new game hasn't been told the seating, even if it's the same as the last one's)
  setRoomCode(code)
  history.replaceState(null, '', '#' + code)
  if (!demo) { // a demo visit never changes what a real table phone reopens as, or joins as
    store.set('biorhythm:tableRoom', code)
    wantTable(true) // (one that started the game itself hasn't used the Join tab's toggle)
  }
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
  if (leave) noteLeft(code) // (another tab with this game open leaves it too)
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
  markTableShape()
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


// The join link as an SVG QR code with the code and link under it, made once per game
let qrSvg = {url: '', svg: ''}
function joinQr(code) {
  const url = roomUrl(code)
  if (qrSvg.url !== url) qrSvg = {url, svg: joinQrSvg(url, code)}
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
  // − only removes the table's own seats (see its onclick): with none left, or one seat, it can't
  // do anything, so it's off (a phone's seat goes when the player is removed, on the connection page)
  const mine = mySeats()
  $('t-seat-minus').disabled = seats.length <= 1 || !seats.some(id => id && mine[id])

  const n = seats.length
  const box = $('seats')
  const grid = seatGrid(n)
  box.style.gridTemplateColumns = grid.template
  box.style.setProperty('--rows', grid.rows)
  // End | Rows, only for odd counts: when there's nothing to choose it's switched off but keeps its
  // room (not hidden), so − and + beside it never move as the count goes odd and even
  const odd = n >= 3 && n % 2 === 1
  $('t-odd').classList.toggle('off', !odd)
  $('t-odd').inert = !odd
  for (const b of $('t-odd').children) b.classList.toggle('on', b.dataset.odd === oddLayout)
  $('table').classList.toggle('landscape', tableLandscape)
  markTableShape()
  noteSeatDeltas(all)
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
      const lethal = (!ledger() && worstCmdOf(p) >= CMD_LETHAL) || p.poison >= POISON_LETHAL
      const nm = document.createElement('div'); nm.className = 'seat-name'; nm.textContent = p.name
      const lf = document.createElement('div'); lf.className = 'seat-life' + (p.life <= 0 || lethal ? ' dead' : ''); lf.textContent = p.life
      tile.append(lf)
      // How much it just changed by, for a moment (as a phone's cards show)
      const dl = seatDelta.get(id)?.sum
      if (dl) {
        const d = document.createElement('span')
        d.className = 'seat-delta ' + (dl > 0 ? 'pos' : 'neg')
        d.textContent = (dl > 0 ? '+' : '−') + Math.abs(dl)
        tile.append(d)
      }
      inner.append(nm, tile)
      if (!arranging) {
        // 1v1 (no commander damage map): a ☠ button opens the seat's panel. In a Commander game
        // the map under the life total does (placeCmdChips)
        if (ledger()) {
          const more = document.createElement('button')
          more.className = 'seat-more'
          more.dataset.id = id
          more.setAttribute('aria-label', `Poison and tax for ${p.name}`)
          more.textContent = '☠'
          inner.append(more)
        }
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
      // (with every commander's damage shown round the seat, the worst alone would only repeat it)
      if (worstCmd && !cmdShown()) badge('⚔', worstCmd, worstCmd >= CMD_LETHAL - 6 ? 'warn' : '', worstColor)
      // (with the map shown, poison sits beside it instead: placeCmdChips)
      if (p.poison && !cmdShown()) badge('☠', p.poison, p.poison >= POISON_LETHAL - 3 ? 'warn' : '')
      if (p.brk && !cmdShown()) badge('☕', '', 'muted') // (with the map shown, beside it instead)
      if (badges.childElementCount) tile.append(badges)
    } else {
      const e = document.createElement('div'); e.className = 'seat-empty'; e.textContent = arranging ? 'Empty seat' : ''
      inner.append(e)
    }
    seat.append(inner)
    if (arranging) {
      const r = document.createElement('button')
      r.className = 'seat-rot'
      // (drawn, not a font's ⟳: that sits off-centre and changes size from phone to phone)
      r.innerHTML = SEAT_ICON.rot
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
        ed.innerHTML = SEAT_ICON.rename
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
    q.innerHTML = joinQr(roomCode) // (the code and link are in the picture)
    box.append(q)
  }
  updatePoisonFlag()
  sizeSeats()
  shareOrder()
  if (editSeat && !$('seat-overlay').hidden) buildSeatPanel()
  applyFirstMarks()
}

// The seating, clockwise, for the server to keep (phones order their opponents by it, see
// aroundTable): from where each seat is on this screen, by its angle around the middle of the
// seats, so every layout (odd counts, a phone held upright and the view turned) comes out right.
// Sent when it differs from the server's, once until that changes.
let sentOrder = ''
// Where each taken seat's middle is on screen, and the middle of them all
export function seatCentres() {
  const box = $('seats').getBoundingClientRect()
  if (!box.width) return null
  const at = new Map()
  for (const el of document.querySelectorAll('#seats .seat[data-i]')) {
    const id = seats[+el.dataset.i], r = el.getBoundingClientRect()
    if (id) at.set(id, {x: r.left + r.width / 2, y: r.top + r.height / 2, el})
  }
  return {cx: box.left + box.width / 2, cy: box.top + box.height / 2, at}
}
// The seats' ids clockwise round the table, as this screen shows them; from one seat, the others
// clockwise after it
export function clockwiseIds(from = null) {
  const c = seatCentres()
  if (!c) return seats.filter(Boolean)
  // (screen y grows downwards, so a growing angle goes clockwise)
  const ids = [...c.at].map(([id, p]) => ({id, a: Math.atan2(p.y - c.cy, p.x - c.cx)})).sort((x, y) => x.a - y.a).map(x => x.id)
  const k = from ? ids.indexOf(from) : -1
  return k < 0 ? ids : [...ids.slice(k + 1), ...ids.slice(0, k)]
}
function shareOrder() {
  if (!St.S.welcomed || !seatCentres()) return
  const ids = clockwiseIds()
  const key = JSON.stringify(ids)
  if (key === JSON.stringify(St.S.players[selfUserId]?.order ?? []) || key === sentOrder) return
  sentOrder = key
  St.control({type: 'order', ids})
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
// Seats whose "Own" cell was added in the panel: by game (a reset starts again) and seat
const ownShown = new Set()
const ownKey = id => `${roomCode}:${St.S.game?.id ?? ''}:${id}`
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
  // (the overlay's size, as seen: see .seat-overlay in style.css)
  panel.style.width = side ? '100cqh' : '100cqw'
  panel.style.height = side ? '100cqw' : '100cqh'
  panel.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`
  const oneVsOne = ledger()
  $('seat-panel-name').textContent = p.name
  $('seat-panel-name').style.color = p.color
  // The other seats clockwise from this one, in rows of 2 and 3 (as on a phone)
  const sources = clockwiseIds(id).map(x => [x, seatRecord(x)]).filter(([, r]) => r)
  // Damage from its own commander, as on a phone: a link adds an "Own" cell, which stays while it's
  // above 0 (or for the rest of this game on this table). One more column, or a row of its own
  // when the others already take rows.
  const own = ownShown.has(ownKey(id)) || (p.cmd?.[id] ?? []).some(v => v > 0)
  // Then anyone in the game but not at this table who has hit this seat (another table's seat),
  // and anyone removed whose damage still counts, a row each
  const atTable = new Set([id, ...sources.map(([x]) => x)])
  const elsewhere = Object.entries(p.cmd ?? {}).filter(([x, v]) => !atTable.has(x) && inGame(x) && St.S.players[x].kind !== 'table' && (v ?? []).some(d => d > 0))
    .map(([x]) => { const q = St.S.players[x]; return [x, {name: q.name, color: q.color, commanders: q.commanders, cmdNames: q.cmdNames ?? []}] })
  const gone = goneSources(p, atTable)
  const others = [...elsewhere, ...gone]
  const shown = [...sources, ...(own ? [[id, {...p, name: 'Own'}]] : []), ...others]
  const grid = $('seat-panel-cmd')
  grid.hidden = oneVsOne
  $('seat-panel-cmd-label').hidden = oneVsOne
  const spans = rowSpans(sources.length)
  // (with the others in rows already, Own and the players not at this table get rows of their own)
  const extra = (own ? 1 : 0) + others.length
  grid.style.setProperty('--cols', spans ? 6 : Math.max(1, sources.length + (extra && sources.length < 3 ? extra : 0)))
  const add = document.createElement('button')
  add.type = 'button'
  add.className = 'cmd-mine-add'
  add.textContent = '+ from their own commander'
  add.onclick = () => { ownShown.add(ownKey(id)); buildSeatPanel() }
  const wide = spans || sources.length >= 3
  grid.replaceChildren(...shown.map(([src, r], j) => {
    const cell = document.createElement('div')
    cell.className = 'cmd-cell' + (src === id ? ' mine' : '') + (r.gone ? ' gone' : '')
    if (j >= sources.length) { if (wide) cell.style.gridColumn = '1 / -1' }
    else if (spans) cell.style.gridColumn = `span ${spans[j]}`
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
  }), ...(own ? [] : [add]))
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
// The ⚔ button on a seat, or its commander damage map: delegated, so a redraw between finger down
// and up can't eat the tap
export let seatMoreDown = null // {id, x, y}: whose, and where the finger went down
$('seats').addEventListener('pointerdown', e => {
  const id = e.target.closest('.seat-more, .cmd-map-slot')?.dataset.id
  seatMoreDown = id ? {id, x: e.clientX, y: e.clientY} : null
})
window.addEventListener('pointerup', e => {
  const down = seatMoreDown
  seatMoreDown = null
  if (!down || !e.target.closest?.('#seats') || swiped(e, down)) return
  openSeatPanel(down.id)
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
  placeCmdChips()
}

// ---------- Every commander's damage, on each seat ----------
// Under each seat's life total, a small map of the table: the table's own grid, lined up with the
// real table (whatever way the seat faces), one cell per place. Its own cell says "me" in its
// colour; every other player's cell shows the damage their commander has dealt it (partners A·B),
// in their colour (0 dimmed). The numbers turn back to face the seat's player. Once the seat's
// player has taken commander damage, in a Commander game (not 1v1, nor while arranging the seats);
// until then a ⚔ ☠ button sits in its place. Either way tapping it opens the seat's ⚔ ☠ panel, and
// it takes the place of a worst-damage badge.
// (while arranging the seats too, so the seats look the same: there it's only to look at, see
// #seats.arranging in style.css)
const cmdShown = () => !ledger()
const fit = inner => parseFloat(inner.style.getPropertyValue('--fit')) || 160 // (the seat's short side)
function placeCmdChips() {
  if (!cmdShown()) return
  const box = $('seats')
  if (!box.offsetWidth) return
  const n = seats.length, grid = seatGrid(n), cols = tableGrid(n).cols
  for (const el of box.querySelectorAll('.seat[data-i]')) {
    const i = +el.dataset.i, id = seats[i], p = id && seatRecord(id)
    const inner = el.firstElementChild, tile = inner?.querySelector('.card-tile')
    if (!p || !tile) continue
    tile.querySelector('.cmd-map-slot')?.remove()
    const life = tile.querySelector('.seat-life')
    if (life) life.style.fontSize = ''
    const rot = +inner.dataset.rot || 0, side = rot === 90 || rot === 270
    const w = tile.clientWidth, h = tile.clientHeight
    // Under the number, as large as leaves the number room: the table's places across and down,
    // in squarish cells (a little wider than tall, for two-digit numbers), turned with the seat
    const across = cols + (n >= 3 && n % 2 === 1 && grid.rows === 2 && /minmax\(0, (\.7|1)fr\)$/.test(grid.template) ? 1 : 0)
    const shape = across * 1.15 / grid.rows
    const fa = side ? 1 / shape : shape // its width over height as this seat sees it
    // Poison, once there is any, beside the map in the same row on its right, and ☕ (on a break)
    // on its left: across, not under it, so the row's height is the map's and the life number and
    // the map keep their size wherever the seat has the width
    const POISON_W = .8, BREAK_W = .55 // their widths over the row's height, for the map's size (about "☠ 10", "☕")
    const pw = (p.poison ? POISON_W : 0) + (p.brk ? BREAK_W : 0)
    // Until this player has taken commander damage, a ⚔ ☠ button in the map's place, lower than
    // the map, so the number is larger until there's damage to show
    // (its own commander's too: an opponent took it and hit them with it; and a removed player's,
    // which has no place on the map but still counts: the panel lists it)
    const hasCmd = Object.values(p.cmd ?? {}).some(v => (v ?? []).some(x => x > 0))
    const BTN_W = 2.2 // the button's width over its height
    const fh = hasCmd ? Math.max(28, Math.min(h * .46, (w * .7) / fa, (w * .94) / (fa + pw)))
      : Math.max(28, Math.min(h * .2, fit(inner) * .17, (w * .94) / (BTN_W + pw)))
    const fw = hasCmd ? fh * fa : fh * BTN_W
    // A slot the size it takes up on the seat, holding the map turned to line up with the table
    // (or the ⚔ ☠ button). It is the seat's way into its ⚔ ☠ panel, always in the same place
    const slot = document.createElement('div'); slot.className = 'cmd-map-slot'
    slot.dataset.id = id
    if (!arranging) { slot.setAttribute('role', 'button'); slot.tabIndex = 0 }
    slot.setAttribute('aria-label', `Commander damage, poison and tax for ${p.name}`)
    slot.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSeatPanel(id) } }
    slot.style.height = `${fh}px`
    // (beside the lower button, a larger share of the row's height, so they read the same)
    const sideFont = `${Math.min(fh * (hasCmd ? .32 : .55), fit(inner) * .12)}px`
    if (p.brk) {
      const br = document.createElement('span'); br.className = 'cmd-break'
      br.style.fontSize = sideFont
      br.textContent = '☕'
      br.setAttribute('aria-label', 'On a break')
      slot.append(br)
    }
    const mapBox = document.createElement('div'); mapBox.className = hasCmd ? 'cmd-map-box' : 'cmd-open'
    mapBox.style.width = `${fw}px`; mapBox.style.height = `${fh}px`
    if (!hasCmd) { mapBox.style.fontSize = `${fh * .55}px`; mapBox.textContent = '⚔ ☠' }
    slot.append(mapBox)
    if (p.poison) {
      const pz = document.createElement('span')
      pz.className = 'cmd-poison' + (p.poison >= POISON_LETHAL ? ' lethal' : p.poison >= POISON_LETHAL - 3 ? ' warn' : '')
      pz.style.fontSize = sideFont
      pz.innerHTML = '<i>☠</i>'
      pz.append(String(p.poison))
      pz.setAttribute('aria-label', `${p.poison} poison`)
      slot.append(pz)
    }
    const map = document.createElement('div'); map.className = 'cmd-map'
    map.style.width = `${side ? fh : fw}px`; map.style.height = `${side ? fw : fh}px`
    map.style.gridTemplateColumns = grid.template
    map.style.gridTemplateRows = `repeat(${grid.rows}, minmax(0, 1fr))`
    map.style.transform = `translate(-50%, -50%) rotate(${-rot}deg)`
    map.style.setProperty('--cell-font', `${Math.min((side ? fh : fw) / Math.max(across, 1), (side ? fw : fh) / grid.rows) * .42}px`)
    map.setAttribute('role', 'group')
    map.setAttribute('aria-label', `Commander damage to ${p.name}`)
    seats.forEach((src, k) => {
      const cell = document.createElement('span'); cell.className = 'cmd-cell-map'
      const at = grid.place(k)
      cell.style.gridColumn = at.col; cell.style.gridRow = at.row
      const r = src && seatRecord(src)
      // (its own place: "me", or once its own commander has hit it, that damage)
      const own = src === id && Array.from({length: r?.commanders === 2 ? 2 : 1}, (_, x) => p.cmd?.[id]?.[x] || 0)
      if (!r) cell.classList.add('none')
      else if (own && !own.some(Boolean)) {
        cell.classList.add('self'); cell.style.setProperty('--c', r.color)
        const v = document.createElement('b'); v.textContent = 'me'; v.style.transform = `rotate(${rot}deg)`
        cell.append(v)
      } else if (own) {
        cell.classList.add('self', 'hit'); cell.style.setProperty('--c', r.color)
        if (own.some(v => v >= CMD_LETHAL)) cell.classList.add('lethal')
        else if (own.some(v => v >= CMD_LETHAL - 6)) cell.classList.add('warn')
        const v = document.createElement('b'); v.textContent = own.join('·'); v.style.transform = `rotate(${rot}deg)`
        cell.append(v)
        cell.dataset.src = id
        cell.setAttribute('aria-label', `${own.join(' and ')} from their own commander`)
      }
      else {
        const vals = Array.from({length: r.commanders === 2 ? 2 : 1}, (_, x) => p.cmd?.[src]?.[x] || 0)
        cell.style.setProperty('--c', r.color)
        if (vals.some(v => v >= CMD_LETHAL)) cell.classList.add('lethal')
        else if (vals.some(v => v >= CMD_LETHAL - 6)) cell.classList.add('warn')
        if (!vals.some(Boolean)) cell.classList.add('zero')
        const v = document.createElement('b'); v.textContent = vals.join('·')
        v.style.transform = `rotate(${rot}deg)`
        cell.append(v)
        cell.dataset.src = src
        cell.setAttribute('aria-label', `${vals.join(' and ')} from ${r.name}`)
      }
      map.append(cell)
    })
    if (hasCmd) mapBox.append(map)
    // (straight after the number, before the break badge)
    if (life) life.after(slot); else tile.append(slot)
    // The number no larger than the room left above the map (and the badges) and across the tile
    if (life) {
      const badges = tile.querySelector('.seat-badges')?.offsetHeight ?? 0
      const digits = Math.max(2, String(life.textContent).length)
      life.style.fontSize = `${Math.max(12, Math.min(fit(inner) * .5, (h - fh - badges - 8) / 1.0, (w * .9) / (digits * .6)))}px`
      // The faint − and +, and a change's delta, level with the number (it sits above the map)
      tile.style.setProperty('--life-mid', `${life.offsetTop + life.offsetHeight / 2}px`)
    }
  }
}
// Sized again whenever the seats' area changes size, whatever changed it. A window resize isn't
// enough: on Android, entering or leaving full screen moves the system bars, and with them the
// safe areas the table keeps clear of, and that can reshape the table with no resize event; the
// seats then kept their old sizes and caught up in steps on later events. (Once a frame at most;
// sizing the seats' insides never changes the area's own size, so this can't feed itself.)
let sizing = 0
const sizeSoon = () => { if (tableMode && !sizing) sizing = requestAnimationFrame(() => { sizing = 0; if (tableMode) sizeSeats() }) }
window.addEventListener('resize', sizeSoon)
new ResizeObserver(sizeSoon).observe($('seats'))

$('create-table').onclick = () => startTable(randomCode(), newGameLife)
// Join with the toggle on "Table display" (app/lobby.js)
onJoinTable((code, opts = {rejoin: true}) => startTable(code, null, opts)) // (pressing Join is choosing to come back, if removed)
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
  if (arranging || e.target.closest('.seat-more, .cmd-map-slot')) return null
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
