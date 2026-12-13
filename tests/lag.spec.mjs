import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, wait, SPEED, showCmd} from './helpers.mjs'

// Watch a number on screen for a while and return every value it showed. ms is in real-game
// time, scaled like every other wait (lag is scaled too), but never under 1.5 s: the taps
// themselves are real clicks.
async function watch(page, selector, ms) {
  ms = Math.max(1500, Math.round(ms / SPEED))
  return page.evaluate(([sel, ms]) => new Promise(done => {
    const seen = []
    const t = setInterval(() => seen.push(Number(document.querySelector(sel)?.textContent)), 20)
    setTimeout(() => { clearInterval(t); done(seen) }, ms)
  }), [selector, ms])
}
const neverGoesUp = vals => vals.every((v, i) => i === 0 || v <= vals[i - 1])

test('with network lag, rapid taps on an opponent never flicker back', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a, {lat: 250})
  await join(b, code, {lat: 250})
  await expect(card(a, 'Ben')).toBeVisible()
  const ben = card(a, 'Ben')
  const watching = watch(a, '#others .other .l', 5000)
  await tapHalf(ben, 'left', 6)
  const seen = await watching
  expect(seen.at(-1)).toBe(14)
  expect(neverGoesUp(seen.filter(Number.isFinite))).toBe(true)
  await expect(myLife(b)).toHaveText('14')
})

test('with network lag, my own rapid taps never flicker', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a, {lat: 250})
  await join(b, code, {lat: 250})
  await expect(card(a, 'Ben')).toBeVisible()
  const watching = watch(a, '#me-life', 3000)
  await tapHalf(a.locator('#tap-minus'), 'left', 6)
  const seen = await watching
  expect(seen.at(-1)).toBe(14)
  expect(neverGoesUp(seen)).toBe(true)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('14')
})

test('poison minus goes back down to 0 and stays visible', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await a.locator('#poison-start').click()
  await tapHalf(a.locator('#me-counters .ctr.poison'), 'right', 1)
  await expect(a.locator('#poison-v')).toHaveText('2')
  await tapHalf(a.locator('#me-counters .ctr.poison'), 'left', 2)
  await expect(a.locator('#poison-v')).toHaveText('0')
  await expect(a.locator('#me-counters .ctr.poison')).toBeVisible()
  await tapHalf(a.locator('#me-counters .ctr.poison'), 'left', 1)
  await expect(a.locator('#poison-v')).toHaveText('0')
})

test('commander damage dealt to a laggy opponent shows at once and lands once', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code, {lat: 2000})
  await expect(card(a, 'Ben')).toBeVisible({timeout: 15000})
  await wait(a, 3000)
  await showCmd(a, 'dealt')
  const chip = a.locator('#dealt-grid .cmd-chip').first()
  // (the status dot's classes from here on: the lag is scaled to test speed, so its spinner may
  // already have stopped by the time the checks below get to it on a busy machine)
  await a.evaluate(() => {
    const dot = document.getElementById('status-dot'); window.__dot = [dot.className]
    new MutationObserver(() => window.__dot.push(dot.className)).observe(dot, {attributes: true, attributeFilter: ['class']})
  })
  await tapHalf(chip, 'right', 2)
  // Before Ben's phone has even heard of it: Ann sees the damage and the life it costs
  await expect(chip.locator('.cmd-chip-val')).toHaveText('2', {timeout: 500})
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18', {timeout: 500})
  // One spinner round the status dot for the whole app, not a note on Ben's card, and no text
  // in the header (it would shift the buttons)
  await expect.poll(() => a.evaluate(() => window.__dot.some(c => /\bsending\b/.test(c)))).toBe(true)
  await expect(a.locator('#game .bar')).not.toContainText(/sending|catching|waiting|connection/i)
  await expect(card(a, 'Ben').locator('.st')).not.toContainText(/sending/i)
  // Then it lands on Ben's phone, once, and Ann's view never jumps
  await expect(myLife(b)).toHaveText('18', {timeout: 15000})
  await expect(a.locator('#status-dot')).not.toHaveClass(/sending/)
  for (let i = 0; i < 10; i++) {
    await expect(chip.locator('.cmd-chip-val')).toHaveText('2')
    await expect(card(a, 'Ben').locator('.l')).toHaveText('18')
    await wait(a, 400)
  }
})

test('poison set from the table on a sleeping player shows at once, everywhere, and is there when they wake', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await table(t, code)
  const annSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Ann'})})
  await expect(annSeat).toBeVisible()
  await a.evaluate(() => { window.__offline = true })
  await wait(t, 3000)
  await annSeat.locator('.cmd-map-slot').click()
  await t.locator('#seat-poison-start').click()
  await expect(t.locator('#seat-poison-v')).toHaveText('1', {timeout: 500})
  await t.locator('#seat-panel-close').click()
  // The server has it already: nothing is held back for Ann's phone
  await expect(annSeat.locator('.cmd-poison')).toHaveText('☠1') // (beside the seat's commander damage map)
  await expect(annSeat).not.toContainText(/queued/)
  await a.evaluate(() => { window.__offline = false })
  await expect(a.locator('#poison-v')).toHaveText('1', {timeout: 10000})
})
