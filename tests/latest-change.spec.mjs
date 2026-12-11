import {test, expect} from '@playwright/test'
import {phone, host, join, card, tapHalf, openCreate, openMenu, closeSheet, track, answer} from './helpers.mjs'

// The newest Log line under the Commander damage card (hidden from the Menu), and the table display
// on a computer: a full screen button, and every seat facing the same way.

test('the newest Log line shows under the Commander damage card, opens the Log, and the Menu hides it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Bob')
  const code = await host(a)
  await join(b, code)
  const line = a.locator('#last-log')
  await expect(line).toBeVisible()
  await expect(line).toContainText('New game')
  await tapHalf(card(a, 'Bob'), 'left', 2)
  await expect(line).toContainText(/Bob\s*−2\s*→\s*18/)
  await expect(line).toContainText('by Ann')
  // Bob's own change reaches Ann's line too
  await b.locator('#tap-plus').click()
  await expect(line).toContainText(/Bob\s*\+1\s*→\s*19/)
  // Tapping it opens the Log
  await line.click()
  await expect(a.locator('#hist-sheet')).toBeVisible()
  await closeSheet(a, 'hist-sheet')
  // The Menu hides it, and the phone remembers that after a reload
  await openMenu(a)
  await expect(a.locator('#menu-last-log')).toHaveText('Log line: On')
  await a.locator('#menu-last-log').click()
  await expect(a.locator('#menu-last-log')).toHaveText('Log line: Off')
  await closeSheet(a, 'menu-sheet')
  await expect(line).toBeHidden()
  await a.reload()
  await expect(a.locator('#dealt')).toBeVisible()
  await expect(line).toBeHidden()
  await openMenu(a)
  await a.locator('#menu-last-log').click()
  await closeSheet(a, 'menu-sheet')
  await expect(line).toContainText(/Bob\s*\+1\s*→\s*19/)
})

async function newTable(page) {
  await page.goto('/?testroom')
  await openCreate(page)
  await page.locator('#create-table').click()
  await expect(page.locator('#table')).toBeVisible()
  await page.locator('#share-sheet .sheet-x').click()
}

test('on a computer the table has a full screen button and every seat faces the same way', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 1280, height: 800}) // a mouse, no touch screen
  await newTable(t)
  await expect(t.locator('#seats .seat-inner')).toHaveCount(4)
  for (const r of await t.locator('#seats .seat-inner').evaluateAll(els => els.map(e => e.dataset.rot))) expect(r).toBe('0')
  await expect(t.locator('#t-full')).toBeVisible()
  await t.locator('#t-full').click()
  await expect.poll(() => t.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await expect(t.locator('#t-full')).toHaveAttribute('aria-label', 'Leave full screen')
  await t.locator('#t-full').click()
  await expect.poll(() => t.evaluate(() => !!document.fullscreenElement)).toBe(false)
})

test('in full screen on a computer the table asks inside the app: renaming a seat, removing a player', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 1280, height: 800}), a = await phone(browser, 'Ann')
  await newTable(t)
  await join(a, await t.locator('#t-code').getAttribute('data-code'))
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
  await t.locator('#t-full').click()
  await expect.poll(() => t.evaluate(() => !!document.fullscreenElement)).toBe(true)
  // ✎ on a seat of the table's own (in Seats): the name is asked for in the app, and Cancel keeps it
  await t.locator('#t-seats').click()
  const seat = t.locator('#seats .seat', {has: t.locator('.seat-rename')}).first()
  const before = await seat.locator('.seat-name').textContent()
  await seat.locator('.seat-rename').click()
  await expect(t.locator('#ask-input')).toHaveValue(before)
  await answer(t, false)
  await expect(seat.locator('.seat-name')).toHaveText(before)
  await seat.locator('.seat-rename').click()
  await t.locator('#ask-input').fill('Dana')
  await t.locator('#ask-input').press('Enter')
  await expect(t.locator('#seats .seat-name', {hasText: 'Dana'})).toBeVisible()
  // Remove, from the connection page: asked in the app, still in full screen
  await t.locator('#t-share').click()
  await t.locator('#share-who').getByRole('button', {name: 'Remove Ann'}).click()
  await expect(t.locator('#ask-title')).toHaveText('Remove Ann?')
  expect(await t.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await answer(t)
  await expect(a.locator('#lobby')).toBeVisible()
  expect(await t.evaluate(() => !!document.fullscreenElement)).toBe(true)
})

test('a table phone (a touch screen) keeps the far row facing away and has a full screen button', async ({browser}) => {
  const context = await track(await browser.newContext({viewport: {width: 844, height: 390}, hasTouch: true, isMobile: true, reducedMotion: 'reduce'}))
  const t = await context.newPage()
  t.on('pageerror', err => { throw err })
  await newTable(t)
  await expect(t.locator('#seats .seat-inner')).toHaveCount(4)
  expect(await t.locator('#seats .seat-inner').evaluateAll(els => els.map(e => e.dataset.rot))).toEqual(['180', '180', '0', '0'])
  await expect(t.locator('#t-full')).toBeVisible()
  await t.locator('#t-full').tap()
  await expect.poll(() => t.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await t.locator('#t-full').tap()
  await expect.poll(() => t.evaluate(() => !!document.fullscreenElement)).toBe(false)
})

// Counts the notes the page plays (each chime is two)
const countNotes = () => {
  window.__notes = 0
  const Real = window.AudioContext
  window.AudioContext = class extends Real {
    createOscillator() { window.__notes++; return super.createOscillator() }
  }
}
const notes = page => page.evaluate(() => window.__notes)

test('a sound when someone else changes my life: off until turned on in the Menu', async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: countNotes}), b = await phone(browser, 'Bob')
  const code = await host(a)
  await join(b, code)
  // Off at first: Bob's change makes no sound
  await tapHalf(card(b, 'Ann'), 'left', 1)
  await expect(a.locator('#me-life')).toHaveText('19')
  expect(await notes(a)).toBe(0)
  // Turned on: a sample chime, then one for Bob's change
  await openMenu(a)
  await expect(a.locator('#menu-sound')).toHaveText('Sound: Off')
  await a.locator('#menu-sound').click()
  await expect(a.locator('#menu-sound')).toHaveText('Sound: On')
  await closeSheet(a, 'menu-sheet')
  await expect.poll(() => notes(a)).toBe(2)
  await a.waitForTimeout(1600) // (at most one chime a second and a half)
  await tapHalf(card(b, 'Ann'), 'left', 1)
  await expect(a.locator('#me-life')).toHaveText('18')
  await expect.poll(() => notes(a)).toBe(4)
  // My own change, or Bob changing his own life, makes none
  await a.waitForTimeout(1600)
  await a.locator('#tap-minus').click()
  await b.locator('#tap-minus').click()
  await expect(a.locator('#me-life')).toHaveText('17')
  await expect(card(a, 'Bob').locator('.l')).toHaveText('19')
  await a.waitForTimeout(300)
  expect(await notes(a)).toBe(4)
  // The choice is kept
  await a.reload()
  await openMenu(a)
  await expect(a.locator('#menu-sound')).toHaveText('Sound: On')
})

test('Name, colour & art changes my name during a game, and others see it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Bob')
  const code = await host(a)
  await join(b, code)
  await openMenu(a)
  await a.locator('#menu-look').click()
  await expect(a.locator('#look-name')).toHaveValue('Ann')
  await a.locator('#look-name').fill('Annie')
  await expect(card(b, 'Annie')).toBeVisible()
  await expect(a.locator('#me-name')).toHaveText('Annie')
  await closeSheet(a, 'look-sheet')
  // Kept for next time, on the home page too
  await a.reload()
  await expect(a.locator('#me-name')).toHaveText('Annie')
  await a.evaluate(() => localStorage.getItem('biorhythm:name')).then(n => expect(JSON.parse(n)).toBe('Annie'))
})
