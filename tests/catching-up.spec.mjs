import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf, wait} from './helpers.mjs'

// Right after opening a game or waking, a phone may not have the others' latest totals, so taps
// on other players wait until it hears from another device or a short while passes. My own life
// never waits.

test('after a reload, taps on others wait until caught up; my own life never does', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(b, 'Ann')).toBeVisible()
  await a.evaluate(() => { window.__offline = true }) // nobody for Ben to hear from
  await expect(card(b, 'Ann')).toHaveClass(/offline/, {timeout: 6000})
  await b.goto(`/?testroom&speed=1#${code}`) // real speed, so the pause is long enough to tap in
  await expect(b.locator('#game')).toBeVisible()
  await expect(b.locator('body')).toHaveClass(/catching-up/)
  // A yellow spinner round the status dot, and no text in the header
  await expect(b.locator('#status-dot')).toHaveClass(/catching/)
  await expect(b.locator('#status-text')).not.toHaveText(/catching/i)
  await tapHalf(card(b, 'Ann'), 'left', 1)
  await expect(b.locator('#status-dot')).toHaveClass(/held/)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('20')
  await b.locator('#tap-minus').click()
  await expect(myLife(b)).toHaveText('19')
  // Alone, it stops waiting after a short while, and taps queue as before
  await expect(b.locator('body')).not.toHaveClass(/catching-up/, {timeout: 6000})
  await expect(b.locator('#status-dot')).not.toHaveClass(/catching/)
  await tapHalf(card(b, 'Ann'), 'left', 1)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
})

test('hearing from another phone ends catching up at once', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(b, 'Ann')).toBeVisible()
  await expect(b.locator('body')).not.toHaveClass(/catching-up/)
  await tapHalf(card(b, 'Ann'), 'left', 2)
  await expect(myLife(a)).toHaveText('18')
})
