import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf, wait, openReset} from './helpers.mjs'

// What happens to what a phone does while it can't reach the server, or just as it reconnects:
// nothing is sent before a connection's welcome, nothing adds up wrongly, and actions of the
// moment don't run long after (or more than once).

const asleep = page => page.evaluate(() => { window.__offline = true })
const awake = page => page.evaluate(() => { window.__offline = false })
const uidOf = page => page.evaluate(() => localStorage.getItem('testroom:uid'))
const logOf = (page, k) => page.evaluate(async k => (await import('/app/store.js')).S.log.filter(e => !e.p && e.k === k), k)

test('a tap right after my reset that never arrived waits for the new connection\'s welcome, and counts', async ({browser}) => {
  // Ann's phone can lose its reset on the way, and hears the next welcome late
  const a = await phone(browser, 'Ann', {init: () => {
    const Real = window.WebSocket
    window.__socks = []
    window.WebSocket = class extends Real {
      constructor(...x) { super(...x); window.__socks.push(this) }
      send(d) { if (window.__swallow && String(d).includes('"type":"reset"')) return; super.send(d) }
      set onmessage(f) {
        super.onmessage = e => {
          if (window.__holdWelcome && String(e.data).includes('"type":"welcome"')) { window.__holdWelcome = false; setTimeout(() => f(e), 800) } else f(e)
        }
      }
    }
  }})
  const b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await expect(card(b, 'Ann').locator('.l')).toHaveText('17')
  await openReset(a)
  await a.evaluate(async () => {
    const sync = await import('/app/sync.js')
    const sleep = n => new Promise(r => setTimeout(r, n))
    window.__swallow = true
    document.querySelector('#reset').click() // sent, but lost on the way
    await sleep(20)
    window.__swallow = false
    window.__holdWelcome = true
    window.__socks.at(-1).close() // the connection drops
    const old = window.__socks.length
    while (window.__socks.length === old || window.__socks.at(-1).readyState !== 1) await sleep(5)
    sync.changeLife(-1) // tapped as the new connection opens, before its welcome
  })
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19', {timeout: 6000})
  await wait(a, 4000)
  await expect(myLife(a)).toHaveText('19')
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
})

test('poison at 0: − then + is 1, offline too, and a − that does nothing isn\'t kept', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  const ann = await uidOf(a)
  const poisonOnBen = () => b.evaluate(async id => (await import('/app/store.js')).S.players[id]?.poison ?? null, ann)
  const tap = d => a.evaluate(async d => (await import('/app/sync.js')).changeMine({kind: 'poison', d}), d)
  await tap(-1); await tap(1)
  await expect.poll(poisonOnBen).toBe(1)
  await asleep(a)
  await wait(a, 3000)
  await tap(-1); await tap(-1); await tap(1)
  await wait(a, 1000)
  await awake(a)
  await wait(a, 3000)
  await expect.poll(poisonOnBen).toBe(1)
  expect((await a.evaluate(code => JSON.parse(localStorage.getItem('biorhythm:ops:' + code)), code)).filter(o => o.st !== 'acked')).toEqual([])
})

test('Roll pressed three times offline rolls once; one never sent for a minute is dropped', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await asleep(a)
  await wait(a, 3000)
  for (let i = 0; i < 3; i++) {
    await a.locator('#rng-open').click()
    await a.locator('#rng-dice [data-sides="6"]').click()
  }
  await awake(a)
  await expect.poll(async () => (await logOf(b, 'x')).length).toBe(1)
  await wait(a, 3000)
  expect(await logOf(b, 'x')).toHaveLength(1)
  // Pressed offline, and still not sent a minute later: dropped
  await asleep(a)
  await wait(a, 3000)
  await a.locator('#rng-open').click()
  await a.locator('#rng-dice [data-sides="20"]').click()
  // A minute goes by on Ann's phone: its clock moved on past it (as after the phone slept)
  // rather than waited out
  await a.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 65000 })
  await awake(a)
  await wait(a, 4000)
  expect(await logOf(b, 'x')).toHaveLength(1)
})

test('Reset pressed twice offline resets once, even with my name changed between', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(b.locator('#tap-minus'), 'left', 2)
  await asleep(a)
  await wait(a, 3000)
  await openReset(a)
  await a.locator('#reset').click()
  await a.evaluate(async () => (await import('/app/store.js')).control({type: 'profile', profile: {name: 'Annie'}}))
  await openReset(a)
  await a.locator('#reset').click()
  await awake(a)
  await expect(myLife(b)).toHaveText('20', {timeout: 6000})
  await wait(a, 3000)
  // Reset once: the game before it (Ben at 18) is still the one a reset can be undone to
  expect(await b.evaluate(async () => (await import('/app/store.js')).S.log.filter(e => e.p && e.k === 'l').map(e => e.af))).toEqual([18])
})

test('a revert by someone else doesn\'t show on my panel as a change', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  // Ann's phone at real speed: a change shows for 1.6 s (at test speed, too briefly to check where)
  await a.goto(`/?testroom&speed=1#${code}`)
  await expect(card(b, 'Ann')).toBeVisible()
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(card(b, 'Ann'), 'left', 3)
  await expect(myLife(a)).toHaveText('17')
  await expect(a.locator('#me-delta')).toHaveText('−3')
  // On the − side of my life total, level with it, in place of the faint −
  const where = () => a.evaluate(() => {
    const r = el => document.querySelector(el).getBoundingClientRect()
    const d = r('#me-delta'), l = r('#me-life'), mid = x => x.top + x.height / 2
    const sign = document.querySelector('#me-delta').classList.contains('neg') ? '#tap-minus' : '#tap-plus'
    return {side: d.right <= l.left ? 'left' : d.left >= l.right ? 'right' : 'over', level: Math.abs(mid(d) - mid(l)) < 4,
      hint: getComputedStyle(document.querySelector(`${sign} > span`)).visibility}
  })
  expect(await where()).toEqual({side: 'left', level: true, hint: 'hidden'})
  await expect(a.locator('#me-delta')).toBeEmpty({timeout: 4000}) // the change shown fades
  // A gain: on the + side
  await tapHalf(card(b, 'Ann'), 'right', 2)
  await expect(a.locator('#me-delta')).toHaveText('+2')
  expect(await where()).toEqual({side: 'right', level: true, hint: 'hidden'})
  await expect(a.locator('#me-delta')).toBeEmpty({timeout: 4000})
  await expect(myLife(a)).toHaveText('19')
  await a.evaluate(() => {
    window.__deltas = []
    new MutationObserver(() => window.__deltas.push(document.querySelector('#me-delta').textContent)).observe(document.querySelector('#me-delta'), {childList: true, characterData: true, subtree: true, attributes: true})
  })
  const start = (await logOf(b, 'r'))[0].n
  await b.evaluate(async n => (await import('/app/sync.js')).revertTo(n), start)
  await expect(myLife(a)).toHaveText('20')
  await a.waitForTimeout(1000) // (Ann's phone runs at real speed)
  expect((await a.evaluate(() => window.__deltas)).filter(t => /\d/.test(t))).toEqual([])
})

test('two tabs on one game: the tab in the background doesn\'t wipe the other\'s waiting changes', async ({browser}) => {
  const a1 = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a1)
  await join(b, code)
  await expect(card(b, 'Ann')).toBeVisible()
  const a2 = await a1.context().newPage()
  await join(a2, code) // the newer tab has the connection now
  await expect(card(a2, 'Ben')).toBeVisible()
  await asleep(a2)
  await wait(a2, 3000)
  await tapHalf(card(a2, 'Ben'), 'left', 2)
  await wait(a2, 1000)
  const waiting = () => a1.evaluate(code => (JSON.parse(localStorage.getItem('biorhythm:ops:' + code)) ?? []).filter(o => o.st !== 'acked').reduce((n, o) => n + o.d, 0), code)
  expect(await waiting()).toBe(-2)
  // The first tab saves as it goes out of sight
  await a1.evaluate(() => dispatchEvent(new Event('pagehide')))
  expect(await waiting()).toBe(-2)
  // and the change survives the second tab's refresh
  await a2.reload()
  await expect(myLife(b)).toHaveText('18', {timeout: 6000})
})

test('a reset the server is too busy for goes again later, with the taps made after it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(b.locator('#tap-minus'), 'left', 2)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18')
  // Ann's phone hears "busy" for its next reset (as if others had just reset several times)
  await a.evaluate(async () => {
    const St = await import('/app/store.js')
    const id = 'busy-test-reset'
    St.control({type: 'reset', start: 20, id})
    // the server's answer to the first send, replaced by a busy refusal
    St.receive({type: 'upd', seq: 0, ack: [{id, ok: false, why: 'busy'}]})
    ;(await import('/app/sync.js')).changeLife(-1)
  })
  await expect(myLife(b)).toHaveText('20', {timeout: 6000})
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19', {timeout: 6000})
  await wait(a, 3000)
  await expect(myLife(a)).toHaveText('19')
})

test('taps made behind my revert that is refused don\'t land in a game someone else reset meanwhile', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(myLife(b)).toHaveText('17')
  const line = (await logOf(a, 'l')).at(-1).n
  await asleep(a)
  await wait(a, 3000)
  // Offline: Ann reverts to that line, then taps Ben; meanwhile Ben resets the game
  await a.evaluate(async n => (await import('/app/sync.js')).revertTo(n), line)
  await tapHalf(card(a, 'Ben'), 'left', 7)
  await openReset(b)
  await b.locator('#reset').click()
  await expect(myLife(b)).toHaveText('20')
  // Ann's revert is refused (its line is in the game before the reset), and the taps made after
  // it were made before the reset: dropped
  await awake(a)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('20', {timeout: 6000})
  await wait(a, 3000)
  await expect(myLife(b)).toHaveText('20')
  await expect(card(a, 'Ben').locator('.l')).toHaveText('20')
})
