import {test, expect} from '@playwright/test'
import {phone, openCreate, join, tapHalf, showCmd, track} from './helpers.mjs'

// The table's own seats (for players without a phone) and the phones that join

async function newTable(page) {
  await page.goto('/?testroom')
  await openCreate(page)
  await page.locator('#create-table').click()
  await expect(page.locator('#table')).toBeVisible()
  await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}
const names = async t => (await t.locator('#seats .seat-name').allTextContents()).join(',')

test('table: an empty seat is a card in its place, the size of the others, not a row squeezing them to lines', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  await newTable(t)
  await expect(t.locator('#seats .seat-name')).toHaveCount(4)
  // A place left empty mid-table (here with no connection, so nothing fills it)
  await t.evaluate(async () => {
    const [tb, St] = await Promise.all([import('/app/table.js'), import('/app/store.js')])
    St.connectionDown()
    tb.seats.splice(1, 0, null)
    tb.renderTable()
  })
  await expect(t.locator('#seats .seat.empty')).toHaveCount(1)
  const sizes = await t.locator('#seats .seat').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] }))
  for (const s of sizes) expect(s).toEqual(sizes[0])
  expect(sizes[0][1]).toBeGreaterThan(100)
})

test('table: − removes the table\'s own seats, used ones too, but never a phone\'s', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), a = await phone(browser, 'Ann')
  const code = await newTable(t)
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Seat 3,Seat 4')
  // Three of the table's seats get used, so they are somebody's and a phone must not take them
  for (const n of [1, 2, 3]) await tapHalf(t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: `Seat ${n}`})}), 'right', 1)
  await join(a, code)
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Seat 3,Ann') // Ann takes the unused seat
  // The used seats can still be taken away, one tap each; Ann's seat stays
  await t.locator('#t-seats').click()
  await t.locator('#t-seat-minus').click()
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Ann')
  await t.locator('#t-seat-minus').click()
  await t.locator('#t-seat-minus').click()
  await expect.poll(() => names(t)).toBe('Ann')
  // Only Ann's seat left: − has nothing it can take away, so it's off
  await expect(t.locator('#t-seat-minus')).toBeDisabled()
  await t.waitForTimeout(400)
  expect(await names(t)).toBe('Ann')
  // A seat of the table's own again: − is back
  await t.locator('#t-seat-plus').click()
  await expect.poll(() => names(t)).toBe('Ann,Seat 1')
  await expect(t.locator('#t-seat-minus')).toBeEnabled()
  await t.locator('#t-seat-minus').click()
  await expect.poll(() => names(t)).toBe('Ann')
  await expect(t.locator('#t-seat-minus')).toBeDisabled()
})

const pendingSeats = (t, act) => t.evaluate(async act => (await import('/app/store.js')).pending(m => m.type === 'seat' && m.act === act).length, act)

test('table: − pressed with no connection asks once per seat, and the seats stay gone', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  await newTable(t)
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Seat 3,Seat 4')
  await tapHalf(t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Seat 4'})}), 'right', 1) // used
  await t.evaluate(() => { window.__offline = true })
  await t.waitForTimeout(400)
  await t.locator('#t-seats').click()
  // Pressed until it's off (one seat left): six presses at most, so a − that stayed on would show
  let presses = 0
  while (presses < 6 && await t.locator('#t-seat-minus').isEnabled()) { await t.locator('#t-seat-minus').click(); presses++ }
  expect(presses).toBe(3)
  await expect(t.locator('#t-seat-minus')).toBeDisabled()
  await expect.poll(() => names(t)).toBe('Seat 4')
  await t.waitForTimeout(1000) // redraws meanwhile ask nothing more
  expect(await pendingSeats(t, 'remove')).toBe(3)
  expect(await pendingSeats(t, 'add')).toBe(0)
  await expect.poll(() => names(t)).toBe('Seat 4')
  await t.evaluate(() => { window.__offline = false })
  await expect.poll(() => pendingSeats(t, 'remove')).toBe(0)
  await t.waitForTimeout(800)
  expect(await names(t)).toBe('Seat 4')
  expect(await pendingSeats(t, 'add')).toBe(0)
})

test('table: removing a used seat never makes a stand-in seat appear anywhere', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), a = await phone(browser, 'Ann')
  const code = await newTable(t)
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Seat 3,Seat 4')
  for (const n of [1, 2, 3, 4]) await tapHalf(t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: `Seat ${n}`})}), 'right', 1)
  await join(a, code)
  await showCmd(a)
  await expect(a.locator('#me-cmdbox .cmd-cell-name', {hasText: 'Seat 4'})).toBeVisible()
  // Every seat either phone ever hears of
  const watch = page => page.evaluate(async () => {
    const St = await import('/app/store.js')
    window.__seen = new Set()
    const note = () => { for (const [id, p] of Object.entries(St.S.players)) if (p?.kind === 'seat') window.__seen.add(id) }
    note(); St.onChange(note)
  })
  await watch(t); await watch(a)
  const before = await t.evaluate(() => [...window.__seen].sort().join(','))
  await t.locator('#t-seats').click()
  await t.locator('#t-seat-minus').click()
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Seat 3,Ann')
  await expect(a.locator('#me-cmdbox .cmd-cell-name', {hasText: 'Seat 4'})).toBeHidden()
  await t.waitForTimeout(800)
  for (const page of [t, a]) expect(await page.evaluate(() => [...window.__seen].sort().join(','))).toBe(before)
  expect(await names(t)).toBe('Seat 1,Seat 2,Seat 3,Ann')
})

test('table: seats used before a reset are never handed to a phone that joins after it', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), a = await phone(browser, 'Ann')
  const code = await newTable(t)
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Seat 3,Seat 4')
  for (const n of [1, 2, 3, 4]) await tapHalf(t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: `Seat ${n}`})}), 'right', 1)
  // Two resets: every seat is back at the start, and the Log keeps nothing of the first game
  for (let i = 0; i < 2; i++) {
    await t.locator('#t-reset').click()
    await t.locator('#reset').click()
    await expect(t.locator('#seats .seat-life')).toHaveText(['40', '40', '40', '40'])
    await t.waitForTimeout(400) // the reset has landed before the next one
  }
  await join(a, code)
  await expect.poll(() => names(t)).toBe('Seat 1,Seat 2,Seat 3,Seat 4,Ann')
  await t.waitForTimeout(800)
  expect(await names(t)).toBe('Seat 1,Seat 2,Seat 3,Seat 4,Ann')
})

test('table: an odd number of seats puts one at the end of the table, or stretches the short row; the choice is kept', async ({browser}) => {
  // A phone lying on the table (touch): seats face their sides of it
  const t = await (await track(await browser.newContext({viewport: {width: 844, height: 390}, hasTouch: true, isMobile: true, reducedMotion: 'reduce'}))).newPage()
  t.on('pageerror', err => { throw err })
  await newTable(t)
  await t.locator('#t-seats').tap()
  await expect(t.locator('#t-odd')).toBeHidden() // 4 seats: nothing to choose
  // − and + stay put as End | Rows comes and goes, so tapping one twice never lands on something else
  const minusPlus = async () => [(await t.locator('#t-seat-minus').boundingBox()).x, (await t.locator('#t-seat-plus').boundingBox()).x]
  const even = await minusPlus()
  await t.locator('#t-seat-minus').tap()
  await expect(t.locator('#seats .seat')).toHaveCount(3)
  await expect(t.locator('#t-odd')).toBeVisible()
  expect(await minusPlus()).toEqual(even)
  await expect(t.locator('#t-odd [data-odd="end"]')).toHaveClass(/\bon\b/)
  const box = await t.locator('#seats').boundingBox()
  const seat = i => t.locator(`#seats .seat[data-i="${i}"]`)
  // (seats are redrawn on every update: ask again if one was replaced while being measured)
  const at = async i => { for (;;) { const b = await seat(i).boundingBox().catch(() => null); if (b) return b; await t.waitForTimeout(50) } }
  // End (the default): two seats down the left, facing each other, and the third across both rows on the right, facing in
  let [s0, s1, s2] = [await at(0), await at(1), await at(2)]
  expect(s2.height).toBeGreaterThan(box.height * .75)
  expect(s2.x).toBeGreaterThan(s0.x + s0.width)
  expect(Math.abs(s0.x - s1.x)).toBeLessThan(2)
  expect(s1.y).toBeGreaterThan(s0.y + s0.height)
  await expect(seat(0).locator('.seat-inner')).toHaveAttribute('data-rot', '180')
  await expect(seat(1).locator('.seat-inner')).toHaveAttribute('data-rot', '0')
  await expect(seat(2).locator('.seat-inner')).toHaveAttribute('data-rot', '270')
  // Its + is its player's right: the top of the screen
  await t.locator('#t-seats').tap()
  await t.touchscreen.tap(s2.x + s2.width / 2, s2.y + 30)
  await expect(seat(2).locator('.seat-life')).toHaveText('41')
  // Rows: the bottom seat runs the width of the table
  await t.locator('#t-seats').tap()
  await t.locator('#t-odd [data-odd="rows"]').tap()
  await expect(t.locator('#t-odd [data-odd="rows"]')).toHaveClass(/\bon\b/)
  ;[s0, s1, s2] = [await at(0), await at(1), await at(2)]
  expect(s2.width).toBeGreaterThan(box.width - 40)
  expect(Math.abs(s0.y - s1.y)).toBeLessThan(2)
  expect(s2.y).toBeGreaterThan(s0.y + s0.height)
  await expect(seat(2).locator('.seat-inner')).toHaveAttribute('data-rot', '0')
  // Kept through a reload
  await t.reload()
  await expect(t.locator('#table')).toBeVisible()
  await expect.poll(async () => (await at(2)).width).toBeGreaterThan(box.width - 40)
  // 5 seats, End: two by two and one at the end
  await t.locator('#t-seats').tap()
  await t.locator('#t-odd [data-odd="end"]').tap()
  await t.locator('#t-seat-plus').tap()
  await t.locator('#t-seat-plus').tap()
  await expect(t.locator('#seats .seat')).toHaveCount(5)
  const s4 = await at(4)
  expect(s4.height).toBeGreaterThan(box.height * .75)
  expect(s4.x).toBeGreaterThan((await at(1)).x + (await at(1)).width)
  // No gaps: the seats fill the table
  const area = (await Promise.all([0, 1, 2, 3, 4].map(at))).reduce((a, b) => a + b.width * b.height, 0)
  expect(area / (box.width * box.height)).toBeGreaterThan(0.85)
})
