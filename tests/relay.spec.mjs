import {test, expect} from '@playwright/test'
import {phone, host, join, table, card, myLife, tapHalf} from './helpers.mjs'

// Relay (TURN) details: typed on one phone, carried in the invite link, and passed on by players
// to anyone who joined without them. (Whether a relay really carries data can't be tested here.)

const RELAY = {host: 'relay.invalid', user: 'someone', pass: 'secret'}
const withRelay = r => `localStorage.setItem('biorhythm:relay', ${JSON.stringify(JSON.stringify(r))})`
const relayOf = (page, code) => page.evaluate(c => JSON.parse(localStorage.getItem('biorhythm:relay:' + c)), code)

test('a device that joins by typing the code gets the relay details from a player', async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: withRelay(RELAY)}), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await expect.poll(() => relayOf(b, code)).toEqual(RELAY)
  // It reconnected with them and the game carries on
  await expect(card(b, 'Ann')).toBeVisible()
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await expect(myLife(b)).toHaveText('18')
  await b.locator('#share').click()
  await expect(b.locator('#relay-toggle')).toHaveText('Relay is on · change')
  // A table display that joins by code gets them too
  await table(t, code)
  await expect.poll(() => relayOf(t, code)).toEqual(RELAY)
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
})

test('the invite link carries the relay details and the address bar drops them', async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: withRelay(RELAY)}), b = await phone(browser, 'Ben')
  const code = await host(a)
  const link = await a.evaluate(async () => { const m = await import('/app/sync.js'); return m.roomUrl(m.roomCode) })
  expect(link).toMatch(new RegExp(`#${code}~[\\w-]+$`))
  await b.goto(link.replace('/#', '/?testroom#'))
  await expect(b.locator('#game')).toBeVisible()
  expect(new URL(b.url()).hash).toBe('#' + code)
  expect(await relayOf(b, code)).toEqual(RELAY)
  await expect(card(a, 'Ben')).toBeVisible()
})
