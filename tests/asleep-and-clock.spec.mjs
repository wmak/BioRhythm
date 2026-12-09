import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf, openCreate} from './helpers.mjs'

// Trystero forgets a phone's published state when it drops off (testroom.js does the same), so
// the app keeps the last values it saw. And a phone whose clock is far off is told so.

// A 1×1 PNG, served in place of Scryfall's image server so the tests never leave this machine
const PNG64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const PNG = 'data:image/png;base64,' + PNG64
const ART_URL = 'https://cards.scryfall.io/art_crop/front/d/0/d0d33d52-3d28-4635-b985-51e126289259.jpg?1599707796'
const fakeScryfall = page => page.context().route('https://cards.scryfall.io/**', r => r.fulfill({contentType: 'image/png', body: Buffer.from(PNG64, 'base64')}))
// Ben already chose commander art on this phone
const withArt = `localStorage.setItem('biorhythm:art', ${JSON.stringify(JSON.stringify([{full: PNG, thumb: PNG, name: 'Atraxa', url: ART_URL}, null]))})`

test("a sleeping player's Log and art stay on other phones, even after a refresh", async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const b = await phone(browser, 'Ben', {init: withArt})
  await fakeScryfall(a)
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben').locator('.other-art div')).toHaveCount(1)
  // Only the address travels, never the picture
  expect(await card(a, 'Ben').locator('.other-art div').evaluate(el => el.style.backgroundImage)).toContain('cards.scryfall.io')
  await b.locator('#tap-minus').click()
  await b.locator('#tap-minus').click()
  await a.locator('#hist-open').click()
  await expect(a.locator('#hist-list .hist-row', {hasText: 'Ben −2'})).toBeVisible()
  await a.locator('#hist-sheet .sheet-x').click()
  await b.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await a.waitForTimeout(1200) // the remembered values are saved within a second
  await expect(card(a, 'Ben').locator('.other-art div')).toHaveCount(1)
  await a.locator('#hist-open').click()
  await expect(a.locator('#hist-list .hist-row', {hasText: 'Ben −2'})).toBeVisible()
  // A refresh while Ben is still asleep keeps them too
  await a.reload()
  await expect(a.locator('#game')).toBeVisible()
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await expect(card(a, 'Ben').locator('.other-art div')).toHaveCount(1)
  await a.locator('#hist-open').click()
  await expect(a.locator('#hist-list .hist-row', {hasText: 'Ben −2'})).toBeVisible()
})

test("a sleeping table's seats stay on a phone", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Pat')
  await t.goto('/?testroom')
  await openCreate(t)
  await t.locator('#create-table').click()
  await expect(t.locator('#table')).toBeVisible()
  await t.locator('#share-sheet .sheet-x').click()
  await join(p, new URL(t.url()).hash.slice(1))
  const tiles = p.locator('#me-cmdbox .cmd-chip')
  await expect(tiles).toHaveCount(3, {timeout: 8000})
  await t.evaluate(() => { window.__offline = true })
  await p.waitForTimeout(3500) // gone after 2 s of silence
  await expect(tiles).toHaveCount(3)
  await tapHalf(tiles.first(), 'right', 1)
  await expect(myLife(p)).toHaveText('39')
})

for (const [offset, word] of [[30000, 'fast'], [-20000, 'slow']]) {
  test(`a phone whose clock is ${Math.abs(offset / 1000)} s ${word} is told so`, async ({browser}) => {
    const off = `{ const real = Date.now.bind(Date); Date.now = () => real() + ${offset} }`
    const a = await phone(browser, 'Ann', {init: off}), b = await phone(browser, 'Ben')
    const code = await host(a)
    await join(b, code)
    await expect(a.locator('#clock-warn')).toBeVisible()
    await expect(a.locator('#clock-warn-text')).toHaveText(new RegExp(`clock is (${Math.abs(offset / 1000) - 1}|${Math.abs(offset / 1000)}|${Math.abs(offset / 1000) + 1}) s ${word}`))
    await b.waitForTimeout(1000)
    await expect(b.locator('#clock-warn')).toBeHidden() // a phone on the right time hears nothing
    await a.locator('#clock-warn-x').click()
    await expect(a.locator('#clock-warn')).toBeHidden()
  })
}
