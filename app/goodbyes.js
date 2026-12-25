// Leaving a game while the server can't be told (no connection, or no answer in time): the phone
// remembers to say goodbye, and does as soon as it can, so the others stop seeing a player who
// has gone. Kept in one list outside any game's own keys (biorhythm:goodbyes [{code, at, uid?}]):
// leaving forgets everything else this phone kept for the game.
import {SYNC_URL, ms, store, testroom} from './env.js'
import {goodbye} from './serverroom.js'

const KEY = 'biorhythm:goodbyes'
const KEEP_MS = 2 * 24 * 60 * 60 * 1000 // after that the game has long expired on the server
const TRY_MS = 60000 // while any are waiting, try again this often (and when the network is back)
const list = () => { const l = store.get(KEY, []); return Array.isArray(l) ? l.filter(e => e && typeof e.code === 'string') : [] }
const inFlight = new Map() // code -> goodbye connection

// uid: the id a test page or demo window plays (a real phone's comes from its secret)
// ops: my changes the server may not have yet, carried out before I leave
// as: 'phone' or 'table', what I left as (opened offline as the other one, the server hasn't heard)
export function addGoodbye(code, uid = null, ops = [], as) {
  if (!code) return
  store.set(KEY, [...list().filter(e => e.code !== code), {code, at: Date.now(), as, ...(uid ? {uid} : {}), ...(ops.length ? {ops} : {})}])
  schedule()
}
// Done (the server answered my leave), or the game was opened again: the goodbye must never go
// now, as it would take this phone out of the game it's back in
export function dropGoodbye(code) {
  inFlight.get(code)?.close()
  inFlight.delete(code)
  if (list().some(e => e.code === code)) store.set(KEY, list().filter(e => e.code !== code))
}

export function sendGoodbyes() {
  const now = Date.now()
  const all = list()
  const keep = all.filter(e => Number.isFinite(e.at) && now - e.at < KEEP_MS)
  if (keep.length !== all.length) store.set(KEY, keep)
  for (const e of keep) {
    if (inFlight.has(e.code)) continue
    const g = goodbye({url: SYNC_URL, code: e.code, test: !!testroom, uid: e.uid ?? null, ops: Array.isArray(e.ops) ? e.ops : [], as: e.as, timeoutMs: ms(10000)})
    inFlight.set(e.code, g)
    g.result.then(r => {
      if (inFlight.get(e.code) !== g) return
      inFlight.delete(e.code)
      // (only the entry this connection was for: one added again since stays)
      if (r === 'bye') store.set(KEY, list().filter(x => !(x.code === e.code && x.at === e.at)))
    })
  }
  schedule()
}
let timer = null
function schedule() {
  clearTimeout(timer)
  timer = list().length ? setTimeout(sendGoodbyes, ms(TRY_MS)) : null
}
window.addEventListener('online', sendGoodbyes)
