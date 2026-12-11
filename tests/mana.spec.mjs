import {test, expect} from '@playwright/test'
import {phone, host, closeSheet} from './helpers.mjs'

// The mana and storm tracker: a full-screen sheet opened from the counters card, kept on this phone

const tapSide = async (page, sel, side, times = 1) => {
  const b = await page.locator(sel).boundingBox()
  for (let i = 0; i < times; i++) await page.mouse.click(b.x + b.width * (side === 'right' ? .8 : .2), b.y + b.height / 2)
}

test('the counters card opens a mana and storm tracker that counts, clears and is kept', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  await expect(a.locator('#mana-open')).toBeVisible()
  await a.locator('#mana-open').click()
  await expect(a.locator('#mana-sheet')).toBeVisible()
  await tapSide(a, '#mana-G', 'right', 3)
  await tapSide(a, '#mana-G', 'left', 1)
  await tapSide(a, '#mana-U', 'right', 1)
  await tapSide(a, '#mana-C', 'left', 1) // never below 0
  await tapSide(a, '#mana-storm', 'right', 4)
  await expect(a.locator('#mana-G b')).toHaveText('2')
  await expect(a.locator('#mana-U b')).toHaveText('1')
  await expect(a.locator('#mana-C b')).toHaveText('0')
  await expect(a.locator('#mana-total')).toHaveText('3')
  await expect(a.locator('#mana-storm b')).toHaveText('4')
  // Kept through a reload
  await a.reload()
  await a.locator('#mana-open').click()
  await expect(a.locator('#mana-total')).toHaveText('3')
  await expect(a.locator('#mana-storm b')).toHaveText('4')
  // Emptying the pool keeps the storm count; a new turn clears both
  await a.locator('#mana-empty').click()
  await expect(a.locator('#mana-total')).toHaveText('0')
  await expect(a.locator('#mana-storm b')).toHaveText('4')
  await a.locator('#mana-turn').click()
  await expect(a.locator('#mana-storm b')).toHaveText('0')
  await closeSheet(a, 'mana-sheet')
  await expect(a.locator('#mana-sheet')).toBeHidden()
})

test('the button stays reachable with the counters card folded', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  await a.locator('#extra-toggle').click()
  await expect(a.locator('#me-extra')).toHaveClass(/collapsed/)
  await a.locator('#mana-open').click()
  await expect(a.locator('#mana-sheet')).toBeVisible()
})

test('the tracker shows my life in the middle, as others change it', async ({browser}) => {
  const {join, card, tapHalf} = await import('./helpers.mjs')
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Bob')
  const code = await host(a)
  await join(b, code)
  await a.locator('#mana-open').click()
  await expect(a.locator('#mana-me')).toHaveText('Ann')
  await expect(a.locator('#mana-life')).toHaveText('20')
  await tapHalf(card(b, 'Ann'), 'left', 3)
  await expect(a.locator('#mana-life')).toHaveText('17')
})
