import {expect, test} from '@playwright/test'
import {card, host, join, myLife, phone, wait} from './helpers.mjs'

// What a phone does when the sync server won't have it (too many wrong codes or new games from
// its network), when a game it had has been deleted (a day after its last use), and before a new
// game exists. The demo server's test hooks stand in for the Worker's limits and its cleanup.
const demoPost = (page, path) => page.evaluate(p => fetch(p, {method: 'POST'}).then(r => r.status), path)
const limitNext = (page, code, why, ms = 60000) => demoPost(page, `/__demo/limit?ms=${ms}&why=${why}&room=${code}`)
const forget = (page, code) => demoPost(page, `/__demo/forget?room=${code}`)
const gain = async (page, n = 1) => { for (let i = 0; i < n; i++) await page.locator('#tap-plus').click() }
const saved = (page, code) => page.evaluate(c => localStorage.getItem(`biorhythm:snap:${c}`) !== null, code)

test('too many wrong codes from a network: the phone says so and stops trying', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const b = await phone(browser, 'Bob')
  await b.goto('/?testroom')
  expect(await limitNext(b, code, 'guesses')).toBe(204)
  await b.goto(`/?testroom#${code}`)
  await expect(b.locator('#code-error')).toHaveText('Too many wrong codes from this network. Try again in a minute.')
  await expect(b.locator('#lobby')).toBeVisible()
  await expect(b.locator('#game')).toBeHidden()
  // No retrying in the background: it stays out
  await wait(b, 15000)
  await expect(b.locator('#game')).toBeHidden()
  // A player already in the game is never held back
  await gain(a)
  await expect(myLife(a)).toHaveText('21')
})

test('an expired game comes back for its players, with their totals', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const b = await phone(browser, 'Bob')
  await join(b, code)
  await gain(a, 3)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('23')
  // The server deletes the game (as it does a day after its last use); both phones come back to it
  expect(await forget(a, code)).toBe(204)
  await wait(a, 3000)
  await expect(myLife(a)).toHaveText('23')
  await gain(a)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('24')
  // Someone new can join the game it came back as
  const c = await phone(browser, 'Cat')
  await join(c, code)
  await expect(card(c, 'Ann').locator('.l')).toHaveText('24')
})

test("an expired game that can't be made again right now keeps what the phone saved", async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  await gain(a, 2)
  await expect(myLife(a)).toHaveText('22')
  expect(await limitNext(a, code, 'creates', 120000)).toBe(204)
  expect(await forget(a, code)).toBe(204)
  await expect(a.locator('#code-error')).toHaveText('Too many new games from this network. Try again in 2 minutes.')
  await expect(a.locator('#lobby')).toBeVisible()
  await expect(a.locator('#code-error')).toBeVisible() // (also for whoever started it from the Create tab)
  expect(await saved(a, code)).toBe(true)
})

test("a mistyped code is forgotten, so it's never made into a game later", async ({browser}) => {
  const b = await phone(browser, 'Bob')
  await b.goto('/?testroom#QQQZZZ')
  await expect(b.locator('#code-error')).toHaveText('No game QQQ-ZZZ. Check the code, or start a new game.')
  expect(await saved(b, 'QQQZZZ')).toBe(false)
})

test("the invite waits until the server has made the game", async ({browser}) => {
  const a = await phone(browser, 'Ann')
  // Hold the server's welcome back, as a slow network would
  let hold = true
  const held = []
  let toPage = null
  await a.routeWebSocket(/\/room\//, ws => {
    const server = ws.connectToServer()
    toPage = m => ws.send(m)
    server.onMessage(m => {
      let type = null
      try { type = JSON.parse(m).type } catch {}
      if (hold && type === 'welcome') held.push(m); else ws.send(m)
    })
  })
  const code = await host(a)
  await a.locator('#share').click()
  await expect(a.locator('#share-code')).toHaveText('Starting…')
  await expect(a.locator('#qr svg')).toHaveCount(0)
  await expect(a.locator('#copy-link')).toBeDisabled()
  hold = false
  for (const m of held.splice(0)) toPage(m)
  await expect(a.locator('#share-code')).toHaveText(code.slice(0, 3) + '-' + code.slice(3))
  await expect(a.locator('#qr svg')).toHaveCount(1)
  await expect(a.locator('#copy-link')).toBeEnabled()
})

test('refused without a reason (an older server): no endless retries', async ({browser}) => {
  const b = await phone(browser, 'Bob')
  await b.routeWebSocket(/\/room\//, ws => { ws.onMessage(() => ws.close({code: 4429, reason: 'too many new games'})) })
  await b.goto('/?testroom#K7QM3X')
  await expect(b.locator('#code-error')).toHaveText('Too many wrong codes from this network. Try again in a minute.')
  await expect(b.locator('#game')).toBeHidden()
})
