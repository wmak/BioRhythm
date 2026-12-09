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
export function bindHold(el, pick) {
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
