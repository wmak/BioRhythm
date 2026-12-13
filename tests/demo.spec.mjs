import {test, expect} from '@playwright/test'
import {card, host, phone, tapHalf, track, showCmd} from './helpers.mjs'

// The demo's simulated players use the game's own rules (server/rules.js), so they behave like real phones

async function demo(browser) {
  const context = await track(await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce'}))
  const page = await context.newPage()
  page.on('pageerror', err => { throw err })
  // A demo game of its own (DMT…), whose simulated players sit still: only our own taps change anything
  await page.goto(`/?demo&humans=1&ns=demotest&room=DMT${room()}`)
  await expect(card(page, 'Mira')).toBeVisible()
  await showCmd(page, 'dealt')
  return page
}
const life = async (page, name) => Number(await card(page, name).locator('.l').textContent())
// A different demo game for each test (DMT + 3 random letters): two tests in one game would play
// the same seat, and the newer would take its connection
const room = () => Array.from({length: 3}, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('')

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

// An ordinary phone fits everything without a scroll bar, with the Commander damage card open on
// Taken and poison in play: the poison and tax card under my life doesn't scroll, nor does the
// screen (the newest Log line steps aside if it must). (The demo has art on every commander tile
// and a partner pair, the tallest the card gets with three opponents.)
for (const [w, h] of [[390, 660], [360, 640]]) {
  test(`demo at ${w}x${h}: the Commander damage card open and the poison and tax card don't scroll`, async ({browser}) => {
    const context = await track(await browser.newContext({viewport: {width: w, height: h}, reducedMotion: 'reduce'}))
    const page = await context.newPage()
    page.on('pageerror', err => { throw err })
    await page.goto(`/?demo&seat=1&ns=fit${w}&room=DMT${room()}`)
    await page.evaluate(() => document.body.classList.add('poison-on')) // poison in play: its full tile
    await showCmd(page)
    await expect(page.locator('#me-cmdbox .cmd-cell')).toHaveCount(3)
    await expect(page.locator('#me-cmdbox')).toBeVisible()
    const fits = async () => {
      for (const sel of ['#me-extra', '#game']) {
        const box = await page.locator(sel).evaluate(e => ({client: e.clientHeight, scroll: e.scrollHeight}))
        expect(box.scroll, sel).toBeLessThanOrEqual(box.client)
      }
    }
    await fits()
    // Still with a tile for damage from my own commander: one more on the same row
    await expect(page.locator('#me-cmdbox .cmd-mine-add')).toBeVisible() // (fits with the link under the tiles)
    await page.locator('#me-cmdbox .cmd-mine-add').click()
    await expect(page.locator('#me-cmdbox .cmd-cell')).toHaveCount(4)
    const tops = await page.locator('#me-cmdbox .cmd-cell').evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().top))).size)
    expect(tops).toBe(1)
    await fits()
  })
}

test('demo: the Commander damage card is folded at first on Taken, and shows one way at a time', async ({browser}) => {
  const context = await track(await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce'}))
  const page = await context.newPage()
  page.on('pageerror', err => { throw err })
  await page.goto(`/?demo&humans=1&ns=cmdcard&room=DMT${room()}`)
  await expect(card(page, 'Mira')).toBeVisible()
  await expect(page.locator('#dealt')).toHaveClass(/collapsed/)
  await expect(page.locator('#cmd-view-taken')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#me-cmdbox')).toBeHidden()
  await expect(page.locator('#dealt-grid')).toBeHidden()
  // Picking a side opens the card on it
  await showCmd(page, 'dealt')
  await expect(page.locator('#dealt-grid .cmd-cell')).toHaveCount(3)
  await expect(page.locator('#dealt-grid')).toBeVisible()
  await expect(page.locator('#me-cmdbox')).toBeHidden()
  await expect(page.locator('#cmd-hint')).toContainText('to them')
  await showCmd(page, 'taken')
  await expect(page.locator('#me-cmdbox')).toBeVisible()
  await expect(page.locator('#dealt-grid')).toBeHidden()
  await expect(page.locator('#cmd-hint')).toContainText('to you')
  // The title folds it again, and the phone remembers the side and the fold
  await page.locator('#cmd-toggle').click()
  await expect(page.locator('#me-cmdbox')).toBeHidden()
  await page.reload()
  await expect(card(page, 'Mira')).toBeVisible()
  await expect(page.locator('#dealt')).toHaveClass(/collapsed/)
  await expect(page.locator('#cmd-view-taken')).toHaveAttribute('aria-pressed', 'true')
})

// On a short screen (a phone turned sideways) the open counters card scrolls, but never shrinks
// to just its header: one full row of counters always shows above the header (the page scrolls)
for (const [w, h] of [[720, 360], [915, 412]]) {
  test(`demo at ${w}x${h}: the open counters card shows a full row above its header`, async ({browser}) => {
    const context = await track(await browser.newContext({viewport: {width: w, height: h}, reducedMotion: 'reduce'}))
    const page = await context.newPage()
    page.on('pageerror', err => { throw err })
    await page.goto(`/?demo&seat=1&ns=short${w}&room=DMT${room()}`)
    await expect(card(page, 'Mira')).toBeVisible()
    await expect(page.locator('#me-extra')).not.toHaveClass(/collapsed/)
    const box = await page.locator('#me-extra').evaluate(e => {
      const cs = getComputedStyle(e)
      return {
        room: e.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - e.querySelector('.extra-toggle').offsetHeight,
        row: e.querySelector('.me-counters').offsetHeight,
      }
    })
    expect(box.row).toBeGreaterThan(0)
    expect(box.room).toBeGreaterThanOrEqual(box.row)
  })
}

// The menu at its tallest (alone in a game, so the game mode row shows too) fits without a
// scroll bar on a shorter phone, such as one in a browser under its address bar
for (const [w, h] of [[390, 740], [360, 640]]) {
  test(`at ${w}x${h} the menu doesn't scroll`, async ({browser}) => {
    const page = await phone(browser, 'Ann', {width: w, height: h})
    await host(page)
    await page.locator('#menu').click()
    await expect(page.locator('#mode-menu')).toBeVisible()
    const sheet = await page.locator('#menu-sheet').evaluate(e => ({client: e.clientHeight, scroll: e.scrollHeight}))
    expect(sheet.scroll).toBeLessThanOrEqual(sheet.client)
  })
}
