import {test, expect} from '@playwright/test'
import {host, join, myLife, card, tapHalf, wait, track, inject, answer, openReset} from './helpers.mjs'

// Hostile and careless input, from the adversarial review. A hostile phone is played by a raw
// connection to the room (inject in helpers.mjs; it never runs the app). The server carries out
// every change, so these check that it refuses or cleans what a hostile phone sends.
const EVIL = 'evil0001'
const uidOf = page => page.evaluate(() => localStorage.getItem('testroom:uid'))
let n = 0
const opId = () => `adv${++n}x${Math.random().toString(36).slice(2, 8)}`

// Like tests/helpers.mjs phone(), but page errors are collected instead of thrown
async function phone(browser, name) {
  const context = await track(await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce'}))
  await context.addInitScript(n => {
    if (!localStorage.getItem('biorhythm:name')) {
      localStorage.setItem('biorhythm:name', JSON.stringify(n))
      localStorage.setItem('biorhythm:color', JSON.stringify('#a7c7f9'))
    }
  }, name)
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', err => page.errors.push(String(err)))
  return page
}
async function pair(browser) {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible(); await expect(card(b, 'Ann')).toBeVisible()
  await wait(a, 1500)
  return {a, b, code}
}

test('H1 malformed resets and reverts from a hostile phone must not freeze other players\' totals or block Reset', async ({browser}) => {
  const {a, b, code} = await pair(browser)
  await tapHalf(b.locator('#tap-minus'), 'left', 3)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
  await inject(a, code, {type: 'revert', id: 'h1a', to: 8e15})
  await inject(a, code, {type: 'restore', id: 'h1b', to: 'zz'})
  await inject(a, code, {type: 'ops', ops: [{id: 'h1c', to: 'nobody', kind: 'life', d: -5}, {id: 'h1d', to: await uidOf(b), kind: 'life', d: 1e9}]})
  await wait(a, 800)
  await tapHalf(b.locator('#tap-minus'), 'left', 1)
  await wait(a, 800)
  await expect.soft(card(a, 'Ben').locator('.l'), 'Ann still sees Ben\'s real total').toHaveText('16')
  await openReset(a)
  await a.locator('#reset').click()
  await expect.soft(myLife(b), 'Reset still works').toHaveText('20', {timeout: 5000})
})

test('H2 forged commander damage from a made-up seat must be refused', async ({browser}) => {
  const {a, code} = await pair(browser)
  await inject(a, code, {type: 'ops', ops: [{id: opId(), to: await uidOf(a), kind: 'cmd', src: 'Lghost', i: 0, d: 21}]})
  await wait(a, 1000)
  await expect.soft(myLife(a)).toHaveText('20')
  await expect.soft(a.locator('#me')).not.toHaveClass(/dead/)
  await expect.soft(a.locator('#me-cmd'), 'no commander damage from a source with no tile to undo it').toHaveText('')
})

test('H3 a full localStorage must not stop my total from reaching other phones', async ({browser}) => {
  const {a, b} = await pair(browser)
  await a.evaluate(() => {
    let chunk = 'x'.repeat(1024 * 1024), i = 0
    while (chunk.length >= 1) { try { localStorage.setItem('junk' + i++, chunk) } catch { chunk = chunk.slice(0, chunk.length >> 1) } }
  })
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await expect.soft(card(b, 'Ann').locator('.l')).toHaveText('18', {timeout: 5000})
  expect.soft(a.errors, 'no uncaught errors').toEqual([])
})

test('M1 malformed rolls and picks must not switch off dice', async ({browser}) => {
  const {a, b, code} = await pair(browser)
  await inject(a, code, {type: 'roll', sides: 1e9})
  await inject(a, code, {type: 'roll', sides: 'x'})
  await inject(a, code, {type: 'pick', mode: {evil: 1}, asker: ['zz']})
  await wait(a, 4500) // a pick it did make has been shown and gone by now
  await b.locator('#rng-open').click()
  await b.locator('#rng-dice button[data-sides="20"]').click()
  await expect.soft(a.locator('#roll-show'), 'Ann sees Ben\'s real roll').toBeVisible({timeout: 3000})
  // What the phone remembers about rolls (per room) is only believable
  const seen = await a.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('biorhythm:shown:')).map(k => JSON.parse(localStorage.getItem(k))))
  expect.soft(seen.length, 'the last roll or pick shown is remembered').toBeGreaterThan(0)
  // ({game, n}: the game it was in, and its place in that game's Log)
  for (const v of seen) {
    expect.soft(v.n, 'nothing absurd saved on the phone').toBeLessThan(1e6)
    expect.soft(Number.isInteger(v.game), 'with the game it was in').toBe(true)
  }
})

test('M2 one phone flooding the Log must not push everyone else\'s lines out of it', async ({browser}) => {
  const {a, code} = await pair(browser)
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  for (let k = 0; k < 3; k++) await inject(a, code, {type: 'ops', ops: Array.from({length: 45}, () => ({id: opId(), to: EVIL, kind: 'life', d: -1}))})
  await wait(a, 800)
  await a.locator('#hist-open').click()
  await expect.soft(a.locator('#hist-list .hist-row', {hasText: 'Ann'}).first()).toBeVisible({timeout: 3000})
})

test('M3 a phone (even a table) cannot write Log lines of its own making', async ({browser}) => {
  const {a, code} = await pair(browser)
  await inject(a, code, {as: 'table', type: 'hist', v: [{t: Date.now(), d: -19, af: 1, k: 'l', who: 'Ben', by: 'Ben'}]})
  await inject(a, code, {as: 'table', type: 'ustate', name: 'hist', v: [{t: Date.now(), d: -19, af: 1, k: 'l', who: 'Ben', by: 'Ben'}]})
  await wait(a, 800)
  await a.locator('#hist-open').click()
  await expect.soft(a.locator('#hist-list .hist-row', {hasText: '→ 1'})).toHaveCount(0)
})

test('M4 made-up players must not fill the screen or the phone', async ({browser}) => {
  const {a, code} = await pair(browser)
  for (let i = 0; i < 30; i++) await inject(a, code, {from: 'ghost' + i, profile: {name: 'Ghost ' + i, pad: 'x'.repeat(12000)}})
  await wait(a, 1500)
  expect.soft(await a.locator('#others .other').count(), 'cards on Ann\'s phone').toBeLessThanOrEqual(8)
  expect.soft(await a.evaluate(c => localStorage.getItem('biorhythm:snap:' + c).length, code), 'bytes kept about the game').toBeLessThan(50000)
})

test('L1 malformed picks must not throw inside the game handler', async ({browser}) => {
  const {a, code} = await pair(browser)
  await inject(a, code, {type: 'pick', mode: 'opp', asker: {x: 1}})
  await inject(a, code, {type: 'pick', mode: 'opp', ids: 'zz'})
  await wait(a, 800)
  expect.soft(a.errors).toEqual([])
})

test('L2 odd values from a hostile phone are shown sanely', async ({browser}) => {
  const {a, code} = await pair(browser)
  await inject(a, code, {profile: {name: '\u202e\u200b\n😀' + 'W'.repeat(60), color: 'red', commanders: 7}})
  await inject(a, code, {type: 'ops', ops: [{id: opId(), to: EVIL, kind: 'life', d: 1e308}, {id: opId(), to: EVIL, kind: 'poison', d: 200}]})
  await wait(a, 800)
  const evil = a.locator(`#others .other[data-id="${EVIL}"]`)
  await expect.soft(evil.locator('.l'), 'life is a plain number of sensible size').toHaveText(/^-?\d{1,4}$/)
  await expect.soft(evil.locator('.pz')).toHaveText(/^☠\d{1,2}$/)
  expect.soft(await evil.locator('.n').textContent(), 'no bidi override or zero-width characters in a name').not.toMatch(/[\u202a-\u202e\u2066-\u2069\u200b-\u200f\n]/)
})

test('M5 another phone can only change my life so fast', async ({browser}) => {
  const {a, code} = await pair(browser)
  const to = await uidOf(a)
  for (let k = 0; k < 2; k++) await inject(a, code, {type: 'ops', ops: Array.from({length: 40}, () => ({id: opId(), to, kind: 'life', d: -1}))})
  await wait(a, 1500)
  const life = Number(await myLife(a).textContent())
  expect.soft(life, 'some changes go through').toBeLessThan(20)
  expect.soft(life, 'but not all 80 at once').toBeGreaterThan(-60)
})

test('L5 art that isn\'t a Scryfall image address is never shown', async ({browser}) => {
  const {a, code} = await pair(browser)
  // A valid PNG header that claims 40000 x 40000 pixels
  const png = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(png)
  png.writeUInt32BE(40000, 16); png.writeUInt32BE(40000, 20)
  await inject(a, code, {profile: {name: 'Eve', art: ['data:image/png;base64,' + png.toString('base64'), 'https://example.com/x.jpg']}})
  await expect(a.locator(`#others .other[data-id="${EVIL}"]`)).toBeVisible()
  await a.waitForTimeout(500)
  expect(await a.locator(`#others .other[data-id="${EVIL}"] .other-art div`).count()).toBe(0)
})

test('L6 opening another game\'s link mid-game asks first, and cancelling stays put', async ({browser}) => {
  const {a, code} = await pair(browser)
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await a.evaluate(() => { location.hash = '#ZZZZZZ' })
  await answer(a, false)
  await a.waitForTimeout(500)
  await expect(a.locator('#room-label')).toHaveAttribute('data-code', code) // still in the first game
  await expect(a.locator('#room-label')).toHaveText(code.slice(0, 3)) // the header shows the first 3 letters
  await expect(myLife(a)).toHaveText('18')
  expect(new URL(a.url()).hash).toBe('#' + code)
})
