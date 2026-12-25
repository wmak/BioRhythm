import {test, expect} from '@playwright/test'
import {card, host, join, myLife, phone, tapHalf} from './helpers.mjs'

// A connection attempt that nothing answers: a captive portal, or a router with no way out, takes
// it and stays silent. The browser would wait for minutes.

test('a reconnect that nothing answers is given up on: the phone is back once the network is, and its taps count', async ({browser}) => {
  // __hole: new connections go nowhere, and never hear so
  const a = await phone(browser, 'Ann', {init: () => {
    window.WebSocket = new Proxy(window.WebSocket, {construct: (Real, args) => {
      if (!window.__hole) return Reflect.construct(Real, args)
      window.__lost = (window.__lost ?? 0) + 1
      return {readyState: 0, close() {}, send() { throw new Error('still connecting') }}
    }})
  }})
  const b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(b, 'Ann')).toBeVisible()
  // Ann's connection drops, and the next goes nowhere
  await a.evaluate(() => { window.__offline = true })
  await expect(card(b, 'Ann')).toHaveClass(/offline/)
  await a.evaluate(() => { window.__hole = true; window.__offline = false })
  await expect.poll(() => a.evaluate(() => window.__lost)).toBeGreaterThan(0)
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await expect(myLife(a)).toHaveText('18')
  await a.evaluate(() => { window.__hole = false })
  await expect(card(b, 'Ann').locator('.l')).toHaveText('18')
  await expect(card(b, 'Ann')).not.toHaveClass(/offline/)
})

// The connection by itself, at real speed on a clock the test moves. Its sockets are the test's:
// window.socks, each with when it was made (at, in seconds) and what became of it.
async function alone(page) {
  await page.clock.install({time: new Date('2026-01-01T20:00:00Z')})
  await page.goto('/release.js') // (any page of the site: only the module is used)
  await page.clock.pauseAt(new Date('2026-01-01T21:00:00Z')) // (it runs by itself until then)
  await page.evaluate(async () => {
    const t0 = Date.now()
    window.socks = []
    window.WebSocket = class {
      constructor() { this.at = Math.round((Date.now() - t0) / 100) / 10; this.sent = []; this.closed = false; window.socks.push(this) }
      send(t) { this.sent.push(t) }
      close() { this.closed = true }
    }
    const {joinServerRoom} = await import('/app/serverroom.js')
    window.room = joinServerRoom({url: 'ws://nowhere', code: 'ABCDEF'})
  })
  return {
    pass: s => page.clock.runFor(s * 1000),
    made: () => page.evaluate(() => window.socks.map(s => s.at)),
    // Connecting or open now: never more than one
    left: () => page.evaluate(() => window.socks.filter(s => !s.closed).length),
    wake: () => page.evaluate(() => { window.dispatchEvent(new Event('online')) }),
    answer: () => page.evaluate(async () => { const s = window.socks.at(-1); await s.onopen(); return s.sent.map(t => JSON.parse(t).type) }),
  }
}

test('each attempt that nothing answers gets longer, up to half a minute', async ({page}) => {
  const c = await alone(page)
  await c.pass(7.9)
  expect(await c.made()).toEqual([0])
  await c.pass(130)
  // 8 s, 12, 20, then 30 each, with the usual waits between tries (1 s, 2, 5, then 10)
  expect(await c.made()).toEqual([0, 9, 23, 48, 88, 128])
  expect(await c.left()).toBe(1)
})

test('a slow network still gets through', async ({page}) => {
  const c = await alone(page)
  await c.pass(23 + 15) // the third attempt, with 15 s gone: past the first two's limits
  expect(await c.made()).toEqual([0, 9, 23])
  expect(await c.answer()).toEqual(['hello'])
  await c.pass(15) // and connected, it isn't given up on
  expect(await c.made()).toEqual([0, 9, 23])
  expect(await c.left()).toBe(1)
})

test('waking, or the network coming back, starts a stuck attempt again at once, but leaves one just begun', async ({page}) => {
  const c = await alone(page)
  await c.pass(2)
  await c.wake()
  expect(await c.made()).toEqual([0]) // (just begun: it gets a few seconds more)
  await c.pass(3.5)
  expect(await c.made()).toEqual([0])
  await c.wake()
  expect(await c.made()).toEqual([0, 5.5])
  // Woken with an attempt just begun that then gets nowhere: started again a few seconds later
  await c.pass(1)
  await c.wake()
  await c.pass(4)
  expect(await c.made()).toEqual([0, 5.5, 10.5])
  expect(await c.left()).toBe(1)
  // Closed: nothing more is tried
  await page.evaluate(() => window.room.close())
  await c.pass(120)
  expect((await c.made()).length).toBe(3)
  expect(await c.left()).toBe(0)
})
