import {test, expect} from '@playwright/test'
import {phone, host, join, openCreate, openMenu, table, myLife, card, tapHalf, showCmd, answer} from './helpers.mjs'
import {Game, PLAYERS_KEPT} from '../server/game.js'
import {RoomCore} from '../server/room-core.js'

// One device can be the table display in one visit to a game and a player in another (its app
// opened again, the code typed). Leaving as a player, it goes alone: the seats of the table it was
// are other people, playing without a phone. Leaving as the table still takes the table's seats,
// and only puts the player it was before away: back in the game, they have their totals.

const life = (page, name) => card(page, name).locator('.l')
const seat = (t, name) => t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: name})})
async function newTable(page) {
  await page.goto('/?testroom')
  await openCreate(page)
  await page.locator('#create-table').click()
  await expect(page.locator('#table')).toBeVisible()
  await page.locator('#share-sheet .sheet-x').click()
  await expect(page.locator('#seats .seat-name')).toHaveCount(4)
  return new URL(page.url()).hash.slice(1)
}
async function leave(page) {
  await openMenu(page)
  await page.locator('#leave').click()
  await expect(page.locator('#lobby')).toBeVisible()
}

test('a device that started a game as the table display joins as one next time, until told otherwise', async ({browser}) => {
  const t = await phone(browser, 'Tablet', {width: 844, height: 390})
  const code = await newTable(t)
  await t.goto('/?testroom')
  await expect(t.locator('#join-table')).toHaveAttribute('aria-checked', 'true')
  await expect(t.locator('#join')).toHaveText('Join as table display')
  await t.locator('#code').fill(code)
  await expect(t.locator('#table')).toBeVisible()
  await expect(t.locator('#seats .seat-name')).toHaveCount(4)
  // Told to join as a player, it does that until it's a table again
  await t.goto('/?testroom')
  await t.locator('#join-player').click()
  await t.reload()
  await expect(t.locator('#join-player')).toHaveAttribute('aria-checked', 'true')
})

test('leaving as a player on the device that was the table keeps the players without a phone in the game', async ({browser}) => {
  const t = await phone(browser, 'Tablet', {width: 844, height: 390}), b = await phone(browser, 'Ben')
  const code = await newTable(t)
  await join(b, code) // (Ben takes one of the four places)
  await expect(b.locator('#others .other')).toHaveCount(3)
  await tapHalf(card(b, 'Seat 3'), 'left', 3)
  await expect(seat(t, 'Seat 3').locator('.seat-life')).toHaveText('37')
  // The app opened again on the tablet, as a player this time, and left from the Menu
  await t.goto('/?testroom')
  await t.locator('#join-player').click()
  await t.locator('#code').fill(code)
  await expect(t.locator('#game')).toBeVisible()
  await expect(card(b, 'Tablet')).toBeVisible()
  await leave(t)
  await expect(card(b, 'Tablet')).toHaveCount(0)
  await expect(b.locator('#others .other')).toHaveCount(3)
  await expect(life(b, 'Seat 3')).toHaveText('37')
  // Ben can take any of them out from the connection page
  await b.locator('#share').click()
  await b.locator('#share-who').getByRole('button', {name: 'Remove Seat 4'}).click()
  await answer(b)
  await b.locator('#share-sheet .sheet-x').click()
  await expect(card(b, 'Seat 4')).toHaveCount(0)
  await expect(life(b, 'Seat 3')).toHaveText('37')
  // The tablet back as the table: it has them, as they are now
  await t.locator('#join-table').click()
  await t.locator('#code').fill('')
  await t.locator('#code').fill(code)
  await expect(t.locator('#table')).toBeVisible()
  await expect(seat(t, 'Seat 3').locator('.seat-life')).toHaveText('37')
  // Exit on the table takes its seats with it
  await t.locator('#t-exit').click()
  await expect(b.locator('#others .other')).toHaveCount(0)
})

test('a player whose phone was the table display for a while comes back with their totals, and the damage they dealt', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await showCmd(a, 'dealt')
  await tapHalf(a.locator('#dealt-grid .cmd-chip'), 'right', 4)
  await expect(myLife(b)).toHaveText('16')
  await expect(life(b, 'Ann')).toHaveText('17')
  await join(c, code)
  await expect(card(b, 'Cat')).toBeVisible()
  // Ann's phone is the table display, then isn't any more
  await table(a, code)
  await expect(card(b, 'Ann')).toHaveCount(0)
  await expect(card(b, 'Seat 1')).toBeVisible()
  await tapHalf(seat(a, 'Seat 1'), 'left', 1) // (so the newest line in the Log by this phone is the table's)
  await expect(life(b, 'Seat 1')).not.toHaveText('20')
  await a.locator('#t-exit').click()
  await expect(b.locator('#others .other')).toHaveCount(1) // (Cat)
  // Ben still has her damage, greyed as that of anyone not in the game now (after a refresh too)
  const gone = b.locator('#me-cmdbox .cmd-cell.gone')
  for (const refresh of [false, true]) {
    if (refresh) await b.reload()
    await expect(card(b, 'Cat')).toBeVisible()
    await showCmd(b)
    await expect(gone.locator('.cmd-cell-name')).toHaveText('Ann · removed')
    await expect(gone.locator('.cmd-chip-val')).toHaveText('4')
  }
  await tapHalf(gone.locator('.cmd-chip'), 'left', 1) // (it was one too many)
  await expect(life(c, 'Ben')).toHaveText('17')
  // Back as a player: nobody removed her, so nothing is asked
  await join(a, code)
  await expect(myLife(a)).toHaveText('17')
  await expect(a.locator('#ask-sheet')).toBeHidden()
  await expect(life(b, 'Ann')).toHaveText('17')
  await expect(gone).toHaveCount(0)
  await expect(b.locator('#me-cmdbox .cmd-cell', {hasText: 'Ann'}).locator('.cmd-chip-val')).toHaveText('3')
})

// ---------- The rule, tested on the room itself ----------
// The tablet's game, Cat (25) and Dan (12) at its seats, Ben on a phone. bye: a goodbye said later,
// on a connection of its own
async function game() {
  const data = new Map(), conns = []
  const store = {get: k => data.get(k), put: (k, v) => data.set(k, structuredClone(v)), delete: k => data.delete(k), keys: p => [...data.keys()].filter(k => k.startsWith(p))}
  const core = new RoomCore({store, conns: () => conns, trustUid: true})
  let n = 0
  const say = (c, m) => core.message(c, JSON.stringify({id: `m${++n}`, ...m}))
  const enter = async (uid, as, more = {}) => {
    const c = {sent: [], meta: {}, send: t => c.sent.push(JSON.parse(t)), close() {}}
    conns.push(c)
    await core.message(c, JSON.stringify({type: 'hello', pv: 3, uid, as, profile: {name: uid === 'ben' ? 'Ben' : 'Table'}, ...more}))
    return c
  }
  const tap = (c, to, d, more = {}) => say(c, {type: 'ops', ops: [{id: `t${++n}`, to, kind: 'life', d, base: core.g.game.rewind, ...more}]})
  const lives = () => Object.fromEntries(Object.entries(core.g.visible()).filter(([, p]) => p.kind !== 'table').map(([id, p]) => [id, p.life]))
  const tab = await enter('tab', 'table', {create: true, start: 40})
  for (const name of ['Cat', 'Dan']) await say(tab, {type: 'seat', act: 'add', name})
  const ben = await enter('ben', 'phone')
  await tap(ben, 'tab.s1', -15); await tap(ben, 'tab.s2', -28)
  return {core, say, enter, tap, lives, tab, ben, bye: (uid, as) => enter(uid, as, {bye: true})}
}
const SEATS = {'tab.s1': 25, 'tab.s2': 12}

test('the seats of a table that left as a player stay through a reset and a revert, and until it is the table again', async () => {
  const {core, say, enter, tap, lives, ben} = await game()
  await say(await enter('tab', 'phone'), {type: 'leave'})
  expect(lives()).toEqual({...SEATS, ben: 40})
  await say(ben, {type: 'reset', start: 30})
  const line = core.g.game.seq
  await tap(ben, 'tab.s1', -4)
  await say(ben, {type: 'revert', to: line})
  expect(lives()).toEqual({'tab.s1': 30, 'tab.s2': 30, ben: 30})
  await tap(ben, 'tab.s2', -1)
  const tab = await enter('tab', 'table')
  await say(tab, {type: 'seat', act: 'add', name: 'Eve'})
  expect(lives()).toEqual({'tab.s1': 30, 'tab.s2': 29, 'tab.s3': 30, ben: 30}) // (a new seat, not one of theirs again)
  await say(tab, {type: 'leave'})
  expect(lives()).toEqual({ben: 30})
  core.discard()
})

test('a former table forgotten to make room, or gone from a copy of the game, leaves its seats too', async () => {
  const {core, say, enter, lives, ben} = await game()
  // Removed as the player it is now, long ago: forgotten once the room keeps too many
  await enter('tab', 'phone')
  await say(ben, {type: 'kick', to: 'tab'})
  for (let k = 0; Object.keys(core.g.players).length < PLAYERS_KEPT; k++) { core.g.join(`x${k}`, 'phone', {}); core.g.hide(`x${k}`, Date.now() + 1000, Game.out()) }
  await enter('new', 'phone')
  expect(Object.keys(core.g.players)).not.toContain('tab')
  expect(lives()).toEqual({...SEATS, ben: 40, new: 40})
  // A day later, from Ben's copy
  const {game: g, players, log} = core.g.welcome('ben')
  const back = Game.fromSeed({game: g, players: {...players, 'odd.s1': {kind: 'seat', table: 'nobody', name: 'Odd'}}, log}, Date.now())
  expect(Object.fromEntries(Object.entries(back.players).map(([id, p]) => [id, p.life]))).toEqual({...SEATS, ben: 40, new: 40})
  back.join('tab', 'table', {})
  expect(back.seatsOf('tab').map(p => p.name)).toEqual(['Cat', 'Dan'])
  core.discard()
})

test('a goodbye said later goes by what the phone was as it left, not by what the room last knew', async () => {
  // Opened with no connection as a player, and left: the room still has it as the table
  const a = await game()
  await a.bye('tab', 'phone')
  expect(a.lives()).toEqual({...SEATS, ben: 40})
  // Exit pressed; and the same from an older page, which doesn't say
  for (const as of ['table', undefined]) {
    const b = await game()
    await b.bye('tab', as)
    expect(b.lives()).toEqual({ben: 40})
    b.core.discard()
  }
  // Ben opened it with no connection as the table display, and pressed Exit
  await a.tap(a.ben, 'ben', -17)
  await a.bye('ben', 'table')
  expect(a.lives()).toEqual(SEATS)
  const ben = await a.enter('ben', 'phone')
  expect(ben.sent[0]).toMatchObject({type: 'welcome', players: {ben: {life: 23}}})
  a.core.discard()
})

test('a player who was the table has their totals back; leaving as a player is still for good', async () => {
  const {core, say, enter, tap, lives, tab, ben} = await game()
  await tap(ben, 'ben', -17)
  await tap(ben, 'tab.s1', 0, {kind: 'cmd', src: 'ben', i: 0, d: 5})
  await say(await enter('ben', 'table', {profile: {name: 'Table'}}), {type: 'leave'})
  expect(lives()).toEqual({'tab.s1': 20, 'tab.s2': 12})
  expect(core.g.players['tab.s1'].cmd).toEqual({ben: [5, 0]})
  await tap(tab, 'tab.s1', 0, {kind: 'cmd', src: 'ben', i: 0, d: -1}) // (corrected, under the name he played as)
  expect(core.g.players['tab.s1']).toMatchObject({life: 21, cmd: {ben: [4, 0]}})
  expect(core.g.log.at(-1)).toMatchObject({k: 'c', who: 'tab.s1', from: 'ben', fn: 'Ben'})
  const again = await enter('ben', 'phone')
  expect(again.sent[0]).toMatchObject({type: 'welcome', players: {ben: {name: 'Ben', life: 23}}})
  expect(Object.keys(again.sent[0].players.ben)).toEqual(expect.not.arrayContaining(['played', 'left', 'hidden'])) // (the room's own notes)
  await say(again, {type: 'leave'})
  expect(core.g.players['tab.s1'].cmd).toEqual({})
  expect((await enter('ben', 'phone')).sent[0].players.ben.life).toBe(40)
  // Removed by somebody while the table: asked first, as any removed player is
  await enter('ben', 'table')
  await say(await enter('tab', 'table'), {type: 'kick', to: 'ben'})
  expect((await enter('ben', 'phone')).sent[0]).toEqual({type: 'kicked', away: true})
  core.discard()
})

test('a game back from a copy still knows the player its table display was', async () => {
  const now = Date.now(), g = Game.create({id: now, start: 40, now})
  g.join('a', 'phone', {name: 'Ann'}); g.join('b', 'phone', {name: 'Ben'})
  g.apply('b', {type: 'ops', ops: [{id: 'hit', to: 'a', kind: 'life', d: -7, base: g.game.rewind}]}, now)
  g.join('a', 'table', {name: 'Table'})
  const {game, players, log} = JSON.parse(JSON.stringify(g.welcome('a')))
  const back = Game.fromSeed({game, players, log}, now)
  back.join('a', 'table', {name: 'Table'})
  back.apply('a', {type: 'leave', as: 'table', id: 'bye'}, now)
  expect(back.player('a')).toMatchObject({kind: 'phone', name: 'Ann', life: 33, hidden: true, left: true})
  // One that was never a player is gone for good, as before, and a phone's record doesn't say
  g.join('t', 'table', {name: 'Table'})
  expect(g.view('t').played).toBeUndefined()
  g.join('a', 'phone', {name: 'Ann'})
  expect(g.view('a').played).toBeUndefined()
})
