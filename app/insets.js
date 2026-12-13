// Room for the phone's bottom bar (gesture line or buttons). Every screen pads its bottom by
// --sab, which is the browser's env(safe-area-inset-bottom). Some Android browsers (Firefox's
// installed app) report that room even when the page already stops above the bar, so every
// screen got an empty strip at the bottom. On Android this measures where the page ends: if it
// stops above the bottom of the screen by about the bar's height, the bar is outside the page
// and --sab drops to 0 (class no-sab on <html>). A page drawn under the bar keeps the room.
// Chrome does it too, after leaving full screen: the first tap brings the bar back and it starts
// reporting the bar's room (43px on a Pixel) with no resize at all, while the page still stops
// above the bar. So the check also runs whenever the reported room itself changes: the probe below
// is as tall as that room, and a ResizeObserver sees it change.
const ANDROID = /Android/i.test(navigator.userAgent)

const probe = document.createElement('div')
probe.id = 'sab-probe'
probe.style.cssText = 'position: fixed; left: 0; top: 0; width: 0; height: 0; visibility: hidden; pointer-events: none; padding-bottom: env(safe-area-inset-bottom)'

function check() {
  const bar = parseFloat(getComputedStyle(probe).paddingBottom) || 0
  // screen.width/height don't follow the rotation on every browser: take the side that matches
  const landscape = innerWidth > innerHeight
  const screenH = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height)
  const below = screenH - innerHeight // the screen the page doesn't cover (bars, toolbars)
  document.documentElement.classList.toggle('no-sab', bar > 0 && below >= bar * 0.75)
}

if (ANDROID) {
  document.body.append(probe)
  check()
  addEventListener('resize', check)
  // The bar's reported room changing with no resize (its padding is the probe's whole size)
  new ResizeObserver(check).observe(probe, {box: 'border-box'})
  // The installed app's window can settle a moment after start
  setTimeout(check, 500)
  // Full screen hides and shows the bars with an animation that may end after the last resize
  document.addEventListener('fullscreenchange', () => { check(); setTimeout(check, 500) })
}
