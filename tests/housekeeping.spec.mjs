import {test, expect} from '@playwright/test'
import {phone, host, openCreate, SPEED} from './helpers.mjs'

// Small things from the bug pass: old games' saved data, "No connection", the table's landscape
// lock, the reset dialog's wording, and the test server itself.

const DAY = 24 * 60 * 60 * 1000

test("games not opened for a week are forgotten; recent ones and older saves aren't", async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await a.goto('/?testroom')
  await a.evaluate(DAY => {
    const set = (k, v) => localStorage.setItem(k, JSON.stringify(v))
    for (const code of ['OLDA', 'NEWB', 'LEGC']) { set(`biorhythm:snap:${code}`, {game: {start: 7}}); set(`biorhythm:ops:${code}`, []); set(`biorhythm:shown:${code}`, 1) }
    set('biorhythm:rooms', {OLDA: Date.now() - 8 * DAY, NEWB: Date.now() - DAY}) // LEGC: saved before games were tracked
  }, DAY)
  await a.reload()
  await expect(a.locator('#join')).toBeVisible()
  const keys = await a.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('biorhythm:')).sort())
  expect(keys.filter(k => k.endsWith(':OLDA'))).toEqual([])
  expect(keys.filter(k => k.endsWith(':NEWB'))).toHaveLength(3)
  expect(keys.filter(k => k.endsWith(':LEGC'))).toHaveLength(3)
  const rooms = await a.evaluate(() => JSON.parse(localStorage.getItem('biorhythm:rooms')))
  expect(Object.keys(rooms).sort()).toEqual(['LEGC', 'NEWB'])
  expect(Date.now() - rooms.LEGC).toBeLessThan(60000) // counted from now
  // Playing a game marks it as used
  const code = await host(a)
  await a.locator('#tap-minus').click()
  const after = await a.evaluate(() => JSON.parse(localStorage.getItem('biorhythm:rooms')))
  expect(Date.now() - after[code]).toBeLessThan(60000)
})

test('a phone with no network shows it on the dot and explains it on the connection page, not waiting', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  // Waiting for others is a slow grey spinner round the dot, with no text in the header
  await expect(a.locator('#status-dot')).toHaveClass(/waiting/)
  await expect(a.locator('#game .bar')).not.toContainText(/waiting/i)
  await a.context().setOffline(true)
  // A red dot, and no words in the header: tapping the code explains it
  await expect(a.locator('#status-dot')).toHaveClass(/down/)
  await expect(a.locator('#status-dot')).not.toHaveClass(/waiting/)
  await expect(a.locator('#game .bar')).not.toContainText(/connection/i)
  await expect(a.locator('#others .empty')).toHaveText(/Can't reach the network/)
  await a.locator('#share').click()
  await expect(a.locator('#conn-title')).toHaveText('No connection')
  await a.locator('#share-sheet .sheet-x').click()
  await a.context().setOffline(false)
  await expect(a.locator('#status-dot')).toHaveClass(/waiting/, {timeout: 8000})
  await expect(a.locator('#others .empty')).toHaveText(/Waiting for other players/)
  await expect(a.locator('#status-dot')).not.toHaveClass(/down/)
})

test('the table explains "No connection" on its connection page too, and Exit releases the landscape lock', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390, init: () => {
    window.__unlocked = 0
    if (screen.orientation) screen.orientation.unlock = () => { window.__unlocked++ }
  }})
  await t.goto('/?testroom')
  await openCreate(t)
  await t.locator('#create-table').click()
  await expect(t.locator('#table')).toBeVisible()
  await t.locator('#share-sheet .sheet-x').click()
  await expect(t.locator('#t-status')).toHaveText('Scan to join')
  await t.context().setOffline(true)
  // A red dot, no words in the header (not even Scan to join), and the connection page explains
  await expect(t.locator('#t-dot')).toHaveClass(/down/)
  await expect(t.locator('#t-status')).toHaveText('')
  await expect(t.locator('#table .bar')).not.toContainText(/connection/i)
  await t.locator('#t-share').click()
  await expect(t.locator('#conn-title')).toHaveText('No connection')
  await t.locator('#share-sheet .sheet-x').click()
  await t.context().setOffline(false)
  await expect(t.locator('#t-status')).toHaveText('Scan to join', {timeout: 8000})
  await expect(t.locator('#t-dot')).not.toHaveClass(/down/)
  await t.locator('#t-exit').click()
  await expect(t.locator('#lobby')).toBeVisible()
  expect(await t.evaluate(() => window.__unlocked)).toBe(1)
})

test('the reset dialog says how to undo a reset', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  await a.locator('#reset-open').click()
  await expect(a.locator('#reset-sheet .hint')).toHaveText(/in the Log to restore the game/)
  await expect(a.locator('#reset-sheet .hint')).not.toHaveText(/can't be undone/)
})

test('the home page says so when an ad blocker stops crash reports', async ({browser}) => {
  // ?sentry turns Sentry on locally; nothing reaches Sentry: its script is blocked here, as a
  // blocker would, so the SDK never loads
  const a = await phone(browser, 'Ann')
  await a.context().route('https://browser.sentry-cdn.com/**', r => r.abort('blockedbyclient'))
  await a.context().route('https://*.sentry.io/**', r => r.abort('blockedbyclient'))
  await a.goto('/?sentry')
  await expect(a.locator('#obs-note')).toBeVisible()
  await expect(a.locator('#obs-note')).toHaveText(/ad blocker/)
  // Where Sentry is off (local copies, the demo, tests) there's nothing to block and no note
  const b = await phone(browser, 'Ben')
  await b.goto('/')
  await expect(b.locator('#join')).toBeVisible()
  await expect(b.locator('#obs-note')).toBeHidden()
})

test("the tests' wait scaling matches the test pages' timer speed", async ({page}) => {
  await page.goto('/?testroom')
  expect(await page.evaluate(async () => (await import('/app/env.js')).SPEED)).toBe(SPEED)
  // A real game is never sped up
  await page.goto('/')
  expect(await page.evaluate(async () => (await import('/app/env.js')).SPEED)).toBe(1)
})

test('the test server never live-reloads the pages under test', async ({request}) => {
  const html = await (await request.get('/')).text()
  expect(html).not.toContain('__livereload')
})
