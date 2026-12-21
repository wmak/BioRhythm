import {test, expect} from '@playwright/test'
import {Game, GROUP_MS, LOG_MAX, RECORDS_MAX, PLAYERS_MAX, PLAYERS_KEPT, SEATS_MAX, CMD_MAX, undoneSet, IDS_MAX} from '../server/game.js'

// The game as the server keeps it (server/game.js), driven directly: every player's counters,
// the Log, and every change, with no phones or network involved.

const T0 = 1_800_000_000_000
function newGame({start = 40, players = ['ann', 'ben']} = {}) {
  const g = Game.create({id: T0, start, now: T0})
  for (const id of players) g.join(id, 'phone', {name: id[0].toUpperCase() + id.slice(1), color: '#112233'})
  return g
}
let n = 0
const op = (to, d, extra = {}) => ({id: `op${++n}`, to, kind: 'life', d, ...extra})
const send = (g, uid, msg, now = T0) => g.apply(uid, msg, now)
// A phone sends the latest reset or revert it knows of (unless a test says otherwise)
const ops = (g, uid, list, now) => send(g, uid, {type: 'ops', ops: list.map(o => ({base: g.game.rewind, ...o}))}, now)
const life = (g, id) => g.players[id].life
const rows = g => g.log.filter(e => ['l', 'c'].includes(e.k))

test('a change to anyone is applied at once, logged with names, and counts once if sent twice', () => {
  const g = newGame()
  const change = op('ben', -3)
  const out = ops(g, 'ann', [change])
  expect(life(g, 'ben')).toBe(37)
  expect(out.acks).toEqual([{id: change.id, ok: true, mark: 1}])
  expect(rows(g)).toMatchObject([{k: 'l', who: 'ben', wn: 'Ben', by: 'ann', bn: 'Ann', d: -3, af: 37}])
  // The same change again (a resend after a lost answer): not applied twice
  expect(ops(g, 'ann', [change]).acks[0]).toMatchObject({ok: true, dup: true})
  expect(life(g, 'ben')).toBe(37)
})

test('quick taps join one Log line; another tap in between, a pause, or cancelling out does not', () => {
  const g = newGame()
  ops(g, 'ann', [op('ann', -1)], T0); ops(g, 'ann', [op('ann', -1)], T0 + 500)
  expect(rows(g)).toMatchObject([{who: 'ann', d: -2, af: 38}])
  ops(g, 'ben', [op('ben', -1)], T0 + 600)
  ops(g, 'ann', [op('ann', -1)], T0 + 700) // Ben's line came in between: a new line
  expect(rows(g).map(e => [e.who, e.d])).toEqual([['ann', -2], ['ben', -1], ['ann', -1]])
  ops(g, 'ann', [op('ann', -1)], T0 + 700 + GROUP_MS + 1) // after a pause: a new line
  expect(rows(g)).toHaveLength(4)
  ops(g, 'ann', [op('ann', 1)], T0 + 700 + GROUP_MS + 100) // + right after −: no line left
  expect(rows(g)).toHaveLength(3)
  expect(life(g, 'ann')).toBe(37)
})

test('a revert puts everyone back exactly as they were just after that line, and greys out the rest', () => {
  const g = newGame({players: ['ann', 'ben', 'cat']})
  ops(g, 'ann', [op('ann', -1)], T0)
  ops(g, 'ben', [op('ben', -1)], T0 + 100)
  const target = g.game.seq
  ops(g, 'ann', [op('ann', -1)], T0 + 200) // after Ben's line, so not part of Ann's first one
  ops(g, 'ann', [op('cat', -5, {kind: 'poison', d: 3})], T0 + 300)
  g.join('dan', 'phone', {name: 'Dan'}) // joined later: goes back to the start
  ops(g, 'dan', [op('dan', -7)], T0 + 400)
  const out = send(g, 'cat', {type: 'revert', id: 'rv1', to: target}, T0 + 1000)
  expect(out.acks).toEqual([{id: 'rv1', ok: true}])
  expect([life(g, 'ann'), life(g, 'ben'), g.players.cat.poison, life(g, 'dan')]).toEqual([39, 39, 0, 40])
  const v = g.log.at(-1)
  expect(v).toMatchObject({k: 'v', to: target, bn: 'Cat'})
  expect([...undoneSet(g.log)]).toEqual(g.log.filter(e => e.n > target && e.n < v.n).map(e => e.n))
  // Reverting to a line that doesn't exist yet is refused
  expect(send(g, 'cat', {type: 'revert', id: 'rv2', to: g.game.seq + 5}).acks[0]).toMatchObject({ok: false})
})

test('going back too far, then forward again to a greyed line: the lines up to it are no longer greyed', () => {
  const g = newGame()
  ops(g, 'ann', [op('ann', -1)], T0)
  const first = g.game.seq
  ops(g, 'ann', [op('ann', -2)], T0 + 5000)
  ops(g, 'ann', [op('ann', -3)], T0 + 10000)
  const last = g.game.seq
  send(g, 'ann', {type: 'revert', id: 'rv1', to: first}, T0 + 15000)
  expect(life(g, 'ann')).toBe(39)
  const back = g.game.seq
  expect([...undoneSet(g.log)]).toEqual(g.log.filter(e => e.n > first && e.n < back).map(e => e.n))
  send(g, 'ann', {type: 'revert', id: 'rv2', to: last}, T0 + 20000)
  expect(life(g, 'ann')).toBe(34)
  // Only the first revert, gone back past, is undone now
  expect([...undoneSet(g.log)]).toEqual([back])
  // And back again to before it: as it was after the first line, the -2 and -3 undone once more
  send(g, 'ann', {type: 'revert', id: 'rv3', to: first}, T0 + 25000)
  expect([...undoneSet(g.log)].sort((a, b) => a - b)).toEqual(g.log.filter(e => e.n > first && e.n < g.game.seq).map(e => e.n))
})

test('a change made before a reset or revert is dropped; my own taps right after mine count', () => {
  const g = newGame()
  const base = g.game.rewind
  send(g, 'ben', {type: 'reset', id: 'rs1', start: 30}, T0 + 10)
  // Ann tapped before hearing of Ben's reset: it would have been undone
  const late = ops(g, 'ann', [op('ben', -2, {base})], T0 + 20)
  expect(late.acks[0]).toMatchObject({ok: false, why: 'stale'})
  expect(life(g, 'ben')).toBe(30)
  // Ben taps right after his own reset, before hearing back: it counts
  ops(g, 'ben', [op('ann', -2, {base: 'rs1'})], T0 + 30)
  expect(life(g, 'ann')).toBe(28)
  // Once Ann knows of the reset, hers count too
  ops(g, 'ann', [op('ben', -1, {base: g.game.rewind})], T0 + 40)
  expect(life(g, 'ben')).toBe(29)
})

test('a reset can be undone: restore brings back the game before it, at any of its lines', () => {
  const g = newGame()
  ops(g, 'ann', [op('ben', -5)], T0)
  const mid = g.game.seq
  ops(g, 'ann', [op('ben', -5)], T0 + GROUP_MS + 10)
  send(g, 'ann', {type: 'reset', id: 'r1', start: 20}, T0 + 10000)
  expect([life(g, 'ann'), life(g, 'ben'), g.game.start]).toEqual([20, 20, 20])
  expect(g.welcome('ann').log.filter(e => e.p)).not.toHaveLength(0) // the old game's lines, marked
  send(g, 'ben', {type: 'restore', id: 'r2', to: mid}, T0 + 11000)
  expect([life(g, 'ann'), life(g, 'ben'), g.game.start]).toEqual([40, 35, 40])
  expect(g.log[0]).toMatchObject({k: 'rs', to: mid})
  // and the reset game is now the one before, so that can come back too
  expect(g.s.prev.start).toBe(20)
})

test('commander damage: from your own commander, onto yourself, by a table, or from a seat; never made up', () => {
  const g = newGame({players: ['ann', 'ben']})
  g.join('tab', 'table', {name: 'Table'})
  send(g, 'tab', {type: 'seat', act: 'add', name: 'Seat 1'})
  const seat = Object.keys(g.players).find(id => g.players[id].kind === 'seat')
  const cmd = (to, src, d = 2) => op(to, 0, {kind: 'cmd', src, i: 0, d})
  expect(ops(g, 'ann', [cmd('ben', 'ann')]).acks[0].ok).toBe(true) // mine, dealt to Ben
  expect(ops(g, 'ann', [cmd('ann', 'ben')]).acks[0].ok).toBe(true) // Ben's, recorded on me
  expect(ops(g, 'ann', [cmd('ben', seat)]).acks[0].ok).toBe(true) // a seat's, recorded by anyone
  expect(ops(g, 'tab', [cmd('ann', 'ben')]).acks[0].ok).toBe(true) // the table enters anything
  expect(ops(g, 'ann', [cmd(seat, 'ben')]).acks[0]).toMatchObject({ok: false, why: 'forbidden'}) // Ben's onto a seat, by Ann
  expect(ops(g, 'ann', [cmd('ben', 'ghost')]).acks[0]).toMatchObject({ok: false, why: 'forbidden'}) // a made-up source
  expect(ops(g, 'ann', [cmd('ben', 'tab')]).acks[0]).toMatchObject({ok: false, why: 'forbidden'}) // a table has no commander
  expect(g.players.ben.cmd).toEqual({ann: [2, 0], [seat]: [2, 0]})
  expect(life(g, 'ben')).toBe(36)
  // Taking damage back below 0 gives no life
  ops(g, 'ann', [cmd('ben', 'ann', -5)])
  expect([g.players.ben.cmd.ann[0], life(g, 'ben')]).toEqual([0, 38])
})

test('too many changes from one phone to one player are refused; repeats cost nothing', () => {
  const g = newGame()
  const list = Array.from({length: 45}, () => op('ben', -1))
  const acks = ops(g, 'ann', list, T0).acks
  expect(acks.filter(a => a.ok)).toHaveLength(40)
  expect(acks.filter(a => a.why === 'busy')).toHaveLength(5)
  expect(ops(g, 'ann', [op('ann', -1)], T0).acks[0].ok).toBe(true) // another player: its own budget
  expect(ops(g, 'ann', list.slice(0, 10), T0).acks.every(a => a.dup)).toBe(true) // resends: free
  expect(ops(g, 'ann', [op('ben', -1)], T0 + 1000).acks[0].ok).toBe(true) // refills over time
})

test("a table's seating keeps only players in the game: phones and its own seats, not another table's", () => {
  const g = newGame()
  g.join('tab', 'table', {name: 'Table'})
  g.join('tab2', 'table', {name: 'Other table'})
  send(g, 'tab', {type: 'seat', act: 'add', name: 'Seat 1'})
  send(g, 'tab2', {type: 'seat', act: 'add', name: 'Seat 1'})
  const seatOf = t => Object.keys(g.players).find(id => g.players[id].kind === 'seat' && g.players[id].table === t)
  const mine = seatOf('tab'), theirs = seatOf('tab2')
  send(g, 'tab', {type: 'order', ids: ['ben', mine, 'nobody1', theirs, 'tab2', 'ann']})
  expect(g.players.tab.order).toEqual(['ben', mine, 'ann'])
  // (a phone has no seating to set)
  expect(send(g, 'ann', {type: 'order', id: 'o1', ids: ['ben']}).acks[0]).toMatchObject({ok: false})
})

test('removing a player hides them until they come back; leaving is for good, with a table\'s seats', () => {
  const g = newGame()
  ops(g, 'ann', [op('ben', -4)])
  send(g, 'ann', {type: 'kick', to: 'ben'})
  expect(Object.keys(g.visible())).toEqual(['ann'])
  expect(ops(g, 'ann', [op('ben', -1)]).acks[0]).toMatchObject({ok: false}) // not in the game now
  g.join('ben', 'phone', {name: 'Ben'})
  expect(g.visible().ben.life).toBe(36) // back, with his total
  g.join('tab', 'table', {name: 'Table'})
  send(g, 'tab', {type: 'seat', act: 'add', name: 'Seat 1'})
  const seat = Object.keys(g.players).find(id => g.players[id].kind === 'seat')
  send(g, 'ann', {type: 'kick', to: seat}) // a seat is its table's to remove
  expect(g.visible()[seat]).toBeTruthy()
  send(g, 'tab', {type: 'leave'})
  expect(Object.keys(g.visible()).sort()).toEqual(['ann', 'ben'])
  send(g, 'ben', {type: 'leave'})
  expect(g.players.ben).toBeUndefined()
})

test("a table's seats: only it adds, renames and removes them; any phone changes their counters", () => {
  const g = newGame()
  g.join('tab', 'table', {name: 'Table'})
  send(g, 'ann', {type: 'seat', act: 'add', name: 'Sneaky'})
  expect(Object.values(g.players).filter(p => p.kind === 'seat')).toHaveLength(0)
  const a = send(g, 'tab', {type: 'seat', act: 'add', name: 'Seat 1', color: '#ff0000'})
  const b = send(g, 'tab', {type: 'seat', act: 'add', name: 'Seat 2'})
  expect(a.added).not.toBe(b.added)
  send(g, 'tab', {type: 'seat', act: 'rename', seat: a.added, name: 'Pat'})
  ops(g, 'ann', [op(a.added, -6)])
  expect(g.visible()[a.added]).toMatchObject({kind: 'seat', table: 'tab', name: 'Pat', color: '#ff0000', life: 34})
  expect(ops(g, 'ann', [op('tab', -1)]).acks[0].ok).toBe(false) // the table itself has no life
  send(g, 'tab', {type: 'seat', act: 'remove', seat: b.added})
  expect(g.players[b.added]).toBeUndefined()
})

test('rolls and picks are made by the server; a pick before any life change is who goes first', () => {
  const g = newGame({players: ['ann', 'ben', 'cat']})
  g.join('tab', 'table', {name: 'Table'})
  for (let k = 0; k < 30; k++) send(g, 'ann', {type: 'roll', sides: 6})
  const results = g.log.filter(e => e.k === 'x').map(e => e.roll.result)
  expect(results.every(r => r >= 1 && r <= 6)).toBe(true)
  expect(g.game.roll).toBe(g.game.seq)
  send(g, 'ann', {type: 'roll', sides: 2})
  expect(['Heads', 'Tails']).toContain(g.log.at(-1).roll.result)
  send(g, 'ann', {type: 'pick', mode: 'any'})
  expect(g.log.at(-1).roll).toMatchObject({kind: 'pick', label: 'goes first'})
  expect(g.log.at(-1).roll.ids).not.toContain('tab') // the table display isn't a player
  ops(g, 'ann', [op('ben', -1)])
  send(g, 'tab', {type: 'pick', mode: 'opp', asker: 'cat'})
  const pick = g.log.at(-1).roll
  expect(pick).toMatchObject({mode: 'opp', asker: 'cat', an: 'Cat', label: 'picked'})
  expect(pick.ids.sort()).toEqual(['ann', 'ben'])
})

test('a reset picks who goes first, from the players (not the table display); alone, nobody', () => {
  const g = newGame({players: ['ann', 'ben', 'cat']})
  g.join('tab', 'table', {name: 'Table'})
  ops(g, 'ann', [op('ben', -5)])
  const seen = new Set()
  for (let k = 0; k < 40; k++) {
    send(g, 'tab', {type: 'reset', id: `rs${k}`, start: 40}, T0 + k * 10000)
    // The reset, then the pick: the newest thing in the new game
    expect(g.log.map(e => e.k)).toEqual(['r', 'x'])
    const pick = g.log[1].roll
    expect(pick).toMatchObject({kind: 'pick', mode: 'any', label: 'goes first'})
    expect(pick.ids.sort()).toEqual(['ann', 'ben', 'cat'])
    expect(g.game.roll).toBe(g.log[1].n) // so every phone shows it
    seen.add(pick.id)
  }
  expect([...seen].sort()).toEqual(['ann', 'ben', 'cat']) // anyone can be picked
  // Alone at the table: there's no one to pick between
  const solo = newGame({players: ['ann']})
  send(solo, 'ann', {type: 'reset', id: 'r1', start: 40})
  expect(solo.log.map(e => e.k)).toEqual(['r'])
})

test('breaks: one call back per break', () => {
  const g = newGame()
  send(g, 'ben', {type: 'break', on: true}, T0)
  send(g, 'ann', {type: 'call', to: 'ben'})
  expect(g.players.ben).toMatchObject({brk: T0, brkCalled: 'Ann'})
  g.join('cat', 'phone', {name: 'Cat'})
  send(g, 'cat', {type: 'call', to: 'ben'})
  expect(g.players.ben.brkCalled).toBe('Ann')
  send(g, 'ben', {type: 'break', on: false})
  expect(g.players.ben).toMatchObject({brk: null, brkCalled: null})
})

test("an expired game comes back from a phone's copy, with only believable values", () => {
  const g = Game.fromSeed({
    game: {id: T0, start: 30, seq: 57, ledger: true},
    players: {
      ann: {kind: 'phone', name: 'Ann\u202e', color: 'red', life: 12, poison: 400, tax: [2, 'x'], cmd: {ben: [3, 0]}, art: ['javascript:alert(1)', 'https://cards.scryfall.io/art_crop/x.jpg']},
      tab: {kind: 'table', name: 'Table'},
      'tab.s1': {kind: 'seat', table: 'tab', name: 'Pat', life: 25},
      'ghost.s1': {kind: 'seat', table: 'nope', name: 'Ghost'},
      'bad id!': {kind: 'phone', name: 'X'},
    },
  }, T0 + 5)
  expect(g.visible().ann).toMatchObject({name: 'Ann', color: '#9a93ad', life: 12, poison: 99, tax: [2, 0], cmd: {ben: [3, 0]}, art: [null, 'https://cards.scryfall.io/art_crop/x.jpg']})
  expect(Object.keys(g.visible()).sort()).toEqual(['ann', 'tab', 'tab.s1'])
  expect(g.game).toMatchObject({start: 30, ledger: true, seq: 58, rewind: 58})
})

test('a very long game keeps its newest lines, and a revert into the kept ones is still exact', () => {
  const g = newGame()
  for (let k = 0; k < LOG_MAX + 50; k++) ops(g, k % 2 ? 'ann' : 'ben', [op(k % 2 ? 'ann' : 'ben', k % 3 ? -1 : 1)], T0 + k * 300)
  expect(g.log.length).toBeLessThanOrEqual(LOG_MAX)
  const target = g.log[5].n
  const expected = g.stateAt(g.log, g.s.floor, 40, target)
  send(g, 'ann', {type: 'revert', id: 'rv', to: target}, T0 + 10_000_000)
  expect(life(g, 'ann')).toBe(expected.ann.life)
  expect(life(g, 'ben')).toBe(expected.ben.life)
  expect(send(g, 'ann', {type: 'revert', id: 'rv0', to: 2}).acks[0].ok).toBe(false) // folded away
})

test('messages with an id are answered, and one sent again is answered without being carried out twice', () => {
  const g = newGame()
  expect(send(g, 'ann', {type: 'roll', id: 'm1', sides: 6}).acks).toEqual([{id: 'm1', ok: true}])
  const seq = g.game.seq
  expect(send(g, 'ann', {type: 'roll', id: 'm1', sides: 6}).acks).toEqual([{id: 'm1', ok: true, dup: true}])
  expect(g.game.seq).toBe(seq)
  expect(send(g, 'ann', {type: 'roll', id: 'm2', sides: 1}).acks).toEqual([{id: 'm2', ok: false, why: 'invalid'}])
  expect(send(g, 'ann', {type: 'kick', id: 'm3', to: 'ann'}).acks[0]).toMatchObject({ok: false})
  send(g, 'ann', {type: 'reset', id: 'm4', start: 30})
  expect(send(g, 'ann', {type: 'reset', id: 'm4', start: 20}).acks[0]).toMatchObject({ok: true, dup: true})
  expect(g.game.start).toBe(30)
  expect(g.welcome('ann').mine).toContain('m4')
})

test('names every object has are never ids: no player, change, source or base can use them', () => {
  const g = newGame()
  for (const id of ['__proto__', 'constructor', 'prototype', 'toString']) expect(g.join(id, 'phone', {name: 'X'})).toBeNull()
  expect(ops(g, 'ann', [op('constructor', -1)]).acks[0]).toMatchObject({ok: false, why: 'invalid'})
  expect(ops(g, 'ann', [op('ben', 0, {kind: 'cmd', src: '__proto__', i: 0, d: 2})]).acks[0]).toMatchObject({ok: false, why: 'forbidden'})
  send(g, 'ben', {type: 'reset', id: 'r1'})
  expect(ops(g, 'ann', [op('ben', -1, {base: 'constructor'})]).acks[0]).toMatchObject({ok: false, why: 'stale'})
  expect(send(g, 'ann', {type: 'call', id: 'c1', to: 'hasOwnProperty'}).acks[0]).toMatchObject({ok: false})
  const s = Game.fromSeed({players: JSON.parse('{"__proto__": {"life": 1}, "ann": {"life": 9, "cmd": {"__proto__": [1, 1], "constructor": [2, 2]}}}')}, T0)
  expect(Object.keys(s.players)).toEqual(['ann'])
  expect(s.players.ann.cmd).toEqual({})
})

test('removed players free their place; past the limit the one removed longest ago is forgotten', () => {
  const g = newGame({players: []})
  for (let k = 0; k < PLAYERS_MAX; k++) expect(g.join('p' + k, 'phone', {})).toBeTruthy()
  expect(g.join('late', 'phone', {})).toBeNull()
  send(g, 'p0', {type: 'kick', to: 'p1'}, T0)
  expect(g.join('late', 'phone', {})).toBeTruthy()
  expect(g.join('p1', 'phone', {})).toBeNull() // the game is full again, so he can't come back now
  // Players removed one after another are kept (they come back with their totals), but not for ever
  for (let k = 0; k < PLAYERS_KEPT; k++) { send(g, 'p0', {type: 'kick', to: k ? 'new' + k : 'late'}, T0 + 1 + k); g.join('new' + (k + 1), 'phone', {}) }
  expect(Object.keys(g.players).length).toBeLessThanOrEqual(PLAYERS_KEPT)
  expect(g.players.p1).toBeUndefined()
})

test("commander damage comes from at most 16 commanders, and a removed seat's goes from everyone", () => {
  const g = newGame()
  g.join('tab', 'table', {name: 'Table'})
  const seats = Array.from({length: SEATS_MAX}, () => send(g, 'tab', {type: 'seat', act: 'add'}).added)
  for (const s of seats) ops(g, 'ann', [op('ben', 0, {kind: 'cmd', src: s, i: 0, d: 1})])
  const out = send(g, 'tab', {type: 'seat', act: 'remove', seat: seats[0]})
  expect(out.players.has('ben')).toBe(true)
  expect(Object.keys(g.players.ben.cmd)).toHaveLength(SEATS_MAX - 1)
  for (let k = 0; k < CMD_MAX - SEATS_MAX + 1; k++) { g.join('q' + k, 'phone', {}); ops(g, 'q' + k, [op('ben', 0, {kind: 'cmd', src: 'q' + k, i: 0, d: 1})]) }
  expect(Object.keys(g.players.ben.cmd)).toHaveLength(CMD_MAX)
  expect(ops(g, 'ann', [op('ben', 0, {kind: 'cmd', src: 'ann', i: 0, d: 1})]).acks[0]).toMatchObject({ok: false})
})

test("a table's seats: numbered when a phone becomes a table, its own to remove when it's a phone again, back when it is", () => {
  const g = newGame()
  g.join('ann', 'table', {name: 'Table'})
  const seat = send(g, 'ann', {type: 'seat', act: 'add'}).added
  expect(seat).toBe('ann.s1')
  // Back as a phone: it may still remove its seat, and anyone may remove a seat with no table
  g.join('ann', 'phone', {name: 'Ann'})
  expect(send(g, 'ben', {type: 'kick', id: 'k1', to: seat}).acks[0]).toMatchObject({ok: true})
  expect(send(g, 'ann', {type: 'seat', id: 's1', act: 'remove', seat}).acks[0]).toMatchObject({ok: true})
  expect(g.players[seat]).toBeUndefined()
  // A table during a reset has that game's life when it comes back as a phone
  g.join('tab', 'table', {name: 'Table'})
  const s2 = send(g, 'tab', {type: 'seat', act: 'add'}).added
  send(g, 'ben', {type: 'reset', id: 'r1', start: 25})
  g.join('tab', 'phone', {name: 'Tim'})
  expect(life(g, 'tab')).toBe(25)
  // A removed table comes back with its seats
  g.join('tab', 'table', {name: 'Table'})
  send(g, 'ann', {type: 'kick', to: 'tab'})
  expect(g.players[s2].hidden).toBe(true)
  g.join('tab', 'table', {name: 'Table'})
  expect(g.visible()[s2]).toBeTruthy()
})

test('commander damage at the lowest life keeps its Log line though life did not change', () => {
  const g = newGame()
  for (let k = 0; k < 6; k++) ops(g, 'ann', [op('ben', -200)], T0 + k * 10000)
  expect(life(g, 'ben')).toBe(-999)
  const lines = g.log.length
  const cmd = d => op('ben', 0, {kind: 'cmd', src: 'ann', i: 0, d})
  ops(g, 'ann', [cmd(1)], T0 + 100000)
  expect(g.log.at(-1)).toMatchObject({k: 'c', d: 0})
  ops(g, 'ann', [cmd(1)], T0 + 100100) // still 0 life lost: the line stays (the damage changed)
  expect(g.log.length).toBe(lines + 1)
  expect(g.players.ben.cmd.ann).toEqual([2, 0])
})

test("a game back from a phone's copy: its Log to read, its counters to go back to, newcomers and returners at the start", () => {
  const g = Game.fromSeed({
    game: {id: T0, run: 'old', start: 40, seq: 20},
    players: {ann: {kind: 'phone', name: 'Ann', life: 12}, ben: {kind: 'phone', name: 'Ben', life: 30}},
    log: [{n: 18, k: 'l', who: 'ann', wn: 'Ann‮', by: 'ben', d: -3, af: 12, at: T0 - 5}, {n: 19, k: 'x', roll: {kind: 'die', sides: 6, result: 60}},
      {n: 400, k: 'l'}, {n: 7, k: 'nope'}, {n: 5, k: 'l', p: 1}, {n: 17, k: 'x', roll: 'odd'}],
  }, T0)
  expect(g.log.map(e => [e.n, e.k, e.old ?? 0])).toEqual([[18, 'l', 1], [19, 'x', 1], [21, 'r', 0]])
  expect(g.log[0].wn).toBe('Ann')
  expect(g.log[1].roll.result).toBe(6)
  expect(g.s.built).toEqual({run: 'old', seq: 20})
  // Its lines can't be gone back to; the line it came back at can, with the copy's counters
  expect(send(g, 'ann', {type: 'revert', id: 'v1', to: 18}).acks[0]).toMatchObject({ok: false})
  ops(g, 'ann', [op('ben', -5)], T0 + 100)
  g.join('cat', 'phone', {name: 'Cat'})
  ops(g, 'ann', [op('cat', -5)], T0 + 200)
  send(g, 'ann', {type: 'revert', id: 'v2', to: 21}, T0 + 300)
  expect([life(g, 'ann'), life(g, 'ben'), life(g, 'cat')]).toEqual([12, 30, 40])
  // Leaving and joining again starts afresh, and going back to before that doesn't bring back
  // the earlier visit's counters
  ops(g, 'ann', [op('ben', -4)], T0 + 5000)
  const before = g.game.seq
  send(g, 'ben', {type: 'leave'})
  g.join('ben', 'phone', {name: 'Ben'})
  expect(life(g, 'ben')).toBe(40)
  ops(g, 'ann', [op('ben', -1)], T0 + 9000)
  send(g, 'ann', {type: 'revert', id: 'v3', to: before}, T0 + 10000)
  expect(life(g, 'ben')).toBe(40)
  // A reset later: the old lines can't be restored to either
  send(g, 'ann', {type: 'reset', id: 'r1'})
  expect(send(g, 'ann', {type: 'restore', id: 'rs1', to: 18}).acks[0]).toMatchObject({ok: false})
})

test('a change refused as busy is carried out when sent again later, not answered as already done', () => {
  const g = newGame()
  const list = Array.from({length: 45}, () => op('ben', -1))
  const busy = ops(g, 'ann', list, T0).acks.filter(a => a.why === 'busy').map(a => a.id)
  expect(busy).toHaveLength(5)
  const again = ops(g, 'ann', list.filter(o => busy.includes(o.id)), T0 + 10_000).acks
  expect(again.map(a => [a.ok, !!a.dup])).toEqual(busy.map(() => [true, false]))
  expect(life(g, 'ben')).toBe(-5)
  // A refusal that holds (not in the game, say) is still remembered: it can't land later
  const bad = op('ghost', -1)
  expect(ops(g, 'ann', [bad]).acks[0]).toMatchObject({ok: false, why: 'invalid'})
  expect(g.welcome('ann').mine).toContain(bad.id)
})

// A Game as a room saves and loads it: everything through JSON
const reloaded = g => { const r = new Game(JSON.parse(JSON.stringify(g.s))); r.groupMs = g.groupMs; return r }

test("commander damage from a player who left and joined again doesn't come back with a revert, in memory or after a reload", () => {
  const g = newGame({players: ['ann', 'ben', 'cat']})
  const cmd = (by, to, src, d) => ops(g, by, [op(to, 0, {kind: 'cmd', src, i: 0, d})], T0)
  cmd('ben', 'ann', 'ben', 5)
  ops(g, 'cat', [op('cat', -1)], T0 + 5000)
  const before = g.game.seq
  send(g, 'ben', {type: 'leave'}, T0 + 6000)
  expect(g.players.ann.cmd).toEqual({})
  g.join('ben', 'phone', {name: 'Ben'})
  ops(g, 'cat', [op('cat', -1)], T0 + 9000)
  const after = g.game.seq
  // Back to before Ben left: his earlier visit's damage isn't Ann's now (he's a new player)
  for (const game of [g, reloaded(g)]) {
    expect(game.stateAt(game.log, game.s.floor, 40, before).ann.cmd).toEqual({})
    expect(game.stateAt(game.log, game.s.floor, 40, after).ann.cmd).toEqual({})
  }
  // Damage he deals on this visit is his, and a revert to after it keeps it
  cmd('ben', 'ann', 'ben', 2)
  const hit = g.game.seq
  ops(g, 'cat', [op('cat', -1)], T0 + 20_000)
  send(g, 'cat', {type: 'revert', id: 'v1', to: hit}, T0 + 30_000)
  expect(g.players.ann.cmd).toEqual({ben: [2, 0]})
  // A revert's record is the Log's own: changing a player's counters later (a source forgotten)
  // doesn't change it, so the game reads the same in memory as after a reload
  g.join('dan', 'phone', {name: 'Dan'})
  send(g, 'ben', {type: 'leave'}, T0 + 31_000)
  const r = reloaded(g)
  expect(JSON.stringify(r.log)).toBe(JSON.stringify(g.log))
  send(g, 'cat', {type: 'revert', id: 'v2', to: g.log.at(-1).n}, T0 + 40_000)
  send(r, 'cat', {type: 'revert', id: 'v2', to: r.log.at(-1).n}, T0 + 40_000)
  expect(JSON.stringify(r.players)).toBe(JSON.stringify(g.players))
})

test('quick taps on a player who left and joined again in between start a new Log line', () => {
  const g = newGame()
  ops(g, 'ben', [op('ann', -5)], T0)
  send(g, 'ann', {type: 'leave'}, T0 + 100)
  g.join('ann', 'phone', {name: 'Ann'})
  ops(g, 'ben', [op('ann', -3)], T0 + 200)
  expect(rows(g).map(e => [e.who, e.d, e.af])).toEqual([['ann', -5, 35], ['ann', -3, 37]])
  // The same when the one tapping is the one who left
  ops(g, 'ben', [op('ann', -1)], T0 + 300)
  send(g, 'ben', {type: 'leave'}, T0 + 400)
  g.join('ben', 'phone', {name: 'Ben'})
  ops(g, 'ben', [op('ann', -1)], T0 + 500)
  expect(rows(g).map(e => [e.by, e.d])).toEqual([['ben', -5], ['ben', -4], ['ben', -1]])
})

test("a game back from a phone's copy keeps a table's seats when the table is a phone now", () => {
  const g = Game.fromSeed({game: {seq: 9}, players: {tab: {kind: 'phone', name: 'Was a table'}, 'tab.s1': {kind: 'seat', table: 'tab', name: 'Pat', life: 31}}}, T0)
  expect(g.visible()['tab.s1']).toMatchObject({kind: 'seat', table: 'tab', name: 'Pat', life: 31})
  expect(send(g, 'tab', {type: 'seat', id: 's', act: 'rename', seat: 'tab.s1', name: 'Sam'}).acks[0].ok).toBe(true)
})

test('rolls and picks are stored before anyone hears the result, as resets are', () => {
  const g = newGame()
  expect(send(g, 'ann', {type: 'roll', id: 'r', sides: 6}).store).toBe(true)
  expect(send(g, 'ann', {type: 'pick', id: 'p', mode: 'any'}).store).toBe(true)
  expect(send(g, 'ann', {type: 'roll', id: 'bad', sides: 1}).store).toBeUndefined()
})

test("a revert's line keeps only the counters it changed; reverts in a big game can't fill memory", () => {
  const ids = Array.from({length: 24}, (_, k) => 'p' + k)
  const g = newGame({players: ids})
  ops(g, 'p0', [op('p1', -5)], T0)
  const target = g.game.seq
  ops(g, 'p0', [op('p2', -3)], T0 + 100)
  send(g, 'p0', {type: 'revert', id: 'rv1', to: target}, T0 + 1000)
  expect(Object.keys(g.log.at(-1).s)).toEqual(['p2']) // only p2's counters changed
  expect([life(g, 'p1'), life(g, 'p2')]).toEqual([35, 40])
  // Back to the revert's line itself, after more changes: still exact for everyone
  const v = g.game.seq
  ops(g, 'p3', [op('p1', -1), op('p2', -1)], T0 + 2000)
  send(g, 'p0', {type: 'revert', id: 'rv2', to: v}, T0 + 3000)
  expect([life(g, 'p1'), life(g, 'p2'), life(g, 'p3')]).toEqual([35, 40, 40])
  // Reverting back and forth changes everyone every time: the Log keeps a bounded number of
  // counter records, folding the oldest lines into the floor
  for (let k = 0; k < 24; k++) ops(g, ids[k], [op(ids[k], -k - 1)], T0 + 4000 + k)
  const a = g.game.seq
  for (let k = 0; k < 400; k++) send(g, 'p0', {type: 'revert', id: 'flip' + k, to: k % 2 ? a : v}, T0 + 10_000 + k)
  expect(g.log.reduce((n, e) => n + Object.keys(e.s ?? {}).length, 0)).toBeLessThanOrEqual(RECORDS_MAX)
  // and a revert into the lines kept is still exact
  const last = g.log.at(-1).n
  ops(g, 'p0', [op('p5', -9)], T0 + 20_000)
  send(g, 'p0', {type: 'revert', id: 'rv3', to: last}, T0 + 30_000)
  expect(life(g, 'p5')).toBe(g.stateAt(g.log, g.s.floor, 40, last).p5.life)
})

test("leaving with changes still on their way: they're carried out first", () => {
  const g = newGame({players: ['ann', 'ben']})
  const out = send(g, 'ann', {type: 'leave', id: 'bye1', ops: [op('ben', -7, {base: g.game.rewind})]})
  expect(life(g, 'ben')).toBe(33)
  expect(g.players.ann).toBeUndefined()
  expect(out.acks.at(-1)).toEqual({id: 'bye1', ok: true})
})

test("push: a phone's push address is never shown to phones, is used on a call-back, and must be a push service's", () => {
  const g = newGame()
  // Only the browsers' own push services, so the server never sends a request anywhere a phone names
  for (const [i, e] of ['https://evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 42].entries()) {
    expect(send(g, 'ben', {type: 'push', id: `bad${i}`, endpoint: e}).acks[0]).toMatchObject({ok: false})
  }
  const e = 'https://updates.push.services.mozilla.com/wpush/v2/abc'
  expect(send(g, 'ben', {type: 'push', id: 'p1', endpoint: e}).acks[0]).toMatchObject({ok: true})
  expect(JSON.stringify(g.welcome('ann'))).not.toContain('mozilla')
  expect(JSON.stringify(g.view('ben'))).not.toContain('mozilla')
  // Called back from a break: the push goes to Ben's address
  send(g, 'ben', {type: 'break', id: 'b1', on: true})
  expect(send(g, 'ann', {type: 'call', id: 'c1', to: 'ben'}).push).toBe(e)
  // Ann never signed up: her call-back sends no push
  send(g, 'ann', {type: 'break', id: 'b2', on: true})
  expect(send(g, 'ben', {type: 'call', id: 'c2', to: 'ann'}).push).toBeUndefined()
  // Leaving takes the address with the player
  send(g, 'ben', {type: 'leave', id: 'l1'})
  expect(g.s.push.ben).toBeUndefined()
})

test('a life total typed in lands exactly, even after others changed it; changes up to the whole life range count', () => {
  const g = newGame()
  // Ben takes 3 from Ann while Ann types 1200 (from 40): Ann ends at exactly 1200, and the Log
  // says what really changed
  ops(g, 'ben', [op('ann', -3)])
  ops(g, 'ann', [op('ann', 1160, {set: 1200})], T0 + 10)
  expect(life(g, 'ann')).toBe(1200)
  expect(rows(g).at(-1)).toMatchObject({who: 'ann', by: 'ann', d: 1163, af: 1200})
  // A big change without set is one change too (the whole range: -999 to 9999), but no more
  ops(g, 'ben', [op('ben', 9959)])
  expect(life(g, 'ben')).toBe(9999)
  expect(ops(g, 'ben', [op('ben', -10999)]).acks[0]).toMatchObject({ok: false, why: 'invalid'})
  expect(ops(g, 'ben', [op('ben', -10998)]).acks[0]).toMatchObject({ok: true})
  expect(life(g, 'ben')).toBe(-999)
  // set must be a life within the limits, and only on life
  for (const bad of [op('ann', 1, {set: 10000}), op('ann', 1, {set: 1.5}), op('ann', 1, {set: '5'}), {...op('ann', 1, {set: 5}), kind: 'poison'}])
    expect(ops(g, 'ann', [bad]).acks[0]).toMatchObject({ok: false, why: 'invalid'})
  expect(life(g, 'ann')).toBe(1200)
  // Only life goes that far in one change: commander damage, poison and tax (only ever by taps)
  // stay within 200
  for (const kind of ['cmd', 'poison', 'tax']) {
    const extra = kind === 'cmd' ? {src: 'ben', i: 0} : kind === 'tax' ? {i: 0} : {}
    expect(ops(g, 'ben', [{...op('ann', 201), kind, ...extra}]).acks[0]).toMatchObject({ok: false, why: 'invalid'})
    expect(ops(g, 'ben', [{...op('ann', 200), kind, ...extra}]).acks[0]).toMatchObject({ok: true})
  }
})

test('several dice in one roll: one Log line with each die and the total; a bad count is refused', () => {
  const g = newGame()
  const roll = msg => { const out = send(g, 'ann', {id: 'm' + Math.random(), ...msg}); return out.acks[0].ok ? out.log.at(-1).roll : out.acks[0].why }
  for (let k = 0; k < 50; k++) {
    const r = roll({type: 'roll', sides: 6, count: 3})
    expect(r.count).toBe(3)
    expect(r.results).toHaveLength(3)
    for (const v of r.results) expect(v >= 1 && v <= 6 && Number.isInteger(v)).toBe(true)
    expect(r.result).toBe(r.results.reduce((a, b) => a + b, 0))
  }
  const coins = roll({type: 'roll', sides: 2, count: 5})
  expect(coins.results).toHaveLength(5)
  for (const v of coins.results) expect(['Heads', 'Tails']).toContain(v)
  expect(coins.result).toBe(coins.results.filter(v => v === 'Heads').length)
  // One die: as before, no count or list
  expect(Object.keys(roll({type: 'roll', sides: 20})).sort()).toEqual(['kind', 'result', 'sides'])
  expect(Object.keys(roll({type: 'roll', sides: 20, count: 1})).sort()).toEqual(['kind', 'result', 'sides'])
  for (const count of [0, -1, 21, 2.5, '3', true]) expect(roll({type: 'roll', sides: 6, count})).toBe('invalid')
  // A shorter spin goes with the roll, so every phone spins as long; anything else is left out
  expect(roll({type: 'roll', sides: 2, spin: 318}).spin).toBe(318)
  expect(roll({type: 'roll', sides: 6, count: 2, spin: 150}).spin).toBe(150)
  for (const spin of [650, 149, 1e9, -5, 200.5, '300', null]) expect(roll({type: 'roll', sides: 2, spin}).spin).toBeUndefined()
  // Kept through a reload (a room rebuilt from what it stored), and a phone's copy can't change the total
  const r = reloaded(g).log.at(-1)
  expect(r.roll).toEqual(g.log.at(-1).roll)
})

test('a message sent again after it was refused is refused again, not answered as done', () => {
  const g = newGame()
  const stale = g.game.rewind
  send(g, 'ben', {type: 'reset', id: 'b1', start: 40})
  // Ann's reset was pressed in the game before Ben's: refused, and so is its resend (its answer lost)
  expect(send(g, 'ann', {type: 'reset', id: 'a1', start: 30, base: stale}).acks).toEqual([{id: 'a1', ok: false, why: 'invalid'}])
  expect(send(g, 'ann', {type: 'reset', id: 'a1', start: 30, base: stale}).acks).toEqual([{id: 'a1', ok: false, why: 'invalid'}])
  expect(g.game.start).toBe(40)
  // the same for a change, and a control of another kind
  const bad = op('nobody', -1)
  expect(ops(g, 'ann', [bad]).acks).toEqual([{id: bad.id, ok: false, why: 'invalid'}])
  expect(ops(g, 'ann', [bad]).acks).toEqual([{id: bad.id, ok: false, why: 'invalid'}])
  expect(send(g, 'ann', {type: 'kick', id: 'k1', to: 'ann'}).acks).toEqual([{id: 'k1', ok: false, why: 'invalid'}])
  expect(send(g, 'ann', {type: 'kick', id: 'k1', to: 'ann'}).acks).toEqual([{id: 'k1', ok: false, why: 'invalid'}])
  // and one carried out is still answered as done
  const good = op('ben', -2)
  ops(g, 'ann', [good])
  expect(ops(g, 'ann', [good]).acks[0]).toMatchObject({ok: true, dup: true})
  expect(life(g, 'ben')).toBe(38)
})

test('a refused reset sent again long after (its id gone from the recent ones) is still refused', () => {
  const g = newGame()
  const stale = g.game.rewind
  send(g, 'ben', {type: 'reset', id: 'b1', start: 40})
  expect(send(g, 'ann', {type: 'reset', id: 'a1', start: 30, base: stale}).acks).toEqual([{id: 'a1', ok: false, why: 'invalid'}])
  // more of Ann's messages than the server keeps ids for, then the reset again
  for (let k = 0; k < IDS_MAX + 5; k++) send(g, 'ann', {type: 'mode', id: `m${k}`, ledger: false})
  expect(g.idsOf('ann')).not.toContain('a1')
  expect(send(g, 'ann', {type: 'reset', id: 'a1', start: 30, base: stale}).acks).toEqual([{id: 'a1', ok: false, why: 'invalid'}])
  expect(g.game.start).toBe(40)
})

test("a change's kind is a name: one given as a list is refused, and nothing of it reaches the Log", () => {
  const g = newGame()
  const lines = g.log.length
  const out = ops(g, 'ann', [op('ben', 1, {kind: ['cmd'], src: ['x'.repeat(1000), 1], i: [0]})])
  expect(out.acks[0]).toMatchObject({ok: false, why: 'invalid'})
  expect(life(g, 'ben')).toBe(40)
  expect(g.players.ben.cmd).toEqual({})
  expect(g.log.length).toBe(lines)
})
