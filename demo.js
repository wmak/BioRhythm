// Demo mode (?demo for a player view, ?demo=table for the table display).
// Stands in for the network with an in-page room holding 3 simulated players. Their game is a
// pure function of the clock, so every window opened in the same 10 minutes shows the same
// game, in step, without a second phone. Normal games never load any of this.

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
// The 4th seat is "you": the player window's own phone, or a simulated seat on the table view
export const YOU_ID = 'demo-you'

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
  const seats = [...BOTS.map(b => b.id), YOU_ID]
  const out = []
  for (let t = epoch + TICK_MS; t <= now; t += TICK_MS) {
    const who = seats[Math.floor(r() * seats.length)]
    const roll = r()
    const others = BOTS.filter(b => b.id !== who)
    const src = others[Math.floor(r() * others.length)]
    const amount = 1 + Math.floor(r() * 3)
    if (roll < 0.55) out.push({t, who, kind: 'life', n: -amount})
    else if (roll < 0.85) out.push({t, who, kind: 'life', n: 1 + Math.floor(r() * 3)})
    else if (roll < 0.96) out.push({t, who, kind: 'cmd', n: amount, from: src.id, i: src.commanders === 2 ? Math.floor(r() * 2) : 0})
    else out.push({t, who, kind: 'poison', n: 1})
  }
  return out
}

function botState(bot, events, names) {
  const p = {name: bot.name, color: bot.color, commanders: bot.commanders, cmdNames: (bot.art || []).map(a => a.name), life: START, start: START,
    epoch: DEMO_EPOCH(), cmd: {}, poison: 0, tax: [0, 0], ledger: false, ledgerAt: 0}
  const hist = [{t: DEMO_EPOCH(), d: 0, af: START, by: '', k: 'r'}]
  for (const e of events) {
    if (e.who !== bot.id) continue
    if (e.kind === 'poison') { p.poison = Math.min(10, p.poison + 1); continue }
    if (e.kind === 'cmd') {
      const arr = [...(p.cmd[e.from] || [0, 0])]
      arr[e.i] += e.n
      p.cmd = {...p.cmd, [e.from]: arr}
      p.life -= e.n
      hist.push({t: e.t, d: -e.n, af: p.life, by: bot.name, k: 'c', from: names[e.from]})
      continue
    }
    p.life += e.n
    hist.push({t: e.t, d: e.n, af: p.life, by: bot.name, k: 'l'})
  }
  return {p, hist: hist.slice(-60)}
}

// A stand-in for Trystero's room with the same calls the app makes.
// asTable: the table window simulates the "you" seat too, so it shows all 4 players.
// busy: show every card state at once (Quinn on a break, Tobias's phone asleep) for checking layouts
export function demoJoinRoom({asTable, youName = 'You', youColor = '#f9e29c', busy = false}) {
  const selfId = asTable ? 'demo-table' : YOU_ID
  const bots = asTable ? [...BOTS, {id: YOU_ID, name: youName, color: youColor, commanders: 1}] : BOTS
  const names = Object.fromEntries([...BOTS, {id: YOU_ID, name: youName}].map(b => [b.id, b.name]))
  const userStates = {}
  // When run by the demo server, the table and player windows share what happens over a small
  // message bus: the player's real seat (including your taps) shows on the table, and taps on
  // the table reach the player's phone. Without the demo server each window runs on its own.
  const me = Math.random().toString(36).slice(2)
  const post = m => fetch('/__demo/msg', {method: 'POST', body: JSON.stringify({...m, from: me})}).catch(() => {})
  let sharedGame = null
  let youLive = null // the player window's own seat, as it last published it
  let youHist = null
  try {
    const es = new EventSource('/__demo/bus')
    es.onmessage = e => {
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (m.from === me) return
      if (m.type === 'extra') { extra[m.id] = (extra[m.id] ?? 0) + m.d; tick() }
      if (m.type === 'extra-op') { applyBotOp(m.id, m.op); tick() }
      if (m.type === 'game') sharedGame?.(m.v)
      if (asTable && m.type === 'you') { youLive = m.v; tick() }
      if (asTable && m.type === 'you-hist') { youHist = m.v; tick() }
      if (asTable && m.type === 'you-art') userStates.art?._setBot(YOU_ID, m.v)
      if (!asTable && m.type === 'adjust') room._onAdjust?.(m.d, m.by, m.op)
      if (!asTable && m.type === 'hello') publishYou()
    }
    es.onopen = () => post({type: 'hello'})
  } catch {}
  let lastYou = null, lastYouHist = null, lastYouArt = null
  const publishYou = () => {
    if (lastYou) post({type: 'you', v: lastYou})
    if (lastYouHist) post({type: 'you-hist', v: lastYouHist})
    if (lastYouArt) post({type: 'you-art', v: lastYouArt})
  }
  const states = {}
  const extra = {} // life changes other phones asked a bot for (tapping its card)
  const extraOps = {} // counter changes asked of a bot: {cmd: {[src]: [a, b]}, poison, tax: [a, b]}
  const applyBotOp = (id, op) => {
    const x = extraOps[id] ??= {cmd: {}, poison: 0, tax: [0, 0]}
    if (op.kind === 'cmd') { const a = x.cmd[op.src] ??= [0, 0]; a[op.i] += op.d; extra[id] = (extra[id] ?? 0) - op.d }
    if (op.kind === 'poison') x.poison += op.d
    if (op.kind === 'tax') x.tax[op.i] += op.d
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
        if (!asTable && name === 'player') { lastYou = v; post({type: 'you', v}) }
        if (!asTable && name === 'hist') { lastYouHist = v; post({type: 'you-hist', v}) }
        if (!asTable && name === 'art') { lastYouArt = v; post({type: 'you-art', v}) }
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
    for (const bot of bots) {
      let {p, hist} = botState(bot, events, names)
      p.life += extra[bot.id] ?? 0
      const x = extraOps[bot.id]
      if (x) {
        p.poison = Math.max(0, p.poison + x.poison)
        p.tax = p.tax.map((v, k) => Math.max(0, v + x.tax[k]))
        for (const [src, a] of Object.entries(x.cmd)) {
          const cur = [...(p.cmd[src] || [0, 0])]
          p.cmd = {...p.cmd, [src]: cur.map((v, k) => Math.max(0, v + a[k]))}
        }
      }
      // The table shows the player window's real seat when that window is open
      if (bot.id === YOU_ID && youLive) { p = {...youLive}; hist = youHist ?? hist }
      if (busy && bot.id === 'demo-quinn') p.brk = DEMO_EPOCH() + 1
      userStates.player?._setBot(bot.id, p)
      userStates.hist?._setBot(bot.id, hist)
      if (bot.art) userStates.art?._setBot(bot.id, bot.art.map(a => a.url))
    }
    // The player window's own seat follows the same script, applied through the app itself
    if (!asTable) room._onYouEvents?.(events.filter(e => e.who === YOU_ID))
  }

  const room = {
    makeState: (name, init) => {
      let v = name === 'game' ? {start: START, epoch: DEMO_EPOCH(), ledger: false, ledgerAt: 0} : init
      const cbs = []
      // Shared game state (resets, rolls, picks, reverts) goes to the other demo window too
      if (name === 'game') sharedGame = nv => { v = nv; cbs.forEach(cb => cb(v)) }
      return {get: () => v, set: nv => { v = nv; cbs.forEach(cb => cb(v)); if (name === 'game') post({type: 'game', v: nv}) }, onChange: cb => { cbs.push(cb); setTimeout(() => cb(v), 0) }}
    },
    makeUserState: name => userState(name),
    makeAction: () => {
      const handlers = {}
      return {
        send: async () => {},
        onMessage: cb => { handlers.msg = cb },
        onRequest: cb => { handlers.req = cb },
        // Tapping a bot's card: the "bot phone" accepts the change
        request: async msg => {
          if (!msg || !Number.isInteger(msg.d)) return false
          // Tapping "You" on the table goes to the player window, which owns that seat
          const op = msg.kind ? {kind: msg.kind, src: msg.src, i: msg.i, d: msg.d, srcName: msg.srcName} : null
          if (msg.to === YOU_ID && youLive) { post({type: 'adjust', d: msg.d, by: 'Table', op}); return true }
          if (op) { applyBotOp(msg.to, op); post({type: 'extra-op', id: msg.to, op}) }
          else { extra[msg.to] = (extra[msg.to] ?? 0) + msg.d; post({type: 'extra', id: msg.to, d: msg.d}) }
          tick()
          return true
        },
      }
    },
    getPeers: () => Object.fromEntries(bots.filter(b => !(busy && b.id === 'demo-tobias')).map(b => ['peer-' + b.id, {userId: b.id}])),
    getSelf: async () => ({userId: selfId}),
    onUserJoin: cb => { joinCbs.push(cb) },
    onUserLeave: () => {},
    onError: () => {},
    leave: async () => { clearInterval(timer) },
  }
  setTimeout(() => { tick(); bots.forEach(b => joinCbs.forEach(cb => cb({userId: b.id}))) }, 50)
  const timer = setInterval(tick, 1000)
  return room
}
