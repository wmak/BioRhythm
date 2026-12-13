import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, openMenu, wait, showCmd, answer, openReset} from './helpers.mjs'

// What a phone sends: changes and controls kept on the phone until the server answers, sent
// again (once) after a lost answer, a dead connection or a refresh, and never lost or doubled.

const uidOf = page => page.evaluate(() => localStorage.getItem('testroom:uid'))
const asleep = page => page.evaluate(() => { window.__offline = true })
const awake = page => page.evaluate(() => { window.__offline = false })
// A phone with no connection that stays that way through a refresh (window.__offline is reset by
// one): while localStorage 'test:nonet' is set, the page can't open a connection at all
const noNet = () => {
  const Real = window.WebSocket
  window.WebSocket = class extends Real {
    constructor(...a) { if (localStorage.getItem('test:nonet')) throw new Error('no network (test)'); super(...a) }
  }
}
const setNoNet = (page, on) => page.evaluate(on => { if (on) localStorage.setItem('test:nonet', '1'); else localStorage.removeItem('test:nonet') }, on)
const ops = (page, code) => page.evaluate(code => JSON.parse(localStorage.getItem('biorhythm:ops:' + code)) ?? [], code)

test('opening another game\'s link mid-game keeps me in the first game', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const first = await host(a)
  await join(b, first)
  const second = await host(c)
  await expect(card(a, 'Ben')).toBeVisible()
  await b.evaluate(code => { location.hash = code }, second)
  await answer(b)
  await expect(card(b, 'Cat')).toBeVisible()
  // Ann's game still has Ben, his phone just isn't there
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await wait(a, 3000)
  await expect(card(a, 'Ben')).toBeVisible()
  await a.locator('#share').click()
  await expect(a.locator('#share-who .who', {hasText: 'Ben'})).toContainText('Asleep or gone')
})

test('taps made before the server first answers count', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  // Ben's phone hears the game a while after it opens (a slow network)
  const b = await phone(browser, 'Ben', {init: () => {
    const Real = window.WebSocket
    window.WebSocket = class extends Real {
      set onmessage(f) {
        super.onmessage = e => {
          if (!window.__held && String(e.data).includes('"type":"welcome"')) { window.__held = true; setTimeout(() => f(e), 1500) } else f(e)
        }
      }
    }
  }})
  const code = await host(a)
  await join(b, code)
  await tapHalf(b.locator('#tap-minus'), 'left', 2)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18', {timeout: 6000})
  await expect(myLife(b)).toHaveText('18')
})

test('a reset and taps made offline survive a refresh, go once when back, and a double press resets once', async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: noNet}), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await tapHalf(b.locator('#tap-minus'), 'left', 3)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
  await asleep(a)
  await expect(card(b, 'Ann')).toHaveClass(/offline/, {timeout: 6000})
  // Nothing seems to happen offline, so the reset is pressed twice
  for (let i = 0; i < 2; i++) {
    await openReset(a)
    await a.locator('#reset').click()
  }
  // The dot says something is waiting to go
  await expect(a.locator('#status-dot')).toHaveClass(/sending/, {timeout: 6000})
  await tapHalf(a.locator('#tap-minus'), 'left', 1) // after the reset
  await setNoNet(a, true)
  await a.reload()
  await expect(a.locator('#game')).toBeVisible()
  await wait(a, 2000)
  await expect(myLife(b)).toHaveText('17') // nothing has gone yet
  await setNoNet(a, false)
  await a.evaluate(() => dispatchEvent(new Event('online')))
  await expect(myLife(b)).toHaveText('20', {timeout: 10000})
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19') // the tap counts, after the reset
  await expect(myLife(a)).toHaveText('19')
  await wait(a, 6000)
  await expect(myLife(b)).toHaveText('20')
  await expect(myLife(a)).toHaveText('19')
  // Reset once: the game before it (Ben at 17) is still the one a reset can be undone to
  await b.locator('#hist-open').click()
  await expect(b.locator('#hist-list .hist-row', {hasText: 'Game reset by Ann'})).toHaveCount(1)
  await expect(b.locator('#hist-list .hist-row.prev', {hasText: 'Ben −3'})).toBeVisible()
})

test('a reset whose answer was lost doesn\'t make later taps late', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await wait(a, 2000) // (nothing else of Ann's waiting for an answer)
  await a.evaluate(() => { window.__dropReplies = 1 })
  await openReset(a)
  await a.locator('#reset').click()
  await wait(a, 6000) // the reset goes again, and is recognised as the same one
  await expect.poll(() => b.evaluate(async () => (await import('/app/store.js')).S.log.some(e => e.k === 'r' && e.by))).toBe(true)
  // Someone else resets after it; Ann's taps after that still count
  await tapHalf(b.locator('#tap-minus'), 'left', 2)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18')
  await openReset(b)
  await b.locator('#reset').click()
  await expect(card(a, 'Ben').locator('.l')).toHaveText('20')
  await tapHalf(a.locator('#tap-minus'), 'left', 1)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
  await wait(a, 3000)
  await expect(myLife(a)).toHaveText('19')
})

test('taps made offline after a change whose answer was lost all count', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await a.evaluate(() => { window.__dropReplies = 1 })
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('19') // it landed; Ann's phone didn't hear so
  await asleep(a)
  await wait(a, 6000) // Ann's phone gives up waiting and will send it again
  // (offline, Ann's phone can't know the first landed, so it may show it twice until it's back)
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await awake(a)
  await expect(myLife(b)).toHaveText('17', {timeout: 10000})
  await wait(a, 6000)
  await expect(myLife(b)).toHaveText('17')
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
})

test('offline taps on several players join up per counter before they go', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  await expect(card(a, 'Cat')).toBeVisible()
  await asleep(a)
  await wait(a, 3000) // (the connection goes on the phone's next heartbeat)
  for (let i = 0; i < 3; i++) {
    await tapHalf(card(a, 'Ben'), 'left', 1)
    await tapHalf(card(a, 'Cat'), 'left', 1)
  }
  await wait(a, 3000)
  expect((await ops(a, code)).filter(o => o.st !== 'acked')).toHaveLength(2)
  await awake(a)
  await expect(myLife(b)).toHaveText('17', {timeout: 10000})
  await expect(myLife(c)).toHaveText('17')
})

test('a long offline backlog all lands: more than one message holds, and more than the server takes at once', async ({browser}) => {
  test.setTimeout(40000)
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  await expect(card(a, 'Cat')).toBeVisible()
  const ben = await uidOf(b), cat = await uidOf(c)
  await asleep(a)
  await wait(a, 3000)
  // 45 changes to Ben and 30 to Cat that can't join up (each too big to add to the last)
  await a.evaluate(async ([ben, cat]) => {
    const St = await import('/app/store.js')
    for (let i = 0; i < 45; i++) St.change(ben, {kind: 'life', d: 120})
    for (let i = 0; i < 30; i++) St.change(cat, {kind: 'life', d: 120})
  }, [ben, cat])
  await awake(a)
  await expect(myLife(c)).toHaveText(String(20 + 30 * 120), {timeout: 15000})
  await expect(myLife(b)).toHaveText(String(20 + 45 * 120), {timeout: 25000})
  await expect.poll(async () => (await ops(a, code)).filter(o => o.st !== 'acked').length, {timeout: 5000}).toBe(0)
})

test('a tap just before a refresh isn\'t lost', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await asleep(a)
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await a.reload()
  await expect(myLife(b)).toHaveText('18', {timeout: 10000})
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18')
})

test('a change by someone else shows its size on the card, and on my own panel when it is mine', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  // Ben's and Cat's phones at real speed: a change's size shows for 1.6 s (at test speed, too
  // briefly to check where it is, and then that it's on Ben's own panel too)
  await b.goto(`/?testroom&speed=1#${code}`)
  await c.goto(`/?testroom&speed=1#${code}`)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(c, 'Ben')).toBeVisible()
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(card(c, 'Ben').locator('.d')).toHaveText('−3')
  // On the card's − side, level with the number, in place of its faint −
  const where = () => card(c, 'Ben').evaluate(el => {
    const d = el.querySelector('.d').getBoundingClientRect(), l = el.querySelector('.l').getBoundingClientRect(), mid = x => x.top + x.height / 2
    const pos = el.querySelector('.d').classList.contains('pos')
    return {side: d.right <= l.left ? 'left' : d.left >= l.right ? 'right' : 'over', level: Math.abs(mid(d) - mid(l)) < 6,
      hint: getComputedStyle(el, pos ? '::after' : '::before').visibility}
  })
  expect(await where()).toEqual({side: 'left', level: true, hint: 'hidden'})
  await expect(b.locator('#me-delta')).toHaveText('−3')
  await expect(myLife(b)).toHaveText('17')
  // A gain: on the + side
  await expect(card(c, 'Ben').locator('.d')).toHaveCount(0, {timeout: 4000})
  await tapHalf(card(a, 'Ben'), 'right', 2)
  await expect(card(c, 'Ben').locator('.d')).toHaveText('+2')
  expect(await where()).toEqual({side: 'right', level: true, hint: 'hidden'})
})

test('the menu shows the mode I chose at once, and the server\'s answer while open', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  await openMenu(a)
  const one = a.locator('#mode-menu [data-mode="1"]'), cmdr = a.locator('#mode-menu [data-mode="0"]')
  await expect(cmdr).toHaveClass(/\bon\b/)
  await one.click()
  await expect(one).toHaveClass(/\bon\b/)
  await expect(cmdr).not.toHaveClass(/\bon\b/)
  await wait(a, 2000)
  await expect(one).toHaveClass(/\bon\b/)
  await cmdr.click()
  await expect(cmdr).toHaveClass(/\bon\b/)
  await wait(a, 2000)
  await expect(cmdr).toHaveClass(/\bon\b/)
})

test('a table on a real phone (no test id) keeps its seating through reloads', async ({browser}) => {
  test.setTimeout(40000)
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await t.goto('/')
  await t.locator('#join-table').click()
  await t.locator('#code').fill(code)
  await expect(t.locator('#table')).toBeVisible()
  if (await t.locator('#share-sheet').isVisible()) await t.locator('#share-sheet .sheet-x').click()
  const names = async () => (await t.locator('#seats .seat-name').allTextContents()).join(',')
  await expect.poll(async () => (await names()).split(',').length, {timeout: 10000}).toBe(4)
  await t.locator('#t-seats').click()
  await t.locator('#seats .seat').nth(0).click()
  await t.locator('#seats .seat').nth(3).click()
  await t.locator('#t-seats').click()
  const seating = await names()
  for (let i = 0; i < 2; i++) {
    await t.reload()
    await expect(t.locator('#table')).toBeVisible()
    // Back in the game (the server's welcome, with everyone in it, has arrived), then a moment for
    // anything that would still reseat it
    await expect.poll(() => t.evaluate(async () => (await import('/app/store.js')).S.welcomed), {timeout: 10000}).toBe(true)
    await t.waitForTimeout(500)
    expect(await names()).toBe(seating)
  }
})

test('a table removed by a player keeps its layout, like a phone keeps its game', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
  await expect.poll(() => t.evaluate(code => !!localStorage.getItem('biorhythm:layout:' + code), code)).toBe(true)
  await a.locator('#share').click()
  await a.locator('#share-who').getByRole('button', {name: 'Remove Table'}).click()
  await answer(a)
  await expect(t.locator('#lobby')).toBeVisible()
  await expect(t.locator('#code-error')).toContainText('removed')
  expect(await t.evaluate(code => [localStorage.getItem('biorhythm:layout:' + code), localStorage.getItem('biorhythm:snap:' + code)].every(Boolean), code)).toBe(true)
})

test('a table that vanished without Exit can be removed from a phone, seats and all', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Seat 1'})).toBeVisible()
  await showCmd(a)
  await expect(a.locator('#me-cmdbox .cmd-cell-name', {hasText: 'Seat 1'})).toBeVisible()
  await t.context().close()
  await a.locator('#share').click()
  const row = a.locator('#share-who .who', {hasText: 'Not connected'})
  await expect(row).toContainText('Seat 1', {timeout: 8000})
  await row.getByRole('button', {name: 'Remove Table'}).click()
  await answer(a)
  await expect(row).toHaveCount(0, {timeout: 5000})
  await a.locator('#share-sheet .sheet-x').click()
  await expect(a.locator('#me-cmdbox .cmd-cell-name', {hasText: 'Seat 1'})).toBeHidden()
})

test('a table removed by a player keeps who sits where, and asks for no new seats', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
  await expect(t.locator('#seats .seat-name', {hasText: 'Seat 3'})).toBeVisible()
  const layout = () => t.evaluate(code => JSON.parse(localStorage.getItem('biorhythm:layout:' + code))?.seats, code)
  await t.waitForTimeout(500)
  const before = await layout()
  expect(before.filter(Boolean)).toHaveLength(4)
  await a.locator('#share').click()
  await a.locator('#share-who').getByRole('button', {name: 'Remove Table'}).click()
  await answer(a)
  await expect(t.locator('#lobby')).toBeVisible()
  expect(await layout()).toEqual(before)
  const asked = await t.evaluate(code => (JSON.parse(localStorage.getItem('biorhythm:ctl:' + code)) ?? []).filter(c => c.msg.type === 'seat' && c.st !== 'acked'), code)
  expect(asked).toEqual([])
})
