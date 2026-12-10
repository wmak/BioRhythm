import {expect, test} from '@playwright/test'
import {card, host, join, phone, tapHalf} from './helpers.mjs'

// Tapping the game code opens the invite sheet, which says in words what the dot by the code
// means right now: connected (and with whom), waiting, sending, catching up or no connection.
const openSheet = async page => { await page.locator('#share').click(); await expect(page.locator('#share-sheet')).toBeVisible() }
const closeSheet = page => page.locator('#share-sheet .sheet-x').click()
const title = page => page.locator('#conn-title')
const detail = page => page.locator('#conn-detail')

test('the invite sheet explains the connection: alone, then with another phone', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  await openSheet(a)
  await expect(title(a)).toHaveText('Connected')
  await expect(detail(a)).toHaveText('Nobody else is in this game yet. Share the code to invite them.')
  await expect(a.locator('#conn-dot')).toHaveClass(/waiting/)
  const b = await phone(browser, 'Bob')
  await join(b, code)
  // The sheet keeps itself current while it's open
  await expect(detail(a)).toHaveText('In the game with 1 other phone.')
  await expect(a.locator('#conn-dot')).toHaveClass(/live/)
})

test('the invite sheet says when changes are kept for a sleeping phone', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const b = await phone(browser, 'Bob')
  await join(b, code)
  await expect(card(a, 'Bob')).toBeVisible()
  await b.evaluate(() => { window.__offline = true })
  await tapHalf(card(a, 'Bob'), 'left', 2)
  await openSheet(a)
  await expect(detail(a)).toContainText('Changes for Bob are kept until their phone is back.')
})

test('the invite sheet says when there is no connection', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  await a.evaluate(() => { window.__offline = true })
  await expect(a.locator('#status-text')).toHaveText('No connection')
  await openSheet(a)
  await expect(title(a)).toHaveText('No connection')
  await expect(detail(a)).toHaveText("Can't reach the game server. Check Wi-Fi or mobile data. Your changes are kept here and sent when you're back.")
  await expect(a.locator('#conn-dot')).toHaveClass(/down/)
  // Back again: the sheet follows
  await a.evaluate(() => { window.__offline = false })
  await expect(title(a)).toHaveText('Connected')
  await closeSheet(a)
  await expect(a.locator('#share-sheet')).toBeHidden()
})

test('the invite sheet says it is connecting until the server has made the game', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  // Hold the server's welcome back, as a slow network would
  let release = null
  await a.routeWebSocket(/\/room\//, ws => {
    const server = ws.connectToServer()
    const held = []
    release = () => held.splice(0).forEach(m => ws.send(m))
    server.onMessage(m => { let t = null; try { t = JSON.parse(m).type } catch {} if (t === 'welcome' && held) held.push(m); else ws.send(m) })
  })
  await host(a)
  await openSheet(a)
  await expect(title(a)).toHaveText('Connecting…')
  await expect(detail(a)).toHaveText('Reaching the game server.')
  release()
  await expect(title(a)).toHaveText('Connected')
})
