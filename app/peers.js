// Everyone in the game, read from the server's game (app/store.js): the other players, a table
// display's seats (people without a phone), who is connected right now, and their art.
import {shortCmd} from './env.js'
import {myArt} from './prefs.js'
import * as St from './store.js'
import {room, selfUserId} from './sync.js'

export const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)
export const recentDelta = new Map() // userId -> {sum, timer}: how much a card just changed by

// The other players with a phone (not me, not a table display, not a table's seats), as they'll
// be once my changes on their way land (never the id in this phone's copy of the game either: it's
// mine, even before a real phone has worked out its id)
// (at most OTHERS_MAX: the first to join win, so made-up players can't fill the screen)
export const OTHERS_MAX = 8
export function allPlayers() {
  const out = {}
  for (const [id, p] of Object.entries(St.players())) if (id !== selfUserId && id !== St.S.self && p.kind === 'phone') out[id] = p
  return Object.fromEntries(Object.entries(out).slice(0, OTHERS_MAX))
}
export const playerRec = id => St.view(id)
export const isTable = id => St.S.players[id]?.kind === 'table'
// A table display's own seats (players without a phone): every table's, or one table's
export const allTableSeats = () => Object.entries(St.players()).filter(([, p]) => p.kind === 'seat').map(([id, p]) => ({...p, id}))
export const tableSeatsOf = id => allTableSeats().filter(s => s.table === id)
// Opponents in seating order: clockwise around the table from the one after me, as the table I'm
// at has told the server (its order, kept in the game, so every phone goes by the same one).
// Anyone not at that table, or with no table at all, keeps the order they came in, after them.
// (two tables in one game that both list me: a connected one first, the one in front of us)
export function aroundTable(ids) {
  const me = St.S.self ?? selfUserId
  const tables = Object.entries(St.S.players).filter(([, p]) => p?.kind === 'table' && Array.isArray(p.order) && p.order.includes(me))
  const online = onlineIds()
  const at = (tables.find(([id]) => online.has(id)) ?? tables[0])?.[1]
  if (!at) return ids
  const k = at.order.indexOf(me)
  const rank = new Map([...at.order.slice(k + 1), ...at.order.slice(0, k)].map((id, i) => [id, i]))
  return [...ids].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity))
}
// Everyone this page has seen in the game, by id: a removed player's name, for their damage
// (the name they had as a player, if they've been the table display since)
const seenNames = new Map()
St.onChange(() => { for (const [id, p] of Object.entries(St.S.players)) if (p?.name && p.kind !== 'table') seenNames.set(id, p.name) })
// Commander damage p has taken from players no longer in the game (removed: their damage stays,
// and still counts towards 21), as [id, record] for a tile or row of their own: named as this page
// last saw them (or, after a reload, as the Log names them), greyed. known: who's shown already.
// (anyone still in the game isn't removed, even if not shown: another table's seat, say)
export const inGame = id => { const q = St.S.players[id]; return !!q && !q.hidden }
export function goneSources(p, known) {
  const name = id => seenNames.get(id) || St.S.log.findLast(e => e.from === id && e.fn)?.fn || St.S.log.findLast(e => e.by === id && e.bn)?.bn || St.S.log.findLast(e => e.who === id && e.wn)?.wn || 'Someone'
  return Object.entries(p?.cmd ?? {}).filter(([id, v]) => !known.has(id) && !inGame(id) && (v ?? []).some(x => x > 0))
    .map(([id, v]) => [id, {name: `${name(id)} · removed`, color: '#8a8a8a', commanders: v?.[1] > 0 ? 2 : 1, cmdNames: [], gone: true}])
}
// The most commander damage any one commander has dealt p, counted as the tiles show it: Partner B
// only while that player has partners (a removed player's, whenever there is any), so every
// screen agrees on who is dead
export function worstCmdOf(p) {
  return Math.max(0, ...Object.entries(p?.cmd ?? {}).flatMap(([id, arr]) => !Array.isArray(arr) ? []
    : !inGame(id) || playerRec(id)?.commanders === 2 ? arr : arr.slice(0, 1)).filter(Number.isFinite))
}
export const currentEpoch = () => St.S.game?.id ?? 0
// Connected right now: phones (players) and table displays
export const onlineIds = () => new Set(Object.keys(room?.getPeers() ?? {}))
export const onlineUsers = () => new Set([...onlineIds()].filter(id => !isTable(id)))
export const onlineTables = () => [...onlineIds()].filter(isTable).length
// Commander art: Scryfall addresses each player shares (mine are the pictures kept on this phone)
export const artOf = id => { const a = St.S.players[id]?.art; return Array.isArray(a) ? a.slice(0, 2) : [] }
export const cmdArt = (id, i) => id === selfUserId ? myArt[i]?.thumb : artOf(id)[i]
// (partners whose short names would be the same, two Ellies say, keep their whole names)
export function cmdLabel(names, i, count) {
  const short = shortCmd(names?.[i])
  if (count === 2 && short && short === shortCmd(names?.[1 - i])) return names[i]
  return short || (count === 2 ? (i ? 'B' : 'A') : '')
}
