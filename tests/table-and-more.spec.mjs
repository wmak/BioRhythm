import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, wait, openCreate} from './helpers.mjs'

test('dice, random opponent and random player show the same result everywhere', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await a.locator('#rng-open').click()
  await a.locator('#rng-dice [data-sides="20"]').click()
  await wait(a, 900)
  const rolled = await a.locator('#roll-v').textContent()
  await expect(b.locator('#roll-v')).toHaveText(rolled)
  await expect(t.locator('#roll-v')).toHaveText(rolled)
  // Random opponent from Ann's phone never picks Ann, and Ben's phone and the table agree
  await wait(a, 2600)
  await a.locator('#rng-open').click()
  await a.locator('#rng-opp').click()
  // The pool is everyone but Ann: Ben and the table's own seats
  const winner = t.locator('.first-win .seat-name')
  await expect(winner).toBeVisible({timeout: 5000})
  const name = await winner.textContent()
  expect(name).not.toBe('Ann')
  await a.locator('#hist-open').click()
  await expect(a.locator('#hist-list .hist-row').first()).toHaveText(new RegExp(`Random opponent for Ann: ${name}`))
  if (name === 'Ben') await expect(b.locator('#me.first-win')).toBeVisible()
})

test('table: stays a table after reload, local seats count, edits go through phones, seats persist', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
  // A seat without a phone works like a one-device counter
  const local = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: /^Seat/})}).first()
  const before = Number(await local.locator('.seat-life').textContent())
  await tapHalf(local, 'right', 2)
  // (orientation decides which half is +; either way the total moved by 2)
  await expect(local.locator('.seat-life')).not.toHaveText(String(before))
  // Edit Ann's poison from the table: her phone changes
  const annSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Ann'})})
  await annSeat.locator('.cmd-map-slot').click()
  await t.locator('#seat-poison-start').click()
  await expect(a.locator('#poison-v')).toHaveText('1', {timeout: 8000})
  await t.locator('#seat-panel-close').click()
  // Swap two seats, reload: still a table, same seating
  const names = async () => (await t.locator('#seats .seat-name').allTextContents()).join(',')
  await t.locator('#t-seats').click()
  await t.locator('#seats .seat').nth(0).click()
  await t.locator('#seats .seat').nth(1).click()
  await t.locator('#t-seats').click()
  const seating = await names()
  await t.reload()
  await expect(t.locator('#table')).toBeVisible()
  await expect(t.locator('#game')).toBeHidden()
  await expect.poll(names).toBe(seating)
})

test('table: a finger tapping ⚔ ☠ opens the panel without pressing what lands under it', async ({browser}) => {
  // Landscape phone with 5 seats: "add poison" sits right where the first seat's ⚔ ☠ was
  const context = await browser.newContext({viewport: {width: 800, height: 360}, hasTouch: true, reducedMotion: 'reduce'})
  await context.addInitScript(() => localStorage.setItem('biorhythm:name', JSON.stringify('Table')))
  const t = await context.newPage()
  t.on('pageerror', err => { throw err })
  await t.goto('/?testroom')
  await openCreate(t)
  await t.locator('#create-table').click()
  await expect(t.locator('#table')).toBeVisible()
  await t.locator('#share-sheet .sheet-x').click()
  await t.locator('#t-seats').click()
  await t.locator('#t-seat-plus').click()
  await t.locator('#t-seats').click()
  await expect(t.locator('#seats .seat')).toHaveCount(5)
  await t.locator('#seats .cmd-map-slot').first().tap()
  await expect(t.locator('#seat-overlay')).toBeVisible()
  await wait(t, 300)
  await expect(t.locator('#seat-poison-v')).toHaveText('0')
  await expect(t.locator('#seat-poison-start')).toBeVisible()
  // The panel still works for a real tap afterwards
  await t.locator('#seat-poison-start').tap()
  await expect(t.locator('#seat-poison-v')).toHaveText('1')
  await context.close()
})

for (const [w, h] of [[360, 740], [390, 844]]) {
  test(`layout at ${w}x${h}: no sideways scroll, life number fully visible`, async ({browser}) => {
    const a = await phone(browser, 'Ann', {width: w, height: h})
    const others = await Promise.all(['Ben', 'Cat', 'Dan'].map(n => phone(browser, n)))
    const code = await host(a)
    for (const p of others) await join(p, code)
    await expect(a.locator('#others .other')).toHaveCount(3)
    const r = await a.evaluate(() => {
      const me = document.getElementById('me').getBoundingClientRect()
      const life = document.getElementById('me-life').getBoundingClientRect()
      return {scroll: document.documentElement.scrollWidth, width: innerWidth, inside: life.top >= me.top - 1 && life.bottom <= me.bottom + 1}
    })
    expect(r.scroll).toBeLessThanOrEqual(r.width)
    expect(r.inside).toBe(true)
  })
}

test('the demo and test code never load in a normal game', async ({page}) => {
  const loaded = []
  page.on('request', r => loaded.push(new URL(r.url()).pathname))
  await page.goto('/')
  await page.waitForTimeout(800)
  expect(loaded).not.toContain('/demo.js')
  // The test hooks in app/serverroom.js are off
  expect(await page.evaluate(async () => (await import('/app/env.js')).testroom)).toBeNull()
  expect(await page.locator('script[src*="demo"]').count()).toBe(0)
})
