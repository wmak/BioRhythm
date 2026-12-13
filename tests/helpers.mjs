import {expect, test} from '@playwright/test'

// Test pages (?testroom) run the app's waiting timers, and the test room's own timers and lag,
// SPEED times faster (DEFAULT_SPEED in app/env.js). Waits in the
// tests are written in real-game milliseconds and scaled here, never below 150 ms, since some
// wait for real work (a message hop and a redraw) that doesn't speed up.
export const SPEED = 10
export const wait = (page, ms) => page.waitForTimeout(Math.max(150, Math.round(ms / SPEED)))
// Quick taps join one Log line (HIST_GROUP_MS in app/sync.js: 2.5 s, in tests 500 ms at least,
// because it's compared with real taps). Wait past it so the next change starts a new line.
export const LOG_GROUP_MS = Math.max(500, 2500 / SPEED)
export const newLogLine = page => page.waitForTimeout(LOG_GROUP_MS + 200)

// Browser contexts a test makes by hand aren't closed by Playwright. Left open, earlier tests'
// phones keep their connections to the test server and keep pinging; past Chrome's six
// connections per server, later tests' messages queue behind them and stall. So the first phone
// a test makes closes those left by earlier tests in this worker.
const contexts = [] // {test: testId, context}
export async function track(context) {
  const id = test.info().testId
  for (const o of contexts.splice(0)) if (o.test === id) contexts.push(o); else await o.context.close().catch(() => {})
  contexts.push({test: id, context})
  return context
}

// One "phone": its own browser context (own storage), named, using the local test room
// init: an extra script run before the page's own (e.g. to set this phone's clock ahead)
export async function phone(browser, name, {color = '#a7c7f9', width = 390, height = 844, init} = {}) {
  const context = await track(await browser.newContext({viewport: {width, height}, reducedMotion: 'reduce'}))
  if (init) await context.addInitScript(init)
  await context.addInitScript(([n, c]) => {
    if (!localStorage.getItem('biorhythm:name')) {
      localStorage.setItem('biorhythm:name', JSON.stringify(n))
      localStorage.setItem('biorhythm:color', JSON.stringify(c))
    }
  }, [name, color])
  const page = await context.newPage()
  page.on('pageerror', err => { throw err })
  return page
}

// The home page opens on the Join tab; Create is the other tab
export async function openCreate(page) {
  // The tab only works once app.js has run (it waits for the test room first): swatches are drawn then
  await expect(page.locator('#swatches .swatch').first()).toBeAttached()
  await page.evaluate(() => { if (document.querySelector('#new-card.collapsed')) document.querySelector('#new-toggle').click() })
  await expect(page.locator('#new-card')).not.toHaveClass(/collapsed/)
}

// Starting a game is setup, not what's under test: press the buttons in the page directly,
// without Playwright's wait-until-clickable checks on each (several times faster)
export async function host(page, {life = 20, mode = 'normal', lat = 0} = {}) {
  await page.goto(`/?testroom${lat ? '&lat=' + lat : ''}`)
  await openCreate(page)
  await page.evaluate(([life, ledger]) => {
    document.querySelector(`#start-life [data-life="${life}"]`).click()
    document.querySelector(`#game-mode [data-mode="${ledger ? 1 : 0}"]`).click()
    document.querySelector('#create').click()
  }, [life, mode === '1v1'])
  await expect(page.locator('#game')).toBeVisible()
  if (await page.locator('#share-sheet').isVisible()) await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}

export async function join(page, code, {lat = 0} = {}) {
  await page.goto(`/?testroom${lat ? '&lat=' + lat : ''}#${code}`)
  await expect(page.locator('#game')).toBeVisible()
}

export async function table(page, code) {
  await page.goto('/?testroom')
  // The Player | Table display toggle on Table display first: the code, once typed, joins as the table
  await page.locator('#join-table').click()
  await page.locator('#code').fill(code)
  await expect(page.locator('#table')).toBeVisible()
  if (await page.locator('#share-sheet').isVisible()) await page.locator('#share-sheet .sheet-x').click()
}

export const myLife = page => page.locator('#me-life')
export const card = (page, name) => page.locator('#others .other', {has: page.locator('.n', {hasText: name})})

// Cards are redrawn on every update, so a box read at that moment can come back empty: ask again
async function boxOf(locator) {
  for (let i = 0; i < 40; i++) {
    const box = await locator.boundingBox().catch(() => null)
    if (box) return box
    await locator.page().waitForTimeout(50)
  }
  throw new Error(`no box for ${locator}`)
}

// Tap the left (−) or right (+) half of an element
export async function tapHalf(locator, side, times = 1) {
  const box = await boxOf(locator)
  const x = side === 'left' ? 8 : box.width - 8
  for (let i = 0; i < times; i++) await locator.click({position: {x, y: box.height / 2}})
}

export async function hold(page, locator, side, ms = 900) {
  const box = await boxOf(locator)
  await page.mouse.move(box.x + (side === 'left' ? 8 : box.width - 8), box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await page.mouse.up()
}

// Answers the app's own question box (app/ask.js): OK (the box's main button), or Cancel
export async function answer(page, ok = true) {
  await expect(page.locator('#ask-sheet')).toBeVisible()
  await page.locator(ok ? '#ask-ok' : '#ask-cancel').click()
  await expect(page.locator('#ask-sheet')).toBeHidden()
}
// The Commander damage card at the top is folded at first: open it on Taken (default) or Dealt
export async function showCmd(page, view = 'taken') { await page.locator(`#cmd-view-${view}`).click() }
export async function openMenu(page) { await page.locator('#menu').click() }
// Reset is in the Menu on a phone (the table display keeps it in its header)
export async function openReset(page) { await openMenu(page); await page.locator('#menu-reset').click() }
export async function closeSheet(page, id) { await page.locator(`#${id} .sheet-x`).click() }

// A hostile phone: a raw connection to the room that sends whatever it's told, without running
// the app. It joins as a real member (id `from`, default evil0001; as a table with as: 'table'),
// so the server treats it as it would any phone. The test server takes the id it claims
// (trustUid). Changes it sends (ops) are made against the latest reset it heard of, unless the
// message says otherwise.
export const inject = (page, code, msg) => page.evaluate(async ([m, code]) => {
  const {from = 'evil0001', as = 'phone', profile, ...rest} = m
  window.__evil ??= {}
  let e = window.__evil[code + ':' + from]
  if (!e) {
    const s = new WebSocket(`ws://${location.host}/room/${code}`)
    await new Promise((ok, fail) => { s.onopen = ok; s.onerror = fail })
    e = {s, rewind: 0}
    const welcomed = new Promise(ok => { s.onmessage = ev => {
      const d = JSON.parse(ev.data)
      if (d.game?.rewind) e.rewind = d.game.rewind
      if (['welcome', 'full', 'nogame', 'taken', 'outdated'].includes(d.type)) ok()
    } })
    s.send(JSON.stringify({type: 'hello', pv: 2, uid: from, secret: 'hostile-test-secret-' + from, as, profile: profile ?? {name: from}}))
    await welcomed
    window.__evil[code + ':' + from] = e
  }
  if (rest.type === 'ops' && Array.isArray(rest.ops)) rest.ops = rest.ops.map(o => ({base: e.rewind, ...o}))
  if (rest.type) e.s.send(JSON.stringify(rest))
  await new Promise(r => setTimeout(r, 30)) // let it reach the room before the test looks
}, [msg, code])
// A code as the app shows it: K7Q-M3X
export const shown = code => code.slice(0, 3) + '-' + code.slice(3)
