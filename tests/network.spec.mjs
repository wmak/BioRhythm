import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf, wait, newLogLine, inject} from './helpers.mjs'

// Network edge cases from the sync review: refreshes, reverts and resets racing each other,
// phones with wrong clocks, and malformed or hostile messages from other peers.

async function revertToStart(page) {
  await page.locator('#hist-open').click()
  await page.locator('#hist-list .hist-row.tappable').last().click()
  await page.locator('#revert-go').click()
}

// Post a raw message on the test room's bus, as a peer that isn't running the app would
const uidOf = page => page.evaluate(() => localStorage.getItem('testroom:uid'))

for (const reload of [false, true]) test(`a revert reaches a sleeping phone${reload ? ', even if another phone refreshed meanwhile' : ''}`, async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code); await join(c, code)
  await expect(card(a, 'Cat')).toBeVisible(); await expect(card(a, 'Ben')).toBeVisible()
  await wait(a, 3000)
  await tapHalf(c.locator('#tap-minus'), 'left', 3)
  await expect(card(a, 'Cat').locator('.l')).toHaveText('17')
  await c.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Cat')).toHaveClass(/offline/, {timeout: 6000})
  await revertToStart(a)
  await wait(a, 1000)
  // A refreshed phone must not overwrite the shared game state (and its revert) with a blank one
  if (reload) { await b.reload(); await expect(card(b, 'Ann')).toBeVisible(); await wait(b, 1500) }
  await c.evaluate(() => { window.__offline = false })
  await expect(myLife(c)).toHaveText('20', {timeout: 10000})
})

const reopenLog = async page => {
  if (await page.locator('#hist-sheet').isVisible()) await page.locator('#hist-sheet .sheet-x').click()
  await page.locator('#hist-open').click()
}

test('a sleeping phone shows as reverted everywhere at once, and its later Log lines as undone', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code); await join(c, code)
  await expect(card(a, 'Cat')).toBeVisible(); await expect(card(b, 'Cat')).toBeVisible()
  await wait(a, 3000)
  await tapHalf(c.locator('#tap-plus'), 'right', 4)
  await expect(card(a, 'Cat').locator('.l')).toHaveText('24')
  await expect(card(b, 'Cat').locator('.l')).toHaveText('24')
  await c.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Cat')).toHaveClass(/offline/, {timeout: 6000})
  await revertToStart(a)
  // Cat's phone is asleep, so it can't go back yet: everyone else shows it as it will be
  await expect(card(a, 'Cat').locator('.l')).toHaveText('20')
  await expect(card(b, 'Cat').locator('.l')).toHaveText('20')
  await reopenLog(a)
  await expect(a.locator('#hist-list .hist-row', {hasText: 'Cat +4'})).toHaveClass(/undone/)
  // Back again, its own phone agrees
  await c.evaluate(() => { window.__offline = false })
  await expect(myLife(c)).toHaveText('20', {timeout: 10000})
  await expect(card(a, 'Cat').locator('.l')).toHaveText('20')
})

test('a tap made before a revert, arriving after it, is dropped', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(c)
  await join(b, code); await join(a, code, {lat: 1500})
  await expect(card(a, 'Ben')).toBeVisible({timeout: 15000}); await expect(card(c, 'Ann')).toBeVisible()
  await wait(a, 4000)
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await wait(c, 100)
  await revertToStart(c)
  await wait(b, 8000)
  await expect(myLife(b)).toHaveText('20')
})

test('commander damage sent right after a reset is not lost when the old request answers', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code, {lat: 1200})
  await expect(card(a, 'Ben')).toBeVisible()
  await wait(a, 3000)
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

test('malformed changes are refused and don\'t break anyone\'s total', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await wait(a, 1500)
  const ben = await uidOf(b)
  const ops = list => inject(a, code, {type: 'ops', from: 'evil', ops: list})
  await ops([{id: 'f'.repeat(20000), to: ben, kind: 'life', d: -5}]) // oversized id
  await ops([{id: 'nobase01', to: ben, kind: 'life', d: -5, base: null}]) // made against no game
  await ops([{id: 'badsrc01', to: ben, kind: 'cmd', i: 0, src: 'x'.repeat(5000), d: 5}]) // unknown source
  await ops([{id: 'badkind1', to: ben, kind: 'eval', d: -5}, {id: 'nodelta1', to: ben, kind: 'life'}])
  await wait(b, 1500)
  await expect(myLife(b)).toHaveText('20')
  // Ben's total still changes normally
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('19')
  await expect(card(a, 'Ben').locator('.l')).toHaveText('19')
})

test('a hostile profile (bad shapes, script in art) breaks nothing', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await inject(a, code, {from: 'evil', profile: {name: 'Eve', color: 'red;background:url(x)', commanders: 'lots', cmdNames: {not: 'a list'},
    art: ['x) ; background: url(https://example.com/', {}]}})
  await inject(a, code, {from: 'evil', type: 'profile', profile: 'nope'})
  await expect(card(a, 'Eve')).toBeVisible()
  const artCss = await card(a, 'Eve').evaluate(el => [...el.querySelectorAll('*')].map(x => x.style.backgroundImage).join(''))
  expect(artCss).not.toContain('example.com')
  await a.locator('#hist-open').click()
  await a.locator('#hist-sheet .sheet-x').click()
  // A normal reset still works
  await tapHalf(b.locator('#tap-minus'), 'left', 2)
  await b.locator('#reset-open').click()
  await b.locator('#reset').click()
  await expect(myLife(b)).toHaveText('20')
  await tapHalf(a.locator('#tap-minus'), 'left', 1)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
})

test('a phone asleep through a restore shows its restored total at once, and wakes to it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(b.locator('#tap-minus'), 'left', 2) // Ben 18
  await newLogLine(b)
  await a.locator('#reset-open').click()
  await a.locator('#reset').click()
  await expect(myLife(b)).toHaveText('20')
  await b.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await a.locator('#hist-open').click()
  await a.locator('#hist-list .hist-row.prev', {hasText: 'Ben −2'}).click()
  await a.locator('#revert-go').click()
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18')
  await b.evaluate(() => { window.__offline = false })
  await expect(myLife(b)).toHaveText('18', {timeout: 10000})
})
