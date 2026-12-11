import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, openMenu, openCreate, wait, showCmd} from './helpers.mjs'

// A change waits for its sender and its player to be awake at the same time. Phones sleep all the
// time, so whoever is awake with the player delivers what an absent sender queued: the table if
// there is one, else any phone. And leaving, or a table closing, or removing a player who isn't
// coming back, reaches every phone.

const asleep = page => page.evaluate(() => { window.__offline = true })
const awake = page => page.evaluate(() => { window.__offline = false })

test('the table delivers a change whose sender fell asleep before the player woke', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  const benSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Ben'})})
  await expect(benSeat.locator('.seat-life')).toHaveText('20')
  await asleep(b)
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(benSeat.locator('.seat-life')).toHaveText('17', {timeout: 2000})
  await wait(a, 5000) // the taps get their id once there's a pause, and are published
  await asleep(a)
  await wait(t, 2500)
  await awake(b)
  await expect(myLife(b)).toHaveText('17', {timeout: 10000})
  await expect(benSeat.locator('.seat-life')).toHaveText('17')
  // Ann wakes later: nothing lands twice
  await awake(a)
  await wait(a, 4000)
  await expect(myLife(b)).toHaveText('17')
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
  // The Log says who made the change, not who delivered it
  await b.locator('#hist-open').click()
  await expect(b.locator('#hist-list .hist-row', {hasText: 'Ann'}).first()).toBeVisible()
})

test('with no table, another phone delivers it, and a player who leaves still gets their changes in', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  await expect(card(c, 'Ben')).toBeVisible()
  await asleep(b)
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await expect(card(c, 'Ben').locator('.l')).toHaveText('18', {timeout: 2000})
  // Ann leaves before Ben wakes, with a tap that hasn't had its pause yet
  await tapHalf(card(a, 'Ben'), 'left', 1)
  a.once('dialog', d => d.accept())
  await openMenu(a)
  await a.locator('#leave').click()
  await expect(a.locator('#lobby')).toBeVisible()
  await expect(card(c, 'Ann')).toHaveCount(0)
  await expect(card(c, 'Ben').locator('.l')).toHaveText('17')
  await awake(b)
  await expect(myLife(b)).toHaveText('17', {timeout: 10000})
  await wait(c, 2000)
  await expect(card(c, 'Ben').locator('.l')).toHaveText('17')
  await expect(myLife(b)).toHaveText('17')
})

test("a table that closes its game no longer shows its seats on the phones", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Pat')
  await t.goto('/?testroom')
  await openCreate(t)
  await t.locator('#create-table').click()
  await expect(t.locator('#table')).toBeVisible()
  await t.locator('#share-sheet .sheet-x').click()
  await join(p, new URL(t.url()).hash.slice(1))
  await showCmd(p)
  const tiles = p.locator('#me-cmdbox .cmd-chip')
  await expect(tiles).toHaveCount(3, {timeout: 8000})
  await t.locator('#t-exit').click()
  await expect(t.locator('#lobby')).toBeVisible()
  // (with no one to take damage from, the box is hidden)
  await expect(p.locator('#me-cmdbox')).toBeHidden({timeout: 4000})
  await p.reload()
  await expect(p.locator('#game')).toBeVisible()
  await wait(p, 1500)
  await expect(p.locator('#me-cmdbox')).toBeHidden()
})

test('removing a player who is not coming back removes them on every phone', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  await expect(card(c, 'Ben')).toBeVisible()
  await asleep(b)
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  a.once('dialog', d => d.accept())
  // Remove is in the player list on the connection page
  await a.locator('#share').click()
  await a.locator('#share-who .who', {hasText: 'Ben'}).getByRole('button', {name: 'Remove Ben'}).click()
  await expect(a.locator('#share-who')).not.toContainText('Ben')
  await a.locator('#share-sheet .sheet-x').click()
  await expect(card(a, 'Ben')).toHaveCount(0)
  await expect(card(c, 'Ben')).toHaveCount(0, {timeout: 4000})
  // If Ben does come back, he shows up again
  await awake(b)
  await expect(card(a, 'Ben')).toBeVisible({timeout: 6000})
  await expect(card(c, 'Ben')).toBeVisible({timeout: 6000})
})
