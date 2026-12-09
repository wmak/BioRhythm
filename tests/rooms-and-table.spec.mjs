import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf, openCreate} from './helpers.mjs'

// Bug pass, 2026-12-09: rooms nobody started, game links, the table's Log, rolls under clock
// skew, phones next to a table, and the table's invite sheet.

const GRACE = 4500 // a little over GAME_GRACE_MS
// A code no other test (or repeat of this one) is using
const freshCode = () => Array.from({length: 4}, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join('')

async function newTable(page) {
  await page.goto('/?testroom')
  await openCreate(page)
  await page.locator('#create-table').click()
  await expect(page.locator('#table')).toBeVisible()
  await expect(page.locator('#share-sheet')).toBeVisible() // a new table game invites players
  await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}

test('a code nobody started still works: taps on others, reverts, and a clear message', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = freshCode()
  await join(a, code)
  await expect(a.locator('#others .empty')).toHaveText(new RegExp(`Nobody has started game ${code} yet`), {timeout: GRACE + 2000})
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await expect(myLife(b)).toHaveText('38', {timeout: 8000})
  await expect(card(a, 'Ben').locator('.l')).toHaveText('38')
  // Reverting from the Log works too
  await a.locator('#tap-minus').click()
  await a.waitForTimeout(2700) // a new Log line
  await a.locator('#tap-minus').click()
  await expect(myLife(a)).toHaveText('38')
  await a.locator('#hist-open').click()
  await a.locator('#hist-list .hist-row', {hasText: 'Ann −1 → 39'}).click()
  await a.locator('#revert-go').click()
  await expect(myLife(a)).toHaveText('39')
})

test('a phone waiting in an unstarted game takes the real game when it appears, without overwriting it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(b)
  await b.locator('#tap-minus').click()
  await b.locator('#tap-minus').click()
  await b.evaluate(() => { window.__offline = true })
  await join(a, code)
  await expect(a.locator('#others .empty')).toHaveText(/Nobody has started/, {timeout: GRACE + 2000})
  await a.locator('#tap-minus').click()
  await b.evaluate(() => { window.__offline = false })
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18', {timeout: 8000})
  await expect(myLife(a)).toHaveText('20') // the real game's start (host() starts at 20)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('20')
  await expect(myLife(b)).toHaveText('18')
})

test('a game link without a name shows only that game to join; Enter after the name joins it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), n = await phone(browser, '')
  const code = await host(a)
  await n.goto(`/?testroom#${code}`)
  await expect(n.locator('#join-title')).toHaveText(`Join game ${code}`)
  await expect(n.locator('#new-card')).toBeHidden()
  await expect(n.locator('#join')).toBeInViewport()
  await n.locator('#name').fill('Zed')
  await n.locator('#name').press('Enter')
  await expect(n.locator('#game')).toBeVisible()
  await expect(n.locator('#room-label')).toHaveText(code)
  await expect(card(a, 'Zed')).toBeVisible()
  // "Start a new game instead" brings the New game card back
  const m = await phone(browser, '')
  await m.goto(`/?testroom#${code}`)
  await m.locator('#show-new').click()
  await expect(m.locator('#new-card')).toBeVisible()
  await expect(m.locator('#create')).toBeVisible() // and it's open, ready to start
  await expect(m.locator('#join-title')).toHaveText('Join')
})

test("table on its own: the Log shows reverts and resets, and a reload doesn't reopen the invite", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  await newTable(t)
  const seat = t.locator('#seats .seat').nth(2) // bottom row: faces the table phone's user
  await tapHalf(seat, 'left', 3)
  await t.waitForTimeout(2700) // a new Log line
  await tapHalf(seat, 'left', 2)
  await expect(seat.locator('.seat-life')).toHaveText('35')
  await t.locator('#t-log').click()
  await t.locator('#hist-list .hist-row', {hasText: '−3 → 37'}).click()
  await t.locator('#revert-go').click()
  await expect(seat.locator('.seat-life')).toHaveText('37')
  await t.locator('#t-log').click()
  await expect(t.locator('#hist-list .hist-row').first()).toHaveText(/The table reverted to/)
  await expect(t.locator('#hist-list .hist-row.undone', {hasText: '−2 → 35'})).toBeVisible()
  await t.locator('#hist-sheet .sheet-x').click()
  await t.locator('#t-reset').click()
  await t.locator('#reset').click()
  await expect(seat.locator('.seat-life')).toHaveText('40')
  await t.locator('#t-log').click()
  await expect(t.locator('#hist-list .hist-row').first()).toHaveText(/Game reset by Table · everyone at 40/)
  await expect(t.locator('#hist-list .hist-row.prev', {hasText: '−3 → 37'})).toBeVisible()
  await t.locator('#hist-sheet .sheet-x').click()
  await t.reload()
  await expect(t.locator('#table')).toBeVisible()
  await t.waitForTimeout(800)
  await expect(t.locator('#share-sheet')).toBeHidden()
})

test("a roll shows everywhere even right after one from a phone whose clock runs ahead", async ({browser}) => {
  const ahead = () => { const real = Date.now.bind(Date); Date.now = () => real() + 8000 }
  const a = await phone(browser, 'Ann', {init: ahead}), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(b, 'Ann')).toBeVisible()
  await a.locator('#rng-open').click()
  await a.locator('#rng-dice [data-sides="6"]').click()
  await expect(b.locator('#roll-what')).toHaveText('d6')
  await b.waitForTimeout(1000)
  await b.locator('#rng-open').click()
  await b.locator('#rng-dice [data-sides="20"]').click()
  await expect(b.locator('#roll-what')).toHaveText('d20')
  await expect(a.locator('#roll-what')).toHaveText('d20')
  await expect(b.locator('#roll-show')).toBeVisible()
})

test("a phone next to a table sees its seats: status, message and commander damage tiles", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Pat')
  const code = await newTable(t)
  await join(p, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Pat'})).toBeVisible()
  await expect(p.locator('#status-dot')).toHaveClass(/live/)
  await expect(p.locator('#status-text')).toHaveText('')
  await expect(p.locator('#others .empty')).toHaveText(/table display \(Seat/)
  // Pat can record damage from a seat without a phone on his own phone
  const tiles = p.locator('#me-cmdbox .cmd-chip')
  await expect(tiles).toHaveCount(3, {timeout: 8000})
  await tapHalf(tiles.first(), 'right', 2)
  await expect(tiles.first().locator('.cmd-chip-val')).toHaveText('2')
  await expect(myLife(p)).toHaveText('38')
  // Damage the table records for a seat shows on Pat's tile for that seat
  const patSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Pat'})})
  await patSeat.locator('.seat-more').click()
  const chip = t.locator('#seat-panel-cmd .cmd-chip').last()
  const seatName = await chip.getAttribute('data-name')
  await tapHalf(chip, 'right', 3)
  await tapHalf(chip, 'left', 3) // the panel may be turned; one side adds, the other can't go below 0
  const tile = p.locator('#me-cmdbox .cmd-cell', {has: p.locator('.cmd-cell-name', {hasText: seatName})}).locator('.cmd-chip-val')
  await expect(tile).toHaveText('3', {timeout: 8000})
  await expect(myLife(p)).toHaveText('35')
})

test('a player whose id starts with "L" is a player on the table, not a seat', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Lou')
  const code = await newTable(t)
  await p.goto(`/?testroom&uid=Lou7abcdefghijklmnopqr#${code}`)
  await expect(p.locator('#game')).toBeVisible()
  await expect(t.locator('#seats .seat-name', {hasText: 'Lou'})).toBeVisible()
  await t.waitForTimeout(1500)
  await expect(t.locator('#seats .seat-name', {hasText: 'Lou'})).toBeVisible()
})
