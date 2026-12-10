import {test, expect} from '@playwright/test'
import {phone, host, join, table, card, openMenu, wait} from './helpers.mjs'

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
