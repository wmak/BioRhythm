import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf} from './helpers.mjs'

// Network edge cases from the sync review: refreshes, reverts and resets racing each other,
// phones with wrong clocks, and malformed or hostile messages from other peers.

async function revertToStart(page) {
  await page.locator('#hist-open').click()
  await page.locator('#hist-list .hist-row.tappable').last().click()
  await page.locator('#revert-go').click()
}

// Post a raw message on the test room's bus, as a peer that isn't running the app would
const inject = (page, code, msg) => page.evaluate(([m, room]) =>
  fetch('/__demo/msg', {method: 'POST', body: JSON.stringify({...m, room})}), [msg, 'room-' + code])
const uidOf = page => page.evaluate(() => localStorage.getItem('testroom:uid'))

for (const reload of [false, true]) test(`a revert reaches a sleeping phone${reload ? ', even if another phone refreshed meanwhile' : ''}`, async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code); await join(c, code)
  await expect(card(a, 'Cat')).toBeVisible(); await expect(card(a, 'Ben')).toBeVisible()
  await a.waitForTimeout(3000)
  await tapHalf(c.locator('#tap-minus'), 'left', 3)
  await expect(card(a, 'Cat').locator('.l')).toHaveText('17')
  await c.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Cat')).toHaveClass(/offline/, {timeout: 6000})
  await revertToStart(a)
  await a.waitForTimeout(1000)
  // A refreshed phone must not overwrite the shared game state (and its revert) with a blank one
  if (reload) { await b.reload(); await expect(card(b, 'Ann')).toBeVisible(); await b.waitForTimeout(1500) }
  await c.evaluate(() => { window.__offline = false })
  await expect(myLife(c)).toHaveText('20', {timeout: 10000})
})

test('a tap made before a revert, arriving after it, is dropped', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(c)
  await join(b, code); await join(a, code, {lat: 1500})
  await expect(card(a, 'Ben')).toBeVisible({timeout: 15000}); await expect(card(c, 'Ann')).toBeVisible()
  await a.waitForTimeout(4000)
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await c.waitForTimeout(100)
  await revertToStart(c)
  await b.waitForTimeout(8000)
  await expect(myLife(b)).toHaveText('20')
})

test('commander damage sent right after a reset is not lost when the old request answers', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code, {lat: 1200})
  await expect(card(a, 'Ben')).toBeVisible()
  await a.waitForTimeout(3000)
  await a.locator('#dealt-toggle').click()
  const chip = a.locator('#dealt-grid .cmd-chip').first()
  await tapHalf(chip, 'right', 1)
  await a.locator('#reset-open').click()
  await a.locator('#reset').click()
  await tapHalf(chip, 'right', 3)
  await expect(myLife(b)).toHaveText('17', {timeout: 20000})
})

test('a reset from a phone whose clock is an hour slow still reaches everyone', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  await b.context().addInitScript(() => { const now = Date.now.bind(Date); Date.now = () => now() - 3600000 })
  const code = await host(a)
  await join(b, code)
  await expect(card(b, 'Ann')).toBeVisible()
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await tapHalf(b.locator('#tap-minus'), 'left', 3)
  await expect(myLife(b)).toHaveText('17')
  await b.locator('#reset-open').click()
  await b.locator('#reset').click()
  await expect(myLife(b)).toHaveText('20')
  await expect(myLife(a)).toHaveText('20')
})

test('malformed change requests are refused and don\'t break the owner\'s record', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await a.waitForTimeout(1500)
  const ben = await uidOf(b)
  const epoch = await b.evaluate(() => {
    const k = Object.keys(localStorage).find(k => k.startsWith('biorhythm:room:'))
    return JSON.parse(localStorage.getItem(k)).epoch
  })
  const req = data => inject(a, code, {type: 'req', name: 'adjust', rid: Math.random().toString(36), to: ben, from: 'evil', data: {to: ben, ...data}})
  await req({d: -5, rid: 'f'.repeat(20000), epoch}) // oversized id: would bloat Ben's record
  await req({d: -5, rid: 'abcdef0123456789'}) // no epoch
  await req({d: -5, rid: '0123456789abcdef', epoch, kind: 'cmd', i: 0, src: 'x'.repeat(5000)}) // unknown source
  await b.waitForTimeout(1500)
  await expect(myLife(b)).toHaveText('20')
  // Ben's record still syncs normally
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('19')
  await expect(card(a, 'Ben').locator('.l')).toHaveText('19')
})

test('a hostile record (bad shapes, script in art, a far-future epoch) breaks nothing', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  const bad = {type: 'ustate', from: 'evil'}
  await inject(a, code, {...bad, name: 'player', v: {name: 'Eve', color: 'red;background:url(x)', life: 'lots', epoch: 9e15, start: 20, cmd: {x: 'no'}, tax: 7, rids: 'nope'}})
  await inject(a, code, {...bad, name: 'art', v: ['x) ; background: url(https://example.com/', {}]})
  await inject(a, code, {...bad, name: 'hist', v: {not: 'a list'}})
  await inject(a, code, {...bad, name: 'tseats', v: 'nope'})
  await expect(card(a, 'Eve')).toBeVisible()
  const artCss = await card(a, 'Eve').evaluate(el => [...el.querySelectorAll('*')].map(x => x.style.backgroundImage).join(''))
  expect(artCss).not.toContain('example.com')
  await a.locator('#hist-open').click()
  await a.locator('#hist-sheet .sheet-x').click()
  // The far-future epoch wasn't adopted: a normal reset still works
  await tapHalf(b.locator('#tap-minus'), 'left', 2)
  await b.locator('#reset-open').click()
  await b.locator('#reset').click()
  await expect(myLife(b)).toHaveText('20')
  await tapHalf(a.locator('#tap-minus'), 'left', 1)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
})

test('a phone asleep through a restore shows "?" until it wakes', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(b.locator('#tap-minus'), 'left', 2) // Ben 18
  await b.waitForTimeout(2700)
  await a.locator('#reset-open').click()
  await a.locator('#reset').click()
  await expect(myLife(b)).toHaveText('20')
  await b.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await a.locator('#hist-open').click()
  await a.locator('#hist-list .hist-row.prev', {hasText: 'Ben −2'}).click()
  await a.locator('#revert-go').click()
  await expect(card(a, 'Ben').locator('.l')).toHaveText('?')
  await b.evaluate(() => { window.__offline = false })
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18', {timeout: 10000})
})
