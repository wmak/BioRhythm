import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, wait} from './helpers.mjs'
import {RoomCore} from '../server/room-core.js'

// The sync server: surviving a restart (every deploy drops every connection), and phones too old
// for the server.

const dropAll = (page, code) => page.evaluate(c => fetch('/__demo/drop-all?room=' + c, {method: 'POST'}), code)

test('every connection dropping at once (a server deploy) loses nothing', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  const benSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Ben'})})
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(myLife(b)).toHaveText('17')
  await expect(benSeat.locator('.seat-life')).toHaveText('17')
  await dropAll(a, code)
  // Taps made while it's down still count, once
  await b.locator('#tap-minus').click()
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('15', {timeout: 8000})
  await expect(card(a, 'Ben').locator('.l')).toHaveText('15')
  await expect(benSeat.locator('.seat-life')).toHaveText('15')
  await expect(card(a, 'Ben')).not.toHaveClass(/offline/)
  await expect(card(b, 'Ann')).not.toHaveClass(/offline/)
  // The game itself survived: a newcomer gets it, and it carries on as normal
  const c = await phone(browser, 'Cat')
  await join(c, code)
  await expect(myLife(c)).toHaveText('20') // the game's start (host() starts at 20)
  await expect(card(c, 'Ben').locator('.l')).toHaveText('15')
  await tapHalf(card(c, 'Ann'), 'left', 2)
  await expect(myLife(a)).toHaveText('18')
  // Twice in a row, too
  await dropAll(a, code)
  await wait(a, 300)
  await dropAll(a, code)
  await b.locator('#tap-minus').click()
  await expect(card(a, 'Ben').locator('.l')).toHaveText('14', {timeout: 8000})
  await expect(card(c, 'Ben').locator('.l')).toHaveText('14')
  await expect(benSeat.locator('.seat-life')).toHaveText('14')
})

test('a phone too old for the server is asked to refresh, and refreshes by itself when idle', async ({browser}) => {
  const a = await phone(browser, 'Ann'), old = await phone(browser, 'Old')
  const code = await host(a)
  let loads = 0
  old.on('load', () => { loads++ })
  await old.goto(`/?testroom&pv=0#${code}`) // pv=0: older than the server accepts
  await expect.poll(() => loads, {timeout: 8000}).toBeGreaterThan(1) // it reloaded itself
  await expect(card(a, 'Old')).toHaveCount(0) // and never got into the game
  await old.close()
})

test('the same game open in two tabs: the newer tab has the connection, and they do not fight over it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  let sockets = 0
  a.on('websocket', () => { sockets++ })
  // A second tab in Ann's browser (same storage, so the same player)
  const a2 = await a.context().newPage()
  let sockets2 = 0
  a2.on('websocket', () => { sockets2++ })
  await a2.goto(`/?testroom#${code}`)
  await expect(a2.locator('#game')).toBeVisible()
  await expect(card(a2, 'Ben')).not.toHaveClass(/offline/)
  // Long enough for many reconnects (1 s apart in a real game) if the first tab tried to take it back
  await wait(a, 15000)
  expect(sockets).toBe(0)
  expect(sockets2).toBe(1)
  await expect(card(b, 'Ann')).not.toHaveClass(/offline/)
  // The newer tab plays on
  await tapHalf(card(a2, 'Ben'), 'left', 2)
  await expect(myLife(b)).toHaveText('18')
  // Looking at the first tab again gives it the connection back, once
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => sockets).toBe(1)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18')
  await wait(a, 15000)
  expect(sockets).toBe(1)
  expect(sockets2).toBe(1)
})

test('removing a connected player takes them out at once, and they can join again', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(c, 'Ben')).toBeVisible()
  await b.locator('#tap-minus').click()
  await expect(myLife(b)).toHaveText('19')
  let sockets = 0
  b.on('websocket', () => { sockets++ })
  a.once('dialog', d => d.accept())
  await a.locator('#share').click()
  await a.locator('#share-who .who', {hasText: 'Ben'}).getByRole('button', {name: 'Remove Ben'}).click()
  // Ben's phone is out of the game, told why, and offered the code to join again
  await expect(b.locator('#lobby')).toBeVisible()
  await expect(b.locator('#code-error')).toHaveText(/You were removed from game/)
  await expect(b.locator('#code')).toHaveValue(code.slice(0, 3) + '-' + code.slice(3))
  // Everyone else drops him
  await expect(a.locator('#share-who')).not.toContainText('Ben')
  await a.locator('#share-sheet .sheet-x').click()
  await expect(card(a, 'Ben')).toHaveCount(0)
  await expect(card(c, 'Ben')).toHaveCount(0, {timeout: 4000})
  // He stays out: his phone doesn't quietly reconnect
  await wait(b, 15000)
  expect(sockets).toBe(0)
  await expect(card(c, 'Ben')).toHaveCount(0)
  // Joining again works, and carries on where he was
  await join(b, code)
  await expect(myLife(b)).toHaveText('19')
  await expect(card(a, 'Ben')).toBeVisible({timeout: 6000})
  await expect(card(c, 'Ben').locator('.l')).toHaveText('19', {timeout: 6000})
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('18')
})

// ---------- The room's rules, played with raw connections (no app) ----------
// One phone as the server sees it: connects, says hello, and records what comes back
const base = () => test.info().project.use.baseURL
const hook = (path) => fetch(base() + path, {method: 'POST', headers: {Origin: base()}})
function raw(code, hello) {
  return new Promise(done => {
    const ws = new WebSocket(base().replace('http', 'ws') + '/room/' + code, {headers: {Origin: base()}})
    const c = {ws, msgs: [], closed: null, types: () => c.msgs.map(m => m.type)}
    ws.onopen = () => { ws.send(JSON.stringify({pv: 1, ...hello, type: 'hello'})); setTimeout(() => done(c), 300) }
    ws.onmessage = e => { if (e.data !== 'pong') c.msgs.push(JSON.parse(e.data)) }
    ws.onclose = e => { c.closed = e.code; done(c) }
  })
}
const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const newCode = () => Array.from({length: 6}, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join('')
const sec = n => `room-rules-secret-${n}-${Math.random()}`

test('room rules: create, join, taken, resume, and old codes', async () => {
  const code = newCode(), s1 = sec(1), s2 = sec(2)
  expect((await raw(code, {secret: s1})).types()).toEqual(['nogame'])
  const a = await raw(code, {secret: s1, create: true})
  expect(a.types()[0]).toBe('welcome')
  // Starting a game whose code is in use: taken (unless you're already in it)
  const t = await raw(code, {secret: s2, create: true})
  expect(t.types()).toEqual(['taken'])
  expect(t.closed).toBe(4409)
  // resume joins a game that exists, even for someone new to it, with no taken check
  const b = await raw(code, {secret: s2, resume: true})
  expect(b.types()[0]).toBe('welcome')
  expect(b.msgs[0].online).toContain(a.msgs[0].self)
  // A 4-letter code is never a game, whatever the phone asks
  const old = 'ABCD'
  expect((await raw(old, {secret: s1, create: true})).types()).toEqual(['nogame'])
  expect((await raw(old, {secret: s1, resume: true})).types()).toEqual(['nogame'])
  // Not signed in properly: no secret, or no hello first
  expect((await raw(code, {secret: 'short'})).closed).toBe(4400)
})

test('room rules: a deleted game comes back for its players with resume, not with a plain join', async () => {
  const code = newCode(), s1 = sec(1)
  const a = await raw(code, {secret: s1, create: true})
  a.ws.send(JSON.stringify({type: 'state', name: 'game', v: {start: 40}, seq: 1}))
  await new Promise(r => setTimeout(r, 100))
  await hook('/__demo/forget?room=' + code)
  await new Promise(r => setTimeout(r, 100))
  expect(a.closed).not.toBeNull()
  expect((await raw(code, {secret: s1})).types()).toEqual(['nogame'])
  const back = await raw(code, {secret: s1, resume: true})
  expect(back.types()[0]).toBe('welcome')
  expect(back.msgs[0].states).toEqual({}) // a fresh room: the phones bring the game back
})

test('room rules: a limited network is told how long to wait, but players already in the game get in', async () => {
  const code = newCode(), s1 = sec(1)
  const a = await raw(code, {secret: s1, create: true})
  a.ws.close()
  await hook(`/__demo/limit?ms=60000&why=guesses&room=${code}`)
  // Ann is in this game: never limited (and she doesn't use up the limit meant for strangers)
  expect((await raw(code, {secret: s1})).types()[0]).toBe('welcome')
  // A stranger is turned away, with the wait
  const s = await raw(code, {secret: sec(2)})
  expect(s.msgs).toEqual([{type: 'limited', retryMs: 60000, why: 'guesses'}])
  expect(s.closed).toBe(4429)
  // Once only
  expect((await raw(code, {secret: sec(3)})).types()[0]).toBe('welcome')
  // Too many new games: said as 'creates'
  const fresh = newCode()
  await hook(`/__demo/limit?ms=5000&why=creates&room=${fresh}`)
  expect((await raw(fresh, {secret: sec(4), create: true})).msgs).toEqual([{type: 'limited', retryMs: 5000, why: 'creates'}])
})

// ---------- The room's costs, tested on the room code itself ----------
// A room with a store that counts writes, and phones that record what they're sent
function bench() {
  const data = new Map(), conns = []
  let writes = 0
  const store = {get: k => data.get(k), put: (k, v) => { writes++; data.set(k, v) }, delete: k => { writes++; data.delete(k) }, keys: p => [...data.keys()].filter(k => k.startsWith(p))}
  const core = new RoomCore({store, conns: () => conns, trustUid: true})
  const phoneConn = async uid => {
    const c = {sent: [], closed: null, meta: {}, send: t => c.sent.push(JSON.parse(t)), close: code => { c.closed = code }}
    conns.push(c)
    await core.message(c, JSON.stringify({type: 'hello', pv: 1, uid, resume: true}))
    return c
  }
  return {core, data, phoneConn, writes: () => writes}
}

test('room costs: states are saved in batches, each once, and shared ones within a second', async () => {
  const {core, data, phoneConn, writes} = bench()
  const a = await phoneConn('ann'), b = await phoneConn('ben')
  const before = writes()
  for (let i = 0; i < 30; i++) await core.message(a, JSON.stringify({type: 'ustate', name: 'player', v: {life: 40 - i}}))
  expect(writes()).toBe(before) // nothing saved yet
  expect(b.sent.filter(m => m.type === 'ustate')).toHaveLength(30) // but every change went out at once
  // A newcomer gets the latest, from memory
  const c = await phoneConn('cat')
  expect(c.sent.find(m => m.type === 'welcome').ustates.player.ann).toEqual({life: 11})
  // A shared write is saved within a second, together with what was waiting
  await core.message(a, JSON.stringify({type: 'state', name: 'game', v: {start: 40}, seq: 1}))
  await new Promise(r => setTimeout(r, 1200))
  expect(data.get('s:game').v).toEqual({start: 40})
  expect(data.get('u:ann:player')).toEqual({life: 11})
  expect(writes() - before).toBeLessThanOrEqual(4) // 30 changes, a handful of rows (meta for Cat's join, 2 states)
  core.discard()
})

test('room costs: a phone can only send so fast, and only so many different states', async () => {
  const {core, phoneConn} = bench()
  const a = await phoneConn('ann')
  for (let i = 0; i < 20; i++) await core.message(a, JSON.stringify({type: 'ustate', name: 'n' + 'abcdefghijklmnopqrstu'[i], v: i}))
  const welcome = (await phoneConn('ben')).sent.find(m => m.type === 'welcome')
  expect(Object.keys(welcome.ustates)).toHaveLength(12) // the rest were ignored
  // Holding a button sends about 85 messages in 10 s: fine. Hundreds at once: cut off.
  const b = await phoneConn('bob')
  for (let i = 0; i < 100 && !b.closed; i++) await core.message(b, JSON.stringify({type: 'action', name: 'x', data: i}))
  expect(b.closed).toBeNull()
  for (let i = 0; i < 100 && !b.closed; i++) await core.message(b, JSON.stringify({type: 'action', name: 'x', data: i}))
  expect(b.closed).toBe(4429)
  core.discard()
})
