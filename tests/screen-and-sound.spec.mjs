import {test, expect} from '@playwright/test'
import {phone, host, join, table, card, myLife, tapHalf, openMenu, closeSheet, track} from './helpers.mjs'

// What an iPhone allows only once the page has been tapped: keeping the screen on, and sound.

// Safari's rule, which Chromium doesn't have: the page must ask within 5 seconds of a tap, and a
// finger taps as it lifts (pointerup, touchend, click), not as it lands. Once allowed, the page
// may ask for the screen again, and that AudioContext start again, at any time. Both are made up
// here, so no test needs a screen lock or sound hardware. (navigator.userActivation won't do: it
// also counts what a test runs in the page.)
const safari = ({slow}) => {
  let tapAt = -Infinity
  for (const type of ['pointerup', 'touchend', 'click']) window.addEventListener(type, e => { if (e.isTrusted) tapAt = performance.now() }, true)
  const tapped = () => performance.now() - tapAt < 5000
  window.__later = () => { tapAt = -Infinity } // (as if those 5 seconds had passed)

  // hold(): the phone doesn't answer until reply(). slow: held from the start.
  const wake = window.__wake = {asked: 0, locks: [], wait: null, held: () => wake.locks.filter(l => !l.released).length,
    hold: () => { wake.wait = new Promise(r => { wake.reply = r }) }}
  if (slow) wake.hold()
  let once = false
  Object.defineProperty(navigator, 'wakeLock', {value: {request: async () => {
    wake.asked++
    const ok = once || tapped()
    await wake.wait
    if (!ok) throw new DOMException('Permission was denied', 'NotAllowedError')
    once = true
    const lock = Object.assign(new EventTarget(), {released: false, release: async () => {
      if (!lock.released) { lock.released = true; lock.dispatchEvent(new Event('release')) }
    }})
    wake.locks.push(lock)
    return lock
  }}})

  // busy: a promise no sound can start before (a call is on). notes: all the app has asked for;
  // heard: those played to their end (one given to a stopped context isn't: it sounds too late).
  const audio = window.__audio = {all: [], notes: [], busy: null, starts: 0,
    heard: () => audio.notes.filter(n => n.on && n.ctx.currentTime >= n.end).length}
  window.AudioContext = class {
    state = 'suspended'; destination = {}; ran = 0; since = 0; stops = 0; allowed = false; waiting = []
    constructor() { audio.all.push(this) }
    get currentTime() { return (this.ran + (this.state === 'running' ? performance.now() - this.since : 0)) / 1000 }
    resume() {
      this.allowed ||= tapped()
      return new Promise(done => { this.waiting.push(done); if (this.allowed) this.start() })
    }
    async start() {
      const {stops} = this
      if (this.state !== 'running') { await audio.busy; await new Promise(r => setTimeout(r, 40)) }
      if (stops !== this.stops) return // (stopped since)
      if (this.state !== 'running') { this.state = 'running'; this.since = performance.now(); audio.starts++ }
      for (const done of this.waiting.splice(0)) done()
    }
    stop(state) { this.ran = this.currentTime * 1000; this.state = state; this.stops++ }
    async suspend() { this.stop('suspended') }
    createGain() { return {gain: {setValueAtTime() {}, exponentialRampToValueAtTime() {}}, connect: to => to} }
    createOscillator() {
      const note = {ctx: this, on: this.state === 'running', end: 0}
      return {frequency: {}, connect: to => to, start: () => audio.notes.push(note), stop: at => { note.end = at }}
    }
  }
}
async function iphone(browser, name, {width = 390, height = 844, sound = false, slow = false} = {}) {
  const context = await track(await browser.newContext({viewport: {width, height}, hasTouch: true, reducedMotion: 'reduce'}))
  await context.addInitScript(safari, {slow})
  await context.addInitScript(([name, sound]) => {
    if (localStorage.getItem('biorhythm:name')) return
    localStorage.setItem('biorhythm:name', JSON.stringify(name))
    localStorage.setItem('biorhythm:changeSound', JSON.stringify(sound))
  }, [name, sound])
  const page = await context.newPage()
  page.on('pageerror', err => { throw err })
  return page
}
const wake = page => page.evaluate(() => ({asked: __wake.asked, held: __wake.held()}))
const sound = page => page.evaluate(() => ({notes: __audio.notes.length, heard: __audio.heard(), state: __audio.all.at(-1)?.state}))
const ran = page => page.evaluate(() => __audio.all.at(-1)?.currentTime ?? 0)
const later = page => page.evaluate(() => __later())
const tap = (page, sel) => page.locator(sel).tap()
async function leave(page) {
  await openMenu(page)
  await tap(page, '#leave')
  await expect(page.locator('#lobby')).toBeVisible()
}

// ---------- The screen stays on ----------
test('a game opened by its link keeps the screen on from the first tap until it is left', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await iphone(browser, 'Ben')
  await join(b, await host(a))
  await expect.poll(() => wake(b)).toEqual({asked: 1, held: 0}) // (as it opened: refused, nobody has tapped)
  await tap(b, '#tap-plus')
  await expect.poll(() => wake(b)).toEqual({asked: 2, held: 1})
  await tap(b, '#tap-plus')
  await expect(myLife(b)).toHaveText('22')
  expect(await wake(b)).toEqual({asked: 2, held: 1}) // (held: nothing to ask for)
  // Dropped by the phone, with the page in sight or while it was put away: taken again by itself
  await b.evaluate(() => { __wake.locks.at(-1).release() })
  await expect.poll(() => wake(b)).toEqual({asked: 3, held: 1})
  await b.evaluate(() => {
    let state = 'hidden'
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => state})
    document.dispatchEvent(new Event('visibilitychange'))
    __wake.locks.at(-1).release()
    state = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => wake(b)).toEqual({asked: 4, held: 1})
  // Left: the home page lets the screen sleep, tapped or not
  await leave(b)
  await tap(b, '#new-toggle')
  expect(await wake(b)).toEqual({asked: 4, held: 0})
})

test('a table display opened again by a refresh keeps its screen on from the first tap', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await iphone(browser, 'Table', {width: 844, height: 390})
  await table(t, await host(a))
  await t.reload()
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
  await expect.poll(() => wake(t)).toEqual({asked: 1, held: 0})
  await tapHalf(t.locator('#seats .seat', {hasText: 'Ann'}), 'right')
  await expect.poll(() => wake(t)).toEqual({asked: 2, held: 1})
})

test('one request for the screen at a time: a tap meanwhile asks again after it, and a lock that comes too late is let go', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await iphone(browser, 'Ben', {slow: true})
  await join(b, await host(a))
  // Tapped before the phone has refused the request made as the game opened
  for (let i = 0; i < 3; i++) await tap(b, '#tap-plus')
  await expect(myLife(b)).toHaveText('23')
  expect(await wake(b)).toEqual({asked: 1, held: 0})
  await b.evaluate(() => __wake.reply())
  await expect.poll(() => wake(b)).toEqual({asked: 2, held: 1})
  // Asked for again, and granted only once the game has been left
  await b.evaluate(() => { __wake.hold(); __wake.locks.at(-1).release() })
  await expect.poll(() => wake(b)).toEqual({asked: 3, held: 0})
  await leave(b)
  await b.evaluate(() => __wake.reply())
  await expect.poll(() => b.evaluate(() => __wake.locks.length)).toBe(2)
  expect(await wake(b)).toEqual({asked: 3, held: 0})
})

// ---------- Sound ----------
test('the phone beeps when I am called back from a break', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await iphone(browser, 'Ben')
  await join(b, await host(a))
  const call = card(a, 'Ben').locator('.callback')
  await tap(b, '#menu')
  await tap(b, '#menu-break')
  await expect(call).toBeEnabled()
  await later(b)
  await call.click()
  await expect.poll(() => sound(b)).toMatchObject({notes: 3, heard: 3})
  await tap(b, '#me-back')
  await expect(call).toHaveCount(0)
  // Any tap in the app will do: one on the home page, well before the game, with a break still on, opens
  await tap(b, '#menu')
  await tap(b, '#menu-break')
  await expect(call).toBeEnabled()
  const code = new URL(b.url()).hash.slice(1)
  await b.goto('/?testroom')
  await tap(b, '#code')
  await expect.poll(() => ran(b)).toBeGreaterThan(0)
  await expect.poll(() => sound(b)).toMatchObject({state: 'suspended'}) // (at rest again)
  await later(b)
  await b.locator('#code').fill(code)
  await expect(b.locator('#me-break')).toBeVisible()
  await call.click()
  await expect.poll(() => sound(b)).toMatchObject({notes: 3, heard: 3})
})

test('changes made before I have tapped the phone make no sound, then or later; the next one does', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await iphone(browser, 'Ben', {sound: true})
  await join(b, await host(a))
  await tapHalf(card(a, 'Ben'), 'left')
  await expect(myLife(b)).toHaveText('19')
  await b.waitForTimeout(1600) // (at most one chime a second and a half)
  await tap(b, '#tap-minus')
  await expect.poll(() => sound(b)).toEqual({notes: 0, heard: 0, state: 'running'})
  await tapHalf(card(a, 'Ben'), 'left')
  await expect.poll(() => sound(b)).toMatchObject({notes: 2, heard: 2})
})

test('sound stopped by the phone (locked, or a call) starts again with the next tap; what it stopped is not played late', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await iphone(browser, 'Ben', {sound: true})
  await join(b, await host(a))
  await tap(b, '#tap-minus')
  await expect.poll(() => sound(b)).toMatchObject({state: 'running'})
  await b.evaluate(() => __audio.all[0].stop('interrupted'))
  await tap(b, '#tap-minus')
  await expect.poll(() => sound(b)).toMatchObject({state: 'running'})
  // A change during a call: no sound can start until it ends
  await b.evaluate(() => { __audio.all[0].stop('interrupted'); __audio.busy = new Promise(r => { __audio.free = r }) })
  await tapHalf(card(a, 'Ben'), 'left')
  await expect(myLife(b)).toHaveText('17')
  await b.waitForTimeout(1600)
  await b.evaluate(() => __audio.free())
  await expect.poll(() => sound(b)).toEqual({notes: 0, heard: 0, state: 'running'})
  await tapHalf(card(a, 'Ben'), 'left')
  await expect.poll(() => sound(b)).toMatchObject({notes: 2, heard: 2})
})

test('sound runs only while the phone may have to make some', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await iphone(browser, 'Ben')
  await join(b, await host(a))
  // The first tap starts it once, so it can start again at any time
  await tap(b, '#tap-plus')
  await expect.poll(() => ran(b)).toBeGreaterThan(0)
  await expect.poll(() => sound(b)).toMatchObject({state: 'suspended'})
  await tap(b, '#tap-plus')
  await expect(myLife(b)).toHaveText('22')
  expect(await b.evaluate(() => __audio.starts)).toBe(1)
  // On a break it stays ready
  await tap(b, '#menu')
  await tap(b, '#menu-break')
  const from = await ran(b)
  await expect.poll(() => ran(b)).toBeGreaterThan(from + 1.7) // (past when it would have stopped)
  await tap(b, '#me-back')
  await expect.poll(() => sound(b)).toMatchObject({state: 'suspended'})
  // With the sound on change on too, as long as the game is open
  await tap(b, '#menu')
  await tap(b, '#menu-sound')
  await closeSheet(b, 'menu-sheet')
  await expect.poll(() => sound(b)).toEqual({notes: 2, heard: 2, state: 'running'})
  await leave(b)
  await expect.poll(() => sound(b)).toMatchObject({state: 'suspended'})
})
