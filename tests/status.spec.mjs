import {expect, test} from '@playwright/test'
import {card, host, join, myLife, phone, tapHalf} from './helpers.mjs'

// Tapping the game code opens the connection page, which says in words what the dot by the code
// means right now: connected (and with whom), waiting, sending, catching up or no connection.
const openSheet = async page => { await page.locator('#share').click(); await expect(page.locator('#share-sheet')).toBeVisible() }
const closeSheet = page => page.locator('#share-sheet .sheet-x').click()
const title = page => page.locator('#conn-title')
const detail = page => page.locator('#conn-detail')

test('the connection page explains the connection: alone, then with another phone', async ({browser}) => {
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

test('with the other phones asleep or gone the connection page says so, not that nobody is here', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const b = await phone(browser, 'Bob')
  await join(b, code)
  await expect(card(a, 'Bob')).toBeVisible()
  await b.close()
  await openSheet(a)
  await expect(detail(a)).toHaveText('Everyone else is asleep or gone.')
  await expect(a.locator('#share-who')).toContainText('Asleep or gone')
})

test('a change to a sleeping phone is made at once, so the connection page has nothing waiting', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const b = await phone(browser, 'Bob')
  await join(b, code)
  await expect(card(a, 'Bob')).toBeVisible()
  await b.evaluate(() => { window.__offline = true })
  await tapHalf(card(a, 'Bob'), 'left', 2)
  await expect(card(a, 'Bob').locator('.l')).toHaveText('18')
  await openSheet(a)
  await expect(title(a)).toHaveText('Connected')
  await expect(detail(a)).not.toContainText(/kept|queued|waiting/i)
  await b.evaluate(() => { window.__offline = false })
  await expect(myLife(b)).toHaveText('18', {timeout: 10000})
})

test('the connection page says when there is no connection', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  await a.evaluate(() => { window.__offline = true })
  await expect(a.locator('#others .empty')).toHaveText(/Can't reach the network/)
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

test('the connection page says it is connecting until the server has made the game', async ({browser}) => {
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

test('with other players, no connection is a red dot with no words in the header; the connection page explains', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const b = await phone(browser, 'Bob')
  await join(b, code)
  await expect(card(a, 'Bob')).toBeVisible()
  await a.evaluate(() => { window.__offline = true })
  await expect(a.locator('#status-dot')).toHaveClass(/down/)
  await expect(a.locator('#game .bar')).not.toContainText(/connection/i)
  await expect(a.locator('#game')).not.toContainText(/connection/i)
  await openSheet(a)
  await expect(title(a)).toHaveText('No connection')
  await closeSheet(a)
  await a.evaluate(() => { window.__offline = false })
  await expect(a.locator('#status-dot')).not.toHaveClass(/down/)
})
