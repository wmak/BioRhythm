import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, openCreate, wait, newLogLine, shown, showCmd, answer, openReset} from './helpers.mjs'

// Bug pass, 2026-12-09: rooms nobody started, game links, the table's Log, rolls under clock
// skew, phones next to a table, and the table's connection page.

const GRACE = 4500 // a little over GAME_GRACE_MS
// A code no other test (or repeat of this one) is using
const freshCode = () => Array.from({length: 6}, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('')

async function newTable(page) {
  await page.goto('/?testroom')
  await openCreate(page)
  await page.locator('#create-table').click()
  await expect(page.locator('#table')).toBeVisible()
  await expect(page.locator('#share-sheet')).toBeVisible() // a new table game invites players
  await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}

// Only creating makes a game: a code nobody created is refused, so guessing codes finds nothing
test('a code nobody created gets "no such game", by link, typed, or as a table', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = freshCode()
  await a.goto(`/?testroom#${code}`)
  await expect(a.locator('#code-error')).toHaveText(`No game ${shown(code)}. Check the code, or start a new game.`)
  await expect(a.locator('#lobby')).toBeVisible()
  await expect(a.locator('#game')).toBeHidden()
  await expect(a.locator('#code')).toHaveValue(shown(code))
  expect(new URL(a.url()).hash).toBe('')
  // Typed, with the dash and in lower case (the last character joins by itself)
  await a.locator('#code-error').evaluate(e => { e.hidden = true })
  await a.locator('#code').fill(shown(code).toLowerCase())
  await expect(a.locator('#code')).toHaveValue(shown(code))
  await expect(a.locator('#code-error')).toBeVisible()
  await expect(a.locator('#lobby')).toBeVisible()
  // As a table display
  await t.goto('/?testroom')
  await t.locator('#join-table').click()
  await t.locator('#code').fill(code)
  await expect(t.locator('#code-error')).toHaveText(`No game ${shown(code)}. Check the code, or start a new game.`)
  await expect(t.locator('#table')).toBeHidden()
  // Starting a real game clears the message
  const real = await host(a)
  await expect(a.locator('#code-error')).toBeHidden()
  expect(real).toHaveLength(6)
})

// The server keeps the game, so someone joining while the host's phone sleeps gets the real game
// at once (before, they waited in a stand-in game until the host woke)
test('joining while the host is asleep gets the real game at once, and nothing is overwritten', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(b)
  await b.locator('#tap-minus').click()
  await b.locator('#tap-minus').click()
  await b.evaluate(() => { window.__offline = true })
  await join(a, code)
  await expect(myLife(a)).toHaveText('20') // the real game's start (host() starts at 20), not 40
  await expect(a.locator('#others .empty', {hasText: 'Nobody has started'})).toHaveCount(0)
  await a.locator('#tap-minus').click()
  await b.evaluate(() => { window.__offline = false })
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18', {timeout: 8000})
  await expect(myLife(a)).toHaveText('19')
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
  await expect(myLife(b)).toHaveText('18')
})

test('a game link without a name shows only that game to join; Enter after the name joins it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), n = await phone(browser, '')
  const code = await host(a)
  await n.goto(`/?testroom#${code}`)
  await expect(n.locator('#join-title')).toHaveText(`Join game ${shown(code)}`)
  await expect(n.locator('#new-card')).toBeHidden()
  await expect(n.locator('#join')).toBeInViewport()
  await n.locator('#name').fill('Zed')
  await n.locator('#name').press('Enter')
  await expect(n.locator('#game')).toBeVisible()
  await expect(n.locator('#room-label')).toHaveAttribute('data-code', code)
  await expect(n.locator('#room-label')).toHaveText(code.slice(0, 3))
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
  await newLogLine(t) // a new Log line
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
  await wait(t, 800)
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
  await wait(b, 1000)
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
  await expect(p.locator('#game .bar')).not.toContainText(/waiting|connection/i)
  await expect(p.locator('#others .empty')).toHaveText(/table display \(Seat/)
  // Pat can record damage from a seat without a phone on his own phone
  await showCmd(p)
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
  // The panel may be turned (a seat facing away on a phone table) or not (on a computer, every
  // seat faces the same way): tap the side that adds
  await tapHalf(chip, 'right', 3)
  if (await chip.locator('.cmd-chip-val').textContent() === '0') await tapHalf(chip, 'left', 3)
  const tile = p.locator('#me-cmdbox .cmd-cell', {has: p.locator('.cmd-cell-name', {hasText: seatName})}).locator('.cmd-chip-val')
  await expect(tile).toHaveText('3', {timeout: 8000})
  await expect(myLife(p)).toHaveText('35')
})

// A table opening another game's link stops without leaving, like a phone: its seats stay in the
// first game, with their totals, and going back to its link picks up where it was
test("a table that opens another game's link keeps its seats in the first game", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Pat'), q = await phone(browser, 'Quin')
  const codeA = await newTable(t)
  await join(p, codeA)
  await showCmd(p)
  const tiles = p.locator('#me-cmdbox .cmd-chip')
  await expect(tiles).toHaveCount(3, {timeout: 8000})
  const seatsA = await t.locator('#seats .seat').count()
  const codeB = await host(q)
  await t.evaluate(code => { location.hash = code }, codeB)
  await answer(t)
  await expect(t.locator('#t-code')).toHaveAttribute('data-code', codeB)
  await wait(p, 2000)
  await expect(tiles).toHaveCount(3)
  await t.evaluate(code => { location.hash = code }, codeA)
  await answer(t)
  await expect(t.locator('#t-code')).toHaveAttribute('data-code', codeA)
  await expect(t.locator('#seats .seat-name', {hasText: 'Pat'})).toBeVisible()
  await expect(t.locator('#seats .seat')).toHaveCount(seatsA)
  await expect(tiles).toHaveCount(3)
})

test('a player whose id starts with "L" is a player on the table, not a seat', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Lou')
  const code = await newTable(t)
  await p.goto(`/?testroom&uid=Lou7abcdefghijklmnopqr#${code}`)
  await expect(p.locator('#game')).toBeVisible()
  await expect(t.locator('#seats .seat-name', {hasText: 'Lou'})).toBeVisible()
  await wait(t, 1500)
  await expect(t.locator('#seats .seat-name', {hasText: 'Lou'})).toBeVisible()
})

test('the connection page lists who is connected, and keeps it current', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await a.locator('#share').click()
  const who = a.locator('#share-who .who')
  await expect(who).toHaveCount(3)
  await expect(who.nth(0)).toHaveText(/Ann.*You/)
  await expect(a.locator('#share-who')).toContainText('Ben')
  await expect(a.locator('#share-who')).toContainText('Table')
  await expect(who.filter({hasText: 'Ben'})).toContainText('Connected')
  await expect(who.filter({hasText: 'Ben'}).getByRole('button', {name: 'Remove Ben'})).toBeVisible() // connected players can be removed too
  await expect(who.nth(0).getByRole('button')).toHaveCount(0) // but not me
  // Ben's phone goes: the list says so while it's open, and offers to remove him
  await b.context().close()
  await expect(who.filter({hasText: 'Ben'})).toContainText('Asleep or gone', {timeout: 8000})
  await expect(who.filter({hasText: 'Ben'}).getByRole('button', {name: 'Remove Ben'})).toBeVisible()
  // The table's sheet lists itself and Ann
  await t.locator('#t-share').click()
  await expect(t.locator('#share-who .who').nth(0)).toHaveText(/This table/)
  await expect(t.locator('#share-who')).toContainText('Ann')
})

// A table's seats are players too: a 1v1 game a table joins with its seats isn't a duel any more,
// so the phone shows their cards instead of "Waiting for opponent…"
test("a 1v1 game that a table joins with its seats shows the seats, not an empty duel", async ({browser}) => {
  const p = await phone(browser, 'Pat'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(p, {mode: '1v1'})
  await expect(p.locator('#duel')).toBeVisible()
  await table(t, code)
  await expect(p.locator('#duel')).toBeHidden({timeout: 8000})
  await expect(p.locator('#others')).toBeVisible()
})

// The table phone is shared: one player holding their seat for −5s doesn't stop another tapping
// their own seat at the same moment
test('two people can tap or hold their own seats on the table at once', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  await newTable(t)
  const holder = t.locator('#seats .seat').nth(2), tapper = t.locator('#seats .seat').nth(3) // bottom row
  await expect(holder.locator('.seat-life')).toHaveText('40')
  await expect(tapper.locator('.seat-life')).toHaveText('40')
  await t.evaluate(async () => {
    const at = (i, type, pointerId) => {
      const el = document.querySelectorAll('#seats .seat')[i].querySelector('.seat-life')
      const r = document.querySelectorAll('#seats .seat')[i].getBoundingClientRect()
      el.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, pointerId, isPrimary: pointerId === 1, clientX: r.left + 8, clientY: r.top + r.height / 2}))
    }
    const pause = n => new Promise(r => setTimeout(r, n))
    at(2, 'pointerdown', 1) // holding seat 3
    await pause(100)
    at(3, 'pointerdown', 2) // a quick tap on seat 4 meanwhile
    await pause(50)
    at(3, 'pointerup', 2)
    await pause(900)
    at(2, 'pointerup', 1)
  })
  await expect(tapper.locator('.seat-life')).toHaveText('39')
  await expect(holder.locator('.seat-life')).not.toHaveText(/^(40|39)$/)
})

// A table joining a 1v1 game that already has its two players adds no seats of its own: they'd
// count as more players and end the ledger on both phones
test('a table joining a 1v1 game of two phones keeps it a 1v1', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Bob')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a, {mode: '1v1'})
  await join(b, code)
  await expect(a.locator('#duel')).toBeVisible()
  await expect(b.locator('#duel')).toBeVisible()
  await table(t, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
  await expect(t.locator('#seats .seat-name', {hasText: 'Bob'})).toBeVisible()
  await wait(t, 2000)
  await expect(t.locator('#seats .seat')).toHaveCount(2)
  await expect(a.locator('#duel')).toBeVisible()
  await expect(b.locator('#duel')).toBeVisible()
  await expect(a.locator('#duel-opp-name')).toHaveText('Bob')
})

test('a die spins through the same numbers on every phone before the result', async ({browser}) => {
  // Each phone notes every number the die shows
  const watch = () => addEventListener('DOMContentLoaded', () => {
    window.__spin = []
    new MutationObserver(() => { const t = document.querySelector('#roll-v').textContent; if (t !== '…') window.__spin.push(t) })
      .observe(document.querySelector('#roll-v'), {childList: true, characterData: true, subtree: true})
  })
  const a = await phone(browser, 'Ann', {init: watch}), b = await phone(browser, 'Ben', {init: watch})
  const code = await host(a)
  // At real speed, so the spin lasts long enough to show several numbers
  await a.goto(`/?testroom&speed=1#${code}`)
  await b.goto(`/?testroom&speed=1#${code}`)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(b, 'Ann')).toBeVisible()
  for (const sides of ['20', '6']) {
    await a.evaluate(() => { window.__spin = [] })
    await b.evaluate(() => { window.__spin = [] })
    await a.locator('#rng-open').click()
    await a.locator(`#rng-dice [data-sides="${sides}"]`).click()
    for (const p of [a, b]) await expect(p.locator('#roll-show.done')).toBeVisible()
    const [sa, sb] = [await a.evaluate(() => window.__spin), await b.evaluate(() => window.__spin)]
    expect(sa.length).toBeGreaterThan(4)
    // The same numbers in the same order (a phone that heard later may have shown fewer of them)
    const n = Math.min(sa.length, sb.length) - 1
    expect(sb.slice(0, n)).toEqual(sa.slice(0, n))
    expect(sa.at(-1)).toBe(sb.at(-1)) // and the same result
    for (const p of [a, b]) await p.locator('#roll-show').click()
  }
})

test('dice from the Menu: the sheet stays open with the result in it, each roll spins faster; from the header it closes', async ({browser}) => {
  // Each phone notes when the die starts and stops spinning
  const watch = () => addEventListener('DOMContentLoaded', () => {
    window.__t = []
    new MutationObserver(() => window.__t.push([performance.now(), document.querySelector('#roll-show').classList.contains('done')]))
      .observe(document.querySelector('#roll-show'), {attributes: true, attributeFilter: ['class']})
  })
  const a = await phone(browser, 'Ann', {init: watch}), b = await phone(browser, 'Ben')
  const code = await host(a)
  // Real speed: the spin's length is what's checked (and Ben's overlay stays long enough to see)
  await a.goto(`/?testroom&speed=1#${code}`)
  await b.goto(`/?testroom&speed=1#${code}`)
  await expect(card(a, 'Ben')).toBeVisible()
  const dones = () => a.evaluate(() => window.__t.filter(x => x[1]).length)
  await a.locator('#menu').click()
  await a.locator('#menu-first').click()
  for (let i = 0; i < 3; i++) {
    const before = await dones()
    await a.locator('#rng-dice [data-sides="20"]').click()
    await expect.poll(dones).toBeGreaterThan(before)
    await expect(a.locator('#rng-sheet')).toBeVisible()
    await expect(a.locator('#rng-sheet #roll-show')).toBeVisible()
    await expect(a.locator('#rng-sheet #roll-what')).toHaveText('d20')
  }
  // Ben sees it over his screen as before
  await expect(b.locator('#roll-show')).toBeVisible()
  expect(await b.locator('#roll-show').evaluate(e => getComputedStyle(e).position)).toBe('fixed')
  const spins = await a.evaluate(() => { const s = []; let at = null; for (const [t, done] of window.__t) { if (!done) at = t; else if (at != null) { s.push(t - at); at = null } } return s })
  expect(spins).toHaveLength(3)
  expect(spins[1]).toBeLessThan(spins[0] - 80)
  expect(spins[2]).toBeLessThan(spins[1] - 50)
  // Closed, the box goes back; from the header's die, a roll closes the sheet and covers the screen
  await a.locator('#rng-sheet .sheet-x').click()
  await expect(a.locator('#roll-show')).toBeHidden()
  await a.locator('#rng-open').click()
  await a.locator('#rng-dice [data-sides="6"]').click()
  await expect(a.locator('#rng-sheet')).toBeHidden()
  await expect(a.locator('#roll-show')).toBeVisible()
  await expect(a.locator('#roll-what')).toHaveText('d6')
  expect(await a.locator('#roll-show').evaluate(e => getComputedStyle(e).position)).toBe('fixed')
})

test('the code box joins by itself once the code is complete, takes a pasted game link, and joins as the table after "Join as table display"', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  // Typed one key at a time: nothing happens until the last one
  await b.goto('/?testroom')
  await b.locator('#code').pressSequentially(code.slice(0, 5).toLowerCase())
  await expect(b.locator('#code')).toHaveValue(shown(code).slice(0, 6))
  await expect(b.locator('#lobby')).toBeVisible()
  await b.locator('#code').press(code[5])
  await expect(b.locator('#game')).toBeVisible()
  await expect(card(a, 'Ben')).toBeVisible()
  // A game link pasted in
  await c.goto('/?testroom')
  await c.locator('#code').fill(`https://example.app/?x=1#${code}`)
  await expect(c.locator('#game')).toBeVisible()
  await expect(card(a, 'Cat')).toBeVisible()
  // "Join as table display" with no code yet: the code then joins as the table
  await t.goto('/?testroom')
  await t.locator('#join-table').click()
  await expect(t.locator('#join-table')).toHaveClass(/\bon\b/)
  await expect(t.locator('#code')).toBeFocused()
  await t.locator('#code').pressSequentially(code)
  await expect(t.locator('#table')).toBeVisible()
})

test('the table shows the whole code, and a join QR in the middle until the game starts', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#t-code')).toHaveText(shown(code))
  const qr = t.locator('#t-qr')
  await expect(qr).toBeVisible()
  await expect(qr).toHaveAttribute('data-url', new RegExp(`#${code}$`))
  await expect(qr).toContainText(shown(code))
  // In the middle of the seats
  const q = await qr.boundingBox(), s = await t.locator('#seats').boundingBox()
  expect(Math.abs(q.x + q.width / 2 - (s.x + s.width / 2))).toBeLessThan(4)
  expect(Math.abs(q.y + q.height / 2 - (s.y + s.height / 2))).toBeLessThan(8)
  // Taps go through it to the seats: the ⚔ ☠ button under its corner opens
  const under = []
  for (const more of await t.locator('.seat-more').all()) {
    const m = await more.boundingBox()
    if (m.x < q.x + q.width && q.x < m.x + m.width && m.y < q.y + q.height && q.y < m.y + m.height) under.push(m)
  }
  expect(under.length, 'a ⚔ ☠ button partly under the QR').toBeGreaterThan(0)
  const m = under[0]
  await t.mouse.click(Math.max(m.x, q.x) + 3, Math.max(m.y, q.y) + 3)
  await expect(t.locator('#seat-overlay')).toBeVisible()
  await t.locator('#seat-overlay .sheet-x').click()
  await expect(t.locator('#seat-overlay')).toBeHidden()
  // Not while arranging seats
  await t.locator('#t-seats').click()
  await expect(qr).toHaveCount(0)
  await t.locator('#t-seats').click()
  await expect(qr).toBeVisible()
  // The first life change starts the game: gone, on the table and after it reloads
  await tapHalf(a.locator('#tap-minus'), 'left')
  await expect(t.locator('.seat-life').first()).toHaveText('19')
  await expect(qr).toHaveCount(0)
  await t.reload()
  await expect(t.locator('#table')).toBeVisible()
  await expect(t.locator('.seat-life').first()).toHaveText('19')
  await expect(qr).toHaveCount(0)
  // A reset is a new game: back until the next change
  await openReset(a)
  await a.locator('#reset').click()
  await expect(t.locator('.seat-life').first()).toHaveText('20')
  await expect(qr).toBeVisible()
})
