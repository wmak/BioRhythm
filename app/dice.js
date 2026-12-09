// Dice, coin flips and random picks (including who goes first), shown on every phone at once.
import {clamp} from '../rules.js'
import {$, cleanColor, cleanText, listOfIds, ms, store} from './env.js'
import {allHists, allPlayers, allTableSeats, isObj} from './peers.js'
import {game, hist, logMine, me, nextStamp, publish, put, roomCode, saneStamp, selfUserId, setGame} from './sync.js'
import {locals, logTable, seats, tableEvents, tableMode} from './table.js'

// ---------- Random first player ----------
// One phone (or the table) picks; the pick goes into the shared game state so every phone
// and the table show the same result at the same moment.
export let firstSeen = 0 // kept (per room) so a refresh doesn't replay the pick
// ---------- Dice and random picks ----------
// The die button opens a sheet: roll a coin or die, pick a random opponent, or a random player.
// Every result goes into the shared game state, so all phones and the table show the same one
// at the same moment, and the roller's Log records it.
export const rand = n => crypto.getRandomValues(new Uint32Array(1))[0] % n
export const myRollName = () => tableMode ? 'Table' : me?.name ?? 'Someone'
export function anyLifeChanged() {
  return Object.values(allHists()).some(list => list.some(e => !e.p && ['l', 'c', 'v'].includes(e.k)))
}
export function openRng() {
  $('menu-sheet').close()
  $('rng-who').hidden = true
  $('rng-sheet').showModal()
}
export function shareRoll(roll) {
  if (!game) return
  // Newer than the last roll or pick seen, even if that phone's clock runs ahead of mine:
  // otherwise every phone (mine too) would take this one for an old roll and skip it
  roll = {...roll, at: nextStamp(Math.max(rollSeen, firstSeen))}
  setGame({roll})
  logEvent(roll)
  $('rng-sheet').close()
  showRoll(roll)
}
export function rollDie(sides) {
  const result = sides === 2 ? (rand(2) ? 'Heads' : 'Tails') : 1 + rand(sides)
  shareRoll({kind: 'die', sides, result, by: myRollName(), at: Date.now()})
}
// Everyone at the table, including me and the table's own seats
export function everyone() {
  const list = Object.entries(allPlayers()).map(([id, p]) => ({id, name: p.name, color: p.color}))
  if (tableMode) for (const [id, l] of Object.entries(locals)) list.push({id, name: l.name, color: l.color})
  if (me && !tableMode) list.unshift({id: selfUserId, name: me.name, color: me.color})
  // On a phone, the table's own seats (players without a phone) count too
  if (!tableMode) list.push(...allTableSeats())
  return list
}
// mode 'any': anyone. mode 'opp': anyone except the asker (who's asking is chosen first)
export function pickPlayer(mode, asker) {
  const list = everyone().filter(p => mode !== 'opp' || p.id !== asker?.id)
  if (!list.length) return
  const pick = list[rand(list.length)]
  const label = mode === 'any' && !anyLifeChanged() ? 'goes first' : 'picked'
  shareRoll({kind: 'pick', mode, ...pick, label, asker: asker?.name, ids: list.map(p => p.id), names: list.map(p => p.name), by: myRollName(), at: Date.now()})
}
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
// The roller's Log gets a line for it
export function logEvent(roll) {
  const txt = roll.kind === 'die'
    ? `${roll.by} ${roll.sides === 2 ? 'flipped a coin' : 'rolled d' + roll.sides}: ${roll.result}`
    : roll.mode === 'opp' ? `Random opponent for ${roll.asker}: ${roll.name}` : `${roll.by} picked a random player: ${roll.name}`
  const e = {t: roll.at, d: 0, af: me?.life ?? 0, by: roll.by, k: 'x', txt}
  if (tableMode) { logTable(e); put(hist, tableEvents.map(x => ({...x}))) }
  else if (me) { logMine(e); publish() }
}
export let rollSeen = 0
// Per room, so a bad value in one room can never switch off rolls in another (M1)
export const seenKey = what => `biorhythm:${what}Seen:${roomCode}`
export function loadSeen() {
  const ok = v => saneStamp(v) ? v : 0
  rollSeen = ok(store.get(seenKey('roll'), 0))
  firstSeen = ok(store.get(seenKey('first'), 0))
}
export function showRoll(roll) {
  if (!isObj(roll) || !saneStamp(roll.at) || roll.at <= rollSeen) return
  rollSeen = roll.at
  store.set(seenKey('roll'), rollSeen)
  roll = {...roll, by: cleanText(roll.by), sides: clamp(roll.sides, 2, 100), result: cleanText(String(roll.result ?? ''), 20),
    name: cleanText(roll.name), asker: cleanText(roll.asker), color: cleanColor(roll.color), ids: listOfIds(roll.ids)}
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
  }, ms(650))
  showRoll.timer = setTimeout(() => { box.hidden = true }, ms(3200))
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
  if (!isObj(first) || !saneStamp(first.at) || first.at <= firstSeen) return
  firstSeen = first.at
  store.set(seenKey('first'), firstSeen)
  first = {...first, name: cleanText(first.name), by: cleanText(first.by), asker: cleanText(first.asker), label: cleanText(first.label),
    color: cleanColor(first.color), id: cleanText(first.id, 64), ids: listOfIds(first.ids)} // L1: ids is always a list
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
