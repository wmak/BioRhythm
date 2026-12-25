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
// A finger that slid this far before it lifted was swiping, not tapping. Where the browser takes
// slides for scrolling it cancels them itself; on the table's seats it leaves them to us (see
// touch-action in style.css).
const SWIPE_PX = 40
const slid = (e, from) => Math.hypot(e.clientX - from.x, e.clientY - from.y) >= SWIPE_PX
export const swiped = (e, from) => ['touch', 'pen'].includes(e.pointerType) && slid(e, from)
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
    if ((holds.size || cancelled.size) && !multi) return // already holding with another finger
    const apply = pick(e)
    if (!apply) return
    const k = e.pointerId ?? null
    if (holds.has(k)) stop(holds.get(k))
    e.preventDefault()
    const h = {apply, held: false, repeatTimer: null, x: e.clientX, y: e.clientY}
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
    if (!h.held && !swiped(e, h)) h.apply(1)
  })
  // A finger that moves a little is taken by the browser as the start of a pan (touch-action:
  // manipulation), which cancels the pointer though nothing scrolls (and Firefox cancels a long
  // press). The finger is still on the control: its tap or hold goes on until the finger lifts
  // (touchend), unless something did scroll or it slid well away (a swipe, not a tap).
  window.addEventListener('pointercancel', e => {
    const k = find(e)
    if (k === undefined) return
    const h = holds.get(k)
    holds.delete(k)
    if (e.pointerType === 'touch' && h.tid !== undefined) cancelled.add(h)
    else stop(h)
  })
  const cancelled = new Set()
  const drop = () => { for (const h of cancelled) stop(h); cancelled.clear() }
  const away = (t, h) => Math.hypot(t.clientX - h.x, t.clientY - h.y)
  // Which touch is which hold's finger: the one that went down where it did
  el.addEventListener('touchstart', e => {
    for (const t of e.changedTouches) {
      const h = [...holds.values()].filter(h => h.tid === undefined).reduce((best, h) => !best || away(t, h) < away(t, best) ? h : best, null)
      if (h) h.tid = t.identifier
      // A touch's end goes to the element it started on, and never reaches window if a redraw has
      // removed that element (cards and chips are rebuilt on every change): hear it there too
      t.target.addEventListener('touchend', touchEnd)
      t.target.addEventListener('touchcancel', touchCancel)
    }
  }, {passive: true})
  // A hold still running when its finger's touch ends never heard its up or cancel (a redraw had
  // removed the element it went to): it ends here too, or it would go on with nobody touching
  const mine = t => {
    const lost = [...holds].find(([, h]) => h.tid === t.identifier)
    if (lost) { holds.delete(lost[0]); return lost[1] }
    return [...cancelled].find(h => h.tid === t.identifier)
  }
  function touchEnd(e) {
    for (const t of e.changedTouches) {
      const h = mine(t)
      if (!h) continue
      cancelled.delete(h)
      stop(h)
      if (!h.held && !slid(t, h)) h.apply(1)
    }
  }
  function touchCancel(e) { for (const t of e.changedTouches) { const h = mine(t); if (h) { cancelled.delete(h); stop(h) } } }
  window.addEventListener('touchend', touchEnd)
  window.addEventListener('touchcancel', touchCancel)
  window.addEventListener('scroll', drop, true)
  // Gone from the page: another window with a mouse button still held (its up goes there; a touch
  // ends where it began), or the screen off. No up may ever come, so nothing goes on.
  const gone = which => { drop(); for (const [k, h] of holds) if (which(h)) { stop(h); holds.delete(k) } }
  window.addEventListener('blur', () => gone(h => h.tid === undefined))
  document.addEventListener('visibilitychange', () => gone(() => true))
  el.addEventListener('contextmenu', e => e.preventDefault())
}
