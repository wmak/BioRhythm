// Dice, coin flips and random picks (including who goes first), shown on every phone at once.
// The server rolls and picks (server/game.js), so everyone sees the same result; each phone shows
// a roll or pick it hasn't shown yet, if it's recent.
import {$, cleanColor, ms, store} from './env.js'
import {allPlayers, allTableSeats} from './peers.js'
import * as St from './store.js'
import {me, roomCode, selfUserId} from './sync.js'
import {seats, tableMode} from './table.js'

export const rand = n => crypto.getRandomValues(new Uint32Array(1))[0] % n
export function openRng() {
  $('menu-sheet').close()
  $('rng-who').hidden = true
  $('rng-sheet').showModal()
}
export function rollDie(sides) {
  St.control({type: 'roll', sides})
  $('rng-sheet').close()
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
// Too many rolls (or resets, reverts) at once: the server lets in one every few seconds, and my
// phone sends it again then. Said on screen, with how long, rather than nothing happening (a
// press meanwhile is the same roll, the die chosen last).
const WAIT_WHAT = {reset: 'New game', revert: 'Going back', restore: 'Undo new game', pick: 'Random player'}
function showWait() {
  const w = St.heldBack()
  if (!w) return
  const box = $('roll-show')
  clearInterval(showRoll.spin); clearTimeout(showRoll.stop); clearTimeout(showRoll.timer); clearInterval(showWait.tick)
  $('roll-what').textContent = w.type === 'roll' ? (w.sides === 2 ? 'Coin' : `d${w.sides}`) : WAIT_WHAT[w.type] ?? ''
  $('roll-v').textContent = '…'
  box.hidden = false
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

// The newest roll or pick, once per phone (per game code, so a refresh doesn't replay it)
const seenKey = () => `biorhythm:shown:${roomCode}`
export function showNews() {
  const n = St.S.game?.roll
  if (!Number.isInteger(n) || !roomCode || n <= store.get(seenKey(), 0)) return
  store.set(seenKey(), n)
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
  } else showRoll({sides: r.sides, result: r.result, by})
}
export function showRoll(roll) {
  const box = $('roll-show'), v = $('roll-v')
  delete box.dataset.wait
  $('roll-what').textContent = roll.sides === 2 ? 'Coin' : `d${roll.sides}`
  $('roll-by').textContent = roll.by
  box.hidden = false
  box.classList.remove('done')
  let k = 0
  clearInterval(showRoll.spin); clearTimeout(showRoll.timer)
  showRoll.spin = setInterval(() => {
    v.textContent = roll.sides === 2 ? (k++ % 2 ? 'Heads' : 'Tails') : 1 + rand(roll.sides)
  }, 70)
  clearTimeout(showRoll.stop)
  showRoll.stop = setTimeout(() => {
    clearInterval(showRoll.spin)
    v.textContent = roll.result
    box.classList.add('done')
    navigator.vibrate?.(30)
  }, ms(650))
  showRoll.timer = setTimeout(() => { box.hidden = true }, ms(3200))
}
$('roll-show').onclick = () => { $('roll-show').hidden = true; delete $('roll-show').dataset.wait }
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
export function applyFirstMarks() {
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
export function showFirst(first) {
  // The winner has no card on this screen (e.g. a seat kept on the table): call it out instead
  if (!firstEl(first.id)) {
    const box = $('roll-show')
    delete box.dataset.wait
    $('roll-what').textContent = first.mode === 'opp' ? `Random opponent for ${first.asker}` : 'Random player'
    $('roll-v').textContent = first.name
    $('roll-v').style.color = first.color || ''
    $('roll-by').textContent = first.label === 'goes first' ? 'goes first' : `picked by ${first.by}`
    box.hidden = false; box.classList.add('done')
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
$('menu-first').onclick = () => openRng()
