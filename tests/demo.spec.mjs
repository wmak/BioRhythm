import {test, expect} from '@playwright/test'
import {card, tapHalf, track} from './helpers.mjs'

// The demo's simulated players use the game's own rules (rules.js), so they behave like real phones

async function demo(browser) {
  const context = await track(await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce'}))
  const page = await context.newPage()
  page.on('pageerror', err => { throw err })
  // A fixed clock: the scripted demo game stands still, so only our own taps change anything
  await page.clock.setFixedTime(new Date('2026-01-01T12:03:00Z'))
  await page.goto('/?demo&humans=1&ns=demotest')
  await expect(card(page, 'Mira')).toBeVisible()
  await page.locator('#dealt-toggle').click()
  return page
}
const life = async (page, name) => Number(await card(page, name).locator('.l').textContent())

test('demo: removing commander damage from a simulated player at 0 gives no life', async ({browser}) => {
  const page = await demo(browser)
  const chip = page.locator('#dealt-grid .cmd-chip').first() // my damage to Mira
  const start = await life(page, 'Mira')
  await expect(chip.locator('.cmd-chip-val')).toHaveText('0')
  await tapHalf(chip, 'left', 3)
  await page.waitForTimeout(1200)
  await expect(chip.locator('.cmd-chip-val')).toHaveText('0')
  expect(await life(page, 'Mira')).toBe(start)
  // Real damage costs life, and taking it back returns exactly that much
  await tapHalf(chip, 'right', 2)
  await expect(chip.locator('.cmd-chip-val')).toHaveText('2')
  await expect(card(page, 'Mira').locator('.l')).toHaveText(String(start - 2))
  await tapHalf(chip, 'left', 4)
  await page.waitForTimeout(1200)
  await expect(chip.locator('.cmd-chip-val')).toHaveText('0')
  expect(await life(page, 'Mira')).toBe(start)
})

test('demo: a tap on a simulated player changes their life and shows in the Log with my name', async ({browser}) => {
  const page = await demo(browser)
  const start = await life(page, 'Tobias')
  await tapHalf(card(page, 'Tobias'), 'left', 3)
  await expect(card(page, 'Tobias').locator('.l')).toHaveText(String(start - 3))
  await page.waitForTimeout(1200)
  expect(await life(page, 'Tobias')).toBe(start - 3)
  await page.locator('#hist-open').click()
  await expect(page.locator('#hist-list .hist-row', {hasText: 'Tobias'}).first()).toContainText('You')
})

// The card under my life (commander damage, poison, tax) fits an ordinary phone without a scroll
// bar: with one commander, poison and tax share a row. (The demo has art on every commander
// tile and a partner pair, the tallest the card gets with three opponents.)
for (const [w, h] of [[390, 660], [360, 640]]) {
  test(`demo at ${w}x${h}: the commander damage, poison and tax card doesn't scroll`, async ({browser}) => {
    const context = await track(await browser.newContext({viewport: {width: w, height: h}, reducedMotion: 'reduce'}))
    const page = await context.newPage()
    page.on('pageerror', err => { throw err })
    await page.goto(`/?demo&seat=1&ns=fit${w}`)
    await expect(page.locator('#me-cmdbox .cmd-cell')).toHaveCount(3)
    await page.evaluate(() => document.body.classList.add('poison-on')) // poison in play: its full tile
    const box = await page.locator('#me-extra').evaluate(e => ({client: e.clientHeight, scroll: e.scrollHeight}))
    expect(box.scroll).toBeLessThanOrEqual(box.client)
  })
}
