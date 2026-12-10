import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, wait} from './helpers.mjs'

// The sync server: surviving a restart (every deploy drops every connection), and phones too old
// for the server.

const dropAll = (page, code) => page.evaluate(c => fetch('/__demo/drop-all?room=' + c, {method: 'POST'}), code)

test('every connection dropping at once (a server deploy) loses nothing', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  const benSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Ben'})})
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(myLife(b)).toHaveText('17')
  await expect(benSeat.locator('.seat-life')).toHaveText('17')
  await dropAll(a, code)
  // Taps made while it's down still count, once
  await b.locator('#tap-minus').click()
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('15', {timeout: 8000})
  await expect(card(a, 'Ben').locator('.l')).toHaveText('15')
  await expect(benSeat.locator('.seat-life')).toHaveText('15')
  await expect(card(a, 'Ben')).not.toHaveClass(/offline/)
  await expect(card(b, 'Ann')).not.toHaveClass(/offline/)
  // The game itself survived: a newcomer gets it, and it carries on as normal
  const c = await phone(browser, 'Cat')
  await join(c, code)
  await expect(myLife(c)).toHaveText('20') // the game's start (host() starts at 20)
  await expect(card(c, 'Ben').locator('.l')).toHaveText('15')
  await tapHalf(card(c, 'Ann'), 'left', 2)
  await expect(myLife(a)).toHaveText('18')
  // Twice in a row, too
  await dropAll(a, code)
  await wait(a, 300)
  await dropAll(a, code)
  await b.locator('#tap-minus').click()
  await expect(card(a, 'Ben').locator('.l')).toHaveText('14', {timeout: 8000})
  await expect(card(c, 'Ben').locator('.l')).toHaveText('14')
  await expect(benSeat.locator('.seat-life')).toHaveText('14')
})

test('a phone too old for the server is asked to refresh, and refreshes by itself when idle', async ({browser}) => {
  const a = await phone(browser, 'Ann'), old = await phone(browser, 'Old')
  const code = await host(a)
  let loads = 0
  old.on('load', () => { loads++ })
  await old.goto(`/?testroom&pv=0#${code}`) // pv=0: older than the server accepts
  await expect.poll(() => loads, {timeout: 8000}).toBeGreaterThan(1) // it reloaded itself
  await expect(card(a, 'Old')).toHaveCount(0) // and never got into the game
  await old.close()
})

test('the same game open in two tabs: the newer tab has the connection, and they do not fight over it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  let sockets = 0
  a.on('websocket', () => { sockets++ })
  // A second tab in Ann's browser (same storage, so the same player)
  const a2 = await a.context().newPage()
  let sockets2 = 0
  a2.on('websocket', () => { sockets2++ })
  await a2.goto(`/?testroom#${code}`)
  await expect(a2.locator('#game')).toBeVisible()
  await expect(card(a2, 'Ben')).not.toHaveClass(/offline/)
  // Long enough for many reconnects (1 s apart in a real game) if the first tab tried to take it back
  await wait(a, 15000)
  expect(sockets).toBe(0)
  expect(sockets2).toBe(1)
  await expect(card(b, 'Ann')).not.toHaveClass(/offline/)
  // The newer tab plays on
  await tapHalf(card(a2, 'Ben'), 'left', 2)
  await expect(myLife(b)).toHaveText('18')
  // Looking at the first tab again gives it the connection back, once
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => sockets).toBe(1)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18')
  await wait(a, 15000)
  expect(sockets).toBe(1)
  expect(sockets2).toBe(1)
})
