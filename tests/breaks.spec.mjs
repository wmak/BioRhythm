import {test, expect} from '@playwright/test'
import {phone, host, join, card, myLife, tapHalf, openMenu, closeSheet, openReset} from './helpers.mjs'

// Breaks and the connection: "Take a break" and "I'm back" show on my own phone straight away, even
// with no connection; the others see them once it's back. Being called back is announced once per
// break, and never for one I'm already back from.

const connected = page => page.evaluate(async () => (await import('/app/sync.js')).room.isConnected())
async function offline(page) {
  await page.evaluate(() => { window.__offline = true })
  await expect.poll(() => connected(page)).toBe(false)
}
async function online(page) {
  await page.evaluate(() => { window.__offline = false })
  await expect.poll(() => connected(page)).toBe(true)
}
async function takeBreak(page) {
  await openMenu(page)
  await expect(page.locator('#menu-break-label')).toHaveText('Take a break')
  await page.locator('#menu-break').click()
}
// Counts the times the phone says I'm being called back: only that buzzes in a pattern
const countCalls = () => {
  window.__calls = 0
  navigator.vibrate = p => { if (Array.isArray(p)) window.__calls++; return true }
}
const calls = page => page.evaluate(() => window.__calls)
// Each time the break screen came or went, starting with how it is now
const watchBreak = page => page.evaluate(() => {
  const el = document.getElementById('me-break'), seen = window.__seen = [!el.hidden]
  new MutationObserver(() => { if (seen.at(-1) === el.hidden) seen.push(!el.hidden) }).observe(el, {attributes: true})
})
const seen = page => page.evaluate(() => window.__seen)
const callButton = page => card(page, 'Ben').locator('.callback')

test('a break taken with no connection shows at once, and to the others when it is back, a reset in between or not', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  await join(b, await host(a))
  await expect(card(a, 'Ben')).toBeVisible()
  await offline(b)
  await takeBreak(b)
  await expect(b.locator('#me-break')).toBeVisible()
  await expect(b.locator('#me-break-sub')).toHaveText('Others can call you back once.')
  await openMenu(b)
  await expect(b.locator('#menu-break-label')).toHaveText("I'm back")
  await closeSheet(b, 'menu-sheet')
  await expect(callButton(a)).toHaveCount(0)
  await openReset(a)
  await a.locator('#reset').click()
  await watchBreak(b)
  await online(b)
  await expect(callButton(a)).toHaveText(/Call back/)
  expect(await seen(b)).toEqual([true])
})

test("I'm back, pressed with no connection, gives my life total back at once", async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  await join(b, await host(a))
  await takeBreak(b)
  await expect(callButton(a)).toBeVisible()
  await offline(b)
  await watchBreak(b)
  await b.locator('#me-back').click()
  await expect(b.locator('#me-break')).toBeHidden()
  await b.locator('#tap-plus').click()
  await expect(myLife(b)).toHaveText('21')
  await openMenu(b)
  await expect(b.locator('#menu-break-label')).toHaveText('Take a break')
  await closeSheet(b, 'menu-sheet')
  await expect(callButton(a)).toBeVisible() // (Ann's phone can't know yet)
  await online(b)
  await expect(callButton(a)).toHaveCount(0)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('21')
  expect(await seen(b)).toEqual([true, false])
})

test('a break waiting for a connection is still there after a refresh; one ended before it went is never sent', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  let cut = false
  await b.routeWebSocket(/\/room\//, ws => { if (cut) ws.close(); else ws.connectToServer() })
  await join(b, await host(a))
  await expect(card(a, 'Ben')).toBeVisible()
  cut = true
  await offline(b)
  await takeBreak(b)
  await expect(b.locator('#me-break')).toBeVisible()
  await b.reload()
  await expect(b.locator('#me-break')).toBeVisible()
  await b.locator('#me-back').click()
  await expect(b.locator('#me-break')).toBeHidden()
  expect(await b.evaluate(async () => (await import('/app/store.js')).pending(m => m.type === 'break'))).toEqual([])
  await takeBreak(b)
  await b.reload()
  await expect(b.locator('#me-break')).toBeVisible()
  await expect(callButton(a)).toHaveCount(0)
  cut = false
  await expect(callButton(a)).toBeVisible()
})

test('while a break change is on its way nothing the server says before its answer undoes it; a refusal does', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  // What Ben's phone sends waits until let through, or a break change is refused
  let held = null, refuse = false
  await b.routeWebSocket(/\/room\//, ws => {
    const server = ws.connectToServer()
    ws.onMessage(m => {
      const {type, id} = m === 'ping' ? {} : JSON.parse(m)
      if (refuse && type === 'break') ws.send(JSON.stringify({type: 'upd', seq: 0, ack: [{id, ok: false, why: 'invalid'}]}))
      else if (held && type) held.push(() => server.send(m))
      else server.send(m)
    })
  })
  const letGo = () => { const go = held; held = null; for (const f of go) f() }
  await join(b, await host(a))
  await expect(card(a, 'Ben')).toBeVisible()
  await watchBreak(b)
  held = []
  await takeBreak(b)
  await expect(b.locator('#me-break')).toBeVisible()
  // Ann's change: the server's word on Ben, with no break in it yet
  await tapHalf(card(a, 'Ben'), 'left')
  await expect(myLife(b)).toHaveText('19')
  letGo()
  await expect(callButton(a)).toBeVisible()
  held = []
  await b.locator('#me-back').click()
  await expect(b.locator('#me-break')).toBeHidden()
  await tapHalf(card(a, 'Ben'), 'left')
  await expect(myLife(b)).toHaveText('18')
  letGo()
  await expect(callButton(a)).toHaveCount(0)
  expect(await seen(b)).toEqual([false, true, false])
  refuse = true
  await takeBreak(b)
  await expect.poll(() => seen(b)).toEqual([false, true, false, true, false])
})

test('called back while my phone, cut off, already has me back: no alarm; the next break is called back from once', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben', {init: countCalls})
  await join(b, await host(a))
  await takeBreak(b)
  await expect(callButton(a)).toBeVisible()
  await offline(b)
  await b.locator('#me-back').click()
  await expect(b.locator('#me-break')).toBeHidden()
  await watchBreak(b)
  await callButton(a).click()
  await expect(callButton(a)).toBeDisabled()
  await online(b)
  await expect(callButton(a)).toHaveCount(0)
  expect(await calls(b)).toBe(0)
  expect(await seen(b)).toEqual([false])
  // Another break, taken with no connection too: the call back from it is real
  await offline(b)
  await takeBreak(b)
  await expect(b.locator('#me-break')).toBeVisible()
  await online(b)
  await callButton(a).click()
  await expect(b.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  expect(await calls(b)).toBe(1)
  // Said once: not with what comes after, nor after a refresh
  await tapHalf(card(a, 'Ben'), 'left')
  await expect(myLife(b)).toHaveText('19')
  expect(await calls(b)).toBe(1)
  await b.reload()
  await tapHalf(card(a, 'Ben'), 'left')
  await expect(myLife(b)).toHaveText('18')
  await expect(b.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  expect(await calls(b)).toBe(0)
})

test('called back, then back and on another break with no connection: a new break, with its own call back', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben', {init: countCalls})
  await join(b, await host(a))
  await takeBreak(b)
  await callButton(a).click()
  await expect(b.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  await offline(b)
  await watchBreak(b)
  for (let i = 0; i < 2; i++) { // (pressed to and fro)
    await b.locator('#me-back').click()
    await expect(b.locator('#me-break')).toBeHidden()
    await takeBreak(b)
    await expect(b.locator('#me-break-sub')).toHaveText('Others can call you back once.')
  }
  await online(b)
  await expect(callButton(a)).toBeEnabled()
  await callButton(a).click()
  await expect(b.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  expect(await calls(b)).toBe(2)
  expect(await seen(b)).toEqual([true, false, true, false, true])
})

test('two tabs: a break taken in one with no connection shows in the other, and is called back from once', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben', {init: countCalls})
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await offline(b)
  await takeBreak(b)
  await expect(b.locator('#me-break')).toBeVisible()
  const b2 = await b.context().newPage()
  await join(b2, code) // (connected: it sends the break waiting on this phone)
  await expect(b2.locator('#me-break')).toBeVisible()
  await callButton(a).click()
  await expect(b2.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  // The first tab again: it hears of the same call, already announced
  await online(b)
  await expect(b.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  expect([await calls(b), await calls(b2)]).toEqual([0, 1])
  await b.locator('#me-back').click()
  await expect(callButton(a)).toHaveCount(0)
  await b2.evaluate(() => dispatchEvent(new Event('focus'))) // (used again: it takes the game back)
  await expect(b2.locator('#me-break')).toBeHidden()
})
