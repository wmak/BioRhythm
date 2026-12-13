import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, wait, answer} from './helpers.mjs'
import {RoomCore, CAPS, ROW_CHARS} from '../server/room-core.js'
import {Game} from '../server/game.js'
import {vapidPush} from '../server/push.js'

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
  // Still too old after that (the new app isn't out yet): the next refresh waits (30 s, 3 s on
  // the test page), and longer each time, rather than reloading over and over
  const after = loads
  await old.waitForTimeout(1500)
  expect(loads).toBe(after)
  await expect(old.locator('#update-banner')).toBeVisible()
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
  await a.locator('#share').click()
  await a.locator('#share-who .who', {hasText: 'Ben'}).getByRole('button', {name: 'Remove Ben'}).click()
  await answer(a)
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
  // Opening the game's link again asks first (it can't tell a link from his phone reloading),
  // and Join again carries on where he was
  await b.goto(`/?testroom#${code}`)
  await answer(b)
  await expect(b.locator('#game')).toBeVisible()
  await expect(myLife(b)).toHaveText('19')
  await expect(card(a, 'Ben')).toBeVisible({timeout: 6000})
  await expect(card(c, 'Ben').locator('.l')).toHaveText('19', {timeout: 6000})
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('18')
})

test('the server restarting before it saved (a deploy mid-game) loses nothing and counts nothing twice', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(myLife(b)).toHaveText('17')
  // The room forgets what it hadn't saved yet, and every connection drops
  await a.evaluate(c => fetch('/__demo/restart?room=' + c, {method: 'POST'}), code)
  await wait(a, 3000)
  await expect(myLife(b)).toHaveText('17', {timeout: 8000})
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
  await wait(a, 2000)
  await expect(myLife(b)).toHaveText('17')
})

// ---------- The room's rules, played with raw connections (no app) ----------
// One phone as the server sees it: connects, says hello, and records what comes back
const base = () => test.info().project.use.baseURL
const hook = (path) => fetch(base() + path, {method: 'POST', headers: {Origin: base()}})
function raw(code, hello) {
  return new Promise(done => {
    const ws = new WebSocket(base().replace('http', 'ws') + '/room/' + code, {headers: {Origin: base()}})
    const c = {ws, msgs: [], closed: null, types: () => c.msgs.map(m => m.type)}
    ws.onopen = () => { ws.send(JSON.stringify({pv: 2, ...hello, type: 'hello'})); setTimeout(() => done(c), 300) }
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

test('room rules: a deleted game comes back from a phone\'s copy with resume, not with a plain join', async () => {
  const code = newCode(), s1 = sec(1)
  const a = await raw(code, {secret: s1, create: true, start: 30})
  const me = a.msgs[0].self
  await hook('/__demo/forget?room=' + code)
  await new Promise(r => setTimeout(r, 100))
  expect(a.closed).not.toBeNull()
  expect((await raw(code, {secret: s1})).types()).toEqual(['nogame'])
  const back = await raw(code, {secret: s1, resume: true, seed: {game: {start: 30, seq: 5}, players: {[me]: {kind: 'phone', name: 'Ann', life: 23}}}})
  expect(back.types()[0]).toBe('welcome')
  expect(back.msgs[0].game.start).toBe(30)
  expect(back.msgs[0].players[me]).toMatchObject({name: 'Ann', life: 23})
})

test('a page from before the game server is told to refresh; a game that server saved starts fresh', async () => {
  expect((await raw(newCode(), {pv: 1, secret: sec(1), create: true})).types()).toEqual(['outdated'])
  // A room as the old server saved it (a relay of each phone's own states)
  const {data, phoneConn} = bench({meta: {schema: 1, members: ['ann']}, 's:game': {v: {start: 30}}, 'u:ann:player': {life: 3}})
  const a = await phoneConn('ann')
  expect(a.sent[0].type).toBe('welcome')
  expect(a.sent[0].players.ann.life).toBe(40)
  expect(data.has('s:game') || data.has('u:ann:player')).toBe(false)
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
const SAVE_MS = 300 // the real room waits 5 s
// A room with a store that counts writes, and phones that record what they're sent. clock: a
// {t} the room reads the time from (else the real time). fail(): every write throws while true.
function bench(saved = {}, {clock, gate, fail = () => false, saveMs = SAVE_MS, count} = {}) {
  const data = new Map(Object.entries(saved)), conns = []
  let writes = 0
  const write = () => { if (fail()) throw new Error('out of rows'); writes++ }
  const store = {get: k => data.get(k), put: (k, v) => { write(); data.set(k, structuredClone(v)) }, delete: k => { write(); data.delete(k) }, keys: p => [...data.keys()].filter(k => k.startsWith(p))}
  const core = new RoomCore({store, conns: () => conns, trustUid: true, saveMs, gate, count, ...(clock ? {now: () => clock.t} : {})})
  const phoneConn = async (uid, hello = {}) => {
    const c = {sent: [], closed: null, meta: {}, send: t => c.sent.push(JSON.parse(t)), close: code => { c.closed = code }}
    conns.push(c)
    await core.message(c, JSON.stringify({type: 'hello', pv: 2, uid, resume: true, ...hello}))
    return c
  }
  return {core, data, phoneConn, writes: () => writes}
}

test('room costs: changes are saved in batches of two rows, phones are told, and a reset is saved at once', async () => {
  const {core, data, phoneConn, writes} = bench()
  const a = await phoneConn('ann'), b = await phoneConn('ben')
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  const before = writes()
  for (let i = 0; i < 30; i++) await core.message(a, JSON.stringify({type: 'ops', ops: [{id: 'o' + i, to: 'ann', kind: 'life', d: -1, base: 1}]}))
  expect(writes()).toBe(before) // nothing saved yet
  expect(b.sent.filter(m => m.type === 'upd' && m.players?.ann)).toHaveLength(30) // but every change went out at once
  // A newcomer gets the latest, from memory
  const c = await phoneConn('cat')
  expect(c.sent.find(m => m.type === 'welcome').players.ann.life).toBe(10)
  // Saved together: the game's state and the Log's newest chunk (and Cat in the members)
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  expect(data.get('state').players.ann.life).toBe(10)
  expect(writes() - before).toBeLessThanOrEqual(3)
  expect(a.sent.some(m => m.type === 'saved' && m.mark >= 30)).toBe(true)
  // A phone waking up and reconnecting, with nothing new about it, writes nothing
  const w0 = writes()
  b.meta = {}
  await core.message(b, JSON.stringify({type: 'hello', pv: 2, uid: 'ben', resume: true}))
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  expect(writes()).toBe(w0)
  // A reset is saved before anyone hears of it: at once, or (a save was made under a second ago)
  // held back, with everything after it, until it is
  const w = writes(), heard = b.sent.length
  await core.message(a, JSON.stringify({type: 'reset', id: 'r1', start: 30}))
  if (writes() === w) expect(b.sent.length).toBe(heard)
  await core.message(a, JSON.stringify({type: 'ops', ops: [{id: 'after', to: 'ben', kind: 'life', d: -1, base: 'r1'}]}))
  await expect.poll(() => b.sent.length > heard, {timeout: 2000}).toBe(true)
  expect(writes()).toBeGreaterThan(w)
  expect(data.get('state').game.start).toBe(30)
  expect(b.sent.slice(heard).map(m => m.type).filter(t => t !== 'saved').slice(0, 2)).toEqual(['reload', 'upd'])
  expect(a.sent.find(m => m.type === 'reload').ack).toEqual([{id: 'r1', ok: true}])
  core.discard()
})

test('room costs: a flood of rolls, resets or reconnects writes only what the room\'s limits allow', async () => {
  const {core, phoneConn, writes} = bench()
  const a = await phoneConn('ann')
  await phoneConn('ben')
  await new Promise(r => setTimeout(r, 1100))
  // Rolls and resets are each stored before anyone hears of them, so a room takes only so many
  // in a row (CAPS); the rest are refused busy, for the phone to send again later
  const w0 = writes()
  for (let i = 0; i < 40; i++) await core.message(a, JSON.stringify({type: 'roll', id: 'roll' + i, sides: 6}))
  for (let i = 0; i < 40; i++) await core.message(a, JSON.stringify({type: 'reset', id: 'reset' + i}))
  await new Promise(r => setTimeout(r, 1200))
  const acks = a.sent.flatMap(m => m.ack ?? [])
  expect(acks.filter(x => x.id.startsWith('roll') && x.ok)).toHaveLength(CAPS.dice.burst)
  expect(acks.filter(x => x.id.startsWith('reset') && x.ok)).toHaveLength(CAPS.rewind.burst)
  expect(acks.filter(x => x.why === 'busy')).toHaveLength(80 - CAPS.dice.burst - CAPS.rewind.burst)
  expect(a.sent.filter(m => m.type === 'reload')).toHaveLength(CAPS.rewind.burst)
  // Each of those is one save (its state, its Log chunk, and for a reset the game before it)
  expect(writes() - w0).toBeLessThanOrEqual(2 * CAPS.dice.burst + 3 * CAPS.rewind.burst)
  // A player's message budget doesn't start afresh on a new connection
  let c = await phoneConn('cat')
  for (let k = 0; k < 6 && !c.closed; k++) {
    for (let i = 0; i < 40 && !c.closed; i++) await core.message(c, JSON.stringify({type: 'ops', ops: []}))
    if (!c.closed) c = await phoneConn('cat')
  }
  expect(c.closed).toBe(4429)
  core.discard()
})

test('room costs: a phone can only send so fast', async () => {
  const {core, phoneConn} = bench()
  // Holding a button sends about 34 messages in 10 s: fine. Hundreds at once: cut off.
  const b = await phoneConn('bob')
  for (let i = 0; i < 100 && !b.closed; i++) await core.message(b, JSON.stringify({type: 'ops', ops: []}))
  expect(b.closed).toBeNull()
  for (let i = 0; i < 100 && !b.closed; i++) await core.message(b, JSON.stringify({type: 'ops', ops: []}))
  expect(b.closed).toBe(4429)
  core.discard()
})

test("room rules: a game back from a phone's copy is replaced only by a newer copy, before anything happens, and everyone reloads", async () => {
  const {core, phoneConn} = bench()
  const copy = (run, seq, players) => ({seed: {game: {run, seq, start: 40}, players}})
  const a = await phoneConn('ann', copy('old', 50, {ann: {life: 10}}))
  const run = a.sent[0].game.run
  // A newer copy of the same game wins, and Ann (already connected) is sent all of it again
  const b = await phoneConn('ben', copy('old', 57, {ann: {life: 8}, ben: {life: 20}}))
  await expect.poll(() => a.sent.some(m => m.type === 'reload'), {timeout: 2000}).toBe(true)
  expect(a.sent.find(m => m.type === 'reload').players.ann.life).toBe(8)
  const run2 = b.sent.find(m => m.type === 'welcome').game.run
  expect(run2).not.toBe(run)
  // Ann reconnecting with the copy she brought (older): nothing changes
  a.meta = {}
  await core.message(a, JSON.stringify({type: 'hello', pv: 2, uid: 'ann', resume: true, ...copy('old', 50, {ann: {life: 10}})}))
  expect(a.sent.at(-1)).toMatchObject({type: 'welcome', game: {run: run2}})
  // A phone that joined since carries this room's run: never a rebuild, whatever its seq
  const c = await phoneConn('cat', copy(run2, 999, {}))
  expect(c.sent.find(m => m.type === 'welcome').game.run).toBe(run2)
  // Once anything has happened (a roll), no copy replaces it
  await core.message(a, JSON.stringify({type: 'roll', id: 'x1', sides: 6}))
  const d = await phoneConn('dan', copy('other', 999, {}))
  // (the roll is stored before anyone hears of it, so Dan's welcome may wait for that save)
  await expect.poll(() => d.sent.find(m => m.type === 'welcome')?.game.run, {timeout: 2000}).toBe(run2)
  core.discard()
})

test('room rules: a game that is full refuses a newcomer without adding them to its members', async () => {
  const {core, data, phoneConn} = bench()
  for (let k = 0; k < 24; k++) await phoneConn('p' + k)
  const late = await phoneConn('late')
  expect(late.sent.map(m => m.type)).toEqual(['full'])
  expect(data.get('meta').members).not.toContain('late')
  core.discard()
})

test('room costs: phones new to a game are let in only so fast, and its players stay members', async () => {
  const clock = {t: 1e12}
  const {core, data, phoneConn} = bench({}, {clock})
  await phoneConn('ann', {create: true})
  await phoneConn('ben')
  // Fresh secrets joining and leaving over and over: a burst, then turned away for a while
  const types = []
  for (let i = 0; i < 40; i++) {
    clock.t += 10
    const j = await phoneConn('junk' + i)
    types.push(j.sent[0].type)
    if (j.sent[0].type === 'welcome') await core.message(j, JSON.stringify({type: 'leave', id: 'x'}))
  }
  expect(types.filter(t => t === 'welcome')).toHaveLength(CAPS.join.burst - 1) // (Ben was one)
  const turned = types.findIndex(t => t === 'limited')
  expect(types.slice(turned).every(t => t === 'limited')).toBe(true)
  // Players already in the game always get back in
  expect((await phoneConn('ann')).sent[0].type).toBe('welcome')
  clock.t += CAPS.join.everyMs
  expect((await phoneConn('late')).sent[0].type).toBe('welcome')
  // A long list of members drops those no longer in the game first
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  data.set('meta', {...data.get('meta'), members: ['ann', 'ben', ...Array.from({length: 199}, (_, i) => 'gone' + i)]})
  core.caps = {}
  await phoneConn('cat')
  const members = data.get('meta').members
  expect(members).toHaveLength(200)
  expect(members).toEqual(expect.arrayContaining(['ann', 'ben', 'cat']))
  core.discard()
})

test('room costs: past the rolls stored first, rolls still go at one a second, saved with the next batch', async () => {
  const clock = {t: 1e12}
  const {core, data, phoneConn, writes} = bench({}, {clock})
  const a = await phoneConn('ann', {create: true})
  const ack = id => a.sent.flatMap(m => m.ack ?? []).find(x => x.id === id)
  for (let i = 0; i < CAPS.dice.burst; i++) { clock.t += 10; await core.message(a, JSON.stringify({type: 'roll', id: 'd' + i, sides: 6})) }
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  // Every second another one, for a minute: each heard at once; written on its own only as the
  // stored-first ones come back (one every CAPS.dice.everyMs), the rest wait for the batch
  const w0 = writes()
  for (let i = 0; i < 60; i++) {
    clock.t += 1000
    await core.message(a, JSON.stringify({type: 'roll', id: 'r' + i, sides: 6, ...(i % 2 ? {count: 3} : {})}))
    expect(ack('r' + i)).toEqual({id: 'r' + i, ok: true})
  }
  const storedFirst = 60000 / CAPS.dice.everyMs
  expect(writes() - w0).toBeLessThanOrEqual(2 * storedFirst + 3) // (and maybe one batch: far from 2 rows a roll)
  // Faster than that: not now, with when
  clock.t += 100
  await core.message(a, JSON.stringify({type: 'roll', id: 'fast', sides: 6}))
  expect(ack('fast')).toEqual({id: 'fast', ok: false, why: 'busy', retryMs: expect.any(Number)})
  expect(ack('fast').retryMs).toBeLessThanOrEqual(CAPS.rolls.everyMs)
  // Saved together with the next batch: every roll is in the stored Log
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  expect(writes() - w0).toBeLessThanOrEqual(2 * storedFirst + 6)
  const rolls = [...data.keys()].filter(k => k.startsWith('log:')).flatMap(k => typeof data.get(k) === 'string' ? JSON.parse(data.get(k)) : data.get(k)).filter(e => e.k === 'x')
  expect(rolls).toHaveLength(CAPS.dice.burst + 60)
  core.discard()
})

test('room costs: the limits on rolls and resets carry on after the room restarts (hibernation)', async () => {
  const clock = {t: 1e12}
  const {core, data, phoneConn} = bench({}, {clock})
  const a = await phoneConn('ann', {create: true})
  for (let i = 0; i < CAPS.dice.burst; i++) { clock.t += 10; await core.message(a, JSON.stringify({type: 'roll', id: 'd' + i, sides: 6})) }
  core.discard(true)
  // The room is built again from what it stored, as a Durable Object waking up is
  const {core: woke, data: wokeData, phoneConn: again, writes} = bench(Object.fromEntries(data), {clock})
  // Within the second: past the rolls a second too (CAPS.rolls), so not now
  clock.t += 100
  const b = await again('ann')
  await woke.message(b, JSON.stringify({type: 'roll', id: 'late', sides: 6}))
  expect(b.sent.flatMap(m => m.ack ?? []).find(x => x.id === 'late')).toEqual({id: 'late', ok: false, why: 'busy', retryMs: expect.any(Number)})
  // A second later it goes, but with the next batch: the stored-first ones (CAPS.dice) are still spent
  clock.t += 1000
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  const w0 = writes()
  await woke.message(b, JSON.stringify({type: 'roll', id: 'later', sides: 6}))
  expect(b.sent.flatMap(m => m.ack ?? []).find(x => x.id === 'later')).toEqual({id: 'later', ok: true})
  expect(writes()).toBe(w0)
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  expect(wokeData.get('state').game.roll).toBe(woke.g.game.roll)
  woke.discard()
})

test("room costs: the room's rows carry on after the room restarts (hibernation), debt included", async () => {
  const clock = {t: 1e12}
  const {core, data, phoneConn} = bench({}, {clock})
  const a = await phoneConn('ann', {create: true})
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  core.rowsLeft(); core.rowBudget.left = -40 // (as after a reset of a very long Log)
  clock.t += 10
  await core.message(a, JSON.stringify({type: 'ops', ops: [{id: 'o1', to: 'ann', kind: 'life', d: -1, base: core.g.game.rewind}]}))
  core.hold(); core.save() // (stored now, whatever the budget, so what's stored has the debt)
  core.discard(true)
  const {core: woke, phoneConn: again} = bench(Object.fromEntries(data), {clock})
  clock.t += 1000
  const b = await again('ann')
  // (a reset: stored first, it needs rows; a roll past them would go with the next batch)
  await woke.message(b, JSON.stringify({type: 'reset', id: 'late'}))
  expect(b.sent.flatMap(m => m.ack ?? []).find(x => x.id === 'late')).toMatchObject({ok: false, why: 'busy'})
  expect(woke.rowsLeft()).toBeLessThan(0)
  woke.discard()
})

test("room costs: newer copies sent again and again, their Log lines spread far apart, write only what the room's rows allow", async () => {
  const clock = {t: 1e12}
  const {core, phoneConn, writes} = bench({}, {clock, saveMs: 5000}) // (the real room's rows)
  const copy = (seq, from) => ({seed: {game: {run: 'x', start: 40, seq}, players: {}, log: Array.from({length: 100}, (_, i) => ({n: from + 100 * i, k: 'l', d: -1, af: 39}))}})
  await phoneConn('ann', copy(20000, 1))
  const made = writes()
  expect(made).toBeLessThanOrEqual(6) // (meta, state and a chunk or three of its Log)
  const w0 = writes()
  for (let k = 1; k <= 60; k++) {
    clock.t += CAPS.rewind.everyMs
    core.uidBudgets.clear() // (not a test of the message budget)
    await phoneConn('ann', copy(20000 + k, 10001 + k))
    if (core.saveTimer && core.saveDue <= clock.t) core.save()
  }
  expect((writes() - w0) / 10).toBeLessThan(44) // 10 minutes: under 64,000 rows a day
  core.discard()
})

test('room storage: a roll while a failed save waits to be tried again does not stall the room', async () => {
  let failing = false
  const {core, phoneConn} = bench({}, {fail: () => failing})
  const a = await phoneConn('ann'), b = await phoneConn('ben')
  await new Promise(r => setTimeout(r, SAVE_MS + 100))
  failing = true
  await core.message(a, JSON.stringify({type: 'ops', ops: [{id: 'o1', to: 'ben', kind: 'life', d: -1, base: 1}]}))
  await new Promise(r => setTimeout(r, SAVE_MS + 100)) // that save fails: tried again in 2 s
  expect(core.retryAt).toBeGreaterThan(Date.now())
  const heard = b.sent.length
  await core.message(a, JSON.stringify({type: 'roll', id: 'd1', sides: 20}))
  // Answered, and the others hear of it, at once (not when the retry comes)
  expect(a.sent.flatMap(m => m.ack ?? []).some(x => x.id === 'd1' && x.ok)).toBe(true)
  expect(b.sent.length).toBeGreaterThan(heard)
  await core.message(a, JSON.stringify({type: 'ops', ops: [{id: 'o2', to: 'ben', kind: 'life', d: -1, base: 1}]}))
  expect(b.sent.at(-1)).toMatchObject({type: 'upd', players: {ben: {life: 38}}})
  core.discard()
})

// ---------- Storage failing, rows' size and count ----------
const tick = () => new Promise(r => setTimeout(r, 50))

test('room storage: a write that fails (the day\'s rows used up) never stops the room, and is tried again later', async () => {
  let failing = false
  const {core, data, phoneConn} = bench({}, {fail: () => failing})
  const a = await phoneConn('ann'), b = await phoneConn('ben')
  await new Promise(r => setTimeout(r, 1300))
  failing = true
  // A reset whose save failed is still announced (holding it back would stall the whole room),
  // and everything after it goes out too
  await core.message(a, JSON.stringify({type: 'reset', id: 'r1', start: 30}))
  await tick()
  expect(a.sent.find(m => m.type === 'reload')?.ack).toEqual([{id: 'r1', ok: true}])
  await core.message(a, JSON.stringify({type: 'ops', ops: [{id: 'o1', to: 'ben', kind: 'life', d: -1, base: 'r1'}]}))
  expect(b.sent.at(-1)).toMatchObject({type: 'upd', players: {ben: {life: 29}}})
  // A new phone gets in although its membership can't be written yet
  const c = await phoneConn('cat')
  expect(c.sent[0].type).toBe('welcome')
  const marks = a.sent.filter(m => m.type === 'saved').length
  // Tried again after a pause, twice as long each time (2 s, 4, 8… in a real room; scaled with the
  // bench's shorter save interval, 0.12 s, 0.24, 0.48…), not in a loop; then everything is stored
  // (the times between tries, not how many fit in a window: each pause is about twice the last, so
  // a loop, or pauses all the same length, fails however busy the machine is)
  const tries = []
  const save = core.save.bind(core)
  core.save = () => { tries.push(performance.now()); save() }
  await expect.poll(() => tries.length, {timeout: 4000}).toBeGreaterThanOrEqual(3)
  const gaps = tries.slice(1).map((t, k) => t - tries[k])
  for (let k = 1; k < gaps.length; k++) expect(gaps[k], `pause ${k + 1} after ${gaps[k - 1]} ms`).toBeGreaterThan(gaps[k - 1] * 1.5)
  expect(gaps[0]).toBeGreaterThan(50) // (a pause, not straight away)
  failing = false
  await expect.poll(() => data.get('state')?.game.start, {timeout: 6000}).toBe(30)
  expect(data.get('state').players.ben.life).toBe(29)
  expect(data.get('meta').members).toContain('cat')
  expect(a.sent.filter(m => m.type === 'saved').length).toBeGreaterThan(marks)
  core.discard()
})

test('room storage: a reset refused as busy is carried out when sent again later, not answered as done', async () => {
  const clock = {t: 1e12}
  const {core, phoneConn} = bench({}, {clock})
  const a = await phoneConn('ann')
  const ack = id => a.sent.flatMap(m => m.ack ?? []).filter(x => x.id === id).at(-1)
  for (let i = 0; i < CAPS.rewind.burst; i++) { clock.t += 2000; await core.message(a, JSON.stringify({type: 'reset', id: 'r' + i})) }
  clock.t += 2000
  await core.message(a, JSON.stringify({type: 'reset', id: 'late', start: 25}))
  expect(ack('late')).toEqual({id: 'late', ok: false, why: 'busy', retryMs: expect.any(Number)})
  expect(core.g.game.start).not.toBe(25)
  // (and a resend of one carried out is still answered as done, not busy)
  await core.message(a, JSON.stringify({type: 'reset', id: 'r0'}))
  expect(ack('r0')).toMatchObject({ok: true, dup: true})
  clock.t += CAPS.rewind.everyMs
  await core.message(a, JSON.stringify({type: 'reset', id: 'late', start: 25}))
  expect(ack('late')).toEqual({id: 'late', ok: true})
  expect(core.g.game.start).toBe(25)
  core.discard()
})

test('room storage: no row is ever near the 2 MB limit, a long Log and the game before a reset included', async () => {
  const {core, data, phoneConn} = bench()
  await phoneConn('ann')
  // The worst case: 48 players kept (24 shown), each with 16 commanders' damage, and a Log of
  // reverts, each holding everyone's counters
  const ids = Array.from({length: 48}, (_, i) => 'x'.repeat(20) + String(i).padStart(2, '0'))
  for (const id of ids) core.g.players[id] = {kind: 'phone', name: 'N'.repeat(40), color: '#000000', commanders: 2, cmdNames: [null, null], art: [null, null],
    life: 40, cmd: Object.fromEntries(ids.slice(0, 16).map(k => [k, [999, 999]])), poison: 0, tax: [0, 0], brk: null, brkCalled: null, hidden: false, joined: 1}
  for (let i = 0; i < 250; i++) core.g.apply('ann', {type: 'revert', id: 'v' + i, to: 1}, Date.now())
  core.lastSave = -Infinity
  core.dirty.all = true
  core.changed({store: true})
  core.g.apply('ann', {type: 'reset', id: 'rs'}, Date.now())
  core.lastSave = -Infinity
  core.changed({reset: true, log: core.g.log, store: true})
  const sizes = [...data].map(([k, v]) => [k, JSON.stringify(v).length])
  expect(sizes.filter(([k]) => k.startsWith('prev:')).length).toBeGreaterThan(1) // the game before the reset, in parts
  for (const [, n] of sizes) expect(n).toBeLessThan(ROW_CHARS + 40000)
  // And it all reads back as it was
  const {core: back} = bench(Object.fromEntries(data))
  back.load()
  expect(JSON.stringify(back.g.s.prev.log)).toBe(JSON.stringify(core.g.s.prev.log))
  expect(JSON.stringify(back.g.log)).toBe(JSON.stringify(core.g.log))
  core.discard()
})

test('room costs: a phone tapping reset, revert and roll non-stop, besides a change every second, stays under 60 rows a minute', async () => {
  const clock = {t: 1e12}
  const {core, phoneConn, writes} = bench({}, {clock, saveMs: 5000}) // (the real room's batches)
  const a = await phoneConn('ann', {create: true})
  await phoneConn('ben')
  let k = 0
  const step = async (s, types) => {
    clock.t += 1000
    for (const type of types) await core.message(a, JSON.stringify({type, id: type + s, sides: 6, to: core.g.game.seq - 1}))
    await core.message(a, JSON.stringify({type: 'ops', ops: [{id: 'o' + s, to: 'ben', kind: 'life', d: k++ % 2 ? 1 : -1, base: core.g.game.rewind}]}))
    core.uidBudgets.clear() // (not a test of the message budget)
    if (core.saveTimer && core.saveDue <= clock.t) core.save()
  }
  for (let s = 0; s < 250; s++) await step(s, [])
  const w0 = writes()
  for (let s = 0; s < 600; s++) await step('f' + s, ['reset', 'revert', 'roll', 'pick', 'restore'])
  expect((writes() - w0) / 10).toBeLessThan(60)
  core.discard()
})

test('room rules: a game brought back for a phone that is then too many is not kept', async () => {
  const {core, phoneConn} = bench()
  const players = Object.fromEntries(Array.from({length: 24}, (_, k) => ['p' + k, {kind: 'phone', life: 40}]))
  const z = await phoneConn('zed', {seed: {game: {id: 5, run: 'r0', start: 40, seq: 9}, players, log: []}})
  expect(z.sent.map(m => m.type)).toEqual(['full'])
  expect(core.g).toBeNull()
  // So the code is free for the next phone that starts a game with it
  const y = await phoneConn('yan', {create: true, resume: false})
  expect(y.sent[0].type).toBe('welcome')
  core.discard()
})

test('room rules: a roll is stored before anyone hears its result', async () => {
  const {core, data, phoneConn} = bench()
  const a = await phoneConn('ann'), b = await phoneConn('ben')
  await new Promise(r => setTimeout(r, 1300))
  const heard = b.sent.length
  await core.message(a, JSON.stringify({type: 'roll', id: 'q', sides: 20}))
  await expect.poll(() => b.sent.length > heard, {timeout: 2000}).toBe(true)
  const seen = b.sent.slice(heard).find(m => m.log).log.find(e => e.k === 'x')
  const stored = [...data].filter(([k]) => k.startsWith('log:')).flatMap(([, v]) => v).find(e => e.n === seen.n)
  expect(stored.roll.result).toBe(seen.roll.result)
  core.discard()
})

test('room rules: a phone that left while offline says goodbye on a connection of its own', async () => {
  const conn = () => { const c = {sent: [], closed: null, meta: {}, send: t => c.sent.push(JSON.parse(t)), close: code => { c.closed = code }}; return c }
  const {core, phoneConn} = bench()
  const a = await phoneConn('ann')
  const t = await phoneConn('tab', {as: 'table'})
  await core.message(t, JSON.stringify({type: 'seat', id: 's1', act: 'add', name: 'Pat'}))
  const seat = Object.keys(core.g.players).find(id => core.g.players[id].kind === 'seat')
  // The table, still connected in another tab: it leaves with its seats, and that tab is closed
  const bye = conn()
  await core.message(bye, JSON.stringify({type: 'hello', pv: 2, uid: 'tab', bye: true, leaveId: 'L1'}))
  expect(bye.sent).toEqual([{type: 'bye'}])
  expect(bye.closed).toBe(1000)
  expect(core.g.players.tab).toBeUndefined()
  expect(core.g.players[seat]).toBeUndefined()
  expect(t.closed).toBe(1000)
  expect(a.sent.some(m => m.type === 'upd' && m.players?.tab === null && m.players?.[seat] === null)).toBe(true)
  // Someone who isn't a player: the same answer
  const other = conn()
  await core.message(other, JSON.stringify({type: 'hello', pv: 2, uid: 'nobody', bye: true}))
  expect(other.sent).toEqual([{type: 'bye'}])
  core.discard()
  // A code that isn't a game: the same answer, no room made, and not counted as a guess
  let guesses = 0, creates = 0
  const empty = bench({}, {gate: {strike: () => { guesses++ }, create: async () => { creates++; return null }}})
  const c = conn()
  empty.core.conns = () => [c]
  await empty.core.message(c, JSON.stringify({type: 'hello', pv: 2, uid: 'x', bye: true, create: true}))
  expect(c.sent).toEqual([{type: 'bye'}])
  expect([empty.core.g, empty.core.exists(), guesses, creates]).toEqual([null, false, 0, 0])
  // A blocked network is still blocked, whether or not the code is a game
  const blocked = bench({}, {gate: {blocked: async () => ({retryMs: 5000})}})
  const d = conn()
  await blocked.core.message(d, JSON.stringify({type: 'hello', pv: 2, uid: 'x', bye: true}))
  expect(d.sent).toEqual([{type: 'limited', retryMs: 5000, why: 'guesses'}])
})

test("room rules: a resume that finds no game counts as a guess, so setting resume can't skip the limit on guesses", async () => {
  let guesses = 0
  const gate = {strike: () => { guesses++ }}
  // An expired game brought back from the phone's copy: made, and counted
  const a = bench({}, {gate})
  const c = await a.phoneConn('ann', {seed: {game: {start: 30, seq: 5}, players: {}}})
  expect(c.sent[0].type).toBe('welcome')
  expect(guesses).toBe(1)
  // A resume to a game that's there: a join, not a guess
  await a.phoneConn('ben')
  expect(guesses).toBe(1)
  // A plain join to a code that isn't a game: a guess, as always
  const b = bench({}, {gate})
  const d = await b.phoneConn('cat', {resume: false})
  expect(d.sent).toEqual([{type: 'nogame'}])
  expect(guesses).toBe(2)
})

test("room rules: creating at a code that isn't a game counts as a guess, so past the limit on new games misses still count", async () => {
  let guesses = 0
  const gate = {strike: () => { guesses++ }, create: async () => ({retryMs: 60000})}
  const b = bench({}, {gate})
  const d = await b.phoneConn('cat', {create: true})
  expect(d.sent).toEqual([{type: 'limited', retryMs: 60000, why: 'creates'}])
  expect([b.core.exists(), guesses]).toEqual([false, 1])
  const e = await b.phoneConn('dan', {create: true, resume: false})
  expect(e.sent).toEqual([{type: 'limited', retryMs: 60000, why: 'creates'}])
  expect(guesses).toBe(2)
})

test('room rules: a wrong guess is checked and counted in one call, so a burst of guesses is held to the limit', async () => {
  // A network let through by blocked() but over the limit by the time its guess is counted:
  // the guess is refused, not answered
  let asked = 0
  const gate = {blocked: async () => { asked++; return null }, strike: async () => ({retryMs: 60000, why: 'guesses'})}
  const a = bench({}, {gate})
  const c = await a.phoneConn('cat', {resume: false})
  expect(c.sent).toEqual([{type: 'limited', retryMs: 60000, why: 'guesses'}])
  expect(asked).toBe(0)
  // Starting a game whose code is in use: the same
  const b = bench({}, {gate: {strike: async () => null}})
  await b.phoneConn('ann', {create: true, resume: false})
  b.core.gate.strike = async () => ({retryMs: 5000, why: 'guesses'})
  const d = await b.phoneConn('ben', {create: true, resume: false})
  expect(d.sent).toEqual([{type: 'limited', retryMs: 5000, why: 'guesses'}])
  b.core.discard()
})

test("room rules: a hello held up from a phone's older connection doesn't cut off its newer one", async () => {
  const {core, phoneConn} = bench()
  await phoneConn('ann')
  // Ben's phone opened a connection (at 1), dropped it for a new one (at 2), which got in first
  const newer = await phoneConn('ben', {}), older = {sent: [], closed: null, meta: {at: 1}, send: t => older.sent.push(JSON.parse(t)), close: code => { older.closed = code }}
  newer.meta = {...newer.meta, at: 2}
  core.conns().push(older)
  await core.message(older, JSON.stringify({type: 'hello', pv: 2, uid: 'ben', resume: true}))
  expect(older.closed).toBe(4000)
  expect(older.sent).toEqual([])
  expect(newer.closed).toBe(null)
  expect(core.online().get('ben')).toBe(newer)
  // Another tab connecting later still takes over (the older one goes)
  const tab = {sent: [], closed: null, meta: {at: 3}, send: t => tab.sent.push(JSON.parse(t)), close: code => { tab.closed = code }}
  core.conns().push(tab)
  await core.message(tab, JSON.stringify({type: 'hello', pv: 2, uid: 'ben', resume: true}))
  expect(newer.closed).toBe(4000)
  expect(core.online().get('ben')).toBe(tab)
  core.discard()
})

test('room costs: a table changing all its seats non-stop writes no more rows than the room allows', async () => {
  const clock = {t: 1e12}
  const {core, phoneConn, writes} = bench({}, {clock, saveMs: 5000}) // (the real room's batches)
  const t = await phoneConn('tab', {as: 'table', create: true})
  await phoneConn('ann')
  for (let i = 0; i < 12; i++) await core.message(t, JSON.stringify({type: 'seat', id: 's' + i, act: 'add', name: 'S' + i}))
  const targets = Object.keys(core.g.players).filter(id => id !== 'tab')
  let k = 0
  // One change to every seat and player, four times a second (well inside the message budget)
  const step = async () => {
    clock.t += 250
    await core.message(t, JSON.stringify({type: 'ops', ops: targets.map(to => ({id: 'o' + k++, to, kind: 'life', d: k % 2 ? 1 : -2, base: core.g.game.rewind}))}))
    core.uidBudgets.clear() // (not a test of the message budget)
    if (core.saveTimer && core.saveDue <= clock.t) core.save()
  }
  for (let s = 0; s < 240; s++) await step()
  const w0 = writes()
  for (let s = 0; s < 2400; s++) await step()
  expect((writes() - w0) / 10).toBeLessThan(44) // under 64,000 rows a day
  // Nothing was refused or lost: it's all saved, only in fewer batches
  clock.t += 5 * 60000
  core.save()
  expect(core.dirty.state).toBe(false)
  core.discard()
})

test('room storage: seats added, changed and removed over and over leave nothing behind once the Log trims', async () => {
  const clock = {t: 1e12}
  const {core, phoneConn} = bench({}, {clock})
  const t = await phoneConn('tab', {as: 'table', create: true})
  await phoneConn('ann')
  for (let i = 0; i < 3500; i++) {
    clock.t += 3000
    await core.message(t, JSON.stringify({type: 'seat', id: 'a' + i, act: 'add', name: 'S'}))
    const seat = Object.keys(core.g.players).find(id => core.g.players[id].kind === 'seat')
    await core.message(t, JSON.stringify({type: 'ops', ops: [{id: 'o' + i, to: seat, kind: 'life', d: -1, base: core.g.game.rewind}]}))
    await core.message(t, JSON.stringify({type: 'seat', id: 'r' + i, act: 'remove', seat}))
  }
  expect(core.g.s.floor.n).toBeGreaterThan(0) // (the Log did trim)
  expect(Object.keys(core.g.s.floor.s).length).toBeLessThanOrEqual(2)
  expect(core.g.budgets.size).toBeLessThanOrEqual(1001)
  core.discard()
})

test('a push has no text and is signed with the app key, which the push service can check', async () => {
  const pair = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify'])
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  let sent
  const status = await vapidPush('https://fcm.googleapis.com/fcm/send/abc', {privateJwk: JSON.stringify(jwk), subject: 'https://wmak.github.io',
    now: 1_800_000_000_000, fetch: async (url, init) => { sent = {url, init}; return {status: 201} }})
  expect(status).toBe(201)
  expect(sent.url).toBe('https://fcm.googleapis.com/fcm/send/abc')
  expect(sent.init).toMatchObject({method: 'POST', headers: {TTL: '600', Urgency: 'high'}})
  expect(sent.init.body).toBeUndefined()
  const [, head, claims, sig, k] = sent.init.headers.Authorization.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)
  expect(JSON.parse(Buffer.from(head, 'base64url'))).toEqual({typ: 'JWT', alg: 'ES256'})
  expect(JSON.parse(Buffer.from(claims, 'base64url'))).toEqual({aud: 'https://fcm.googleapis.com', exp: 1_800_000_000 + 12 * 3600, sub: 'https://wmak.github.io'})
  // k is the app's public key (as phones sign up with it), and the signature checks with it
  const pub = await crypto.subtle.importKey('raw', Buffer.from(k, 'base64url'), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify'])
  expect(await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, pub, Buffer.from(sig, 'base64url'), new TextEncoder().encode(`${head}.${claims}`))).toBe(true)
})

test('usage counts: a game made, each player new to it once, resets, and nothing that names anyone', async () => {
  const events = []
  const {core, phoneConn} = bench({}, {count: (event, s) => events.push({event, ...s})})
  const a = await phoneConn('ann', {resume: false, create: true, start: 40})
  const b = await phoneConn('ben')
  const t = await phoneConn('tab', {as: 'table'})
  // Ben's phone waking and reconnecting isn't a new player
  await phoneConn('ben')
  await core.message(a, JSON.stringify({type: 'reset', id: 'r1', start: 40}))
  await tick()
  expect(events.map(e => [e.event, e.detail])).toEqual([['game', 'new'], ['join', 'phone'], ['join', 'phone'], ['join', 'table'], ['reset', '']])
  expect(events.at(-1)).toMatchObject({phones: 2, tables: 1, ledger: false})
  // (only these fields: no code, name, id or address)
  for (const e of events) expect(Object.keys(e).sort()).toEqual(['detail', 'event', 'ledger', 'minutes', 'phones', 'seats', 'tables'])
  expect(JSON.stringify(events)).not.toMatch(/"(ann|ben|tab)"/) // (the ids as whole values)
  // A counter that throws never gets in the game's way
  const {core: c2, phoneConn: p2} = bench({}, {count: () => { throw new Error('dataset gone') }})
  const x = await p2('ann', {resume: false, create: true, start: 40})
  expect(x.sent[0].type).toBe('welcome')
  core.discard(); c2.discard()
  void b; void t
})
