// Dice, coin flips and random picks (including who goes first), shown on every phone at once.
// The server rolls and picks (server/game.js), so everyone sees the same result; each phone shows
// a roll or pick it hasn't shown yet, if it's recent.
import {$, cleanColor, ms, store} from './env.js'
import {ROLL_DICE_MAX, SPIN_MIN_MS, SPIN_MS} from '../server/rules.js'
import {allPlayers, allTableSeats} from './peers.js'
import * as St from './store.js'
import {me, roomCode, selfUserId} from './sync.js'
import {seats, tableMode} from './table.js'

export const rand = n => crypto.getRandomValues(new Uint32Array(1))[0] % n
// Opened from the Menu, the sheet stays open while rolling: each result shows in it (the same box
// that otherwise covers the screen), and each roll while it's open spins faster than the last, so
// someone rolling a lot doesn't wait. From the header's die, a roll closes it as before.
let rngStay = false, rngRolls = 0
const rollHome = {parent: $('roll-show').parentNode, next: $('roll-show').nextSibling}
// Over the screen the box is a popover, in the top layer like the sheets (modal dialogs), so a
// roll shows over any sheet that's open. Shown again each time, to come above the newest sheet;
// and while a sheet is open, from inside it (outside an open sheet nothing can be tapped, and a
// tap meant for the box would go to the sheet under it). Back home when that sheet closes.
function overAll(box) {
  if (box.classList.contains('inline') || !box.showPopover) return
  // The sheet on top: the one that has the focus (sheets under it are inert, and opening one moves
  // the focus into it); DOM order isn't stacking order (an ask sheet opens over the menu)
  const modal = d => { try { return d.matches(':modal') } catch { return true } }
  const focused = document.activeElement?.closest?.('dialog[open]')
  const sheet = focused && modal(focused) ? focused : [...document.querySelectorAll('dialog[open]')].filter(modal).at(-1)
  if (sheet && box.parentNode !== sheet) sheet.append(box)
  else if (!sheet && box.parentNode !== rollHome.parent) rollHome.parent.insertBefore(box, rollHome.next)
  try { if (box.matches(':popover-open')) box.hidePopover(); box.showPopover() } catch {}
}
document.addEventListener('close', e => {
  const box = $('roll-show')
  if (box.parentNode !== e.target || box.classList.contains('inline')) return
  rollHome.parent.insertBefore(box, rollHome.next)
  if (!box.hidden) overAll(box)
}, true)
export function openRng(stay = false) {
  $('menu-sheet').close()
  $('rng-who').hidden = true
  rngStay = stay
  rngRolls = 0
  const box = $('roll-show')
  if (stay) {
    clearTimeout(showRoll.timer)
    box.hidden = true
    box.classList.add('inline')
    box.removeAttribute('popover')
    $('rng-sheet').insertBefore(box, $('rng-dice').previousElementSibling)
  }
  $('rng-sheet').showModal()
}
$('rng-sheet').addEventListener('close', () => {
  const box = $('roll-show')
  if (!box.classList.contains('inline')) return
  rngStay = false
  box.classList.remove('inline')
  box.hidden = true
  box.setAttribute('popover', 'manual')
  rollHome.parent.insertBefore(box, rollHome.next)
})
// How long a die spins: shorter for each roll made while the sheet stays open. It goes with the
// roll, so every phone spins as long as the one that rolled.
const spinMs = () => rngStay ? Math.max(SPIN_MIN_MS, Math.round(SPIN_MS * .7 ** Math.max(0, rngRolls - 1))) : SPIN_MS
// How many dice (or coins) a roll is: chosen in the sheet, kept while the app is open
let rngCount = 1
const rollName = (sides, count = 1) => sides === 2 ? (count > 1 ? `${count} coins` : 'Coin') : `${count > 1 ? count : ''}d${sides}`
function paintCount() {
  $('rng-count').textContent = rngCount
  $('rng-count-minus').disabled = rngCount <= 1
  $('rng-count-plus').disabled = rngCount >= ROLL_DICE_MAX
  for (const b of document.querySelectorAll('#rng-dice button[data-sides]')) b.querySelector('span').textContent = rollName(+b.dataset.sides, rngCount)
}
$('rng-count-minus').onclick = () => { rngCount = Math.max(1, rngCount - 1); paintCount() }
$('rng-count-plus').onclick = () => { rngCount = Math.min(ROLL_DICE_MAX, rngCount + 1); paintCount() }
paintCount()
export function rollDie(sides) {
  if (rngStay) rngRolls++
  const spin = spinMs()
  St.control({type: 'roll', sides, ...(rngCount > 1 ? {count: rngCount} : {}), ...(spin < SPIN_MS ? {spin} : {})})
  if (!rngStay) $('rng-sheet').close()
  showWait()
}
// Everyone at the table, including me and the table's own seats (players without a phone)
export function everyone() {
  const list = Object.entries(allPlayers()).map(([id, p]) => ({id, name: p.name, color: p.color}))
  if (me && !tableMode) list.unshift({id: selfUserId, name: me.name, color: me.color})
  list.push(...allTableSeats().map(t => ({id: t.id, name: t.name, color: t.color})))
  return list
}
// mode 'any': anyone. mode 'opp': anyone except the asker (who's asking is chosen first)
export function pickPlayer(mode, asker) {
  St.control({type: 'pick', mode, ...(asker ? {asker: asker.id} : {})})
  $('rng-sheet').close()
  showWait()
}
// Too many rolls (or resets, reverts) at once: the server lets in rolls one a second (resets one
// every few seconds), and my phone sends it again then. Said on screen, with how long, rather than nothing happening (a
// press meanwhile is the same roll, the die chosen last).
const WAIT_WHAT = {reset: 'New game', revert: 'Going back', restore: 'Undo new game', pick: 'Random player'}
function showWait() {
  const w = St.heldBack()
  if (!w) return
  const box = $('roll-show')
  clearInterval(showRoll.spin); clearTimeout(showRoll.stop); clearTimeout(showRoll.timer); clearInterval(showWait.tick)
  $('roll-what').textContent = w.type === 'roll' ? rollName(w.sides, w.count) : WAIT_WHAT[w.type] ?? ''
  setRollV('…')
  $('roll-dice').hidden = true
  box.hidden = false
  overAll(box)
  box.classList.remove('done')
  box.dataset.wait = '1'
  const paint = () => {
    const now = St.heldBack()
    if (box.dataset.wait !== '1') { clearInterval(showWait.tick); return }
    if (!now) {
      // Gone again: its result replaces this when it lands (else this goes by itself)
      clearInterval(showWait.tick)
      $('roll-by').textContent = ''
      showRoll.timer = setTimeout(() => { if (box.dataset.wait === '1') { box.hidden = true; delete box.dataset.wait } }, ms(3200))
      return
    }
    $('roll-by').textContent = `Too many at once · goes in ${Math.ceil(now.inMs / 1000)} s`
  }
  paint()
  showWait.tick = setInterval(paint, 250)
}
St.onChange(what => { if (what === 'busy') showWait() })
// "Random opponent": first say who's asking (my own name is already chosen on my phone)
export let rngAsker = null
export function openWho() {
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

// The newest roll or pick, once per phone (per game code, so a refresh doesn't replay it). Kept
// with the game it's in (its id, new at every reset): a game made again under the same code (the
// local server restarted, or a code used again a day later) numbers from the start again, and a
// number alone would take its rolls and picks for ones already shown.
const seenKey = () => `biorhythm:shown:${roomCode}`
export function showNews() {
  const n = St.S.game?.roll, game = St.S.game?.id ?? null
  if (!Number.isInteger(n) || !roomCode) return
  const seen = store.get(seenKey(), null)
  // (a plain number: kept before the game was; its game isn't known, so it's taken as another)
  if (seen?.game === game && n <= seen.n) return
  store.set(seenKey(), {game, n})
  const e = St.S.log.find(x => x.n === n && !x.p)
  if (!e?.roll) return
  const age = St.serverNow() - e.at
  if (age > 20000) return // an old one, e.g. seen when joining later
  const at = Date.now() - age // when it happened, by this phone's clock
  const name = id => id === selfUserId && me ? me.name : St.S.players[id]?.name ?? ''
  const by = St.S.players[e.by]?.kind === 'table' ? 'Table' : name(e.by) || e.bn
  const r = e.roll
  if (r.kind === 'pick') {
    showFirst({id: r.id, ids: Array.isArray(r.ids) ? r.ids : [], label: r.label, mode: r.mode, asker: name(r.asker) || r.an,
      name: name(r.id) || r.name, color: cleanColor(St.S.players[r.id]?.color), by, at})
  } else showRoll({sides: r.sides, count: r.count ?? 1, results: r.results, result: r.result, by, seed: `${St.S.game?.run ?? ''}:${n}`,
    spin: r.spin ?? SPIN_MS, at})
}
// The big result, smaller the longer it is (a coin's "Heads", a player's name) so it fits across
function setRollV(text) {
  const v = $('roll-v')
  v.textContent = text
  v.style.setProperty('--chars', Math.max(3, String(text).length))
}
// The numbers a die shows while it spins, the same on every phone: drawn from the roll's place
// in this game's Log (mulberry32, seeded by a hash of it). Never the same number twice running.
export function spinValues(seed, sides, count = 10) {
  let h = 2166136261
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  const next = () => {
    h = h + 0x6D2B79F5 | 0
    let t = Math.imul(h ^ h >>> 15, 1 | h)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
  const out = []
  while (out.length < count) {
    const v = 1 + Math.floor(next() * sides)
    if (v !== out.at(-1) || sides < 2) out.push(v)
  }
  return out
}
export function showRoll(roll) {
  const box = $('roll-show')
  delete box.dataset.wait
  const count = roll.count ?? 1, coin = roll.sides === 2
  $('roll-what').textContent = rollName(roll.sides, count)
  $('roll-by').textContent = roll.by
  $('roll-dice').hidden = true
  box.hidden = false
  overAll(box)
  box.classList.remove('done')
  let k = 0
  // Several: the total spins (for coins, how many Heads), between the lowest and highest it can be
  const low = coin ? 0 : count, high = coin ? count : count * roll.sides
  const spin = count > 1 ? spinValues(roll.seed ?? String(rand(1e9)), high - low + 1).map(v => v - 1 + low) : spinValues(roll.seed ?? String(rand(1e9)), roll.sides)
  const shown = v => count > 1 && coin ? `${v} Heads` : v
  clearInterval(showRoll.spin); clearTimeout(showRoll.timer)
  showRoll.spin = setInterval(() => {
    setRollV(coin && count === 1 ? (k % 2 ? 'Heads' : 'Tails') : shown(spin[k % spin.length]))
    k++
  }, 70)
  clearTimeout(showRoll.stop)
  showRoll.stop = setTimeout(() => {
    clearInterval(showRoll.spin)
    setRollV(shown(roll.result))
    // Each die (each coin) under the total
    if (count > 1 && Array.isArray(roll.results)) {
      $('roll-dice').textContent = roll.results.join(coin ? ' · ' : ' + ')
      $('roll-dice').hidden = false
    }
    box.classList.add('done')
    navigator.vibrate?.(30)
    // Every phone stops at the same moment: the roll's spin after the server rolled it (at, by this
    // phone's clock), so a phone that heard of it later spins for less, not later
  }, Math.max(0, ms(roll.spin ?? SPIN_MS) - Math.max(0, Date.now() - (roll.at ?? Date.now()))))
  // In the sheet it stays until the next roll; over the screen it goes by itself
  if (!box.classList.contains('inline')) showRoll.timer = setTimeout(() => { box.hidden = true }, ms(3200))
}
$('roll-show').onclick = () => {
  if ($('roll-show').classList.contains('inline')) return
  $('roll-show').hidden = true; delete $('roll-show').dataset.wait
}
for (const b of document.querySelectorAll('#rng-dice button[data-sides]')) b.onclick = () => rollDie(+b.dataset.sides)
// On a phone the asker is me, so it picks straight away; only the table asks "Who's asking?"
$('rng-opp').onclick = () => tableMode ? openWho() : pickPlayer('opp', {id: selfUserId, name: me?.name})
$('rng-any').onclick = () => pickPlayer('any')
$('rng-open').onclick = () => openRng()
$('rng-close').onclick = () => $('rng-sheet').close()

// The pick is shown on the players themselves: an outline runs across their cards (or seats
// on the table), slowing down, and stops on whoever goes first, which glows for a few seconds.
export let firstMark = null // {hi: id currently highlighted, win: id that won, until}
export function firstEl(id) {
  if (!id) return null
  if (tableMode) { const k = seats.indexOf(id); return k >= 0 ? document.querySelector(`#seats .seat[data-i="${k}"]`) : null }
  if (id === selfUserId) return $('game').classList.contains('duel-on') ? $('duel-me') : $('me')
  return $('game').classList.contains('duel-on') ? $('duel-opp') : document.querySelector(`#others .other[data-id="${CSS.escape(id)}"]`)
}
// Who goes first stays marked until anything else happens in the game: while the newest line in
// the Log (a change of mine still on its way counts) is a "goes first" pick, as a reset makes.
// Not before the pick's run across the players has had time to end, so it doesn't give it away.
const FIRST_REVEAL_MS = 1900
function standingFirst() {
  const last = St.S.log.at(-1)
  if (last?.k !== 'x' || last.p || last.roll?.kind !== 'pick' || last.roll.label !== 'goes first') return null
  // (the server's Log has only what reached it: a change made here since, still on its way, counts)
  if (St.changedSince(last.at)) return null
  const wait = ms(FIRST_REVEAL_MS) - (St.serverNow() - last.at)
  if (wait > 0) {
    clearTimeout(standingFirst.later)
    standingFirst.later = setTimeout(applyFirstMarks, wait + 20)
    return null
  }
  return last.roll.id
}
export function applyFirstMarks() {
  document.querySelectorAll('.first-hi, .first-win').forEach(el => el.classList.remove('first-hi', 'first-win'))
  document.querySelectorAll('.first-badge').forEach(el => el.remove())
  if (firstMark?.until && Date.now() > firstMark.until) firstMark = null
  // (the run across the players, or its few seconds' glow, come first)
  const mark = firstMark ?? (id => id && {win: id, label: 'goes first'})(standingFirst())
  if (!mark) return
  applyMark(mark)
}
function applyMark(firstMark) {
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
export function showFirst(first) {
  // The winner has no card on this screen (e.g. a seat kept on the table): call it out instead
  if (!firstEl(first.id)) {
    const box = $('roll-show')
    delete box.dataset.wait
    $('roll-what').textContent = first.mode === 'opp' ? `Random opponent for ${first.asker}` : 'Random player'
    setRollV(first.name)
    $('roll-dice').hidden = true
    $('roll-v').style.color = first.color || ''
    $('roll-by').textContent = first.label === 'goes first' ? 'goes first' : `picked by ${first.by}`
    box.hidden = false; box.classList.add('done')
    overAll(box)
    clearTimeout(showRoll.timer)
    showRoll.timer = setTimeout(() => { box.hidden = true; $('roll-v').style.color = '' }, ms(3200))
    return
  }
  const ids = (first.ids?.length ? first.ids : [first.id]).filter(id => firstEl(id))
  if (!ids.length) return
  // About 1.8s: quick steps that slow down, ending on the winner
  const delays = [70, 70, 75, 80, 90, 100, 115, 130, 150, 175, 205, 240, 280].map(ms)
  const winAt = ids.indexOf(first.id)
  const total = delays.length
  const start = ((winAt - total) % ids.length + ids.length) % ids.length
  clearTimeout(showFirst.timer)
  let step = 0
  const next = () => {
    // A window in the background runs its timers slowly; never let the reveal run late
    if (step < total && Date.now() - first.at > ms(1900)) step = total
    if (step < total) {
      firstMark = {hi: ids[(start + step) % ids.length]}
      applyFirstMarks()
      showFirst.timer = setTimeout(next, delays[step++])
    } else {
      firstMark = {win: first.id, label: first.label || 'goes first', until: Date.now() + ms(3200)}
      applyFirstMarks()
      navigator.vibrate?.([40, 60, 40])
      showFirst.timer = setTimeout(() => { firstMark = null; applyFirstMarks() }, ms(3300))
    }
  }
  next()
}
$('menu-first').onclick = () => openRng(true)
