import {test, expect} from '@playwright/test'
import {phone, host, join, table, card, openMenu, wait, showCmd} from './helpers.mjs'

// A player who leaves says goodbye, but only the phones connected at that moment hear it. Every
// phone keeps the list of who left and passes it on, so a phone that was asleep (or couldn't
// reach the leaver) drops them too once it reaches anyone else.

async function leave(page) {
  page.once('dialog', d => d.accept())
  await openMenu(page)
  await page.locator('#leave').click()
  await expect(page.locator('#lobby')).toBeVisible()
}

test('a player who left is removed from a phone that was asleep when they went', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  await expect(card(c, 'Ben')).toBeVisible()
  await c.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Cat')).toHaveClass(/offline/, {timeout: 6000})
  await leave(b)
  await expect(card(a, 'Ben')).toHaveCount(0)
  // Cat still remembers Ben as asleep until it hears from Ann
  await expect(card(c, 'Ben')).toBeVisible()
  await c.evaluate(() => { window.__offline = false })
  await expect(card(c, 'Ben')).toHaveCount(0, {timeout: 6000})
  await expect(card(c, 'Ann')).toBeVisible()
  // and a refresh doesn't bring Ben back
  await c.reload()
  await expect(c.locator('#game')).toBeVisible()
  await wait(c, 1500)
  await expect(card(c, 'Ben')).toHaveCount(0)
})

test('a table that missed the goodbye drops the player too', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  await expect(t.locator('.seat', {hasText: 'Ben'})).toBeVisible()
  await t.evaluate(() => { window.__offline = true })
  await wait(a, 3500)
  await leave(b)
  await expect(card(a, 'Ben')).toHaveCount(0)
  await t.evaluate(() => { window.__offline = false })
  await expect(t.locator('.seat', {hasText: 'Ben'})).toHaveCount(0, {timeout: 6000})
})

test('a player who leaves and comes back to the same game shows up again', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await leave(b)
  await expect(card(a, 'Ben')).toHaveCount(0)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(b, 'Ann')).toBeVisible()
})

// A phone with no network at all (window.__offline only stops the game's own connection): while
// localStorage 'test:nonet' is set, no connection can be opened
const noNet = () => {
  const Real = window.WebSocket
  window.WebSocket = class extends Real {
    constructor(...a) { if (localStorage.getItem('test:nonet')) throw new Error('no network (test)'); super(...a) }
  }
}
const setNoNet = (page, on) => page.evaluate(on => { if (on) localStorage.setItem('test:nonet', '1'); else localStorage.removeItem('test:nonet') }, on)
const goodbyes = page => page.evaluate(() => JSON.parse(localStorage.getItem('biorhythm:goodbyes')) ?? [])
const online = page => page.evaluate(() => dispatchEvent(new Event('online')))

test('leaving with no connection says goodbye once the network is back', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben', {init: noNet})
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await setNoNet(b, true)
  await b.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await leave(b)
  expect((await goodbyes(b)).map(e => e.code)).toEqual([code])
  await wait(a, 3000)
  await expect(card(a, 'Ben')).toBeVisible() // nobody has heard yet
  await setNoNet(b, false)
  await online(b)
  await expect(card(a, 'Ben')).toHaveCount(0, {timeout: 6000})
  await expect.poll(() => goodbyes(b)).toEqual([])
})

test('a table that exits with no connection takes its seats out once the network is back', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390, init: noNet})
  const code = await host(a)
  await table(t, code)
  await showCmd(a)
  await expect(a.locator('#me-cmdbox .cmd-cell-name', {hasText: 'Seat 1'})).toBeVisible()
  await setNoNet(t, true)
  await t.evaluate(() => { window.__offline = true })
  await wait(a, 3000)
  await t.locator('#t-exit').click()
  await expect(t.locator('#lobby')).toBeVisible()
  await wait(a, 2000)
  await expect(a.locator('#me-cmdbox .cmd-cell-name', {hasText: 'Seat 1'})).toBeVisible()
  await setNoNet(t, false)
  await online(t)
  await expect(a.locator('#me-cmdbox .cmd-cell-name', {hasText: 'Seat 1'})).toBeHidden({timeout: 6000})
  await expect.poll(() => goodbyes(t)).toEqual([])
})

test('a goodbye still waiting is never sent once the phone is back in that game', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben', {init: noNet})
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await setNoNet(b, true)
  await b.evaluate(() => { window.__offline = true })
  await leave(b)
  expect(await goodbyes(b)).toHaveLength(1)
  await setNoNet(b, false)
  await join(b, code)
  expect(await goodbyes(b)).toEqual([])
  await online(b)
  await wait(a, 8000) // past the next try, had it been kept
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(a, 'Ben')).not.toHaveClass(/offline/)
})

test('removed by another player: every sheet that was open closes', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await b.locator('#hist-open').click()
  await expect(b.locator('#hist-sheet')).toBeVisible()
  await a.locator('#share').click()
  a.once('dialog', d => d.accept())
  await a.locator('#share-who').getByRole('button', {name: 'Remove Ben'}).click()
  await expect(b.locator('#lobby')).toBeVisible()
  await expect(b.locator('#code-error')).toContainText('removed')
  expect(await b.evaluate(() => document.querySelectorAll('dialog[open]').length)).toBe(0)
})
