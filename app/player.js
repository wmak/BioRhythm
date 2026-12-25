// The player's screen: my life, the other players' cards, 1v1, counters, commander damage, breaks.
import {renderArtStrip} from './art.js'
import {applyFirstMarks} from './dice.js'
import {$, CMD_LETHAL, POISON_LETHAL, VAPID_PUBLIC, artBg, store} from './env.js'
import {bindHold, tileTap} from './input.js'
import {openRevert, renderLastLog, rollText, tapRows} from './log.js'
import {allPlayers, allTableSeats, aroundTable, artOf, cmdArt, cmdLabel, currentEpoch, goneSources, onlineIds, onlineTables, onlineUsers, playerRec, recentDelta, worstCmdOf} from './peers.js'
import {myArt} from './prefs.js'
import * as St from './store.js'
import {callBackTo, changeCmd, changeLife, changeMine, deltaSum, me, networkDown, redraw, room, selfUserId, sendAdjust, sendOp, sendPush, setBreakOn} from './sync.js'
import {tableMode} from './table.js'

// A life total with three or more characters (489, -45, 1200) is drawn a step smaller, so it
// stays clear of the − and + at its sides: --fit scales the font-size where the CSS uses it
export function setLife(el, life) {
  const n = String(life).length
  el.textContent = life
  el.style.setProperty('--fit', n <= 2 ? 1 : n === 3 ? .8 : .62)
}

export function renderMe() {
  if (!me) return
  setLife($('me-life'), me.life)
  $('me-name').textContent = me.name
  // (also shown in the middle of the mana and storm sheet)
  $('mana-life').textContent = me.life
  $('mana-me').textContent = me.name
  $('mana-sheet').style.setProperty('--c', me.color)
  $('me').style.setProperty('--me', me.color)
  renderArtStrip($('me-art'), myArt.slice(0, me.commanders === 2 ? 2 : 1).map(a => a?.full), true)
  // Only count Partner B damage while that opponent still has partners
  renderCmdBox()
  // 1v1 isn't a commander game: no commander damage there
  $('game').classList.toggle('mode-1v1', !!me.ledger)
  const worst = worstCmd()
  $('me').classList.toggle('dead', me.life <= 0 || worst >= CMD_LETHAL || me.poison >= POISON_LETHAL)
  renderCounters()
  $('me-cmd').textContent = worst >= CMD_LETHAL ? `${worst} commander damage` : ''
  const d = $('me-delta')
  d.textContent = deltaSum ? (deltaSum > 0 ? '+' : '−') + Math.abs(deltaSum) : ''
  d.className = 'me-delta ' + (deltaSum > 0 ? 'pos' : 'neg')
  // (level with the number, wherever the panel's layout has put it)
  if (deltaSum) { const l = $('me-life'); $('me').style.setProperty('--life-mid', `${l.offsetTop + l.offsetHeight / 2}px`) }
  renderBreak()
  renderDuel()
}

// ---------- 1v1 ledger ----------
// Chosen when the room is made. With at most one opponent the game screen becomes a ledger:
// both totals pinned at the top (each with − / +, hold for ±5), and every change to either
// total listed underneath, newest first, with the running total after it.
export const fmtD = d => (d > 0 ? '+' : '−') + Math.abs(d)
// My opponents for 1v1: the other phones and a table display's seats (people without a phone)
export const duelOpps = () => ({...allPlayers(), ...Object.fromEntries(allTableSeats().map(t => [t.id, t]))})
export function renderDuel() {
  if (!me) return
  const opps = Object.keys(duelOpps())
  const on = !!me.ledger && opps.length <= 1
  const was = $('game').classList.contains('duel-on')
  $('game').classList.toggle('duel-on', on)
  $('duel').hidden = !on
  // Commander damage taken, my counters and the break screen live in whichever panel is showing
  // (outside 1v1, damage taken sits in the Commander damage card at the top)
  const cmdHome = on ? $('duel-slot') : $('cmd-taken-slot')
  if ($('me-cmdbox').parentElement !== cmdHome) cmdHome.append($('me-cmdbox'))
  const home = on ? $('duel-slot') : $('me-extra')
  if ($('me-counters').parentElement !== home) home.append($('me-counters'))
  const breakHome = on ? $('duel') : $('me')
  if ($('me-break').parentElement !== breakHome) breakHome.append($('me-break'))
  if (on !== was) renderOthers()
  if (!on) return

  const oid = opps[0]
  const o = oid ? duelOpps()[oid] : null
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
  // On a break: shown here as on their card outside 1v1, with the one call back
  $('duel-opp').classList.toggle('on-break', !!o?.brk)
  const cb = $('duel-opp-callback')
  cb.hidden = !o?.brk
  cb.disabled = !!o?.brkCalled
  cb.textContent = o?.brkCalled ? `☕ ${o.brkCalled} called` : '☕ Call back'
  cb.dataset.callback = oid ?? ''

  // The game's Log (the server keeps one for everyone), newest first: our two totals' changes,
  // and the resets, reverts and rolls between them
  const name = id => id === selfUserId ? me.name : St.S.players[id]?.name
  let rows = St.logRows().filter(e => !e.p && (['r', 'rs', 'v', 'x'].includes(e.k) || (['l', 'c'].includes(e.k) && (e.who === selfUserId || e.who === oid))))
    .map(e => ({...e, t: e.tt ?? e.at, side: e.who === selfUserId ? 'me' : 'opp', by: e.by === e.who ? '' : name(e.by) ?? e.bn, from: name(e.from) ?? e.fn}))
    .sort((a, b) => b.n - a.n || b.t - a.t)
  if (!rows.some(e => e.k === 'r' || e.k === 'rs')) rows.push({t: 0, d: 0, af: me.start, k: 'r'})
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
    const time = new Date(e.t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})
    if (e.k === 'v' || e.k === 'rs') {
      row.className = 'duel-row reset'
      row.textContent = `↺ ${name(e.by) ?? e.bn ?? 'Someone'} ${e.k === 'rs' ? 'restored the game from' : 'reverted to'} ${new Date(e.toAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})}`
      return row
    }
    if (e.k === 'x') {
      row.className = 'duel-row reset'
      row.textContent = rollText(e)
      return row
    }
    if (e.k === 'r') {
      row.className = 'duel-row reset'
      row.textContent = e.t ? `Start · ${e.af} each · ${time}` : `Start · ${e.af} each`
      return row
    }
    row.className = 'duel-row' + (i === 0 ? ' latest' : '') + (e.x ? ' undone' : '')
    if (Number.isFinite(e.n) && !e.old) { row.classList.add('tappable'); row.tap = () => openRevert(e.n, e.t) }
    const t = document.createElement('div'); t.className = 'duel-time'; t.textContent = time
    row.append(cell(e.side === 'me' ? e : null), t, cell(e.side === 'opp' ? e : null))
    return row
  }))
}
tapRows($('duel-list'))
bindHold($('duel-me-minus'), () => n => changeLife(-n))
bindHold($('duel-me-plus'), () => n => changeLife(n))
export const duelOpp = sign => () => {
  const oid = Object.keys(duelOpps())[0]
  return oid ? n => { sendAdjust(oid, sign * n); navigator.vibrate?.(8) } : null
}
bindHold($('duel-opp-minus'), duelOpp(-1))
bindHold($('duel-opp-plus'), duelOpp(1))

// ---------- Poison and commander tax ----------
// Poison stays out of sight until someone in the game has some; a quiet ☠ adds the first one
export let poisonEpoch = store.get('biorhythm:poisonEpoch', 0) // the game in which poison was first used
export function updatePoisonFlag() {
  const recs = [me, ...Object.values(St.players())]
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
  updatePoisonFlag()
  $('extra-summary').textContent = me.ledger ? 'Poison' : 'Poison & tax' // the same title open or folded
  // Close to lethal while folded away: make the summary stand out
  $('me-extra').classList.toggle('danger', me.poison >= POISON_LETHAL - 3)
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
  changeMine({kind: 'poison', d: n})
  navigator.vibrate?.(8)
}
export function castCommander(i, n) {
  if (!me) return
  changeMine({kind: 'tax', i, d: n})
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
// A player on a break can be called back once per break (the server keeps who called), so a
// call still reaches a phone that was asleep: it says so when it next hears from the server.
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
  if (on) { soundOn(); pushSignup() } // (sound started now is ready for the call back)
  setBreakOn(on)
}
// Taking a break: ask to show notifications (in the tap itself, as browsers require), and sign
// up for pushes, so a call-back reaches this phone even locked with the app paused. The server
// sends a push with no text to the address the browser gives (see server/push.js) and sw.js
// shows the notification. Without notifications allowed, a call-back is only seen in the app.
async function pushSignup() {
  try {
    if (!('Notification' in window)) return
    if (Notification.permission === 'default') await Notification.requestPermission()
    if (Notification.permission !== 'granted' || !('PushManager' in window) || !navigator.serviceWorker) return
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(r, 10000))])
    if (!reg?.pushManager) return
    const key = Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
    const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key})
    if (sub?.endpoint) sendPush(sub.endpoint)
  } catch (err) { console.warn('push sign-up', err?.message) }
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

$('duel-opp-callback').onclick = e => { if (e.currentTarget.dataset.callback) callBack(e.currentTarget.dataset.callback) }

export function callBack(id) {
  const p = playerRec(id)
  if (!p?.brk || p.brkCalled) return
  callBackTo(id)
  navigator.vibrate?.(15)
}

// I was called back from my break (once per break, see checkCalled in sync.js)
export function breakCalled(name) {
  const msg = `${name} is calling you back to the table`
  navigator.vibrate?.([300, 150, 300, 150, 300])
  beep()
  if ('Notification' in window && Notification.permission === 'granted') {
    // Android Chrome only allows notifications through a service worker
    const opts = {body: msg, tag: 'biorhythm-break', renotify: true, vibrate: [300, 150, 300, 150, 300],
      icon: 'icon.svg', data: {url: location.href, at: Date.now()}}
    navigator.serviceWorker?.getRegistration?.().then(reg => reg
      ? reg.showNotification('BioRhythm', opts)
      : new Notification('BioRhythm', opts)).catch(() => {})
  }
}

// Safari only lets a page make sound from an AudioContext started during a tap (for a finger, as
// it lifts, not as it lands), so the first tap starts one, and every sound uses it. While a sound
// may come at any moment it's kept running, and a tap starts it again if the phone stopped it
// (locked, a call); the rest of the time it's stopped, so the sound hardware can sleep.
export let audioCtx = null
let restTimer = null
// (a call back from my break, or the chime below)
const soundWanted = () => !!me && (changeSound || (!!me.brk && !me.brkCalled))
for (const type of ['pointerup', 'touchend', 'click']) window.addEventListener(type, () => {
  if (soundWanted() ? audioCtx?.state !== 'running' : !audioCtx?.currentTime) soundOn()
}, {capture: true})
// The context once it's running, or null if it isn't within half a second (no tap yet, phone
// locked): notes given to a stopped one would all sound together whenever it next starts
async function soundOn() {
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)()
    clearTimeout(restTimer)
    restTimer = setTimeout(soundRest, 1500) // (after the longest sound has ended)
    await Promise.race([audioCtx.resume(), new Promise(r => setTimeout(r, 500))])
    return audioCtx.state === 'running' ? audioCtx : null
  } catch { return null }
}
function soundRest() {
  if (soundWanted()) restTimer = setTimeout(soundRest, 1500)
  else audioCtx.suspend().catch(() => {})
}
export async function beep() {
  try {
    const ctx = await soundOn()
    if (!ctx) return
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

// A soft two-note chime when someone else changes my life, commander damage or poison (off unless
// turned on in the Menu). A hold sends a change every step, so at most one chime a second and a half.
export let changeSound = store.get('biorhythm:changeSound', false)
export function setChangeSound(on) {
  changeSound = on
  store.set('biorhythm:changeSound', on)
  if (on) chime() // a sample (and the tap that turned it on lets the page make sound)
}
let chimedAt = 0
export function changedByOther() {
  if (!changeSound || Date.now() - chimedAt < 1500) return
  chimedAt = Date.now()
  chime()
}
async function chime() {
  try {
    const ctx = await soundOn()
    if (!ctx) return
    for (const [i, f] of [660, 990].entries()) {
      const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + i * 0.12
      o.type = 'sine'
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, at)
      g.gain.exponentialRampToValueAtTime(0.18, at + 0.015)
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.25)
      o.connect(g).connect(ctx.destination)
      o.start(at)
      o.stop(at + 0.27)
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

// For 4 or more opponent cards: how many of 6 columns each card takes, rows of 3 (2 each) first
// and then rows of 2 (3 each); null for 3 or fewer (one row, a column each)
export function rowSpans(n) {
  if (n <= 3) return null
  const rows = Math.ceil(n / 3), threes = n - 2 * rows
  return Array.from({length: n}, (_, k) => k < threes * 3 ? 2 : 3)
}

export function renderOthers() {
  if (!room) return
  renderDuel()
  // The other phones, then a table display's seats (people without a phone): a seat is there while
  // its table is, and its changes go through the table like any change to another player
  const all = duelOpps()
  const users = onlineUsers(), tables = onlineIds()
  const online = {has: id => all[id]?.kind === 'seat' ? tables.has(all[id].table) : users.has(id)}
  // (clockwise round the table from me, when I'm at one)
  const ids = aroundTable(Object.keys(all).filter(id => id !== selfUserId && all[id]))
  const box = $('others')
  showStatus()
  // Up to 3 opponents (a 4-player table) in one row. More are shared out over rows of 2 or 3, the
  // fuller rows first, so no card is left on a row of its own (4: 2+2, 5: 3+2, 7: 3+2+2): a grid
  // of 6 columns, each card 3 wide in a row of 2 and 2 wide in a row of 3
  const spans = rowSpans(ids.length)
  box.style.setProperty('--cols', spans ? 6 : Math.max(1, ids.length))
  box.classList.toggle('compact', ids.length >= 3)
  if (!ids.length) {
    const msg = document.createElement('div')
    msg.className = 'empty'
    msg.textContent = networkDown() ? "Can't reach the network. Check Wi-Fi or mobile data: your changes are kept here and sent when you're back."
      : 'Waiting for other players… tap the code above to invite them.'
    box.replaceChildren(msg)
    afterOthers()
    return
  }
  box.replaceChildren(...ids.map((id, k) => {
    const p = all[id]
    const el = document.createElement('div')
    if (spans) el.style.gridColumn = `span ${spans[k]}`
    el.className = 'other' + (online.has(id) ? '' : ' offline') + (p.life <= 0 || p.poison >= POISON_LETHAL || (!me.ledger && worstCmdOf(p) >= CMD_LETHAL) ? ' dead' : '')
    el.style.setProperty('--c', p.color)
    el.dataset.id = id
    const n = document.createElement('span'); n.className = 'n'; n.textContent = p.name
    const l = document.createElement('span'); l.className = 'l'; setLife(l, p.life)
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
    // truncates. Break and poison share that line so no card grows.
    const st = document.createElement('span'); st.className = 'st'
    const bits = []
    if (p.poison) {
      const pz = document.createElement('b'); pz.className = 'pz' + (p.poison >= POISON_LETHAL ? ' lethal' : ''); pz.textContent = `☠${p.poison}`
      bits.push(pz)
    }
    if (p.brk) {
      el.classList.add('on-break')
      const b = document.createElement('button')
      b.className = 'callback'
      b.disabled = !!p.brkCalled
      b.textContent = p.brkCalled ? `☕ ${p.brkCalled} called` : '☕ Call back'
      b.dataset.callback = id
      bits.push(b)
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
  afterOthers()
}
// (with or without opponents: what goes by the game, not only by their cards)
function afterOthers() {
  applyFirstMarks()
  updatePoisonFlag()
  renderDealt()
  renderLastLog()
}

// ---------- Commander damage card: taken or dealt ----------
// One card above the opponents, folded by default, with a Taken | Dealt switch (Taken first).
// Taken: damage their commanders dealt me (the #me-cmdbox tiles, see renderCmdBox). Dealt:
// damage my commander did to them, sent like any change to another player; values include my
// changes still on their way.
export let dealtOpen = store.get('biorhythm:dealtOpen', false)
export let cmdView = store.get('biorhythm:cmdView', 'taken') === 'dealt' ? 'dealt' : 'taken'
// The most commander damage any one commander has dealt me (only Partner B while they have partners)
export const worstCmd = () => me?.ledger ? 0 : worstCmdOf(me)
const CMD_HINT = {
  taken: 'From their commanders to you (also off your life)',
  dealt: 'From your commander to them (also off their life)',
}
export function renderDealt() {
  const box = $('dealt')
  if (!me) { box.hidden = true; return }
  // (a table's seats too: my commander can deal them damage, as the Taken side lists them)
  const all = {...allPlayers()}
  for (const t of allTableSeats()) if (!all[t.id] && t.id !== selfUserId) all[t.id] = t
  const ids = aroundTable(Object.keys(all))
  box.hidden = !!me.ledger || (!ids.length && $('me-cmdbox').hidden) || $('game').classList.contains('duel-on')
  if (box.hidden) return
  box.classList.toggle('collapsed', !dealtOpen)
  box.classList.toggle('view-dealt', cmdView === 'dealt')
  $('cmd-toggle').setAttribute('aria-expanded', String(dealtOpen))
  for (const v of ['taken', 'dealt']) {
    $(`cmd-view-${v}`).classList.toggle('on', cmdView === v)
    $(`cmd-view-${v}`).setAttribute('aria-pressed', String(cmdView === v))
  }
  // Close to lethal while folded away: the card's title stands out
  box.classList.toggle('danger', worstCmd() >= CMD_LETHAL - 6)
  $('cmd-hint').textContent = !ids.length && cmdView === 'dealt' ? 'Nobody else is in the game yet.'
    : cmdView === 'taken' && mineVisible() ? 'From any commander (also off your life)' : CMD_HINT[cmdView]
  // (drawn while Taken shows too: hidden, it still keeps the card the height of the taller view)
  if (!dealtOpen) return
  const mine = me.commanders === 2 ? 2 : 1
  const dealt = id => {
    const vals = (all[id].cmd?.[selfUserId] || []).slice(0, mine)
    while (vals.length < mine) vals.push(0)
    return vals
  }
  const grid = $('dealt-grid')
  const spans = rowSpans(ids.length)
  grid.style.setProperty('--cols', spans ? 6 : Math.max(1, ids.length))
  grid.replaceChildren(...ids.map((id, k) => {
    const p = all[id]
    const vals = dealt(id)
    const cell = document.createElement('div')
    if (spans) cell.style.gridColumn = `span ${spans[k]}`
    cell.className = 'cmd-cell' + (mine === 2 ? ' partners' : '')
    cell.style.setProperty('--c', p.color)
    const nm = document.createElement('span'); nm.className = 'cmd-cell-name'; nm.textContent = p.name
    cell.append(nm)
    vals.forEach((v, i) => {
      const chip = document.createElement('div')
      chip.className = 'cmd-chip' + (v >= CMD_LETHAL ? ' lethal' : '')
      chip.dataset.id = id
      chip.dataset.i = i
      chip.setAttribute('role', 'group')
      chip.setAttribute('aria-label', `Commander damage to ${p.name}${mine === 2 ? (i ? ' from partner B' : ' from partner A') : ''}: ${v}`)
      const lo = document.createElement('span'); lo.className = 'cmd-chip-h minus'; lo.textContent = '−'
      const val = document.createElement('span'); val.className = 'cmd-chip-val'; val.textContent = v
      const lbl = mine === 2 ? cmdLabel(me.cmdNames, i, mine) : ''
      if (lbl) { const l = document.createElement('span'); l.className = 'cmd-chip-lbl'; l.textContent = lbl; chip.append(l) }
      const hi = document.createElement('span'); hi.className = 'cmd-chip-h plus'; hi.textContent = '+'
      chip.append(lo, val, hi)
      cell.append(chip)
    })
    return cell
  }))
}
$('cmd-toggle').onclick = () => { dealtOpen = !dealtOpen; store.set('biorhythm:dealtOpen', dealtOpen); renderDealt(); renderLastLog() }
// Picking Taken or Dealt also opens the card (the switch's highlight slides across, in style.css)
for (const v of ['taken', 'dealt']) $(`cmd-view-${v}`).onclick = () => {
  cmdView = v; dealtOpen = true
  store.set('biorhythm:cmdView', v); store.set('biorhythm:dealtOpen', true)
  renderDealt(); renderLastLog() // the card's height changed: the Log line may (no longer) fit
}
bindHold($('dealt-grid'), e => {
  const chip = e.target.closest('.cmd-chip[data-id]')
  if (!chip || !me) return null
  const r = chip.getBoundingClientRect()
  const sign = e.clientX < r.left + r.width / 2 ? -1 : 1
  const {id} = chip.dataset, i = +chip.dataset.i
  return n => { sendOp(id, {kind: 'cmd', src: selfUserId, i, d: sign * n}); navigator.vibrate?.(8) }
})

export function updateStatus() {
  if (!room) return
  const users = onlineUsers().size
  // A table display counts as company: its own seats are players too
  const table = onlineTables() > 0
  const down = networkDown()
  const live = !down && (users > 0 || table)
  $('status-dot').classList.toggle('live', live)
  $('status-dot').classList.toggle('down', down)
  // Player count sits in the code chip so the top bar fits small phones
  $('peer-count').textContent = live ? `${users + 1 + (table ? allTableSeats().length : 0)}` : ''
  renderOthers() // sets the spinners round the dot too (see showStatus)
}
// Where this phone (or table) stands with the game, most important first. The header's dot and
// the connection page's explanation both read it, so they always agree. kind:
//   down        no way to reach anyone (offline, or no connection to the game server)
//   connecting  reaching the game server (a new game isn't made until the server has agreed)
//   sending     my changes on their way to the server
//   live        connected, with other phones (or a table display) in the game
//   waiting     connected, and nobody else is here yet
export function connectionState() {
  const phones = onlineUsers(), tables = onlineTables()
  const live = phones.size > 0 || tables > 0
  const down = networkDown()
  const kind = down ? 'down' : room?.isReady?.() === false ? 'connecting'
    : St.sending() ? 'sending' : live ? 'live' : 'waiting'
  // rewind: a reset or revert of mine is waiting to be sent (shown on the dot even when down)
  return {kind, phones: phones.size, tables, offline: navigator.onLine === false, rewind: St.rewindPending()}
}
// The status can change with nothing to redraw (a connection drops, the game is made on the
// server): keep the dot current, as the connection page keeps its explanation
setInterval(() => { if (me && !tableMode) showStatus() }, 500)
// The top bar's one line of status
function showStatus() {
  const {kind, rewind} = connectionState()
  // No words in the header, not even "No connection" (it's crowded): the status is on the dot,
  // and tapping the code explains it (the connection page, over the QR code)
  // Spinners round the dot (they take no room in the header): green while sending, grey and
  // slow while connecting or waiting for anyone else to join
  const waiting = kind === 'waiting' || kind === 'connecting'
  $('status-dot').classList.toggle('sending', kind === 'sending' || (kind === 'down' && rewind))
  $('status-dot').classList.toggle('waiting', waiting)
  $('share').setAttribute('aria-label', 'Show room code and connection' + (kind === 'sending' ? ' (sending changes)' : waiting ? ' (waiting for players)' : ''))
}

// ---------- Commander damage ----------
// Box under my life: one chip per opponent showing damage their commander(s) dealt me.
// Damage from my own commander (an opponent took it and hit me with it: it still counts towards
// 21) is rare, so it takes little room until wanted: a one-line link under the tiles adds a "Mine"
// tile, which then stays while it's above 0 (or, at 0, for the rest of that game: another game, or
// a reset, starts without it).
let mineShown = null // the game it was added in
const gameKey = () => `${St.S.code}:${St.S.game?.id ?? ''}`
const mineVisible = () => mineShown === gameKey() || (me?.cmd?.[selfUserId] ?? []).some(v => v > 0)
function mineLink() {
  const add = document.createElement('button')
  add.type = 'button'
  add.className = 'cmd-mine-add'
  add.textContent = '+ from my own commander'
  add.onclick = () => { mineShown = gameKey(); renderCmdBox() }
  return add
}
export function renderCmdBox() {
  const box = $('me-cmdbox')
  const all = {...allPlayers()}
  // The table's own seats (players without a phone) can deal commander damage too
  for (const t of allTableSeats()) if (!all[t.id]) all[t.id] = {name: t.name, color: t.color, commanders: 1, cmdNames: []}
  const ids = aroundTable(Object.keys(all).filter(id => id !== selfUserId && all[id]))
  box.hidden = !ids.length
  renderDealt() // the card it sits in shows when there's anyone to take damage from, and warns near lethal
  if (!ids.length) return
  const title = document.createElement('div')
  title.className = 'cmdbox-title'
  title.textContent = 'Commander damage'
  const mine = mineVisible()
  if (mine) all[selfUserId] = {name: 'Mine', color: me.color, commanders: me.commanders, cmdNames: me.cmdNames}
  // Then anyone removed whose damage still counts towards 21 (greyed, named as the Log had them)
  const gone = goneSources(me, new Set([selfUserId, ...ids]))
  for (const [id, r] of gone) all[id] = r
  const shown = [...ids, ...(mine ? [selfUserId] : []), ...gone.map(([id]) => id)]
  // One cell per opponent, in the order of their cards above, and with four or more opponents in
  // the same columns too. A partner opponent's cell has a row per commander. Each row: tap left −1,
  // right +1, hold ±5. Mine (and a removed player's) is one more column on the row, so three
  // opponents don't wrap onto two rows, though the tiles are then narrower than the cards; with
  // four or more opponents, in rows lined up with their cards, a row of its own under them.
  const spans = rowSpans(ids.length)
  box.style.setProperty('--cols', spans ? 6 : Math.max(1, shown.length))
  box.replaceChildren(title, ...shown.map((id, k) => {
    const p = all[id]
    const count = p.commanders === 2 ? 2 : 1
    const cell = document.createElement('div')
    if (spans) cell.style.gridColumn = k >= ids.length ? '1 / -1' : `span ${spans[k]}`
    cell.className = 'cmd-cell' + (count === 2 ? ' two' : '') + (id === selfUserId ? ' mine' : '') + (p.gone ? ' gone' : '')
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
      chip.setAttribute('aria-label', `Commander damage from ${id === selfUserId ? 'my own commander' : p.name}${count === 2 ? (i ? ' B' : ' A') : ''}: ${v}`)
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
  }), ...(mine ? [] : [mineLink()]))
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
