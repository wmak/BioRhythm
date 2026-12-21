// The home page: name, colour, commanders, and the Join and Create tabs.
import {renderArtSlots} from './art.js'
import {$, CODE_CHARS, CODE_LEN, COLORS, MORE_COLORS, cleanText, key, showCode, store} from './env.js'
import {bindSeg} from './input.js'
import {myArt, myColor, myCommanders, myName, newGameLedger, newGameLife, setMyColor, setMyCommanders, setMyName, setNewGameLedger, setNewGameLife} from './prefs.js'
import * as St from './store.js'
import {me, publish, redraw, selfUserId, startGame} from './sync.js'

// ---------- Lobby ----------
// The name is typed on the home page, or in Name & commander (also during a game): the two boxes stay
// the same, and in a game the others see it once typing pauses (not a message per letter)
let nameTimer = null
export function setName(typed, from) {
  setMyName(cleanText(typed, 16))
  store.set('biorhythm:name', myName)
  for (const id of ['name', 'look-name']) if (id !== from) $(id).value = myName
  if (!me) return
  clearTimeout(nameTimer)
  nameTimer = setTimeout(sendName, 600)
}
export function sendName() {
  clearTimeout(nameTimer); nameTimer = null
  // (against the name I last sent, still on its way, or else the one the game has for me: my
  // panel shows the typed one at once, see refreshMe)
  const sent = St.pending(m => m.type === 'profile').at(-1)?.profile?.name ?? St.S.players[selfUserId]?.name
  if (!me || !myName || sent === myName) return // (an empty box keeps the name I had)
  me.name = myName
  publish()
  redraw()
}
$('name').value = $('look-name').value = myName
$('name').addEventListener('input', e => setName(e.target.value, 'name'))
$('look-name').addEventListener('input', e => setName(e.target.value, 'look-name'))
$('look-name').addEventListener('change', sendName) // (done typing: Enter, or leaving the box)
$('look-name').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur() })

// The demo's seat: its name and colour, for this visit only (nothing is saved)
export const useSeat = seat => { setMyName(seat.name); setMyColor(seat.color) }
export function setColor(c) {
  setMyColor(c)
  store.set('biorhythm:color', myColor)
  renderSwatches()
  renderLookPreview()
  if (me) { me.color = myColor; publish() }
}

// 16 pastels to choose from (the 8 defaults plus 8 more) in two rows, and "More colours…" for the
// phone's own colour picker. While a colour of my own is in use the button is ringed and shows it.
export const SWATCHES = [...COLORS, ...MORE_COLORS]
export function renderSwatches() {
  const own = !SWATCHES.includes(myColor)
  const more = document.createElement('button')
  more.className = 'more-colours' + (own ? ' on' : '')
  if (own) {
    const dot = document.createElement('span')
    dot.className = 'more-dot'
    dot.style.background = myColor
    more.append(dot)
  }
  more.append('More colours…')
  more.onclick = () => {
    const input = $('colour-input')
    input.value = myColor
    try { input.showPicker() } catch { input.click() }
  }
  $('swatches').replaceChildren(...SWATCHES.map(c => {
    const b = document.createElement('button')
    b.className = 'swatch' + (c === myColor ? ' on' : '')
    b.style.background = c
    b.setAttribute('aria-label', `Colour ${c}`)
    b.onclick = () => setColor(c)
    return b
  }), more)
}
$('colour-input').addEventListener('change', e => setColor(e.target.value))

export function renderLookPreview() {
  const el = $('look-preview-lobby')
  el.style.setProperty('--c', myColor)
  el.style.backgroundImage = myArt[0] ? `url(${myArt[0].thumb})` : ''
}

renderSwatches()

export function bindPartners(el) {
  const paint = () => el.querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.n === myCommanders))
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-n]')
    if (!b) return
    setMyCommanders(+b.dataset.n)
    store.set('biorhythm:commanders', myCommanders)
    paintPartners()
    renderArtSlots()
    if (me) { me.commanders = myCommanders; publish(); redraw() }
  })
  return paint
}
export const paintPartners = bindPartners($('partners-look'))
paintPartners()

bindSeg($('start-life'), () => newGameLife, v => { setNewGameLife(v); store.set('biorhythm:startLife', v) })

// Game mode picked when starting a room: normal, or a 1v1 ledger. It's shared with the room.
export const paintMode = () => $('game-mode').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.mode === '1') === newGameLedger))
$('game-mode').addEventListener('click', e => {
  const b = e.target.closest('button[data-mode]')
  if (!b) return
  setNewGameLedger(b.dataset.mode === '1')
  store.set('biorhythm:ledger', newGameLedger)
  paintMode()
})
paintMode()

export function randomCode() {
  let out = ''
  while (out.length < CODE_LEN) for (const b of crypto.getRandomValues(new Uint8Array(16))) {
    if (b < 248 && out.length < CODE_LEN) out += CODE_CHARS[b % CODE_CHARS.length] // 248 = 8 × 31: no bias
  }
  return out
}
// A typed or linked code: any case, with or without the dash. Old 4-letter codes still read, so
// an old link gets a clear "no such game" rather than nothing.
export const cleanCode = s => [...(s || '').toUpperCase()].filter(c => CODE_CHARS.includes(c)).join('').slice(0, CODE_LEN)

// Typing: the dash goes in by itself after the third character. A pasted game link gives its code.
// The last character typed joins straight away, as whichever the Player | Table display toggle
// says. The phone remembers the choice (a table phone stays one).
const JOIN_AS_KEY = 'biorhythm:joinAs'
export let joinAsTable = store.get(JOIN_AS_KEY, 'player') === 'table'
export function wantTable(on, remember = true) {
  joinAsTable = on
  if (remember) store.set(JOIN_AS_KEY, on ? 'table' : 'player')
  for (const [id, sel] of [['join-player', !on], ['join-table', on]]) {
    $(id).classList.toggle('on', sel)
    $(id).setAttribute('aria-checked', String(sel))
  }
  $('join').textContent = on ? 'Join as table display' : 'Join'
}
wantTable(joinAsTable, false)
// Choosing one with the code still to type: the code box, ready for it
for (const [id, on] of [['join-player', false], ['join-table', true]]) $(id).onclick = () => {
  wantTable(on)
  if (cleanCode($('code').value).length !== CODE_LEN) $('code').focus()
}
// How the table display joins (app/table.js: it owns starting one). table.js and this module import
// each other, and table.js may run first: so a hoisted function and a var with no initial value
// (one would wipe what table.js already set), both ready before this runs.
var joinTable // eslint-disable-line no-var
export function onJoinTable(fn) { joinTable = fn }
$('code').addEventListener('input', e => {
  const raw = e.target.value, link = raw.match(/#([^~\s]*)/)
  const before = cleanCode(e.target.dataset.was ?? '')
  const c = cleanCode(link ? link[1] : raw)
  e.target.value = c.length > 3 ? showCode(c.padEnd(CODE_LEN, ' ')).trimEnd() : c
  e.target.dataset.was = e.target.value
  if (c.length === CODE_LEN && before !== c) { $('code').blur(); $('join').click() }
})
$('create').onclick = () => startGame(randomCode(), newGameLife, newGameLedger)
$('join').onclick = () => {
  const code = cleanCode($('code').value)
  if (code.length !== CODE_LEN) { $('code').focus(); return }
  // (pressing Join is choosing to come back, if removed)
  if (joinAsTable) joinTable?.(code)
  else startGame(code, null, false, {rejoin: true})
}
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('join').click() })
// Opened from a game link without a name yet: show only the Join card, with that game's code,
// so a new player can't start a different game by mistake. Enter after the name joins.
// An ad blocker stops Sentry: say so, quietly, on the home page (sentry.js finds out, maybe
// before this module has loaded, so check the flag as well as listening)
const showObsNote = () => { $('obs-note').hidden = !window.obs?.blocked }
showObsNote()
window.addEventListener('obs-blocked', showObsNote)

export function lobbyByLink(code) {
  $('lobby').classList.toggle('by-link', !!code)
  $('join-title').textContent = code ? `Join game ${showCode(code)}` : 'Join'
  if (code) $('code').value = showCode(code)
  if (code) openCard('join')
  // Someone sent a game link is a player (the toggle is hidden then); the phone's choice is kept,
  // and back on the home page without a link it's the phone's choice again
  wantTable(code ? false : store.get(JOIN_AS_KEY, 'player') === 'table', false)
}
// The home page's card has two tabs, Join and Create: one panel shows at a time
export function openCard(which) {
  for (const [name, panel, tab] of [['join', $('join-card'), $('join-toggle')], ['new', $('new-card'), $('new-toggle')]]) {
    panel.classList.toggle('collapsed', name !== which)
    tab.setAttribute('aria-selected', String(name === which))
  }
}
$('join-toggle').onclick = () => openCard('join')
$('new-toggle').onclick = () => openCard('new')
$('name').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return
  if ($('lobby').classList.contains('by-link')) $('join').click(); else e.target.blur()
})
$('show-new').onclick = () => { lobbyByLink(null); openCard('new'); $('new-card').scrollIntoView({behavior: 'smooth', block: 'center'}) }
