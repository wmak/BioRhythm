// ?debug (from the local demo server only, see env.js): a readout of the page's size, the
// phone's safe areas and the last few events, to see what a phone's bars do to the layout (full
// screen, the first tap after it). Taps go through it.
const box = document.createElement('pre')
box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:99999;margin:0;padding:6px 8px;' +
  'background:rgba(0,0,0,.85);color:#0f0;font:11px/1.3 monospace;border:1px solid #0f0;border-radius:6px;pointer-events:none;white-space:pre'
const probe = document.createElement('div')
probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
  'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
document.body.append(box, probe)

const log = []
const r = el => { if (!el) return '-'; const b = el.getBoundingClientRect(); return `${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)}` }
function paint() {
  const s = getComputedStyle(probe), px = k => Math.round(parseFloat(s[k]) || 0)
  const vv = window.visualViewport
  box.textContent = [
    `inner ${innerWidth}x${innerHeight}  screen ${screen.width}x${screen.height}`,
    `visual ${vv ? Math.round(vv.width) + 'x' + Math.round(vv.height) + ' @' + Math.round(vv.offsetTop) : '-'}`,
    `safe t${px('paddingTop')} r${px('paddingRight')} b${px('paddingBottom')} l${px('paddingLeft')}  no-sab ${document.documentElement.classList.contains('no-sab')}`,
    `full ${!!document.fullscreenElement}  orient ${screen.orientation?.type ?? '-'}`,
    `table ${r(document.getElementById('table'))}`,
    `seats ${r(document.getElementById('seats'))}`,
    ...log,
  ].join('\n')
}
const note = what => {
  const t = new Date(), stamp = `${t.getSeconds()}.${String(t.getMilliseconds()).padStart(3, '0')}`
  log.unshift(`${stamp} ${what} ${innerWidth}x${innerHeight}`)
  log.length = Math.min(log.length, 8)
  paint()
}
for (const ev of ['resize', 'orientationchange']) addEventListener(ev, () => note(ev))
document.addEventListener('fullscreenchange', () => note(document.fullscreenElement ? 'enter full' : 'leave full'))
addEventListener('pointerdown', () => note('tap'), {capture: true})
window.visualViewport?.addEventListener('resize', () => note('vv resize'))
// Changes no event reports (the safe areas): a fresh reading a few times a second
setInterval(paint, 250)
paint()
