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
