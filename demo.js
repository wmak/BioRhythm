// Demo mode (?demo for a player view, ?demo=table for the table display).
// Stands in for the network with an in-page room: 4 seats, of which 2 are "humans" (player windows,
// ?demo&seat=1 and ?demo&seat=2) and the rest simulated bots. ?humans=1 on every window gives the
// old 1 human + 3 bots. The scripted game is a pure function of the clock, so every window opened in
// the same 10 minutes shows the same game, in step. A human seat whose window isn't open follows
// the same script. Normal games never load any of this.

// Simulated seats change their counters with the real game's own rules
import {applyChange, validChange} from './rules.js'

const WINDOW_MS = 10 * 60 * 1000 // a fresh demo game every 10 minutes
const TICK_MS = 6000 // one change somewhere at the table every few seconds
const START = 40

export const DEMO_EPOCH = () => Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS

// Commander art is hard-coded (looked up once on Scryfall), so the demo never calls their API:
// these are image files on cards.scryfall.io, which has no rate limit.
const ART = {
  muldrotha: {name: 'Muldrotha, the Gravetide', artist: 'Jason Rainville', url: 'https://cards.scryfall.io/art_crop/front/7/0/705b4d97-2f50-47f7-9053-d748f4337553.jpg?1783904538'},
  thrasios: {name: 'Thrasios, Triton Hero', artist: 'Josu Hernaiz', url: 'https://cards.scryfall.io/art_crop/front/2/1/21e27b91-c7f1-4709-aa0d-8b5d81b22a0a.jpg?1783937081'},
  tymna: {name: 'Tymna the Weaver', artist: 'Winona Nelson', url: 'https://cards.scryfall.io/art_crop/front/b/c/bc7cbe9b-324e-42b8-94e2-36e91cb32163.jpg?1783937081'},
  edgar: {name: 'Edgar Markov', artist: 'Volkan Baǵa', url: 'https://cards.scryfall.io/art_crop/front/a/5/a577ba08-0aa8-45be-aa83-d5078770127c.jpg?1783908078'},
}
const BOTS = [
  {id: 'demo-mira', name: 'Mira', color: '#a7c7f9', commanders: 1, art: [ART.muldrotha]},
  {id: 'demo-tobias', name: 'Tobias', color: '#a8e6b0', commanders: 2, art: [ART.thrasios, ART.tymna]},
  {id: 'demo-quinn', name: 'Quinn', color: '#cdb4f6', commanders: 2}, // partners, none picked: shows the A / B fallback
]
// The human seats: each is a player window's own phone, or a simulated seat where that window isn't open
const HUMANS = [
  {id: 'demo-you', name: 'You', color: '#f9e29c', commanders: 1},
  {id: 'demo-you2', name: 'Sam', color: '#f4a6a6', commanders: 1},
]
export const YOU_ID = HUMANS[0].id

// Who's at the demo table, from this window's URL (every window must use the same ?humans=)
const params = () => new URLSearchParams(location.search)
const humanCount = () => Math.max(1, Math.min(HUMANS.length, parseInt(params().get('humans')) || 2))
const humans = () => {
  const hs = HUMANS.slice(0, humanCount())
  // Two player windows need two names; alone, the one human stays "You" as before
  return hs.length > 1 ? hs.map((h, k) => k ? h : {...h, name: 'Ash'}) : hs
}
const bots = () => BOTS.slice(0, 4 - humanCount())
// This player window's seat (?seat=1 or 2)
export function demoSeat() {
  const hs = humans()
  return hs[Math.max(1, Math.min(hs.length, parseInt(params().get('seat')) || 1)) - 1]
}

// Small deterministic PRNG so every window rolls the same dice
const rng = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// Every change in this demo game up to now: [{t, who, kind, n, from, i}]
export function demoEvents(now = Date.now()) {
  const epoch = DEMO_EPOCH()
  const r = rng(epoch / 1000)
  const inPlay = bots()
  const seats = [...inPlay.map(b => b.id), ...humans().map(h => h.id)]
  const out = []
  for (let t = epoch + TICK_MS; t <= now; t += TICK_MS) {
    const who = seats[Math.floor(r() * seats.length)]
    const roll = r()
    const others = inPlay.filter(b => b.id !== who)
    const src = others[Math.floor(r() * others.length)]
    const amount = 1 + Math.floor(r() * 3)
    if (roll < 0.55) out.push({t, who, kind: 'life', n: -amount})
    else if (roll < 0.85) out.push({t, who, kind: 'life', n: 1 + Math.floor(r() * 3)})
    else if (roll < 0.96) out.push({t, who, kind: 'cmd', n: amount, from: src.id, i: src.commanders === 2 ? Math.floor(r() * 2) : 0})
    else out.push({t, who, kind: 'poison', n: 1})
  }
  return out
}

// A scripted event as the change a real phone would be asked to make
export const scriptOp = e => e.kind === 'cmd' ? {kind: 'cmd', src: e.from, i: e.i, d: e.n}
  : e.kind === 'poison' ? {kind: 'poison', d: e.n} : {kind: 'life', d: e.n}

// A simulated seat's record and Log: its scripted events plus every change other windows asked
// of it (asked: [{t, op, by}]), in time order, each applied with the game's rules (rules.js) and
// logged the way a real phone logs it.
function botState(bot, events, names, asked = []) {
  let p = {name: bot.name, color: bot.color, commanders: bot.commanders, cmdNames: (bot.art || []).map(a => a.name), life: START, start: START,
    epoch: DEMO_EPOCH(), cmd: {}, poison: 0, tax: [0, 0], ledger: false, ledgerAt: 0}
  const hist = [{t: DEMO_EPOCH(), d: 0, af: START, by: '', k: 'r'}]
  const changes = [...events.filter(e => e.who === bot.id).map(e => ({t: e.t, op: scriptOp(e), by: bot.name})), ...asked]
    .sort((x, y) => x.t - y.t)
  for (const {t, op, by} of changes) {
    const before = p.life
    p = {...p, ...applyChange(p, op)}
    const d = p.life - before
    if (!d) continue
    hist.push(op.kind === 'cmd' ? {t, d, af: p.life, by, k: 'c', from: names[op.src] ?? op.srcName ?? '?'} : {t, d, af: p.life, by, k: 'l'})
  }
  return {p, hist: hist.slice(-60)}
}

// A stand-in for the sync server's room (app/serverroom.js) with the same calls the app makes.
// asTable: the table window simulates every seat (human seats too, until their window opens).
// busy: show every card state at once (a bot on a break, Tobias's phone asleep) for checking layouts
export function demoJoinRoom({asTable, busy = false}) {
  const self = asTable ? null : demoSeat()
  const selfId = asTable ? 'demo-table' : self.id
  const hs = humans()
  const seats = [...bots(), ...hs].filter(b => b.id !== selfId) // everyone this window shows besides itself
  const names = Object.fromEntries([...bots(), ...hs].map(b => [b.id, b.name]))
  const onBreak = busy ? (seats.find(b => b.id === 'demo-quinn') ?? seats.find(b => b.id === 'demo-mira'))?.id : null
  const userStates = {}
  // All demo windows share what happens over a small message bus: each player window publishes its
  // real seat (including taps), every other window shows it, and taps on a human's card reach that
  // human's window. Windows in the same browser (the frames of split.html) talk over a
  // BroadcastChannel; separate windows also go through the demo server, if it's running. Frames
  // don't open a server connection: with live reload, three frames would hold all 6 connections the
  // browser allows per site, and every message would wait forever.
  const me = Math.random().toString(36).slice(2)
  const framed = window.top !== window
  let bc = null
  try { bc = new BroadcastChannel('biorhythm-demo') } catch {}
  let n = 0
  const post = m => {
    const msg = {...m, from: me, mid: me + ':' + n++}
    try { bc?.postMessage(msg) } catch {}
    if (!framed) fetch('/__demo/msg', {method: 'POST', body: JSON.stringify(msg)}).catch(() => {})
  }
  let sharedGame = null
  const live = {} // human seats whose window is open: {[id]: {p, hist}}, as they last published them
  const seen = new Set() // a message can come both ways: handle it once
  const receive = m => {
    if (!m || typeof m !== 'object' || m.from === me) return
    if (seen.has(m.mid)) return
    seen.add(m.mid); if (seen.size > 2000) seen.delete(seen.values().next().value)
    const other = m.id && m.id !== selfId && names[m.id]
    if (m.type === 'asked' && noteRid(m.id, m.rid)) { noteAsk(m.id, m.change); tick() }
    if (m.type === 'game') sharedGame?.(m.v)
    if (other && m.type === 'seat') { (live[m.id] ??= {}).p = m.v; tick() }
    if (other && m.type === 'seat-hist') { (live[m.id] ??= {}).hist = m.v; tick() }
    if (other && m.type === 'seat-art') userStates.art?._setBot(m.id, m.v)
    if (!asTable && m.type === 'adjust' && m.to === selfId) onAdjust(m)
    if (m.type === 'adjust-reply') replies.get(m.ask)?.(m.res)
    if (!asTable && m.type === 'hello') publishMine()
  }
  if (bc) bc.onmessage = e => receive(e.data)
  if (!framed) {
    try {
      const es = new EventSource('/__demo/bus')
      es.onmessage = e => { try { receive(JSON.parse(e.data)) } catch {} }
      es.onopen = () => post({type: 'hello'})
    } catch {}
  }
  setTimeout(() => post({type: 'hello'}), 0)
  // A tap on a human seat whose window is open goes to that window's app as a real request, and
  // its answer comes back, as on the network (the request ids let the sender stop showing it as queued)
  const actions = {}
  const replies = new Map()
  const onAdjust = async m => {
    if (m.sender === 'demo-table') userStates.role?._setBot('demo-table', 'table') // so it reads "by Table"
    let res
    try { res = await actions.adjust?.req?.(m.msg, {userId: m.sender}) } catch {}
    post({type: 'adjust-reply', ask: m.ask, res})
  }
  const ask = msg => new Promise(resolve => {
    const id = Math.random().toString(36).slice(2)
    const done = res => { replies.delete(id); clearTimeout(t); resolve(res) }
    const t = setTimeout(() => done(undefined), 3000)
    replies.set(id, done)
    post({type: 'adjust', to: msg.to, sender: selfId, ask: id, msg})
  })
  // Request ids a simulated seat has applied: shown in its record like a real phone's, and never applied twice
  const rids = {}
  const noteRid = (id, rid) => {
    if (typeof rid !== 'string') return true
    const list = rids[id] ??= []
    if (list.includes(rid)) return false
    list.push(rid); if (list.length > 30) list.shift()
    return true
  }
  const mine = {} // this player window's own seat, as it last published it: {player, hist, art}
  const TYPES = {player: 'seat', hist: 'seat-hist', art: 'seat-art'}
  const publishMine = () => { for (const [name, v] of Object.entries(mine)) post({type: TYPES[name], id: selfId, v}) }
  // Changes other windows asked of a simulated seat (a tap on its card, commander damage, poison,
  // tax): [{t, op, by}] per seat, shared with every window so they all work out the same record
  const asked = {}
  const noteAsk = (id, change) => {
    if (!change || !validChange(change.op) || !Number.isFinite(change.t)) return
    const list = asked[id] ??= []
    list.push({t: change.t, op: change.op, by: String(change.by ?? '')})
    if (list.length > 500) list.shift()
  }
  let joinCbs = []

  const userState = name => {
    const vals = {}
    const cbs = []
    const api = {
      get: id => vals[id],
      getAll: () => ({...vals}),
      set: v => {
        const prev = vals[selfId]; vals[selfId] = v
        cbs.forEach(cb => cb(v, {self: true, userId: selfId, prev}))
        if (!asTable && TYPES[name]) { mine[name] = v; post({type: TYPES[name], id: selfId, v}) }
      },
      onChange: cb => cbs.push(cb),
      _setBot: (id, v) => {
        const prev = vals[id]
        if (JSON.stringify(prev) === JSON.stringify(v)) return
        vals[id] = v
        cbs.forEach(cb => cb(v, {self: false, userId: id, prev}))
      },
    }
    userStates[name] = api
    return api
  }

  const tick = () => {
    const events = demoEvents()
    for (const bot of seats) {
      let {p, hist} = botState(bot, events, names, asked[bot.id])
      // A human seat whose window is open shows that window's real seat
      p.rids = [...(rids[bot.id] ?? [])]
      if (live[bot.id]?.p) { p = {...live[bot.id].p}; hist = live[bot.id].hist ?? hist }
      if (bot.id === onBreak) p.brk = DEMO_EPOCH() + 1
      userStates.player?._setBot(bot.id, p)
      userStates.hist?._setBot(bot.id, hist)
      if (bot.art && !live[bot.id]) userStates.art?._setBot(bot.id, bot.art.map(a => a.url))
    }
    // A player window's own seat follows the same script, applied through the app itself
    if (!asTable) room._onYouEvents?.(events.filter(e => e.who === selfId))
  }

  const room = {
    makeState: (name, init) => {
      let v = name === 'game' ? {start: START, epoch: DEMO_EPOCH(), ledger: false, ledgerAt: 0} : init
      const cbs = []
      // Shared game state (resets, rolls, picks, reverts) goes to the other demo windows too
      if (name === 'game') sharedGame = nv => { v = nv; cbs.forEach(cb => cb(v)) }
      return {get: () => v, set: nv => { v = nv; cbs.forEach(cb => cb(v)); if (name === 'game') post({type: 'game', v: nv}) }, onChange: cb => { cbs.push(cb); setTimeout(() => cb(v), 0) }}
    },
    makeUserState: name => userState(name),
    makeAction: name => {
      const handlers = actions[name] = {}
      return {
        send: async () => {},
        onMessage: cb => { handlers.msg = cb },
        onRequest: cb => { handlers.req = cb },
        // Tapping another seat's card: a simulated seat accepts the change itself
        request: async msg => {
          // A human seat whose window is open owns its seat: the tap goes to that window
          if (live[msg?.to]) return ask(msg)
          // Like a real phone: a change that isn't valid is refused, and a resend isn't applied twice
          const op = {kind: msg?.kind || 'life', src: msg?.src, i: msg?.i, d: msg?.d, srcName: msg?.srcName}
          if (!validChange(op) || !seats.some(b => b.id === msg.to)) return false
          if (!noteRid(msg.to, msg.rid)) return true
          const change = {t: Date.now(), op, by: asTable ? 'Table' : names[selfId]}
          noteAsk(msg.to, change)
          post({type: 'asked', id: msg.to, change, rid: msg.rid})
          tick()
          return true
        },
      }
    },
    getPeers: () => Object.fromEntries(seats.filter(b => !(busy && b.id === 'demo-tobias')).map(b => ['peer-' + b.id, {userId: b.id}])),
    getSelf: async () => ({userId: selfId}),
    onUserJoin: cb => { joinCbs.push(cb) },
    onUserLeave: () => {},
    onError: () => {},
    leave: async () => { clearInterval(timer) },
  }
  setTimeout(() => { tick(); seats.forEach(b => joinCbs.forEach(cb => cb({userId: b.id}))) }, 50)
  const timer = setInterval(tick, 1000)
  return room
}
