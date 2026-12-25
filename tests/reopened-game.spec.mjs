import {test, expect} from '@playwright/test'
import {phone, host, join, openCreate, inject, myLife, card, tapHalf, newLogLine, openReset} from './helpers.mjs'
import {RoomCore} from '../server/room-core.js'

// A game the server has deleted (a day after its last use) starts again from the copy on the first
// phone back in it, as a new run of that game. What a phone did before it heard so (left unsent
// last time, or done before the server answered) was done in the run its copy holds. It counts,
// once, unless the game was reset or reverted after it.

const post = (page, path) => page.evaluate(p => fetch(p, {method: 'POST'}).then(r => r.status), path)
const expire = async (page, code) => expect(await post(page, `/__demo/forget?room=${code}`)).toBe(204)
// A phone on a network so slow that nothing the server says arrives while localStorage 'test:hold'
// is set (through a refresh too); then it all does, in order
const slowNet = () => {
  const Real = window.WebSocket
  window.WebSocket = class extends Real {
    set onmessage(f) {
      const late = []
      const pass = () => { while (late.length && !localStorage.getItem('test:hold')) f(late.shift()) }
      super.onmessage = e => { if (e.data === 'pong') f(e); else { late.push(e); pass() } }
      addEventListener('test:arrive', pass)
    }
  }
}
const hold = (page, on) => page.evaluate(on => {
  if (on) localStorage.setItem('test:hold', '1'); else { localStorage.removeItem('test:hold'); dispatchEvent(new Event('test:arrive')) }
}, on)
const online = (page, on) => page.evaluate(on => { window.__offline = !on }, on)
const store = (page, what) => page.evaluate(async what => { const {S} = await import('/app/store.js'); return what === 'run' ? S.game?.run : S[what] }, what)
// The server has all of this phone's changes, and the phone's copy of the game has them too
const settled = (page, code, lives) => expect.poll(() => page.evaluate(([c, names]) => {
  const read = k => JSON.parse(localStorage.getItem(`biorhythm:${k}:${c}`))
  const players = Object.values(read('snap')?.players ?? {})
  return [(read('ops') ?? []).filter(o => o.st !== 'acked').length, Object.fromEntries(names.map(n => [n, players.find(p => p.name === n)?.life]))]
}, [code, Object.keys(lives)]), {timeout: 8000}).toEqual([0, lives])
const life = (page, name) => card(page, name).locator('.l')

test('changes left unsent last time, or made before the server answers, count once when the game comes back', async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: slowNet})
  const code = await host(a)
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await settled(a, code, {Ann: 17})
  // A tap with no connection; then the phone is put away, and the server deletes the game
  await online(a, false)
  await expect.poll(() => store(a, 'welcomed')).toBe(false)
  await tapHalf(a.locator('#tap-minus'), 'left', 1)
  await expect(myLife(a)).toHaveText('16')
  await hold(a, true)
  await expire(a, code)
  // Opened again: two more taps before the server has answered
  await a.reload()
  await expect(myLife(a)).toHaveText('16')
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await expect(myLife(a)).toHaveText('14')
  await hold(a, false)
  await settled(a, code, {Ann: 14})
  const b = await phone(browser, 'Ben')
  await join(b, code)
  await expect(life(b, 'Ann')).toHaveText('14')
  await expect(myLife(a)).toHaveText('14')
})

test("taps on a table's seats made before the server answers count when the game comes back", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390, init: slowNet})
  await t.goto('/?testroom')
  await openCreate(t)
  await t.locator('#create-table').click()
  await t.locator('#share-sheet .sheet-x').click()
  await expect(t.locator('#seats .seat-name')).toHaveCount(4)
  const code = new URL(t.url()).hash.slice(1)
  const seat = n => t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: `Seat ${n}`})})
  await tapHalf(seat(3), 'left', 3) // (seats 3 and 4 face this way: their left is −)
  await settled(t, code, {'Seat 3': 37, 'Seat 4': 40})
  await hold(t, true)
  await expire(t, code)
  await t.reload()
  await expect(seat(3).locator('.seat-life')).toHaveText('37')
  await tapHalf(seat(3), 'left', 2)
  await tapHalf(seat(4), 'left', 1)
  await hold(t, false)
  await settled(t, code, {'Seat 3': 35, 'Seat 4': 39})
  await expect(seat(3).locator('.seat-life')).toHaveText('35')
  await expect(seat(4).locator('.seat-life')).toHaveText('39')
})

test('however long the game, a tap made before the server answers counts when it comes back', async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: slowNet})
  const code = await host(a)
  // 150 more lines in the Log (more than a phone's copy keeps), by three other players
  const others = ['evil0001', 'evil0002', 'evil0003']
  for (const from of others) await inject(a, code, {from})
  for (const [k, from] of others.entries()) {
    await inject(a, code, {from, type: 'ops', ops: Array.from({length: 50}, (_, i) => ({id: `${from}-${i}`, to: i % 2 ? from : others[(k + 1) % 3], kind: 'life', d: 1}))})
  }
  await expect.poll(async () => (await store(a, 'log')).length).toBeGreaterThan(145)
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await settled(a, code, {Ann: 17})
  await hold(a, true)
  await expire(a, code)
  await a.reload()
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await expect(myLife(a)).toHaveText('15')
  await hold(a, false)
  await settled(a, code, {Ann: 15})
  await expect(myLife(a)).toHaveText('15')
})

test('a New game pressed before the server answers starts one when the game comes back, with the taps after it', async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: slowNet})
  const code = await host(a)
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await settled(a, code, {Ann: 17})
  await hold(a, true)
  await expire(a, code)
  await a.reload()
  await expect(myLife(a)).toHaveText('17')
  await openReset(a)
  await a.locator('#reset').click()
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await hold(a, false)
  await settled(a, code, {Ann: 18})
  await expect(myLife(a)).toHaveText('18')
  const b = await phone(browser, 'Ben')
  await join(b, code)
  await expect(life(b, 'Ann')).toHaveText('18')
  await b.locator('#hist-open').click()
  await expect(b.locator('#hist-list .hist-row', {hasText: 'Game reset by Ann'})).toHaveCount(1)
})

test("a Revert pressed before the server answers can't be done when the game comes back, but the taps after it count", async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: slowNet})
  const code = await host(a)
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await newLogLine(a)
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await settled(a, code, {Ann: 15})
  await hold(a, true)
  await expire(a, code)
  await a.reload()
  await expect(myLife(a)).toHaveText('15')
  await a.locator('#hist-open').click()
  await a.locator('#hist-list .hist-row', {hasText: 'Ann −3'}).click()
  await a.locator('#revert-go').click()
  await tapHalf(a.locator('#tap-minus'), 'left', 1)
  await hold(a, false)
  await settled(a, code, {Ann: 14})
  await expect(myLife(a)).toHaveText('14')
})

test('a tap another tab already delivered counts once when the game comes back, and one it never had counts too', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  // This tab has no connection: its taps wait
  await online(a, false)
  await expect.poll(() => store(a, 'welcomed')).toBe(false)
  await tapHalf(a.locator('#tap-minus'), 'left', 5)
  await expect.poll(() => a.evaluate(c => JSON.parse(localStorage.getItem(`biorhythm:ops:${c}`)).reduce((sum, o) => sum + o.d, 0), code)).toBe(-5)
  // The same game in another tab of the browser delivers them
  const tab2 = await a.context().newPage()
  await tab2.goto(`/?testroom#${code}`)
  await expect(life(b, 'Ann')).toHaveText('15')
  await settled(tab2, code, {Ann: 15})
  await tab2.close()
  // One more in the first tab; then the game is deleted, and this tab comes back to it
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expire(b, code)
  await online(a, true)
  await expect(myLife(b)).toHaveText('19')
  await settled(a, code, {Ann: 15, Ben: 19})
  await expect(myLife(a)).toHaveText('15')
  await expect(life(b, 'Ann')).toHaveText('15')
})

test("what a second tab left waiting counts once the app is opened again, but not a tap that went before the game expired", async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  // A tap waits in this tab, and another tab (with no connection either) reads it from the list
  await online(a, false)
  await expect.poll(() => store(a, 'welcomed')).toBe(false)
  await tapHalf(a.locator('#tap-minus'), 'left', 1)
  const tab2 = await a.context().newPage()
  await tab2.addInitScript(() => { window.__offline = true })
  await tab2.goto(`/?testroom#${code}`)
  await expect(myLife(tab2)).toHaveText('19')
  // This tab delivers it; the game is deleted, and comes back
  await online(a, true)
  await settled(a, code, {Ann: 19})
  await settled(b, code, {Ann: 19})
  const run = await store(a, 'run')
  await expire(b, code)
  await expect.poll(async () => { const now = await store(a, 'run'); return await store(a, 'welcomed') && now !== run && now === await store(b, 'run') }).toBe(true)
  // The other tab adds two taps to the same counter, and is closed with all three in its list
  await tapHalf(tab2.locator('#tap-minus'), 'left', 2)
  await expect(myLife(tab2)).toHaveText('17')
  await tab2.close()
  // One more here, with this tab's copy of the game saved after it; then the app is opened again
  await tapHalf(a.locator('#tap-minus'), 'left', 1)
  await expect(life(b, 'Ann')).toHaveText('18')
  await expect.poll(() => a.evaluate(c => Object.values(JSON.parse(localStorage.getItem(`biorhythm:snap:${c}`)).players).find(p => p.name === 'Ann').life, code)).toBe(18)
  await a.reload()
  await expect(life(b, 'Ann')).toHaveText('16')
  await settled(a, code, {Ann: 16})
  await expect(myLife(a)).toHaveText('16')
})

test("a tap that went but had no answer never counts twice when the game comes back from another phone's copy", async ({browser}) => {
  const a = await phone(browser, 'Ann', {init: slowNet}), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await hold(a, true)
  await tapHalf(a.locator('#tap-minus'), 'left', 2)
  await expect(life(b, 'Ann')).toHaveText('18') // it landed; Ann's phone doesn't hear so
  await online(a, false)
  await expect.poll(() => store(a, 'welcomed')).toBe(false)
  await tapHalf(card(a, 'Ben'), 'left', 1) // never went
  // Deleted, and back from Ben's copy, which has the first tap
  const run = await store(b, 'run')
  await expire(b, code)
  await expect.poll(() => store(b, 'run')).not.toBe(run)
  await hold(a, false)
  await online(a, true)
  await expect(myLife(b)).toHaveText('19')
  await settled(a, code, {Ann: 18, Ben: 19})
  await expect(myLife(a)).toHaveText('18')
  await expect(life(b, 'Ann')).toHaveText('18')
})

// ---------- The rule, tested on the room itself ----------
// A room with its store in memory, and phones that record what they're sent. copy(): what a phone
// in it now would bring the game back from later
function room() {
  const data = new Map(), conns = []
  const store = {get: k => data.get(k), put: (k, v) => data.set(k, structuredClone(v)), delete: k => data.delete(k), keys: p => [...data.keys()].filter(k => k.startsWith(p))}
  const core = new RoomCore({store, conns: () => conns, trustUid: true})
  const say = (c, m) => core.message(c, JSON.stringify(m))
  const enter = async (uid, hello = {}) => {
    const c = {sent: [], meta: {}, send: t => c.sent.push(JSON.parse(t)), close() {}}
    conns.push(c)
    await say(c, {type: 'hello', pv: 3, uid, profile: {name: uid}, ...hello})
    return c
  }
  // A change, and how it was answered (base: made after the latest reset or revert, unless given)
  let n = 0
  const tap = async (c, to, d, more = {}) => {
    const id = more.id ?? `t${++n}`
    await say(c, {type: 'ops', ops: [{id, to, kind: 'life', d, base: core.g.game.rewind, ...more}]})
    const {ok, why, dup} = c.sent.flatMap(m => m.ack ?? []).findLast(a => a.id === id)
    return dup ? 'dup' : ok ? 'ok' : why
  }
  const copy = () => { const {game, players, log} = core.g.welcome('nobody'); return JSON.parse(JSON.stringify({game, players, log})) }
  const lives = () => Object.fromEntries(Object.entries(core.g.players).map(([id, p]) => [id, p.life]))
  return {core, say, enter, tap, copy, lives}
}
// Ann and Ben's game at 40, Ann at 37
async function played() {
  const r = room(), ann = await r.enter('ann', {create: true, start: 40}), ben = await r.enter('ben')
  await r.tap(ann, 'ann', -3)
  return {...r, ann, ben}
}
// A change made in a copy's run, before its phone heard the game had come back
const madeIn = copy => ({base: copy.game.rewind, run: copy.game.run})

test('an older copy back first, with taps waiting, neither keeps a newer copy out nor loses the taps', async () => {
  const old = await played()
  const anns = old.copy() // Ann's phone sleeps from here
  await old.tap(old.ben, 'ben', -4)
  const bens = old.copy()
  const r = room(), ann = await r.enter('ann', {resume: true, seed: anns})
  expect(await r.tap(ann, 'ann', -5, {id: 'w1', ...madeIn(anns)})).toBe('ok')
  expect(r.lives()).toEqual({ann: 32, ben: 40})
  const replaced = r.copy()
  await r.enter('ben', {resume: true, seed: bens})
  expect(r.lives()).toEqual({ann: 32, ben: 36})
  expect(await r.tap(ann, 'ann', -5, {id: 'w1', ...madeIn(anns)})).toBe('dup') // (its answer was lost, say)
  // One made in the game that was replaced, with no connection, so her phone hadn't heard
  expect(await r.tap(ann, 'ann', -2, madeIn(replaced))).toBe('ok')
  expect(r.lives()).toEqual({ann: 30, ben: 36})
  // The older copy again, or one of the game it was: neither replaces the newer one
  for (const seed of [anns, replaced]) await r.enter('ann', {resume: true, seed})
  expect(r.lives()).toEqual({ann: 30, ben: 36})
  r.core.discard(); old.core.discard()
})

test('a newer copy with a reset the tap was made before: the tap is not carried into it', async () => {
  const old = await played()
  const anns = old.copy()
  await old.say(old.ben, {type: 'reset', id: 'r1', start: 30, base: old.core.g.game.rewind})
  await old.tap(old.ben, 'ben', -1)
  const r = room(), ann = await r.enter('ann', {resume: true, seed: anns})
  expect(await r.tap(ann, 'ann', -5, madeIn(anns))).toBe('ok')
  const replaced = r.copy()
  await r.enter('ben', {resume: true, seed: old.copy()})
  expect(r.lives()).toEqual({ann: 30, ben: 29})
  expect(await r.tap(ann, 'ann', -2, madeIn(replaced))).toBe('stale') // (nor is one made there since)
  r.core.discard(); old.core.discard()
})

test('made before a reset, revert or restore the phone never saw, or in another run, it is refused', async () => {
  const old = await played()
  const before = madeIn(old.copy())
  const line = old.core.g.game.seq
  const back = async (seed, change) => {
    const r = room(), ben = await r.enter('ben', {resume: true, seed}), ann = await r.enter('ann')
    const answers = [await r.tap(ann, 'ann', -5, change)]
    // The same once the game has been reset since it came back
    await r.say(ben, {type: 'reset', id: 'r9', start: 40, base: r.core.g.game.rewind})
    answers.push(await r.tap(ann, 'ann', -5, change))
    r.core.discard()
    return answers
  }
  expect(await back(old.copy(), before)).toEqual(['ok', 'stale'])
  // (its Log lines don't matter: a long game's copy hasn't got them all)
  expect(await back({...old.copy(), log: []}, before)).toEqual(['ok', 'stale'])
  expect(await back(old.copy(), {...before, run: 'another'})).toEqual(['stale', 'stale'])
  expect(await back(old.copy(), {base: before.base})).toEqual(['stale', 'stale']) // (an older page doesn't say its run)
  // Ben resets the game, undoes that, and goes back to a line: each a game Ann's phone never saw
  for (const type of ['reset', 'restore', 'revert']) {
    await old.tap(old.ben, 'ben', -1)
    const to = type === 'restore' ? line : old.core.g.game.seq
    await old.say(old.ben, {type, id: `m-${type}`, start: 40, to, base: old.core.g.game.rewind})
    expect(old.ben.sent.flatMap(m => m.ack ?? []).find(a => a.id === `m-${type}`), type).toMatchObject({ok: true})
    expect(await back(old.copy(), before), type).toEqual(['stale', 'stale'])
    expect(await back(old.copy(), madeIn(old.copy())), type).toEqual(['ok', 'stale'])
  }
  old.core.discard()
})

test('a New game pressed in the run before is carried out, but not over one somebody else has started since', async () => {
  const old = await played(), seed = old.copy()
  for (const benFirst of [false, true]) {
    const r = room(), ben = await r.enter('ben', {resume: true, seed}), ann = await r.enter('ann')
    if (benFirst) { await r.say(ben, {type: 'reset', id: 'b1', start: 30, base: r.core.g.game.rewind}); await r.tap(ben, 'ben', -4) }
    await r.say(ann, {type: 'reset', id: 'a1', start: 25, ...madeIn(seed)})
    expect(ann.sent.flatMap(m => m.ack ?? []).find(a => a.id === 'a1')).toMatchObject({ok: !benFirst})
    expect(r.lives()).toEqual(benFirst ? {ann: 30, ben: 26} : {ann: 25, ben: 25})
    r.core.discard()
  }
  old.core.discard()
})
