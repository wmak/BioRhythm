// Touch input helpers shared by every screen: tap or hold a control, pick one of a row of buttons.
import {$, HOLD_MS, HOLD_REPEAT_MS, HOLD_STEP} from './env.js'

export function bindSeg(el, get, set) {
  const paint = () => el.querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.life === get()))
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-life]')
    if (b) { set(+b.dataset.life); paint() }
  })
  paint()
  return paint
}
export const tileTap = (box, angle, apply) => bindHold(box, e => {
  const tile = e.target.closest('.ctr')
  if (!tile || e.target.closest('.poison-start')) return null
  const r = tile.getBoundingClientRect()
  const a = angle() * Math.PI / 180
  const vx = e.clientX - (r.left + r.width / 2), vy = e.clientY - (r.top + r.height / 2)
  const sign = vx * Math.cos(a) + vy * Math.sin(a) < 0 ? -1 : 1
  const tax = tile.id.match(/tax(\d)$/)
  return () => apply(tax ? {kind: 'tax', i: +tax[1], d: 2 * sign} : {kind: 'poison', d: sign})
})
// Tap for 1, hold for HOLD_STEP repeated. One finger at a time, unless multi: then each finger
// holds on its own (the table phone, where several people tap their own seats at once).
export function bindHold(el, pick, {multi = false} = {}) {
  const holds = new Map() // finger (pointerId, null if unknown) -> {apply, held, holdTimer, repeatTimer}
  const stop = h => { clearTimeout(h.holdTimer); clearInterval(h.repeatTimer) }
  // The hold a finger's up or cancel ends: its own, or any if either side doesn't say which finger
  const find = e => {
    const k = e.pointerId ?? null
    if (holds.has(k)) return k
    if (k == null && holds.size) return holds.keys().next().value
    return holds.has(null) ? null : undefined
  }
  el.addEventListener('pointerdown', e => {
    if (holds.size && !multi) return // already holding with another finger
    const apply = pick(e)
    if (!apply) return
    const k = e.pointerId ?? null
    if (holds.has(k)) stop(holds.get(k))
    e.preventDefault()
    const h = {apply, held: false, repeatTimer: null}
    h.holdTimer = setTimeout(() => {
      h.held = true
      apply(HOLD_STEP)
      h.repeatTimer = setInterval(() => apply(HOLD_STEP), HOLD_REPEAT_MS)
    }, HOLD_MS)
    holds.set(k, h)
  })
  window.addEventListener('pointerup', e => {
    const k = find(e)
    if (k === undefined) return
    const h = holds.get(k)
    holds.delete(k)
    stop(h)
    if (!h.held) h.apply(1)
  })
  window.addEventListener('pointercancel', e => {
    const k = find(e)
    if (k === undefined) return
    stop(holds.get(k))
    holds.delete(k)
  })
  el.addEventListener('contextmenu', e => e.preventDefault())
}
