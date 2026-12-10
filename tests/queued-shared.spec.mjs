import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, wait} from './helpers.mjs'

// A change to a sleeping player waits until their phone wakes to land. Every phone publishes what
// it has queued, so the table and the other phones show it at once too, and count it only once.

test("a change queued for a sleeping player shows at once on the table and other phones", async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  await table(t, code)
  const benSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Ben'})})
  await expect(benSeat.locator('.seat-life')).toHaveText('20')
  await b.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
  await expect(benSeat.locator('.seat-life')).toHaveText('17', {timeout: 2000})
  await expect(card(c, 'Ben').locator('.l')).toHaveText('17', {timeout: 2000})
  // The table's own taps show on the phones too
  // (a seat may be turned to face its player, so which half is − depends on the seat)
  await tapHalf(benSeat, 'left', 2)
  await expect(benSeat.locator('.seat-life')).not.toHaveText('17')
  const v = await benSeat.locator('.seat-life').textContent()
  expect(['15', '19']).toContain(v)
  await expect(card(a, 'Ben').locator('.l')).toHaveText(v, {timeout: 2000})
  await expect(card(c, 'Ben').locator('.l')).toHaveText(v, {timeout: 2000})
  // Ben wakes: the changes land once, and nobody counts them twice
  await b.evaluate(() => { window.__offline = false })
  await expect(myLife(b)).toHaveText(v, {timeout: 10000})
  await wait(t, 2000)
  for (const el of [card(a, 'Ben').locator('.l'), card(c, 'Ben').locator('.l'), benSeat.locator('.seat-life')]) await expect(el).toHaveText(v)
  await expect(myLife(b)).toHaveText(v)
})

test("Ben's own phone ignores what others have queued for him, and his total stays his", async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('19')
  await wait(b, 1500)
  await expect(myLife(b)).toHaveText('19')
  await expect(card(a, 'Ben').locator('.l')).toHaveText('19')
})
