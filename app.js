import {joinRoom} from './vendor/trystero.js'
import qrcode from './vendor/qrcode.js'

// Demo mode: ?demo (player view) or ?demo=table (table display). Loaded only when asked for,
// so normal games never touch it.
const DEMO = new URLSearchParams(location.search).get('demo')
const demo = DEMO === null ? null : await import('./demo.js')
// Automated tests only (?testroom): a local stand-in for the network, see testroom.js
const testroom = new URLSearchParams(location.search).has('testroom') ? await import('./testroom.js') : null
const connect = code => demo
  ? demo.demoJoinRoom({asTable: tableMode, youName: tableMode ? 'You' : myName, youColor: '#f9e29c', busy: new URLSearchParams(location.search).has('busy')})
  : testroom ? testroom.testJoinRoom({appId: APP_ID}, 'room-' + code)
  : joinRoom({appId: APP_ID}, 'room-' + code)

const APP_ID = 'biorhythm.wmak.io'
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ' // no I/O to avoid confusion with 1/0
// Pastels: soft on pure black, still distinct as thin outlines and names
const COLORS = ['#f9e29c', '#f4a6a6', '#a8e6b0', '#a7c7f9', '#cdb4f6', '#f7b2d9', '#99e2d6', '#f6c89f']
// Phones that kept one of the old default colours move to the pastel in the same place
const OLD_COLORS = ['#f5b942', '#ef5b5b', '#4ade80', '#60a5fa', '#c084fc', '#f472b6', '#2dd4bf', '#fb923c']
const HOLD_MS = 450
const HOLD_REPEAT_MS = 350
const HOLD_STEP = 5
const CMD_LETHAL = 21
const POISON_LETHAL = 10
const ART_FULL_PX = 900 // kept on this phone for my own panel
const ART_THUMB_PX = 220 // sent to other players
const ART_THUMB_MAX_CHARS = 20000 // two thumbs must fit Trystero's 64KB per-user state quota

const $ = id => document.getElementById(id)
// In the demo, ?ns=… gives each frame of the split view its own storage (same origin)
const NS = demo ? new URLSearchParams(location.search).get('ns') : null
const key = k => NS ? `ns-${NS}|${k}` : k
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(key(k))) ?? d } catch { return d } },
  set: (k, v) => localStorage.setItem(key(k), JSON.stringify(v)),
  del: k => localStorage.removeItem(key(k))
}
// A demo starts clean each time (only its own frame's keys)
if (demo) for (const k of Object.keys(localStorage)) if (k.includes(':DEMO') && (NS ? k.startsWith(`ns-${NS}|`) : !k.startsWith('ns-'))) localStorage.removeItem(k)

// Commander names: short form ("Thrasios, Triton Hero" -> "Thrasios"), shared in each player's
// record as cmdNames so others can label partners by name instead of A / B
const shortCmd = n => (n || '').split(/,| \/\/ /)[0].trim()
// Commander art behind a commander damage tile (unnamed / no art stays black)
const artBg = (el, url) => {
  if (!url) return
  el.style.backgroundImage = `linear-gradient(rgba(0,0,0,.35), rgba(0,0,0,.35)), url(${url})`
  el.classList.add('has-art')
}
const cmdArt = (id, i) => id === selfUserId ? myArt[i]?.thumb : (art?.get(id) || [])[i]
const cmdLabel = (names, i, count) => shortCmd(names?.[i]) || (count === 2 ? (i ? 'B' : 'A') : '')

// ---------- Lobby ----------
let myName = store.get('biorhythm:name', '')
let myColor = store.get('biorhythm:color', COLORS[Math.floor(Math.random() * COLORS.length)])
if (OLD_COLORS.includes(myColor)) myColor = COLORS[OLD_COLORS.indexOf(myColor)]
store.set('biorhythm:color', myColor) // keep the first random pick, so a refresh doesn't change it
let newGameLife = store.get('biorhythm:startLife', 20)
let myCommanders = store.get('biorhythm:commanders', 1) // 2 = partners
let myArt = store.get('biorhythm:art', [null, null]) // [{full, thumb} | null, ...] per commander

$('name').value = myName
$('name').addEventListener('input', e => {
  myName = e.target.value.trim()
  store.set('biorhythm:name', myName)
})

const setColor = c => {
  myColor = c
  store.set('biorhythm:color', c)
  renderSwatches()
  renderLookPreview()
  if (me) { me.color = c; publish() }
}

// 16 pastels to choose from (the 8 defaults plus 8 more), and "More colours…" for the phone's
// own colour picker. A custom pick shows as an extra swatch at the end.
const SWATCHES = [...COLORS, '#f9b4a0', '#d4ec9a', '#bfe6f5', '#b5bdf7', '#e3b3ef', '#e8d3b0', '#b7f0d8', '#d6d6e0']
const renderSwatches = () => {
  const list = SWATCHES.includes(myColor) ? SWATCHES : [...SWATCHES, myColor]
  const more = document.createElement('button')
  more.className = 'more-colours'
  more.textContent = 'More colours…'
  more.onclick = () => {
    const input = $('colour-input')
    input.value = myColor
    try { input.showPicker() } catch { input.click() }
  }
  $('swatches').replaceChildren(...list.map(c => {
    const b = document.createElement('button')
    b.className = 'swatch' + (c === myColor ? ' on' : '')
    b.style.background = c
    b.setAttribute('aria-label', `Colour ${c}`)
    b.onclick = () => setColor(c)
    return b
  }), more)
}
$('colour-input').addEventListener('change', e => setColor(e.target.value))

const renderLookPreview = () => {
  const el = $('look-preview-lobby')
  el.style.setProperty('--c', myColor)
  el.style.backgroundImage = myArt[0] ? `url(${myArt[0].thumb})` : ''
}

renderSwatches()

const bindSeg = (el, get, set) => {
  const paint = () => el.querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.life === get()))
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-life]')
    if (b) { set(+b.dataset.life); paint() }
  })
  paint()
  return paint
}
const bindPartners = el => {
  const paint = () => el.querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.n === myCommanders))
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-n]')
    if (!b) return
    myCommanders = +b.dataset.n
    store.set('biorhythm:commanders', myCommanders)
    paintPartners()
    renderArtSlots()
    if (me) { me.commanders = myCommanders; publish(); renderOthers() }
  })
  return paint
}
const partnerPainters = [bindPartners($('partners-lobby')), bindPartners($('partners-menu'))]
const paintPartners = () => partnerPainters.forEach(p => p())
paintPartners()

bindSeg($('start-life'), () => newGameLife, v => { newGameLife = v; store.set('biorhythm:startLife', v) })

// Game mode picked when starting a room: normal, or a 1v1 ledger. It's shared with the room.
let newGameLedger = store.get('biorhythm:ledger', false)
const paintMode = () => $('game-mode').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.mode === '1') === newGameLedger))
$('game-mode').addEventListener('click', e => {
  const b = e.target.closest('button[data-mode]')
  if (!b) return
  newGameLedger = b.dataset.mode === '1'
  store.set('biorhythm:ledger', newGameLedger)
  paintMode()
})
paintMode()

const randomCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  return [...bytes].map(b => CODE_CHARS[b % CODE_CHARS.length]).join('')
}
const cleanCode = s => (s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4)

$('code').addEventListener('input', e => { e.target.value = cleanCode(e.target.value) })
$('create').onclick = () => startGame(randomCode(), newGameLife, newGameLedger)
$('join').onclick = () => {
  const code = cleanCode($('code').value)
  if (code.length !== 4) { $('code').focus(); return }
  startGame(code, null)
}
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('join').click() })

// ---------- Game ----------
let room = null
let players = null // per-user state: {name, color, life, epoch}
let game = null // shared state: {start, epoch}
let art = null // per-user state: [thumbA | null, thumbB | null]
let hist = null // per-user state: my life history
let adjust = null // action: ask another phone to change its own life
let bye = null // action: tell others I left on purpose (vs. phone asleep)
let role = null // per-user state: 'table' for a table display phone
let tseats = null // per-user state: the table's own seats (people without a phone)
let roomCode = null
let me = null
let wakeLock = null

const roomUrl = code => `${location.origin}${location.pathname}#${code}`
const myKey = () => `biorhythm:room:${roomCode}`

function startGame(code, startLife, ledger = false) {
  if (!myName) { myName = 'Player'; store.set('biorhythm:name', myName) }
  roomCode = code
  history.replaceState(null, '', '#' + code)

  // Restore my own total if I'm rejoining the same room (e.g. after a refresh)
  const saved = store.get(myKey(), null)
  me = {
    name: myName,
    color: myColor,
    commanders: myCommanders,
    life: saved?.life ?? startLife ?? 20,
    epoch: saved?.epoch ?? 0,
    start: saved?.start ?? startLife ?? 20, // starting life of the game epoch I'm in
    cmd: saved?.cmd ?? {}, // damage I've taken: {[sourceUserId]: [fromCommander1, fromCommander2]}
    brk: saved?.brk ?? null, // when I went on a break (null = playing)
    brkCalled: saved?.brkCalled ?? null, // name of whoever called me back this break
    calls: saved?.calls ?? {}, // {[userId]: their break I called them back from}
    ledger: saved?.ledger ?? (startLife ? !!ledger : false), // room is in 1v1 ledger mode
    ledgerAt: saved?.ledgerAt ?? 0, // when the mode was last chosen; the newest choice wins
    restoreOf: saved?.restoreOf ?? null, // set when this game is a restore of the one before a reset
    cmdNames: myArt.map(a => a?.name ?? null),
    poison: saved?.poison ?? 0,
    tax: saved?.tax ?? [0, 0], // commander tax per commander (partners tracked separately)
    revertAt: saved?.revertAt ?? 0, // the last revert this phone applied
  }
  myHist = saved?.hist ?? []
  myPrev = saved?.prev ?? null
  snaps = saved?.snaps ?? []
  loadOutbox()
  known = store.get(knownKey(), {})

  room = connect(code)
  room.getSelf().then(s => { selfUserId = s.userId; checkCallback() })
  game = room.makeState('game', {start: 20, epoch: 0})
  players = room.makeUserState('player', null)
  art = room.makeUserState('art', null, {maxBytes: 42000})
  hist = room.makeUserState('hist', [], {maxBytes: 14000})
  hist.onChange(() => { if ($('hist-sheet').open) renderHistory(); renderDuel() })
  role = room.makeUserState('role', null)
  role.onChange(() => updateStatus())
  tseats = room.makeUserState('tseats', null)
  // Opponents can change my life by tapping my card; my phone applies it so my total stays mine
  bye = room.makeAction('bye')
  bye.onMessage((_, ctx) => { delete known[ctx.userId]; saveKnown(); pending.delete(ctx.userId); renderOthers(); renderMe() })
  adjust = room.makeAction('adjust', {kind: 'request'})
  adjust.onRequest((msg, ctx) => {
    if (!me || !msg || msg.to !== selfUserId || !Number.isInteger(msg.d) || !msg.d) return false
    if (Math.abs(msg.d) > 200) return false
    if (msg.kind && !['cmd', 'poison', 'tax'].includes(msg.kind)) return false
    if (msg.epoch && msg.epoch < me.epoch) return false // made for a game that has since been reset
    if (msg.epoch && msg.epoch > me.epoch) return 'later' // I haven't caught up with that reset yet
    if (msg.rid && alreadyApplied(msg.rid)) return true
    const by = role?.get(ctx.userId) === 'table' ? 'Table' : playerRec(ctx.userId)?.name ?? 'Someone'
    applyOp(msg, by)
    return true
  })
  art.onChange((_, ctx) => { if (!ctx.self) renderOthers() })
  publishArt()

  // A fresh game (or a reset) bumps the epoch; everyone resets their own life to match.
  // The epoch travels both in the shared game state and in every player's record, so a
  // joiner still picks it up if the shared state was lost (e.g. the host refreshed alone).
  game.onChange(g => { if (g) { adoptEpoch(g.epoch, g.start, g.restore, g.by); adoptMode(g.ledger, g.ledgerAt); showFirst(g.first); showRoll(g.roll); applyRevert(g.revert) } })

  if (startLife && !saved) {
    me.epoch = Date.now()
    me.start = startLife
    me.ledgerAt = me.epoch
    myHist = [{t: me.epoch, d: 0, af: startLife, by: '', k: 'r'}]
  }
  reassertGame()

  if (demo) {
    room._onAdjust = (d, by, op) => { if (Number.isInteger(d)) applyOp({...(op || {}), d}, by || 'Table') }
    let applied = 0
    room._onYouEvents = events => {
      for (const e of events) {
        if (e.t <= Math.max(applied, me.epoch)) continue
        applied = e.t
        if (e.kind === 'poison') { me.poison = Math.min(10, me.poison + 1); publish() }
        else if (e.kind === 'cmd') {
          const arr = [...(me.cmd[e.from] || [0, 0])]
          arr[e.i] += e.n
          me.cmd = {...me.cmd, [e.from]: arr}
          changeLife(-e.n, {k: 'c', from: playerRec(e.from)?.name ?? '?'})
        } else changeLife(e.n, {by: me.name})
      }
    }
  }

  players.onChange(onPlayerChange)
  room.onUserJoin(({userId}) => { reassertGame(); flushPending(userId); updateStatus() })
  room.onUserLeave(updateStatus)
  room.onError?.(err => console.warn('room error', err))

  publish()

  $('lobby').hidden = true
  $('game').hidden = false
  $('room-label').textContent = code
  renderMe()
  renderOthers()
  updateStatus()
  keepAwake()
}

// The room's mode (normal / 1v1 ledger) can be switched mid-game from the menu. It travels in
// the shared game state and in every player's record; the most recent choice wins.
function adoptMode(ledger, at) {
  if (typeof ledger !== 'boolean' || !(at > (me.ledgerAt ?? 0))) return
  me.ledger = ledger
  me.ledgerAt = at
  publish()
  renderOthers()
}

function setMode(ledger) {
  if (!me || !!me.ledger === ledger) return
  me.ledger = ledger
  me.ledgerAt = Date.now()
  game?.set({...(game.get() || {}), start: me.start, epoch: me.epoch, ledger, ledgerAt: me.ledgerAt})
  publish()
  renderOthers()
}

// A new game: either a reset (everyone back to start) or a restore of the game from before
// the last reset (restore = {t, fromEpoch, by}), where each phone takes its own state at t.
let myPrev = null // {epoch, hist, snaps} of the game before the last reset
function adoptEpoch(epoch, start, restore, by) {
  if (typeof restore?.start === 'number') start = restore.start
  if (!epoch || epoch <= me.epoch || typeof start !== 'number') return
  const source = !restore ? null
    : restore.fromEpoch === me.epoch ? snaps
    : myPrev?.epoch === restore.fromEpoch ? myPrev.snaps : null
  const snap = source ? [...source].reverse().find(x => x.t <= restore.t) : null
  if (!restore || source) myPrev = {epoch: me.epoch, start: me.start, hist: myHist.slice(-40), snaps: snaps.slice(-200)}
  const st = snap?.s ?? {life: start, cmd: {}, poison: 0, tax: [0, 0]}
  me.life = st.life
  me.start = start
  me.epoch = epoch
  me.cmd = JSON.parse(JSON.stringify(st.cmd || {}))
  me.poison = st.poison || 0
  me.tax = [...(st.tax || [0, 0])]
  me.restoreOf = restore || null
  deltaSum = 0
  myHist = [restore
    ? {t: Date.now(), d: 0, af: me.life, by: restore.by || '', k: 'rs', to: restore.t}
    : {t: Date.now(), d: 0, af: start, by: by || '', k: 'r'}]
  snaps = []
  me.revertAt = game?.get()?.revert?.at ?? 0 // a revert from before I caught up isn't mine to apply
  // #3: changes queued for other players belong to the old game
  clearQueues()
  publish()
}

// Make sure the shared game state is at least as new as the game I'm in
function reassertGame() {
  if (game && me.epoch && (game.get()?.epoch ?? 0) < me.epoch) {
    game.set({...(game.get() || {}), start: me.start, epoch: me.epoch, ledger: !!me.ledger, ledgerAt: me.ledgerAt})
  }
}

function publish() {
  snapshot()
  publishHist()
  store.set(myKey(), {life: me.life, epoch: me.epoch, start: me.start, cmd: me.cmd, hist: myHist, brk: me.brk, brkCalled: me.brkCalled, calls: me.calls, ledger: me.ledger, ledgerAt: me.ledgerAt, poison: me.poison, tax: me.tax, snaps, revertAt: me.revertAt, prev: myPrev, restoreOf: me.restoreOf ?? null})
  players?.set({...me})
  renderMe()
}

async function leaveGame() {
  $('menu-sheet').close()
  try { await bye?.send({}) } catch {}
  await room?.leave()
  room = players = game = art = hist = adjust = bye = role = null
  store.del(myKey())
  store.del(knownKey())
  known = {}
  pending.clear()
  outbox.clear()
  store.del(outboxKey())
  me = null // #12: nothing should write to the old room after leaving
  roomCode = null
  history.replaceState(null, '', location.pathname)
  wakeLock?.release?.()
  wakeLock = null
  $('game').hidden = true
  $('lobby').hidden = false
}

// ---------- My panel ----------
let deltaSum = 0
let deltaTimer = null

// History: each phone records changes to its own life, grouping rapid taps by the same person
const HIST_MAX = 60
// Snapshots of my full state (life, commander damage, poison, tax) after every change, kept on
// this phone only, so the Log can revert the game to any moment.
let snaps = []
const SNAP_MAX = 300
function snapshot() {
  if (!me) return
  const st = JSON.parse(JSON.stringify({life: me.life, cmd: me.cmd, poison: me.poison, tax: me.tax}))
  if (snaps.length && JSON.stringify(snaps.at(-1).s) === JSON.stringify(st)) return
  snaps.push({t: Date.now(), s: st})
  if (snaps.length > SNAP_MAX) snaps = snaps.slice(-SNAP_MAX)
}
const HIST_GROUP_MS = 2500
let myHist = []

function addHistory(entry) {
  const last = myHist[myHist.length - 1]
  if (last && entry.k !== 'r' && last.k === entry.k && last.by === entry.by && last.from === entry.from &&
      entry.t - last.t < HIST_GROUP_MS) {
    last.d += entry.d
    last.af = entry.af
    last.t = entry.t
    if (last.d === 0) myHist.pop()
  } else {
    myHist.push(entry)
  }
  myHist = myHist.slice(-HIST_MAX)
  if ($('hist-sheet').open) renderHistory()
}

// The Log also shows the previous game (before the last reset), so a reset can be undone
function publishHist() {
  const prev = (myPrev?.hist ?? []).slice(-25).map(e => ({...e, p: 1}))
  hist?.set([...prev, ...myHist.map(e => ({...e}))])
}

// by: name of whoever made the change (me unless an opponent tapped my card)
// from: for commander damage, whose commander dealt it
function changeLife(n, {by = me.name, k = 'l', from} = {}) {
  me.life += n
  addHistory({t: Date.now(), d: n, af: me.life, by, k, ...(from ? {from} : {})})
  deltaSum += n
  clearTimeout(deltaTimer)
  deltaTimer = setTimeout(() => { deltaSum = 0; renderMe() }, 1600)
  navigator.vibrate?.(8)
  publish()
}

function renderMe() {
  if (!me) return
  $('me-life').textContent = me.life
  $('me-name').textContent = me.name
  $('me').style.setProperty('--me', me.color)
  renderArtStrip($('me-art'), myArt.slice(0, me.commanders === 2 ? 2 : 1).map(a => a?.full))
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
const fmtD = d => (d > 0 ? '+' : '−') + Math.abs(d)
function renderDuel() {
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
  const queued = oid ? (pending.get(oid) ?? 0) + (inFlight.get(oid) ?? 0) : 0
  $('duel-me').style.setProperty('--c', me.color)
  $('duel-me-name').textContent = me.name
  $('duel-me-life').textContent = me.life
  $('duel-me').classList.toggle('dead', me.life <= 0 || me.poison >= POISON_LETHAL)
  $('duel-opp').style.setProperty('--c', o?.color ?? 'var(--muted)')
  $('duel-opp-name').textContent = o ? o.name + (onlineUsers().has(oid) ? '' : ' · asleep') : 'Waiting for opponent…'
  $('duel-opp-life').textContent = o ? o.life + queued : '–'
  $('duel-opp').classList.toggle('dead', !!o && (o.life + queued <= 0 || o.poison >= POISON_LETHAL))
  if (o?.poison) $('duel-opp-name').textContent += ` · ☠ ${o.poison}`
  $('duel-opp').classList.toggle('empty', !o)

  const mine = myHist.map(e => ({...e, side: 'me'}))
  const theirs = (oid ? hist?.get(oid) || [] : []).filter(e => !e.p).map(e => ({...e, side: 'opp'}))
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
const duelOpp = sign => () => {
  const oid = Object.keys(allPlayers())[0]
  return oid ? n => { sendAdjust(oid, sign * n); navigator.vibrate?.(8) } : null
}
bindHold($('duel-opp-minus'), duelOpp(-1))
bindHold($('duel-opp-plus'), duelOpp(1))

// ---------- Poison and commander tax ----------
// Poison stays out of sight until someone in the game has some; a quiet ☠ adds the first one
function updatePoisonFlag() {
  const recs = [me, ...Object.values(allPlayers()), ...(tableMode ? Object.values(locals) : [])]
  const on = recs.some(p => p?.poison > 0)
  document.body.classList.toggle('poison-on', on)
  return on
}
// The card under my life can be folded down to a one-line summary (remembered on this phone)
let extraCollapsed = store.get('biorhythm:extraCollapsed', false)
function paintExtra() {
  $('me-extra').classList.toggle('collapsed', extraCollapsed)
  $('extra-toggle').setAttribute('aria-expanded', String(!extraCollapsed))
  if (!me) return
  const worst = me.ledger ? 0 : Math.max(0, ...Object.values(me.cmd).flat())
  const bits = []
  if (!me.ledger) bits.push(`⚔ ${worst}`)
  if (updatePoisonFlag()) bits.push(`☠ ${me.poison}`)
  if (!me.ledger) bits.push(`Tax ${me.tax.slice(0, me.commanders === 2 ? 2 : 1).join('/')}`)
  $('extra-summary').textContent = extraCollapsed ? bits.join('  ·  ') : 'Commander damage, poison & tax'
  // Close to lethal while folded away: make the summary stand out
  $('me-extra').classList.toggle('danger', worst >= CMD_LETHAL - 6 || me.poison >= POISON_LETHAL - 3)
}
$('extra-toggle').onclick = () => {
  extraCollapsed = !extraCollapsed
  store.set('biorhythm:extraCollapsed', extraCollapsed)
  paintExtra()
}
function renderCounters() {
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
const setPoison = n => {
  if (!me) return
  me.poison = Math.max(0, Math.min(99, me.poison + n))
  publish()
  navigator.vibrate?.(8)
}
const castCommander = (i, n) => {
  if (!me) return
  const tax = [...me.tax]
  tax[i] = Math.max(0, (tax[i] ?? 0) + n)
  me.tax = tax
  publish()
  navigator.vibrate?.(8)
}
// Poison and tax tiles work like the life panel: tap the left half to lower, the right to raise
// (tax moves by 2). Holding repeats.
const tileTap = (box, angle, apply) => bindHold(box, e => {
  const tile = e.target.closest('.ctr')
  if (!tile || e.target.closest('.poison-start')) return null
  const r = tile.getBoundingClientRect()
  const a = angle() * Math.PI / 180
  const vx = e.clientX - (r.left + r.width / 2), vy = e.clientY - (r.top + r.height / 2)
  const sign = vx * Math.cos(a) + vy * Math.sin(a) < 0 ? -1 : 1
  const tax = tile.id.match(/tax(\d)$/)
  return () => apply(tax ? {kind: 'tax', i: +tax[1], d: 2 * sign} : {kind: 'poison', d: sign})
})
tileTap($('me-counters'), () => 0, op => op.kind === 'tax' ? castCommander(op.i, op.d) : setPoison(op.d))
$('poison-minus').onclick = () => setPoison(-1)
$('poison-start').onclick = () => setPoison(1)
$('poison-plus').onclick = () => setPoison(1)
for (const i of [0, 1]) {
  $(`tax${i}-cast`).onclick = () => castCommander(i, 2)
  $(`tax${i}-undo`).onclick = () => castCommander(i, -2)
}

// ---------- Random first player ----------
// One phone (or the table) picks; the pick goes into the shared game state so every phone
// and the table show the same result at the same moment.
let firstSeen = store.get('biorhythm:firstSeen', 0) // kept so a refresh doesn't replay the pick
// ---------- Dice and random picks ----------
// The die button opens a sheet: roll a coin or die, pick a random opponent, or a random player.
// Every result goes into the shared game state, so all phones and the table show the same one
// at the same moment, and the roller's Log records it.
const rand = n => crypto.getRandomValues(new Uint32Array(1))[0] % n
const myRollName = () => tableMode ? 'Table' : me?.name ?? 'Someone'
function anyLifeChanged() {
  return Object.values(hist?.getAll() ?? {}).some(list => (list || []).some(e => !e.p && ['l', 'c', 'v'].includes(e.k)))
}
function openRng() {
  $('menu-sheet').close()
  $('rng-who').hidden = true
  $('rng-sheet').showModal()
}
function shareRoll(roll) {
  if (!game) return
  game.set({...(game.get() || {}), roll})
  logEvent(roll)
  $('rng-sheet').close()
  showRoll(roll)
}
function rollDie(sides) {
  const result = sides === 2 ? (rand(2) ? 'Heads' : 'Tails') : 1 + rand(sides)
  shareRoll({kind: 'die', sides, result, by: myRollName(), at: Date.now()})
}
// Everyone at the table, including me and the table's own seats
function everyone() {
  const list = Object.entries(allPlayers()).map(([id, p]) => ({id, name: p.name, color: p.color}))
  if (tableMode) for (const [id, l] of Object.entries(locals)) list.push({id, name: l.name, color: l.color})
  if (me && !tableMode) list.unshift({id: selfUserId, name: me.name, color: me.color})
  // On a phone, the table's own seats (players without a phone) count too
  if (!tableMode) for (const seatsOf of Object.values(tseats?.getAll() ?? {})) for (const t of seatsOf || []) list.push(t)
  return list
}
// mode 'any': anyone. mode 'opp': anyone except the asker (who's asking is chosen first)
function pickPlayer(mode, asker) {
  const list = everyone().filter(p => mode !== 'opp' || p.id !== asker?.id)
  if (!list.length) return
  const pick = list[rand(list.length)]
  const label = mode === 'any' && !anyLifeChanged() ? 'goes first' : 'picked'
  shareRoll({kind: 'pick', mode, ...pick, label, asker: asker?.name, ids: list.map(p => p.id), names: list.map(p => p.name), by: myRollName(), at: Date.now()})
}
// "Random opponent": first say who's asking (my own name is already chosen on my phone)
let rngAsker = null
function openWho() {
  const list = everyone()
  rngAsker = !tableMode && me ? list.find(p => p.id === selfUserId) : null
  const paint = () => {
    $('rng-who-list').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.id === rngAsker?.id))
    $('rng-who-go').disabled = !rngAsker
  }
  $('rng-who-list').replaceChildren(...list.map(p => {
    const b = document.createElement('button')
    b.dataset.id = p.id
    b.style.setProperty('--c', p.color)
    b.textContent = p.name
    b.onclick = () => { rngAsker = p; paint() }
    return b
  }))
  paint()
  $('rng-who').hidden = false
}
$('rng-who-go').onclick = () => { if (rngAsker) pickPlayer('opp', rngAsker) }
// The roller's Log gets a line for it
function logEvent(roll) {
  const txt = roll.kind === 'die'
    ? `${roll.by} ${roll.sides === 2 ? 'flipped a coin' : 'rolled d' + roll.sides}: ${roll.result}`
    : roll.mode === 'opp' ? `Random opponent for ${roll.asker}: ${roll.name}` : `${roll.by} picked a random player: ${roll.name}`
  const e = {t: roll.at, d: 0, af: me?.life ?? 0, by: roll.by, k: 'x', txt}
  if (tableMode) { tableEvents = [...tableEvents, e].slice(-60); hist?.set(tableEvents.map(x => ({...x}))) }
  else if (me) { myHist.push(e); myHist = myHist.slice(-HIST_MAX); publish() }
}
let tableEvents = []
let rollSeen = store.get('biorhythm:rollSeen', 0)
function showRoll(roll) {
  if (!roll?.at || roll.at <= rollSeen) return
  rollSeen = roll.at
  store.set('biorhythm:rollSeen', rollSeen)
  if (Date.now() - roll.at > 20000) return
  if (roll.kind === 'pick') {
    firstSeen = 0 // reuse the run-across-the-cards animation
    return showFirst({...roll, at: roll.at})
  }
  const box = $('roll-show'), v = $('roll-v')
  $('roll-what').textContent = roll.sides === 2 ? 'Coin' : `d${roll.sides}`
  $('roll-by').textContent = roll.by
  box.hidden = false
  box.classList.remove('done')
  let k = 0
  clearInterval(showRoll.spin); clearTimeout(showRoll.timer)
  showRoll.spin = setInterval(() => {
    v.textContent = roll.sides === 2 ? (k++ % 2 ? 'Heads' : 'Tails') : 1 + rand(roll.sides)
  }, 70)
  setTimeout(() => {
    clearInterval(showRoll.spin)
    v.textContent = roll.result
    box.classList.add('done')
    navigator.vibrate?.(30)
  }, 650)
  showRoll.timer = setTimeout(() => { box.hidden = true }, 3200)
}
$('roll-show').onclick = () => { $('roll-show').hidden = true }
for (const b of document.querySelectorAll('#rng-dice button[data-sides]')) b.onclick = () => rollDie(+b.dataset.sides)
// On a phone the asker is me, so it picks straight away; only the table asks "Who's asking?"
$('rng-opp').onclick = () => tableMode ? openWho() : pickPlayer('opp', {id: selfUserId, name: me?.name})
$('rng-any').onclick = () => pickPlayer('any')
$('rng-open').onclick = () => openRng()
$('rng-close').onclick = () => $('rng-sheet').close()

// The pick is shown on the players themselves: an outline runs across their cards (or seats
// on the table), slowing down, and stops on whoever goes first, which glows for a few seconds.
let firstMark = null // {hi: id currently highlighted, win: id that won, until}
function firstEl(id) {
  if (!id) return null
  if (tableMode) { const k = seats.indexOf(id); return k >= 0 ? document.querySelector(`#seats .seat[data-i="${k}"]`) : null }
  if (id === selfUserId) return $('game').classList.contains('duel-on') ? $('duel-me') : $('me')
  return $('game').classList.contains('duel-on') ? $('duel-opp') : document.querySelector(`#others .other[data-id="${CSS.escape(id)}"]`)
}
function applyFirstMarks() {
  document.querySelectorAll('.first-hi, .first-win').forEach(el => el.classList.remove('first-hi', 'first-win'))
  document.querySelectorAll('.first-badge').forEach(el => el.remove())
  if (!firstMark) return
  if (firstMark.until && Date.now() > firstMark.until) { firstMark = null; return }
  const hi = firstEl(firstMark.hi)
  if (hi && !firstMark.win) hi.classList.add('first-hi')
  const win = firstEl(firstMark.win)
  if (win) {
    win.classList.add('first-win')
    const b = document.createElement('span')
    b.className = 'first-badge'
    b.textContent = firstMark.label || 'goes first'
    ;(tableMode ? win.querySelector('.seat-inner') : win).append(b)
  }
}
function showFirst(first) {
  if (!first?.at || first.at <= firstSeen) return
  firstSeen = first.at
  store.set('biorhythm:firstSeen', firstSeen)
  if (Date.now() - first.at > 20000) return // an old pick, e.g. seen when joining later
  // The winner has no card on this screen (e.g. a seat kept on the table): call it out instead
  if (!firstEl(first.id)) {
    const box = $('roll-show')
    $('roll-what').textContent = first.mode === 'opp' ? `Random opponent for ${first.asker}` : 'Random player'
    $('roll-v').textContent = first.name
    $('roll-v').style.color = first.color || ''
    $('roll-by').textContent = first.label === 'goes first' ? 'goes first' : `picked by ${first.by}`
    box.hidden = false; box.classList.add('done')
    clearTimeout(showRoll.timer)
    showRoll.timer = setTimeout(() => { box.hidden = true; $('roll-v').style.color = '' }, 3200)
    return
  }
  const ids = (first.ids?.length ? first.ids : [first.id]).filter(id => firstEl(id))
  if (!ids.length) return
  // About 1.8s: quick steps that slow down, ending on the winner
  const delays = [70, 70, 75, 80, 90, 100, 115, 130, 150, 175, 205, 240, 280]
  const winAt = ids.indexOf(first.id)
  const total = delays.length
  const start = ((winAt - total) % ids.length + ids.length) % ids.length
  clearTimeout(showFirst.timer)
  let step = 0
  const next = () => {
    // A window in the background runs its timers slowly; never let the reveal run late
    if (step < total && Date.now() - first.at > 1900) step = total
    if (step < total) {
      firstMark = {hi: ids[(start + step) % ids.length]}
      applyFirstMarks()
      showFirst.timer = setTimeout(next, delays[step++])
    } else {
      firstMark = {win: first.id, label: first.label || 'goes first', until: Date.now() + 3200}
      applyFirstMarks()
      navigator.vibrate?.([40, 60, 40])
      showFirst.timer = setTimeout(() => { firstMark = null; applyFirstMarks() }, 3300)
    }
  }
  next()
}
$('menu-first').onclick = () => openRng()

// ---------- Breaks ----------
// A player on a break can be called back once per break. The call lives in the caller's own
// player state ({calls: {[me]: myBreak}}), so it still reaches a phone that was asleep:
// my phone notices it whenever it next hears from the caller.
function renderBreak() {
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

function setBreak(on) {
  me.brk = on ? Date.now() : null
  me.brkCalled = null
  if (on && 'Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {})
  }
  publish()
  renderOthers()
}
$('menu-break').onclick = () => { $('menu-sheet').close(); setBreak(!me?.brk) }
$('me-back').onclick = () => setBreak(false)

// Delegated so a re-render between finger down and up can't swallow the tap (#7)
let callbackDown = null
$('others').addEventListener('pointerdown', e => { callbackDown = e.target.closest('.callback')?.dataset.callback ?? null })
window.addEventListener('pointerup', e => {
  const id = callbackDown
  callbackDown = null
  if (id && e.target.closest?.('#others')) callBack(id)
})

function callBack(id) {
  const p = playerRec(id)
  if (!p?.brk || p.brkCalled || me.calls[id] === p.brk) return
  // Keep only calls for breaks that are still going
  const calls = Object.fromEntries(Object.entries(me.calls).filter(([uid, b]) => playerRec(uid)?.brk === b))
  me.calls = {...calls, [id]: p.brk}
  publish()
  renderOthers()
  navigator.vibrate?.(15)
}

function checkCallback() {
  if (!me?.brk || me.brkCalled || !selfUserId) return
  const recs = {...known, ...Object.fromEntries(Object.entries(players?.getAll() ?? {}).filter(([, p]) => p))}
  for (const [id, p] of Object.entries(recs)) {
    if (id !== selfUserId && p?.calls?.[selfUserId] === me.brk) { breakCalled(p.name); return }
  }
}

function breakCalled(name) {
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
let audioCtx = null
window.addEventListener('pointerdown', () => {
  if (audioCtx) return
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume?.() } catch {}
}, {capture: true})
function beep() {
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
function bindHold(el, pick) {
  let holdTimer = null
  let repeatTimer = null
  let held = false
  let apply = null
  let pid = null // the finger that started this hold; other fingers don't end it
  const stop = () => { clearTimeout(holdTimer); clearInterval(repeatTimer); holdTimer = repeatTimer = null }
  el.addEventListener('pointerdown', e => {
    if (apply) return // already holding with another finger
    apply = pick(e)
    if (!apply) return
    pid = e.pointerId
    e.preventDefault()
    held = false
    stop()
    holdTimer = setTimeout(() => {
      held = true
      apply(HOLD_STEP)
      repeatTimer = setInterval(() => apply(HOLD_STEP), HOLD_REPEAT_MS)
    }, HOLD_MS)
  })
  window.addEventListener('pointerup', e => {
    if (!apply || (pid != null && e.pointerId != null && e.pointerId !== pid)) return
    const wasHeld = held
    stop()
    if (!wasHeld) apply(1)
    apply = null
  })
  window.addEventListener('pointercancel', e => { if (pid != null && e.pointerId !== pid) return; stop(); apply = null })
  el.addEventListener('contextmenu', e => e.preventDefault())
}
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

// ---------- Other players ----------
const recentDelta = new Map() // userId -> {sum, timer}
let selfUserId = null

// Players whose phone sleeps drop off the network, so remember everyone we've seen in this
// room (also across refreshes) and keep showing them, dimmed, until they come back.
let known = {}
const knownKey = () => `biorhythm:known:${roomCode}`
const saveKnown = () => store.set(knownKey(), known)
// Everyone else in the game. A sleeping player whose record predates the latest reset is shown
// as reset (#4); a table display phone is never a player (#11).
const currentEpoch = () => Math.max(me?.epoch ?? 0, tableGame?.epoch ?? 0, game?.get()?.epoch ?? 0)
const asOfNow = p => {
  const ep = currentEpoch()
  if (!p || !ep || !(p.epoch < ep)) return p
  const start = game?.get()?.epoch === ep ? game.get().start : tableGame?.epoch === ep ? tableGame.start : me?.start ?? p.start
  return {...p, life: start, start, epoch: ep, cmd: {}, poison: 0, tax: [0, 0], stale: true}
}
const allPlayers = () => {
  const live = players?.getAll() ?? {}
  const out = {...known}
  for (const [id, p] of Object.entries(live)) if (p) out[id] = p
  delete out[selfUserId]
  for (const id of Object.keys(out)) {
    if (role?.get(id) === 'table') { delete out[id]; continue }
    out[id] = asOfNow(out[id])
  }
  return out
}
const playerRec = id => asOfNow(players?.get(id) ?? known[id])
// #11: forget a player who isn't coming back (e.g. they cleared their browser and rejoined)
function forgetPlayer(id) {
  delete known[id]
  saveKnown()
  pending.delete(id); outbox.delete(id); saveOutbox()
  if (tableMode) renderTable(); else { renderOthers(); renderMe() }
}
// Online players, not counting a table display phone
const onlineUsers = () => new Set(Object.values(room?.getPeers() ?? {}).map(p => p.userId)
  .filter(id => role?.get(id) !== 'table'))

// Life changes for other players. A change waits in `pending` (and is batched with more taps)
// until it can be sent; then it moves to `outbox` with a fixed request id. The owner's phone
// applies each id once, so a retry after a lost reply can't double-apply it (#2). Anything
// unconfirmed survives a refresh (#3) and is retried until confirmed or refused (#10).
const pending = new Map() // userId -> sum not yet sent
const outbox = new Map() // userId -> {d, rid, epoch, sending}
const inFlight = {get: id => outbox.get(id)?.d, clear: () => {}} // queued-total helper used by the UI
const outboxKey = () => `biorhythm:outbox:${roomCode}`
function saveOutbox() {
  if (!roomCode) return
  store.set(outboxKey(), {pending: [...pending], outbox: [...outbox].map(([id, o]) => [id, {...o, sending: false}]),
    ops: [...(typeof ops === 'undefined' ? [] : ops)].map(([id, list]) => [id, [...list]])})
}
// Everything queued for other players belongs to the game it was made in
function clearQueues() {
  pending.clear(); outbox.clear(); ops.clear(); saveOutbox()
}
function loadOutbox() {
  const o = store.get(outboxKey(), null)
  pending.clear(); outbox.clear()
  for (const [id, d] of o?.pending ?? []) pending.set(id, d)
  for (const [id, x] of o?.outbox ?? []) outbox.set(id, x)
  ops.clear()
  for (const [id, list] of o?.ops ?? []) ops.set(id, list)
}
const newRid = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('')
function sendAdjust(id, d) {
  if (!Number.isInteger(d) || !d) return
  pending.set(id, (pending.get(id) ?? 0) + d)
  saveOutbox()
  if (tableMode) renderTable(); else renderOthers()
  flushPending(id)
}
async function flushPending(id) {
  if (!adjust || (!me && !tableMode)) return
  let o = outbox.get(id)
  if (o?.sending) return // one request at a time per player; new taps batch up in pending
  if (!o) {
    const d = pending.get(id)
    if (!d) return
    // Never ask for more than the receiver accepts in one go; the rest waits its turn
    const part = Math.max(-200, Math.min(200, d))
    pending.set(id, d - part)
    if (!pending.get(id)) pending.delete(id)
    o = {d: part, rid: newRid(), epoch: me?.epoch || currentEpoch()}
    outbox.set(id, o)
    saveOutbox()
  }
  const peerIds = Object.entries(room?.getPeers() ?? {}).filter(([, p]) => p.userId === id).map(([pid]) => pid)
  if (!peerIds.length) return
  o.sending = true
  let res
  try { res = await adjust.request({to: id, d: o.d, rid: o.rid, epoch: o.epoch}, {target: peerIds[peerIds.length - 1], timeoutMs: 3000}) } catch {}
  o.sending = false
  if (outbox.get(id) !== o) return // cleared by a reset or revert meanwhile
  // true = applied (or already applied); false = refused for good; anything else = try again later
  if (res === true || res === false) outbox.delete(id)
  saveOutbox()
  if (tableMode) renderTable(); else renderOthers()
  if (res === true && (pending.get(id) || outbox.get(id))) flushPending(id)
}
// Counter changes (commander damage, poison, tax) sent to a player's phone, one at a time
const ops = new Map() // userId -> [{kind, d, src, i, rid, epoch}]
function sendOp(id, op) {
  const list = ops.get(id) ?? []
  list.push({...op, rid: newRid(), epoch: me?.epoch || currentEpoch()})
  ops.set(id, list)
  saveOutbox()
  flushOps(id)
}
async function flushOps(id) {
  const list = ops.get(id)
  if (!list?.length || !adjust || list.sending) return
  const peerIds = Object.entries(room?.getPeers() ?? {}).filter(([, p]) => p.userId === id).map(([pid]) => pid)
  if (!peerIds.length) return
  list.sending = true
  let res
  try { res = await adjust.request({to: id, ...list[0]}, {target: peerIds[peerIds.length - 1], timeoutMs: 3000}) } catch {}
  list.sending = false
  if (res === true || res === false) list.shift()
  if (!list.length) ops.delete(id)
  else if (res === true) flushOps(id)
  saveOutbox()
}
setInterval(() => { for (const id of ops.keys()) flushOps(id) }, 3000)

// Retry queued changes every few seconds (covers a peer that dropped mid-request)
setInterval(() => { for (const id of new Set([...pending.keys(), ...outbox.keys()])) flushPending(id) }, 3000)

// Request ids I've already applied, so a resent change is confirmed without applying it twice
const appliedKey = () => `biorhythm:applied:${roomCode}`
function alreadyApplied(rid) {
  const list = store.get(appliedKey(), [])
  if (list.includes(rid)) return true
  list.push(rid)
  store.set(appliedKey(), list.slice(-300))
  return false
}

function onPlayerChange(value, ctx) {
  if (ctx.self) { selfUserId = ctx.userId; return }
  if (me?.brk && !me.brkCalled && value?.calls?.[selfUserId] === me.brk) breakCalled(value.name)
  if (value) { known[ctx.userId] = value; saveKnown() }
  if (value?.epoch > me.epoch) adoptEpoch(value.epoch, value.start, value.restoreOf, value.restoreOf?.by)
  if (value?.epoch === me.epoch && outbox.size) for (const id of outbox.keys()) flushPending(id)
  if (value) adoptMode(value.ledger, value.ledgerAt)
  const prevLife = ctx.prev?.life
  if (value && typeof prevLife === 'number' && value.life !== prevLife && value.epoch === ctx.prev?.epoch) {
    const r = recentDelta.get(ctx.userId) ?? {sum: 0}
    r.sum += value.life - prevLife
    clearTimeout(r.timer)
    r.timer = setTimeout(() => { recentDelta.delete(ctx.userId); renderOthers() }, 1600)
    recentDelta.set(ctx.userId, r)
  }
  renderOthers()
  renderMe()
  updateStatus()
}

function renderOthers() {
  if (!players) return
  renderDuel()
  const all = allPlayers()
  const online = onlineUsers()
  const ids = Object.keys(all).filter(id => id !== selfUserId && all[id])
  const box = $('others')
  // Lay out up to 3 opponents (a 4-player table) in one row; more wrap into rows of 3
  box.style.setProperty('--cols', Math.max(1, Math.min(ids.length, 3)))
  box.classList.toggle('compact', ids.length >= 3)
  if (!ids.length) {
    box.innerHTML = '<div class="empty">Waiting for other players… tap the code above to invite them.</div>'
    return
  }
  box.replaceChildren(...ids.map(id => {
    const p = all[id]
    const el = document.createElement('div')
    el.className = 'other' + (online.has(id) ? '' : ' offline') + (p.life <= 0 || p.poison >= POISON_LETHAL || (!me.ledger && Object.values(p.cmd || {}).flat().some(v => v >= CMD_LETHAL)) ? ' dead' : '')
    el.style.setProperty('--c', p.color)
    el.dataset.id = id
    const n = document.createElement('span'); n.className = 'n'; n.textContent = p.name
    const queued = (pending.get(id) ?? 0) + (inFlight.get(id) ?? 0)
    const l = document.createElement('span'); l.className = 'l'; l.textContent = p.life + queued
    const thumbs = (art?.get(id) || []).slice(0, p.commanders === 2 ? 2 : 1)
    if (thumbs.some(Boolean)) {
      const bg = document.createElement('div')
      bg.className = 'other-art'
      renderArtStrip(bg, thumbs)
      el.append(bg)
    }
    el.append(n, l)
    // Every card has the same three rows: name, life, and one status line that truncates.
    // Break, asleep / queued, sending and poison all share that line so no card grows.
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
    } else if (!online.has(id)) {
      bits.push(queued ? `asleep · ${queued > 0 ? '+' : '−'}${Math.abs(queued)}` : 'asleep')
    } else if (queued) {
      bits.push('sending…')
    }
    bits.forEach((b, k) => { if (k) st.append(' · '); st.append(b) })
    el.append(st)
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
let dealtOpen = store.get('biorhythm:dealtOpen', false)
function renderDealt() {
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
    // While they're asleep, show what's still waiting to reach their phone
    let queued = false
    if (!onlineUsers().has(id)) for (const op of ops.get(id) ?? []) if (op.kind === 'cmd' && op.src === selfUserId) { vals[op.i] = Math.max(0, (vals[op.i] || 0) + op.d); queued = true }
    return {vals, queued}
  }
  // Folded: just "⚔ Dealt" and one number per opponent, in that opponent's colour
  const sum = $('dealt-summary')
  if (dealtOpen) sum.textContent = '⚔ My commander damage'
  else {
    const hit = ids.filter(id => dealt(id).vals.some(v => v > 0))
    sum.replaceChildren('⚔', ...(!hit.length ? [' none yet'] : hit.map(id => {
      const b = document.createElement('b')
      b.className = 'dealt-n'
      b.style.color = all[id].color
      b.textContent = all[id].name.slice(0, 1).toUpperCase() + dealt(id).vals.reduce((a, v) => a + v, 0)
      b.title = all[id].name
      return b
    })))
  }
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
      artBg(chip, myArt[i]?.thumb)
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

function updateStatus() {
  if (!room) return
  const users = onlineUsers().size
  $('status-dot').classList.toggle('live', users > 0)
  // Player count sits in the code chip so the top bar fits small phones
  $('peer-count').textContent = users ? `· ${users + 1}` : ''
  $('status-text').textContent = users ? '' : 'Waiting…'
  renderOthers()
}

// ---------- Commander damage ----------
// Box under my life: one chip per opponent showing damage their commander(s) dealt me
function renderCmdBox() {
  const box = $('me-cmdbox')
  const all = allPlayers()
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
      artBg(chip, cmdArt(id, i))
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

let cmdSource = null

// A change to my own counters asked for by someone else (another phone or the table)
function applyOp(msg, by) {
  if (msg.kind === 'cmd') {
    if (typeof msg.src !== 'string' || ![0, 1].includes(msg.i)) return
    changeCmd(msg.src, msg.i, msg.d, by, msg.srcName)
  } else if (msg.kind === 'poison') {
    me.poison = Math.max(0, Math.min(99, me.poison + msg.d)); publish()
  } else if (msg.kind === 'tax') {
    if (![0, 1].includes(msg.i)) return
    const tax = [...me.tax]; tax[msg.i] = Math.max(0, (tax[msg.i] ?? 0) + msg.d); me.tax = tax; publish()
  } else changeLife(msg.d, {by})
}

function changeCmd(id, i, n, by, srcName) {
  const arr = [...(me.cmd[id] || [0, 0])]
  const next = Math.max(0, (arr[i] || 0) + n)
  const applied = next - (arr[i] || 0)
  if (!applied) return
  arr[i] = next
  me.cmd = {...me.cmd, [id]: arr}
  changeLife(-applied, {k: 'c', from: (playerRec(id)?.name ?? srcName ?? '?') + (playerRec(id)?.commanders === 2 && playerRec(id)?.cmdNames?.[i] ? ` (${shortCmd(playerRec(id).cmdNames[i])})` : ''), ...(by ? {by} : {})}) // commander damage is also life loss; publishes
  renderCmd()
  renderOthers()
}

function renderCmd() {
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

// ---------- Look: colour + commander art ----------
function renderArtStrip(el, urls) {
  const shown = urls.filter(Boolean)
  el.replaceChildren(...shown.map(u => {
    const d = document.createElement('div')
    d.style.backgroundImage = `url(${u})`
    return d
  }))
}

let artSlotPicking = 0

function renderArtSlots() {
  const count = myCommanders === 2 ? 2 : 1
  $('art-slots').replaceChildren(...Array.from({length: count}, (_, i) => {
    const slot = document.createElement('div')
    slot.className = 'art-slot'
    // Preview of the chosen art (art comes only from the Scryfall search now)
    const pick = document.createElement('div')
    pick.className = 'art-pick has'
    pick.hidden = !myArt[i]
    pick.style.backgroundImage = myArt[i] ? `url(${myArt[i].thumb})` : ''
    // Tap the art to step through the card's other printings
    if (myArt[i]?.name) { pick.classList.add('cycle'); pick.onclick = () => nextPrinting(i, pick) }
    // Or search Scryfall for the commander and use its art
    const search = document.createElement('input')
    search.className = 'art-search'
    search.type = 'search'
    search.placeholder = count === 2 ? `Find partner ${i ? 'B' : 'A'}…` : 'Find your commander…'
    search.autocomplete = 'off'
    search.spellcheck = false
    search.value = myArt[i]?.name ?? ''
    const list = document.createElement('div')
    list.className = 'art-results'
    search.oninput = () => suggestCards(search.value, list, name => useCardArt(i, name, search, list))
    slot.append(search, list, pick)
    if (myArt[i]?.artist) {
      const credit = document.createElement('div')
      credit.className = 'art-credit'
      const n = myArt[i].prints?.length
      credit.textContent = n ? `Art ${myArt[i].printIdx + 1} of ${n} · ${myArt[i].artist}` : `Art: ${myArt[i].artist} · tap the art for other printings`
      slot.append(credit)
    }
    if (myArt[i]) {
      const rm = document.createElement('button')
      rm.className = 'art-remove'
      rm.textContent = 'Clear'
      rm.onclick = () => setArt(i, null)
      slot.append(rm)
    }
    return slot
  }))
}

async function loadImage(file) {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function downscale(img, maxPx, quality) {
  const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * scale)
  c.height = Math.round(img.naturalHeight * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', quality)
}

function makeThumb(img) {
  for (const [px, q] of [[ART_THUMB_PX, .7], [ART_THUMB_PX, .5], [160, .5], [120, .4]]) {
    const d = downscale(img, px, q)
    if (d.length <= ART_THUMB_MAX_CHARS) return d
  }
  return null
}

function setArt(i, value) {
  myArt = [...myArt]
  myArt[i] = value
  if (me) { me.cmdNames = myArt.map(a => a?.name ?? null); publish() }
  try {
    store.set('biorhythm:art', myArt)
  } catch {
    // Storage full: keep only the small versions
    myArt = myArt.map(a => a && {full: a.thumb, thumb: a.thumb})
    try { store.set('biorhythm:art', myArt) } catch {}
  }
  renderArtSlots()
  renderLookPreview()
  renderMe()
  publishArt()
}

function publishArt() {
  art?.set(myArt.map(a => a?.thumb ?? null))
}


// ---------- Commander art from Scryfall ----------
// Name suggestions come from Scryfall's autocomplete; picking one looks the card up once and
// loads its art crop from Scryfall's image server (cards.scryfall.io, which has no limit).
// Scryfall's limits (scryfall.com/docs/api/rate-limits): autocomplete 10/s, /cards/named 2/s,
// and a 429 locks you out for 30s. So: typing is debounced, one request runs at a time with
// at least 250ms between autocompletes and 500ms between named lookups, results are cached
// (card lookups for 24h), stale searches are cancelled, and any 429 or network error pauses
// every Scryfall call for 30s with no retry loop. Only the typed text is sent.
const SCRYFALL = 'https://api.scryfall.com'
const SF_DAY = 24 * 60 * 60 * 1000
const sfCache = new Map(Object.entries(store.get('biorhythm:sfCache', {})).filter(([, v]) => Date.now() - (v.at ?? 0) < SF_DAY))
let sfLast = 0, sfChain = Promise.resolve(), sfTimer = null, sfAbort = null, sfPausedUntil = 0
class SfBusy extends Error {}
function sfFetch(path, signal) {
  const hit = sfCache.get(path)
  if (hit) return Promise.resolve(hit.data)
  const gap = /^\/cards\/(named|search)/.test(path) ? 500 : 250 // Scryfall: 2/s for these, 10/s for the rest
  const run = sfChain.then(async () => {
    if (Date.now() < sfPausedUntil) throw new SfBusy()
    const wait = Math.max(0, sfLast + gap - Date.now())
    if (wait) await new Promise(r => setTimeout(r, wait))
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    sfLast = Date.now()
    let res
    try { res = await fetch(SCRYFALL + path, {headers: {Accept: 'application/json'}, signal}) }
    catch (err) { if (err.name !== 'AbortError') sfPausedUntil = Date.now() + 30000; throw err.name === 'AbortError' ? err : new SfBusy() }
    if (res.status === 429 || res.status >= 500) { sfPausedUntil = Date.now() + 30000; throw new SfBusy() }
    if (!res.ok) throw new Error('Scryfall ' + res.status)
    const data = await res.json()
    sfCache.set(path, {at: Date.now(), data})
    try { store.set('biorhythm:sfCache', Object.fromEntries([...sfCache].slice(-150))) } catch {}
    return data
  })
  sfChain = run.catch(() => {})
  return run
}
const sfBusyMsg = '<p class="hint">Search busy, try again in a moment.</p>'
function suggestCards(q, list, onPick) {
  clearTimeout(sfTimer)
  sfAbort?.abort()
  q = q.trim()
  if (q.length < 2) { list.replaceChildren(); return }
  sfTimer = setTimeout(async () => {
    sfAbort = new AbortController()
    try {
      const data = await sfFetch(`/cards/autocomplete?q=${encodeURIComponent(q)}`, sfAbort.signal)
      list.replaceChildren(...(data.data || []).slice(0, 8).map(name => {
        const b = document.createElement('button')
        b.className = 'art-result'
        b.textContent = name
        b.onclick = () => onPick(name)
        return b
      }))
      if (!data.data?.length) list.innerHTML = '<p class="hint">No cards found.</p>'
    } catch (err) {
      if (err.name !== 'AbortError') list.innerHTML = sfBusyMsg
    }
  }, 300)
}
async function useCardArt(i, name, input, list) {
  list.innerHTML = '<p class="hint">Loading art…</p>'
  try {
    const card = await sfFetch(`/cards/named?exact=${encodeURIComponent(name)}`)
    const face = card.image_uris ? card : card.card_faces?.[0]
    const url = face?.image_uris?.art_crop
    if (!url) throw new Error('no art')
    const artist = face.artist ?? card.artist ?? ''
    const blob = await (await fetch(url)).blob() // cards.scryfall.io: their image server, not the API
    const img = await loadImage(blob)
    const thumb = makeThumb(img)
    if (!thumb) throw new Error('image too large')
    setArt(i, {full: downscale(img, ART_FULL_PX, .8), thumb, name: card.name, artist, url})
    input.value = card.name
    list.replaceChildren()
  } catch (err) {
    console.warn('scryfall art', err)
    list.innerHTML = err instanceof SfBusy ? sfBusyMsg : '<p class="hint">Couldn\'t load that card\'s art.</p>'
  }
}

// Other printings of the chosen commander: one search request the first time the art is tapped
// (same throttle and back-off as the rest), then stepping through costs no API calls because
// the images come from cards.scryfall.io.
async function nextPrinting(i, el) {
  const a = myArt[i]
  if (!a?.name || el.classList.contains('busy')) return
  el.classList.add('busy')
  try {
    let prints = a.prints
    if (!prints) {
      const card = await sfFetch(`/cards/named?exact=${encodeURIComponent(a.name)}`)
      const path = (card.prints_search_uri || '').replace(SCRYFALL, '')
      if (!path.startsWith('/cards/search')) throw new Error('no printings')
      const data = await sfFetch(path)
      prints = (data.data || []).map(c => {
        const face = c.image_uris ? c : c.card_faces?.[0]
        return face?.image_uris?.art_crop ? {url: face.image_uris.art_crop, artist: face.artist ?? c.artist ?? '', ill: face.illustration_id ?? c.illustration_id} : null
      }).filter(Boolean)
      // Several printings share the same artwork; keep each picture once
      prints = prints.filter((p, k) => !p.ill || prints.findIndex(q => q.ill === p.ill) === k)
    }
    if (prints.length < 2) { el.classList.remove('busy'); return }
    const cur = a.printIdx ?? Math.max(0, prints.findIndex(p => p.url === a.url))
    const idx = (cur + 1) % prints.length
    const img = await loadImage(await (await fetch(prints[idx].url)).blob())
    const thumb = makeThumb(img)
    if (!thumb) throw new Error('image too large')
    setArt(i, {full: downscale(img, ART_FULL_PX, .8), thumb, name: a.name, artist: prints[idx].artist, url: prints[idx].url, prints, printIdx: idx})
  } catch (err) {
    console.warn('printings', err)
  }
  el.classList.remove('busy')
}

const openLook = () => {
  renderSwatches()
  renderArtSlots()
  $('look-sheet').showModal()
}
$('open-look').onclick = openLook
$('menu-look').onclick = () => { $('menu-sheet').close(); openLook() }
$('close-look').onclick = () => $('look-sheet').close()
renderLookPreview()

// ---------- History ----------
function renderHistory() {
  const all = allPlayers()
  const hists = hist?.getAll() ?? {}
  const rows = []
  for (const [id, entries] of Object.entries(hists)) {
    if (role?.get(id) === 'table') { for (const e of entries || []) rows.push({...e, who: e.who || 'Table', color: e.color || 'var(--muted)'}); continue }
    const who = id === selfUserId ? me?.name : all[id]?.name ?? '?'
    const color = id === selfUserId ? me?.color : all[id]?.color
    for (const e of entries || []) rows.push({...e, who, color})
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
let revertTo = null
function openRevert(t) {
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
  const r = {t: revertTo, at: Date.now(), by: tableMode ? 'The table' : me.name, epoch}
  game.set({...(game.get() || {}), revert: r})
  applyRevert(r)
}
// Undo a reset: start a new game whose state is the previous game's at that moment
let restoreTo = null
function openRestore(t) {
  restoreTo = t
  const time = new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
  $('revert-text').textContent = `Restore the game from before the reset, at ${time}? Everyone's life, commander damage, poison and tax go back to what they were then.`
  $('revert-go').textContent = 'Restore'
  $('revert-sheet').showModal()
}
function doRestore() {
  const g = game?.get() || {}
  const fromEpoch = tableMode ? (Object.values(locals)[0]?.prev?.epoch ?? g.prevEpoch) : myPrev?.epoch ?? g.prevEpoch
  if (!game || restoreTo == null || fromEpoch == null) return
  const epoch = Date.now()
  const start = (tableMode ? Object.values(locals)[0]?.prev?.start : myPrev?.start) ?? g.prevStart ?? g.start ?? 20
  const r = {t: restoreTo, fromEpoch, by: myRollName(), at: epoch, start}
  game.set({...g, epoch, start, restore: r, by: r.by})
  if (tableMode) { tableAdopt(epoch, start, g.ledger, r); renderTable() }
  else adoptEpoch(epoch, start, r, r.by)
}

function applyRevert(r) {
  if (!r?.at) return
  if (tableMode) {
    // Local seats on the table phone go back too
    if (r.at > tableRevertAt && (!r.epoch || r.epoch === tableGame?.epoch)) {
      tableRevertAt = r.at
      for (const l of Object.values(locals)) {
        const snap = [...l.snaps].reverse().find(x => x.t <= r.t)
        l.life = snap?.life ?? tableStart()
        l.cmd = JSON.parse(JSON.stringify(snap?.cmd ?? {}))
        l.poison = snap?.poison ?? 0
        l.tax = [...(snap?.tax ?? [0, 0])]
        l.snaps.push(localSnap(l))
      }
      clearQueues(); saveTable()
    }
    renderTable(); return
  }
  if (!me || r.epoch !== me.epoch || r.at <= (me.revertAt ?? 0)) return
  me.revertAt = r.at
  const snap = [...snaps].reverse().find(x => x.t <= r.t)
  const st = snap?.s ?? {life: me.start, cmd: {}, poison: 0, tax: [0, 0]}
  const d = st.life - me.life
  me.life = st.life
  me.cmd = JSON.parse(JSON.stringify(st.cmd || {}))
  me.poison = st.poison || 0
  me.tax = [...(st.tax || [0, 0])]
  for (const e of myHist) if (e.t > r.t && e.k !== 'r') e.x = 1
  myHist.push({t: Date.now(), d, af: me.life, by: r.by, k: 'v', to: r.t})
  myHist = myHist.slice(-HIST_MAX)
  deltaSum = 0
  clearQueues()
  publish()
  renderOthers()
}

// ---------- Share sheet ----------
const openShare = () => {
  const url = roomUrl(roomCode)
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  $('qr').innerHTML = qr.createSvgTag({cellSize: 6, margin: 2, scalable: true})
  $('share-code').textContent = roomCode
  $('share-url').textContent = url
  $('share-sheet').showModal()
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
let resetLife = 20
const paintReset = bindSeg($('reset-life'), () => resetLife, v => { resetLife = v; $('reset-n').textContent = v })
const openReset = () => {
  $('menu-sheet').close()
  resetLife = me?.start ?? tableGame?.start ?? game?.get()?.start ?? 20
  $('reset-n').textContent = resetLife
  paintReset()
  $('reset-sheet').showModal()
}
$('reset-open').onclick = openReset
$('menu-reset').onclick = openReset
$('reset-cancel').onclick = () => $('reset-sheet').close()
const paintModeMenu = () => $('mode-menu').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.mode === '1') === !!me?.ledger))
$('mode-menu').addEventListener('click', e => {
  const b = e.target.closest('button[data-mode]')
  if (!b) return
  setMode(b.dataset.mode === '1')
  paintModeMenu()
})
function renderAsleep() {
  const online = onlineUsers()
  const away = Object.entries(allPlayers()).filter(([id]) => !online.has(id))
  $('menu-asleep-label').hidden = !away.length
  $('menu-asleep').replaceChildren(...away.map(([id, p]) => {
    const b = document.createElement('button')
    b.className = 'big'
    b.append(`Remove ${p.name}`)
    const sm = document.createElement('small'); sm.textContent = "Asleep or gone. Remove them if they're not coming back."
    b.append(sm)
    b.onclick = () => { if (confirm(`Remove ${p.name} from this phone's game?`)) { forgetPlayer(id); renderAsleep() } }
    return b
  }))
}
$('menu').onclick = () => {
  renderAsleep()
  paintModeMenu()
  paintPartners()
  $('menu-sheet').showModal()
}
$('reset').onclick = () => {
  const epoch = Date.now()
  const ledger = tableMode ? !!tableGame?.ledger : !!me?.ledger
  const by = myRollName()
  game.set({...(game.get() || {}), start: resetLife, epoch, ledger, ledgerAt: tableMode ? tableGame?.ledgerAt ?? 0 : me?.ledgerAt ?? 0, by, restore: null, prevEpoch: tableMode ? tableGame?.epoch : me?.epoch, prevStart: tableMode ? tableGame?.start : me?.start})
  if (tableMode) { const old = tableGame?.epoch; tableGame = {start: resetLife, epoch, ledger, ledgerAt: tableGame?.ledgerAt ?? 0}; resetLocals(resetLife, old); clearQueues(); saveTable(); renderTable() }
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

// ---------- Keep the screen on ----------
// Keep the screen on during a game (and always on a table display). If the system drops the
// lock (e.g. the tab was hidden), take it again as soon as we're visible.
async function keepAwake() {
  if (wakeLock && !wakeLock.released) return
  try {
    wakeLock = await navigator.wakeLock?.request('screen')
    wakeLock?.addEventListener('release', () => {
      if (room && document.visibilityState === 'visible') setTimeout(keepAwake, 1000)
    })
  } catch {}
}
// When the phone wakes up, rejoin the room if the connection didn't come back by itself
let hiddenAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
  if (!room) return
  keepAwake()
  if (Date.now() - hiddenAt < 5000) return
  setTimeout(() => {
    if (room && onlineUsers().size === 0 && (tableMode || Object.keys(known).length)) rejoin()
  }, 4000)
})

async function rejoin() {
  const code = roomCode
  const asTable = tableMode // #1: a table phone must come back as the table, never as a player
  try { await room?.leave() } catch {}
  room = null
  if (asTable) startTable(code, null)
  else startGame(code, null)
}

// ---------- Table display ----------
// A phone that sits in the middle of the table: hosts the game, shows every player's life,
// and lets you arrange seats so each total faces the person sitting there. It isn't a player.
let tableMode = false
let tableGame = null // {start, epoch} of the game this table is showing
let seats = [] // userId (or null for an empty seat) per seat, in grid order
let seatRot = {} // seat index -> rotation in degrees
let arranging = false
let swapFrom = null
// Seats without a phone are local players kept on the table phone, so it also works as a
// one-device life counter. ids start with "L".
let locals = {} // id -> {name, color, life, poison, snaps: [{t, life}]}
let seatCount = 4
let tableRevertAt = 0
// The table phone lies flat on its side by default: two rows of seats along the long edges,
// the far row facing away. On a phone held upright the whole view is turned to match.
const tableLandscape = true // always; players turn individual seats with ⟳
const tableTurned = () => tableLandscape && matchMedia('(orientation: portrait)').matches
const isLocal = id => typeof id === 'string' && id.startsWith('L')
const tableKey = () => `biorhythm:table:${roomCode}`
const saveTable = () => store.set(tableKey(), {seats, rot: seatRot, game: tableGame, locals, seatCount, revertAt: tableRevertAt, events: tableEvents})
const tableStart = () => tableGame?.start ?? game?.get()?.start ?? 20
function newLocal() {
  let k = 1
  while (locals['L' + k]) k++
  const id = 'L' + k
  locals[id] = {name: `Seat ${k}`, color: COLORS[(k + 3) % COLORS.length], life: tableStart(), poison: 0, cmd: {}, tax: [0, 0], commanders: 1, snaps: []}
  return id
}
const untouched = id => isLocal(id) && locals[id] && locals[id].life === tableStart() && !locals[id].snaps.length && /^Seat \d+$/.test(locals[id].name)
const localSnap = l => ({t: Date.now(), life: l.life, cmd: JSON.parse(JSON.stringify(l.cmd || {})), poison: l.poison || 0, tax: [...(l.tax || [0, 0])]})
// The table's own seats log their changes like a phone does, grouping quick taps
function logLocal(id, d, k = 'l', from) {
  const l = locals[id]
  const last = tableEvents[tableEvents.length - 1]
  const now = Date.now()
  if (last && last.seat === id && last.k === k && last.from === from && now - last.t < HIST_GROUP_MS) {
    last.d += d; last.af = l.life; last.t = now
  } else tableEvents.push({t: now, d, af: l.life, by: 'Table', k, seat: id, who: l.name, color: l.color, ...(from ? {from} : {})})
  tableEvents = tableEvents.slice(-60)
  hist?.set(tableEvents.map(e => ({...e})))
}
function changeLocal(id, d) {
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
function resetLocals(start, oldEpoch) {
  for (const l of Object.values(locals)) {
    l.prev = {epoch: oldEpoch, start: tableGame?.start, snaps: (l.snaps || []).slice(-200)}
    l.life = start; l.poison = 0; l.cmd = {}; l.tax = [0, 0]; l.snaps = []
  }
}
function restoreLocals(r) {
  for (const l of Object.values(locals)) {
    const src = l.prev?.epoch === r.fromEpoch ? l.prev.snaps : l.snaps
    const snap = [...(src || [])].reverse().find(x => x.t <= r.t)
    l.life = snap?.life ?? tableStart(); l.cmd = JSON.parse(JSON.stringify(snap?.cmd ?? {})); l.poison = snap?.poison ?? 0; l.tax = [...(snap?.tax ?? [0, 0])]
    l.snaps = [localSnap(l)]
  }
}
// The table moves to a new game: a reset, or a restore of the game before the last reset
function tableAdopt(epoch, start, ledger, restore, ledgerAt) {
  const old = tableGame?.epoch
  tableGame = {start, epoch, ledger: !!ledger, ledgerAt: ledgerAt ?? tableGame?.ledgerAt ?? 0}
  clearQueues()
  if (restore) restoreLocals(restore); else resetLocals(start, old)
  saveTable()
}

function startTable(code, startLife) {
  tableMode = true
  roomCode = code
  history.replaceState(null, '', '#' + code)
  if (!demo) store.set('biorhythm:tableRoom', code) // a demo visit never changes what a real table phone reopens as
  const saved = store.get(tableKey(), {})
  seats = saved.seats ?? []
  seatRot = saved.rot ?? {}
  tableGame = saved.game ?? (startLife ? {start: startLife, epoch: Date.now()} : null)
  locals = saved.locals ?? {}
  seatCount = saved.seatCount ?? (demo ? 0 : 4)
  tableRevertAt = saved.revertAt ?? 0
  tableEvents = saved.events ?? []
  screen.orientation?.lock?.('landscape').catch(() => {})
  known = store.get(knownKey(), {})

  room = connect(code)
  room.getSelf().then(s => { selfUserId = s.userId })
  game = room.makeState('game', {start: 20, epoch: 0})
  players = room.makeUserState('player', null)
  art = room.makeUserState('art', null, {maxBytes: 42000})
  hist = room.makeUserState('hist', [], {maxBytes: 14000})
  hist.onChange(() => { if ($('hist-sheet').open) renderHistory() })
  role = room.makeUserState('role', null)
  role.set('table')
  tseats = room.makeUserState('tseats', null)
  bye = room.makeAction('bye')
  bye.onMessage((_, ctx) => { delete known[ctx.userId]; saveKnown(); renderTable() })
  adjust = room.makeAction('adjust', {kind: 'request'}) // the table can change players' life too
  loadOutbox()

  game.onChange(g => {
    showFirst(g?.first)
    showRoll(g?.roll)
    if (g?.revert) applyRevert(g.revert)
    if (g?.epoch && g.epoch > (tableGame?.epoch ?? 0)) tableAdopt(g.epoch, g.start, g.ledger, g.restore, g.ledgerAt)
    else if (tableGame && typeof g?.ledger === 'boolean' && (g.ledgerAt ?? 0) > (tableGame.ledgerAt ?? 0)) {
      tableGame = {...tableGame, ledger: g.ledger, ledgerAt: g.ledgerAt}; saveTable(); renderTable()
    }
  })
  const reassert = () => {
    if (tableGame && (game.get()?.epoch ?? 0) < tableGame.epoch) game.set({...tableGame})
  }
  reassert()
  players.onChange((v, ctx) => {
    if (v && !ctx.self) { known[ctx.userId] = v; saveKnown() }
    if (v?.epoch > (tableGame?.epoch ?? 0)) tableAdopt(v.epoch, v.start, v.ledger, v.restoreOf, v.ledgerAt)
    else if (tableGame && typeof v?.ledger === 'boolean' && (v.ledgerAt ?? 0) > (tableGame.ledgerAt ?? 0)) { tableGame = {...tableGame, ledger: v.ledger, ledgerAt: v.ledgerAt}; saveTable() }
    renderTable()
  })
  art.onChange(() => renderTable())
  role.onChange(() => renderTable())
  room.onUserJoin(() => { reassert(); renderTable() })
  room.onUserLeave(() => renderTable())

  $('lobby').hidden = true
  $('game').hidden = true
  $('table').hidden = false
  $('t-code').textContent = code
  renderTable()
  keepAwake()
  if (!demo && !Object.keys(allPlayers()).length) openShare()
}

async function leaveTable() {
  await room?.leave()
  room = players = game = art = hist = bye = role = adjust = null
  store.del('biorhythm:tableRoom')
  tableMode = false
  arranging = false
  roomCode = null
  history.replaceState(null, '', location.pathname)
  wakeLock?.release?.()
  wakeLock = null
  $('table').hidden = true
  $('lobby').hidden = false
}

// Default facing: top row faces away (180°), bottom row faces you, middle rows face the sides
const tableGrid = n => ({cols: n <= 2 ? 1 : Math.ceil(n / 2), rows: n <= 2 ? Math.max(n, 1) : 2})
function defaultRot(i, n) {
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

function syncSeats(ids) {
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

function renderTable() {
  if (!tableMode || !players) return
  const phones = allPlayers()
  const ids = Object.keys(phones)
  syncSeats(ids)
  saveTable()
  const all = {...phones}
  for (const [id, l] of Object.entries(locals)) all[id] = {...l, local: true}
  // Share the table's own seats so phones can include them in random picks
  const shared = Object.entries(locals).map(([id, l]) => ({id, name: l.name, color: l.color}))
  if (JSON.stringify(shared) !== JSON.stringify(tseats?.get(selfUserId) ?? null)) tseats?.set(shared)
  const online = onlineUsers()
  $('t-dot').classList.toggle('live', online.size > 0)
  $('t-count').textContent = ids.length ? `· ${ids.length}` : ''
  $('t-status').textContent = ids.length ? '' : 'Scan to join'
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
    seat.className = 'seat' + (swapFrom === i ? ' picked' : '') + (p ? '' : ' empty')
    seat.dataset.i = i
    if (p) seat.style.setProperty('--c', p.color)
    const inner = document.createElement('div')
    inner.className = 'seat-inner'
    const rot = seatRot[i] ?? defaultRot(i, n)
    inner.dataset.rot = rot
    if (p) {
      const thumbs = (art?.get(id) || []).slice(0, p.commanders === 2 ? 2 : 1)
      if (thumbs.some(Boolean)) {
        const bg = document.createElement('div'); bg.className = 'other-art'
        renderArtStrip(bg, thumbs)
        inner.append(bg)
      }
      const lethal = Object.values(p.cmd || {}).flat().some(v => v >= CMD_LETHAL) || p.poison >= POISON_LETHAL
      const queued = p.local ? 0 : (pending.get(id) ?? 0) + (outbox.get(id)?.d ?? 0)
      const nm = document.createElement('div'); nm.className = 'seat-name'; nm.textContent = p.name
      const lf = document.createElement('div'); lf.className = 'seat-life' + (p.life + queued <= 0 || lethal ? ' dead' : ''); lf.textContent = p.life + queued
      inner.append(nm, lf)
      if (!arranging) {
        const more = document.createElement('button')
        more.className = 'seat-more'
        more.dataset.id = id
        more.setAttribute('aria-label', `Commander damage, poison and tax for ${p.name}`)
        more.textContent = tableGame?.ledger ? '☠' : '⚔ ☠'
        inner.append(more)
        const lo = document.createElement('span'); lo.className = 'seat-h minus'; lo.textContent = '−'
        const hi = document.createElement('span'); hi.className = 'seat-h plus'; hi.textContent = '+'
        inner.append(lo, hi)
      }
      if (queued && !online.has(id) && !p.local) {
        const q = document.createElement('div'); q.className = 'seat-away'; q.textContent = `${queued > 0 ? '+' : '−'}${Math.abs(queued)} queued`
        inner.append(q)
      }
      // Compact icon + number badges in one row: worst commander damage (icon in the
      // source's colour), poison, break, asleep. The ⚔ ☠ panel has the full breakdown.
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
      else if (!online.has(id) && !p.local) badge('☾', '', 'muted')
      if (badges.childElementCount) inner.append(badges)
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
let editSeat = null
function seatRecord(id) {
  if (isLocal(id)) return locals[id] ? {...locals[id], local: true} : null
  return allPlayers()[id] ?? null
}
function editSeatOp(id, op) {
  if (isLocal(id)) {
    const l = locals[id]
    if (!l) return
    if (op.kind === 'cmd') {
      const arr = [...(l.cmd?.[op.src] || [0, 0])]
      const next = Math.max(0, (arr[op.i] || 0) + op.d)
      const applied = next - (arr[op.i] || 0)
      if (!applied) return
      arr[op.i] = next
      l.cmd = {...(l.cmd || {}), [op.src]: arr}
      l.life -= applied
      logLocal(id, -applied, 'c', op.srcName)
    } else if (op.kind === 'poison') l.poison = Math.max(0, Math.min(99, (l.poison || 0) + op.d))
    else if (op.kind === 'tax') { const t = [...(l.tax || [0, 0])]; t[op.i] = Math.max(0, (t[op.i] || 0) + op.d); l.tax = t }
    l.snaps.push(localSnap(l))
    saveTable()
    renderTable()
  } else {
    sendOp(id, op)
  }
  navigator.vibrate?.(8)
}
function openSeatPanel(id) {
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
function buildSeatPanel() {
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
      if (!isLocal(src)) artBg(chip, (art?.get(src) || [])[k])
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
let seatMoreDown = null
$('seats').addEventListener('pointerdown', e => { seatMoreDown = e.target.closest('.seat-more')?.dataset.id ?? null })
window.addEventListener('pointerup', e => {
  const id = seatMoreDown
  seatMoreDown = null
  if (id && e.target.closest?.('#seats')) openSeatPanel(id)
})

// Sideways seats need their width and height swapped so text fits the cell
function sizeSeats() {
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
  if (code.length !== 4) { $('code').focus(); return }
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
$('t-seat-minus').onclick = () => { seatCount = Math.max(1, seats.length - 1); saveTable(); renderTable() }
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

// ---------- Deep link: #CODE joins directly ----------
function openFromHash() {
  const hashCode = cleanCode(location.hash.slice(1))
  if (hashCode.length !== 4 || hashCode === roomCode) return
  if (store.get('biorhythm:tableRoom', null) === hashCode && !room) return startTable(hashCode, null)
  // A refresh mid-game goes straight back in, even if no name was typed
  if (!myName && !store.get(`biorhythm:room:${hashCode}`, null)) { $('code').value = hashCode; $('name').focus(); return }
  if (tableMode) { leaveTable().then(() => startTable(hashCode, null)); return }
  const go = () => startGame(hashCode, null)
  room ? leaveGame().then(go) : go()
}
if (demo && DEMO !== 'table') document.body.classList.add('demo-phone') // phone width even in a wide window
if (demo) {
  // Straight into the demo game: the table display, or a player seat
  if (DEMO === 'table') startTable('DEMO', null)
  else { myName = 'You'; myColor = '#f9e29c'; startGame('DEMO', null) } // same seat as the table's "You"
} else openFromHash()
// Pasting a different #CODE into an open page switches games
window.addEventListener('hashchange', openFromHash)
