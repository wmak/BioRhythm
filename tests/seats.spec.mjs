import {test, expect} from '@playwright/test'
import {phone, openCreate, join, tapHalf, showCmd} from './helpers.mjs'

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
  await t.locator('#t-seat-minus').click()
  await expect.poll(() => names(t)).toBe('Ann')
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
  for (let i = 0; i < 6; i++) await t.locator('#t-seat-minus').click()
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
