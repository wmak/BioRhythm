// Mana and storm: a full-screen tracker of my own, opened from the counters card under my life.
// It stays on this phone (nobody else needs my floating mana), kept through a reload.
import {$, store} from './env.js'
import {bindHold} from './input.js'

const KEY = 'biorhythm:mana'
const MAX = 999
export const COLOURS = [
  {k: 'W', name: 'White'}, {k: 'U', name: 'Blue'}, {k: 'B', name: 'Black'},
  {k: 'R', name: 'Red'}, {k: 'G', name: 'Green'}, {k: 'C', name: 'Colourless'},
]
const blank = () => ({W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, storm: 0})
let pool = {...blank(), ...store.get(KEY, {})}
for (const k of Object.keys(blank())) pool[k] = Number.isInteger(pool[k]) ? Math.max(0, Math.min(MAX, pool[k])) : 0
const save = () => store.set(KEY, pool)

function change(k, d) {
  const v = Math.max(0, Math.min(MAX, pool[k] + d))
  if (v === pool[k]) return
  pool[k] = v
  save()
  render()
  navigator.vibrate?.(8)
}

function render() {
  for (const {k} of COLOURS) $('mana-' + k).querySelector('b').textContent = pool[k]
  $('mana-storm').querySelector('b').textContent = pool.storm
  $('mana-total').textContent = COLOURS.reduce((s, {k}) => s + pool[k], 0)
}

// Tiles: tap the left half for −1, the right half for +1; hold for 5 at a time
for (const el of [$('mana-grid'), $('mana-storm')]) bindHold(el, e => {
  const tile = e.target.closest('[data-m]')
  if (!tile) return null
  const r = tile.getBoundingClientRect()
  const sign = e.clientX < r.left + r.width / 2 ? -1 : 1
  return n => change(tile.dataset.m, sign * n)
})

// Mana empties between steps; storm counts the spells cast this turn
$('mana-empty').onclick = () => { for (const {k} of COLOURS) pool[k] = 0; save(); render() }
$('mana-turn').onclick = () => { pool = blank(); save(); render() }
export function openMana() { render(); $('mana-sheet').showModal() }
$('mana-open').onclick = openMana
render()
