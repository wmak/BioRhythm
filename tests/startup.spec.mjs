import {test, expect} from '@playwright/test'
import {openCreate, track, wait} from './helpers.mjs'

// The app that can't start: its page and its scripts from different versions (a new one goes out
// while a phone still has one of them in its cache), a script that doesn't load, site data blocked.
// Every button used to be dead then, with no word why. Now the page reloads itself once, and if
// that doesn't help it says so, with a Reload button.

// A phone on a page that may be served changed: html(text, n) for its nth load. Counts the loads.
// (No service worker: it would fetch the files itself, past these routes. And errors are expected.)
async function visitor(browser, {init, html = s => s} = {}) {
  const context = await track(await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce', serviceWorkers: 'block'}))
  if (init) await context.addInitScript(init)
  const page = await context.newPage(), v = {page, html, loads: 0}
  await page.route(url => url.pathname === '/', async route => {
    const response = await route.fetch()
    await route.fulfill({response, body: v.html(await response.text(), ++v.loads)})
  })
  return v
}
// The page as it was before a button was added to it
const without = id => html => {
  const old = html.replace(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?</button>`), '')
  if (old === html) throw new Error(`no button #${id} to take out`)
  return old
}
const open = v => v.page.goto('/?testroom', {waitUntil: 'commit'}) // (it may reload itself before it has loaded)
const message = v => v.page.locator('#start-failed')
async function works(v) {
  await openCreate(v.page) // (the tab answers)
  await expect(message(v)).toBeHidden()
}

test('a page older than its scripts reloads itself once, then says so, and Reload starts the app', async ({browser}) => {
  const v = await visitor(browser, {html: without('menu-last-log')})
  await open(v)
  await expect(message(v)).toBeVisible()
  await expect(message(v)).toContainText("The app couldn't start. Check your connection")
  await expect(v.page.locator('#lobby')).toBeHidden()
  await wait(v.page, 5000)
  expect(v.loads).toBe(2)
  // Pressed with nothing changed: the same message, and no second reload by itself
  await message(v).getByRole('button', {name: 'Reload'}).click()
  await expect.poll(() => v.loads).toBe(3)
  await expect(message(v)).toBeVisible()
  await wait(v.page, 5000)
  expect(v.loads).toBe(3)
  // The new page is there now
  v.html = s => s
  await message(v).getByRole('button', {name: 'Reload'}).click()
  await works(v)
  expect(v.loads).toBe(4)
})

test('a reload that brings the right page starts the app, and a later failure may reload once again', async ({browser}) => {
  const old = without('menu-last-log')
  // (and a page from before the Back to game button, which the app can do without, is right enough)
  const v = await visitor(browser, {html: (s, n) => n === 1 ? old(s) : without('back-game')(s)})
  await open(v)
  await works(v)
  expect(v.loads).toBe(2)
  v.html = old
  await open(v)
  await expect(message(v)).toBeVisible()
  expect(v.loads).toBe(4)
})

test("a script that doesn't load is a failed start; a slow one, or errors that aren't the app's, aren't", async ({browser}) => {
  const v = await visitor(browser)
  await v.page.route('**/app/dice.js', route => route.fulfill({status: 404, body: 'not found'}))
  await open(v)
  await expect(message(v)).toBeVisible()
  expect(v.loads).toBe(2)
  // An error and a rejection from something else (an extension, say) while a script is still on its way,
  // the crash reports blocked, and errors once the app has started
  const w = await visitor(browser, {init: () => {
    setTimeout(() => { throw new Error('not the app') }, 100)
    Promise.reject(new Error('not the app either'))
  }})
  let arrived = false
  await w.page.route('**/app/dice.js', async route => { await new Promise(r => setTimeout(r, 1000)); arrived = true; await route.continue() })
  for (const f of ['sentry.js', 'release.js']) await w.page.route(`**/${f}`, route => route.abort())
  await open(w)
  await works(w)
  expect(arrived).toBe(true)
  await w.page.evaluate(() => { setTimeout(() => { throw new Error('later') }); Promise.reject(new Error('later too')) })
  await wait(w.page, 5000)
  await expect(message(w)).toBeHidden()
  await expect(w.page.locator('#lobby')).toBeVisible()
  expect(w.loads).toBe(1)
})

test("with site data blocked, or offline, it doesn't reload: it says so at once", async ({browser}) => {
  const blocked = await visitor(browser, {init: () => {
    for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, {get() { throw new DOMException('The operation is insecure.', 'SecurityError') }})
  }})
  await open(blocked)
  await expect(message(blocked)).toContainText('This browser blocks site data')
  const offline = await visitor(browser, {html: without('menu-last-log'), init: () => Object.defineProperty(navigator, 'onLine', {get: () => false})})
  await open(offline)
  await expect(message(offline)).toContainText('Check your connection')
  await wait(offline.page, 5000)
  expect(blocked.loads).toBe(1)
  expect(offline.loads).toBe(1)
  // A phone too old for the app keeps the message made for it
  const old = await visitor(browser, {html: without('menu-last-log'), init: () => { delete window.HTMLDialogElement }})
  await open(old)
  await expect(old.page.locator('body')).toContainText('This browser is too old')
  await wait(old.page, 5000)
  await expect(message(old)).toHaveCount(0)
  expect(old.loads).toBe(1)
})

test('it never reloads over and over, even if the browser forgets that it did', async ({browser}) => {
  const forgets = [
    () => sessionStorage.clear(),
    () => { if (location.protocol !== 'about:') history.replaceState(null, '') },
  ]
  for (const init of forgets) {
    const v = await visitor(browser, {html: without('menu-last-log'), init})
    await open(v)
    await expect(message(v)).toBeVisible()
    await wait(v.page, 5000)
    expect(v.loads).toBe(2)
  }
})
