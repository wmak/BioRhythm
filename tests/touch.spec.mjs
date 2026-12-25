import {test, expect} from '@playwright/test'
import {card, host, join, myLife, phone, table, track} from './helpers.mjs'

// Real fingers, several at once, as the browser reports them (Playwright's own taps are one finger
// at a time and never slide). Hold timings are real in tests.

// Fingers on a script, all on one clock: {x, y, from, len, dx, dy, by}: down at from ms, sliding by
// dx, dy (all the time, or within by ms and then still) until it lifts len ms later
async function fingers(page, list) {
  const cdp = await page.context().newCDPSession(page)
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints})
  const down = new Map(), t0 = Date.now()
  const todo = list.map((f, i) => ({dx: 0, dy: 0, ...f, id: i + 1}))
  while (todo.some(f => !f.done)) {
    const now = Date.now() - t0
    for (const f of todo.filter(f => !f.done && now >= f.from)) {
      const g = Math.min(1, (now - f.from) / (f.by ?? f.len))
      if (!f.on) { f.on = true; down.set(f.id, {x: f.x, y: f.y, id: f.id}); await send('touchStart', [...down.values()]) }
      else if ((f.dx || f.dy) && !f.there) { f.there = g === 1; down.set(f.id, {x: f.x + f.dx * g, y: f.y + f.dy * g, id: f.id}); await send('touchMove', [...down.values()]) }
      if (now >= f.from + f.len) { f.done = true; const up = down.get(f.id); down.delete(f.id); await send('touchEnd', [up]) }
    }
    await page.waitForTimeout(10)
  }
  await cdp.detach()
}

// A table display on a touch screen lying flat, with Ann's and Ben's phones in its first two seats
async function tableOfTwo(browser, {width = 844, height = 390} = {}) {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a, {life: 40})
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  const context = await track(await browser.newContext({viewport: {width, height}, hasTouch: true, isMobile: true, reducedMotion: 'reduce'}))
  const t = await context.newPage()
  t.on('pageerror', err => { throw err })
  await table(t, code)
  for (const name of ['Ann', 'Ben']) await expect(t.locator('#seats .seat', {hasText: name})).toBeVisible()
  // Where the − (or +) half of someone's seat is, as they see it
  const half = (name, side) => middle(t.locator('#seats .seat', {hasText: name}).locator(`.seat-h.${side}`))
  return {a, b, t, half}
}
const lifeOf = async page => +(await myLife(page).textContent())
// The middle of an element. (The seats are redrawn on every change: read again if one goes just then)
async function middle(locator) {
  let box = null
  await expect.poll(async () => { box = await locator.boundingBox({timeout: 500}).catch(() => null); return !!box }).toBe(true)
  return {x: box.x + box.width / 2, y: box.y + box.height / 2}
}
// Nothing changes a life any more: the same now and more than two hold steps later
async function settled(page) {
  await page.waitForTimeout(500)
  const life = await lifeOf(page)
  await page.waitForTimeout(900)
  expect(await lifeOf(page)).toBe(life)
  return life
}

test('table: a hold ends when its finger lifts, whatever the browser did with the touch meanwhile', async ({browser}) => {
  const {a, t, half} = await tableOfTwo(browser)
  // (as on a control the browser may take a slide from for scrolling: when Ben's finger slides, it
  // takes over both touches, and tells Ann's seat, redrawn by her own hold since)
  await t.addStyleTag({content: '.seats, .seats * { touch-action: manipulation !important }'})
  const start = await lifeOf(a)
  await fingers(t, [
    {...await half('Ann', 'minus'), from: 0, len: 1500, dx: 2, by: 160},
    {...await half('Ben', 'minus'), from: 700, len: 400, dx: 45},
  ])
  expect(await settled(a)).toBeLessThan(start)
})

test('table: a finger that slides during its hold never stops the others\' taps', async ({browser}) => {
  const {a, b, t, half} = await tableOfTwo(browser)
  const ben = await half('Ben', 'plus')
  await fingers(t, [
    {...await half('Ann', 'minus'), from: 0, len: 2400, dx: 60},
    ...[1000, 1400, 1800].map(from => ({...ben, from, len: 60})),
  ])
  await expect(myLife(b)).toHaveText('43')
  expect(await settled(a)).toBeLessThanOrEqual(25)
})

test('table: a swipe over a seat, or over its ⚔ button, is not a tap; a small slide is', async ({browser}) => {
  const {a, t, half} = await tableOfTwo(browser)
  const more = () => middle(t.locator('#seats .seat', {hasText: 'Ann'}).locator('.seat-more, .cmd-map-slot').first())
  await fingers(t, [{...await half('Ann', 'minus'), from: 0, len: 150, dx: 70}])
  await fingers(t, [{...await more(), from: 0, len: 150, dx: 70}])
  await expect(t.locator('#seat-overlay')).toBeHidden()
  await fingers(t, [{...await half('Ann', 'minus'), from: 0, len: 150, dx: 15}])
  await expect(myLife(a)).toHaveText('39')
  await fingers(t, [{...await more(), from: 0, len: 60}])
  await expect(t.locator('#seat-overlay')).toBeVisible()
})

test('table: two people\'s hands on their seats never zoom the page', async ({browser}) => {
  const {t, half} = await tableOfTwo(browser, {width: 1080, height: 810})
  // Safari ignores user-scalable=no, so it's taken out here too
  await t.evaluate(() => { const m = document.querySelector('meta[name=viewport]'); m.content = m.content.replace(', user-scalable=no', '') })
  const [ann, ben] = [await half('Ann', 'minus'), await half('Ben', 'plus')]
  const out = Math.sign(ben.x - ann.x) || 1
  await fingers(t, [{...ann, from: 0, len: 900, dx: -60 * out}, {...ben, from: 60, len: 840, dx: 60 * out}])
  expect(await t.evaluate(() => visualViewport.scale)).toBe(1)
})

test('a held mouse button stops counting when the window is left', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a, {life: 40})
  const box = await a.locator('#tap-minus').boundingBox()
  await a.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await a.mouse.down()
  await expect.poll(() => lifeOf(a)).toBeLessThan(40)
  await a.evaluate(() => window.dispatchEvent(new Event('blur'))) // (the button is let go in another window: no up comes)
  await settled(a)
  await a.mouse.up()
  // and the next tap counts as one
  const life = await lifeOf(a)
  await a.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(myLife(a)).toHaveText(String(life - 1))
})
