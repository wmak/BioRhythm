import {test, expect} from '@playwright/test'
import {phone, openCreate, join, tapHalf} from './helpers.mjs'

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
