import {test, expect} from '@playwright/test'
import {host, join, myLife, card, tapHalf} from './helpers.mjs'

// Hostile and careless input, from the adversarial review. A hostile peer is played by raw messages on the test room's bus (it never runs the app).
const EVIL = 'evil0001'
const inject = (page, code, msg) => page.evaluate(([m, room]) =>
  fetch('/__demo/msg', {method: 'POST', body: JSON.stringify({from: 'evil0001', ...m, room})}), [msg, 'room-' + code])
const uidOf = page => page.evaluate(() => localStorage.getItem('testroom:uid'))
const epochOf = (page, code) => page.evaluate(c => JSON.parse(localStorage.getItem('biorhythm:room:' + c)).epoch, code)
const rid = () => [...Array(16)].map(() => Math.floor(Math.random() * 16).toString(16)).join('')

// Like tests/helpers.mjs phone(), but page errors are collected instead of thrown
async function phone(browser, name) {
  const context = await browser.newContext({viewport: {width: 390, height: 844}})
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
  await a.waitForTimeout(1500)
  return {a, b, code}
}

test('H1 a game write with an absurd epoch must not freeze other players\' totals or block Reset', async ({browser}) => {
  const {a, b, code} = await pair(browser)
  await tapHalf(b.locator('#tap-minus'), 'left', 3)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
  await inject(a, code, {type: 'state', name: 'game', v: {start: 40, epoch: 8e15}, at: Date.now() + 50})
  await a.waitForTimeout(800)
  await tapHalf(b.locator('#tap-minus'), 'left', 1)
  await a.waitForTimeout(800)
  await expect.soft(card(a, 'Ben').locator('.l'), 'Ann still sees Ben\'s real total').toHaveText('16')
  await a.locator('#reset-open').click()
  await a.locator('#reset').click()
  await expect.soft(myLife(b), 'Reset still works').toHaveText('20', {timeout: 5000})
})

test('H2 a forged commander-damage request from a made-up seat must be refused', async ({browser}) => {
  const {a, code} = await pair(browser)
  const to = await uidOf(a), epoch = await epochOf(a, code)
  await inject(a, code, {type: 'req', name: 'adjust', rid: 'x1', to, data: {to, kind: 'cmd', src: 'Lghost', i: 0, d: 21, rid: rid(), epoch}})
  await a.waitForTimeout(1000)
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

test('M1 a roll or pick stamped far in the future must not switch off dice for good', async ({browser}) => {
  const {a, b, code} = await pair(browser)
  const epoch = await epochOf(a, code)
  await inject(a, code, {type: 'state', name: 'game', at: Date.now() + 50,
    v: {start: 20, epoch, ledger: false, ledgerAt: epoch, roll: {kind: 'die', sides: 20, result: 20, by: 'x', at: 8e15}}})
  await a.waitForTimeout(4500) // the forged roll's own overlay is gone by now
  await b.locator('#rng-open').click()
  await b.locator('#rng-dice button[data-sides="20"]').click()
  await expect.soft(a.locator('#roll-show'), 'Ann sees Ben\'s real roll').toBeVisible({timeout: 3000})
  // What the phone remembers about rolls (per room) holds only believable times
  const seen = await a.evaluate(c => Object.keys(localStorage).filter(k => k.includes('Seen')).map(k => JSON.parse(localStorage.getItem(k))), code)
  expect.soft(seen.length, 'roll and pick times are remembered').toBeGreaterThan(0)
  for (const v of seen) expect.soft(v, 'nothing absurd saved on the phone').toBeLessThan(Date.now() + 86400000)
})

test('M2 one peer\'s Log entries must not push everyone else\'s out of the Log', async ({browser}) => {
  const {a, code} = await pair(browser)
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await inject(a, code, {type: 'ustate', name: 'hist', v: Array.from({length: 130}, (_, i) => ({t: 8e15 + i, k: 'x', txt: ''}))})
  await a.waitForTimeout(800)
  await a.locator('#hist-open').click()
  await expect.soft(a.locator('#hist-list .hist-row', {hasText: 'Ann'}).first()).toBeVisible({timeout: 3000})
})

test('M3 a peer claiming to be the table must not write Log lines in another player\'s name', async ({browser}) => {
  const {a, code} = await pair(browser)
  await inject(a, code, {type: 'ustate', name: 'role', v: 'table'})
  await inject(a, code, {type: 'ustate', name: 'hist', v: [{t: Date.now(), d: -19, af: 1, k: 'l', who: 'Ben', color: '#a7c7f9', by: 'Ben'}]})
  await a.waitForTimeout(800)
  await a.locator('#hist-open').click()
  await expect.soft(a.locator('#hist-list .hist-row', {hasText: '→ 1'})).toHaveCount(0)
})

test('M4 made-up player records must not fill the screen with ghost players', async ({browser}) => {
  const {a, code} = await pair(browser)
  for (let i = 0; i < 30; i++) await inject(a, code, {type: 'ustate', name: 'player', from: 'ghost' + i, v: {name: 'Ghost ' + i, life: 20, epoch: 1, pad: 'x'.repeat(12000)}})
  await a.waitForTimeout(1500)
  expect.soft(await a.locator('#others .other').count(), 'cards on Ann\'s phone').toBeLessThanOrEqual(8)
  expect.soft(await a.evaluate(c => localStorage.getItem('biorhythm:known:' + c).length, code), 'bytes remembered about other players').toBeLessThan(50000)
})

test('L1 a malformed pick (ids not a list) must not throw inside the game handler', async ({browser}) => {
  const {a, code} = await pair(browser)
  const epoch = await epochOf(a, code), id = await uidOf(a)
  await inject(a, code, {type: 'state', name: 'game', at: Date.now() + 50,
    v: {start: 20, epoch, ledger: false, ledgerAt: epoch, first: {id, ids: 'zz', name: 'x', at: Date.now()}}})
  await a.waitForTimeout(800)
  expect.soft(a.errors).toEqual([])
})

test('L2 odd values in a peer\'s record are shown sanely', async ({browser}) => {
  const {a, code} = await pair(browser)
  await inject(a, code, {type: 'ustate', name: 'player', v: {name: '‮​\n😀' + 'W'.repeat(60), life: 1e308, poison: 1e308, epoch: await epochOf(a, code), stale: 'restore'}})
  await a.waitForTimeout(800)
  const evil = a.locator(`#others .other[data-id="${EVIL}"]`)
  await expect.soft(evil.locator('.l'), 'life is a plain number of sensible size').toHaveText(/^-?\d{1,4}$/)
  await expect.soft(evil.locator('.pz')).toHaveText(/^☠\d{1,2}$/)
  expect.soft(await evil.locator('.n').textContent(), 'no bidi override or zero-width characters in a name').not.toMatch(/[‪-‮⁦-⁩​-‏\n]/)
})

test('M5 a peer can only change my life so fast', async ({browser}) => {
  const {a, code} = await pair(browser)
  const to = await uidOf(a), epoch = await epochOf(a, code)
  await Promise.all(Array.from({length: 80}, () =>
    inject(a, code, {type: 'req', name: 'adjust', rid: rid(), to, data: {to, d: -1, rid: rid(), epoch}})))
  await a.waitForTimeout(1500)
  const life = Number(await myLife(a).textContent())
  expect.soft(life, 'some changes go through').toBeLessThan(20)
  expect.soft(life, 'but not all 80 at once').toBeGreaterThan(-60)
})

test('L5 art claiming huge dimensions is not shown', async ({browser}) => {
  const {a, code} = await pair(browser)
  // A valid PNG header that claims 40000 x 40000 pixels
  const png = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(png)
  png.writeUInt32BE(40000, 16); png.writeUInt32BE(40000, 20)
  await inject(a, code, {type: 'ustate', name: 'player', v: {name: 'Eve', life: 20, epoch: await epochOf(a, code)}})
  await inject(a, code, {type: 'ustate', name: 'art', v: ['data:image/png;base64,' + png.toString('base64')]})
  await expect(a.locator(`#others .other[data-id="${EVIL}"]`)).toBeVisible()
  await a.waitForTimeout(500)
  expect(await a.locator(`#others .other[data-id="${EVIL}"] .other-art div`).count()).toBe(0)
})

test('L6 opening another game\'s link mid-game asks first, and cancelling stays put', async ({browser}) => {
  const {a, code} = await pair(browser)
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  a.once('dialog', d => d.dismiss())
  await a.evaluate(() => { location.hash = '#ZZZZ' })
  await a.waitForTimeout(500)
  await expect(a.locator('#room-label')).toHaveText(code)
  await expect(myLife(a)).toHaveText('18')
  expect(new URL(a.url()).hash).toBe('#' + code)
})
