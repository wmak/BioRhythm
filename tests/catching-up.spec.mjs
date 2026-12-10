import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf, wait} from './helpers.mjs'

// A phone that opens a game, reloads or wakes gets the whole game from the server at once: every
// player's total (asleep or not), as the server keeps it. So taps on other players count straight
// away; there's nothing to catch up on, and no guessing at an asleep player's total.

test('after a reload, taps on others count at once, even with them asleep; my own too', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(b, 'Ann')).toBeVisible()
  await a.evaluate(() => { window.__offline = true }) // Ann's phone is asleep
  await expect(card(b, 'Ann')).toHaveClass(/offline/, {timeout: 6000})
  await b.goto(`/?testroom#${code}`)
  await expect(b.locator('#game')).toBeVisible()
  await expect(card(b, 'Ann').locator('.l')).toHaveText('20')
  await tapHalf(card(b, 'Ann'), 'left', 1)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
  await b.locator('#tap-minus').click()
  await expect(myLife(b)).toHaveText('19')
  // Ann's phone wakes to it
  await a.evaluate(() => { window.__offline = false })
  await expect(myLife(a)).toHaveText('19', {timeout: 10000})
})

test('a phone that joins sees the players whose phones are asleep, with their totals', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await a.locator('#tap-minus').click()
  await a.locator('#tap-minus').click()
  await expect(myLife(a)).toHaveText('18')
  await wait(a, 1500) // her taps have reached the server
  await a.evaluate(() => { window.__offline = true })
  await join(b, code)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('18')
  await expect(card(b, 'Ann')).toHaveClass(/offline/)
  await tapHalf(card(b, 'Ann'), 'left', 2)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('16')
})
