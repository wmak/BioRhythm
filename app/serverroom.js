// The connection to the sync server (server/room-core.js): one WebSocket per phone, to the
// Cloudflare Worker in real games and to the local demo server in tests and local runs. It
// gives the app the room interface it has always used (shared states, each player's own states,
// actions and requests, who is here), so the rest of the app doesn't know how it's connected.
//
// Shared states are stamped by the server, so the phone's clock doesn't decide which write wins.
// A player's own states last while they're connected; when they drop off, the room says they
// left and their states are reported removed (the app keeps its own memory of sleeping players).
//
// Tests (?testroom): ?uid= picks this phone's id, ?lat=N delays everything it sends by N–2N ms
// (in order per kind), window.__offline = true makes it act like a sleeping phone (it drops its
// connection and hears nothing), and window.__dropReplies = n drops the next n replies it owes.

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
// The same id the server works out from the secret (see uidOf in server/room-core.js)
async function uidOf(secret) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))
  let n = 0n
  for (const b of bytes) n = n * 256n + BigInt(b)
  let s = ''
  while (s.length < 22) { s += B62[Number(n % 62n)]; n /= 62n }
  return s
}
// This browser's secret: kept forever, sent only to the sync server
function mySecret() {
  let s = null
  try { s = JSON.parse(localStorage.getItem('biorhythm:secret')) } catch {}
  if (typeof s !== 'string' || s.length < 16) {
    s = [...crypto.getRandomValues(new Uint8Array(24))].map(b => B62[b % 62]).join('')
    try { localStorage.setItem('biorhythm:secret', JSON.stringify(s)) } catch {}
  }
  return s
}

// The message format this code speaks (see MIN_PV in server/room-core.js). Bump it when the
// messages, or a game state's shape, change in a way older code can't handle.
export const PROTOCOL_VERSION = 1
const DEFAULT_MAX_BYTES = 16 * 1024
const safe = (fn, v) => { try { return !!fn(v) } catch { return false } }
const tooBig = (v, max) => new TextEncoder().encode(JSON.stringify(v)).length > max
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// url: the server's address (ws://… or wss://…), without the room
// code: the game code. create: this phone is starting the game (only creating makes a room).
// resume: this phone has a saved game for this code: if the server has deleted it (a day after
// its last use), it is made again rather than refused, so the game comes back for its players.
// speed: tests run timers this many times faster. test: the test hooks above.
// onRoomError(kind, info): 'nogame' (nobody created this code), 'taken' (the code is in use),
// 'outdated' (this phone's code is too old for the server: refresh), 'kicked' (another player
// took this one out of the game; it can join again) or 'limited' (too many wrong codes or new
// games from this network; info is {retryMs, why: 'guesses' | 'creates'})
export function joinServerRoom({url, code, create = false, resume = false, speed = 1, test = false, onRoomError}) {
  const q = new URLSearchParams(location.search)
  const secret = mySecret()
  let testUid = null
  if (test) {
    testUid = q.get('uid') || localStorage.getItem('testroom:uid') || Math.random().toString(36).slice(2, 10)
    localStorage.setItem('testroom:uid', testUid)
  }
  const selfP = testUid ? Promise.resolve(testUid) : uidOf(secret)
  let self = testUid
  selfP.then(id => { self = id })

  const PING_MS = 20000 / speed, DEAD_MS = PING_MS * 2.5
  const BACKOFF = [1000, 2000, 5000, 10000].map(n => n / speed)
  const peers = new Set()
  const joinCbs = [], leaveCbs = [], errorCbs = []
  const states = {}, userStates = {}, actions = {}
  const waiting = new Map() // request id -> resolve
  let ws = null, open = false, closed = false, creating = create, resuming = resume && !create
  let welcomed = false // the server has said the game exists (at least once)
  let tries = 0, retryTimer = null, lastHeard = 0, offline = false, lostTimer = null
  const LOST_MS = 2000 / speed, WAKE_MS = 4000 / speed
  let wakeTimer = null

  // ?lat=N: each message goes out N–2N ms later, in order per kind (like the real network,
  // where different kinds can overtake each other)
  const lat = test ? (+q.get('lat') || 0) / speed : 0
  const lanes = {}
  const rawSend = m => { if (open && !offline) ws.send(JSON.stringify(m)) }
  const post = m => {
    if (closed || offline) return Promise.resolve()
    if (!lat) { rawSend(m); return Promise.resolve() }
    const lane = m.type + ':' + (m.name ?? '')
    lanes[lane] = (lanes[lane] ?? Promise.resolve()).then(() => new Promise(r => setTimeout(r, lat + Math.random() * lat))).then(() => rawSend(m))
    return lanes[lane]
  }

  function connect() {
    if (closed || offline || ws) return
    clearTimeout(retryTimer)
    let sock
    try { sock = new WebSocket(`${url}/room/${code}`) } catch { retry(); return }
    ws = sock
    sock.onopen = async () => {
      if (ws !== sock) return
      open = true
      lastHeard = Date.now()
      const pv = test && q.get('pv') !== null ? +q.get('pv') : PROTOCOL_VERSION // tests: ?pv= plays an older phone
      sock.send(JSON.stringify({type: 'hello', pv, secret, create: creating, ...(resuming ? {resume: true} : {}), ...(testUid ? {uid: testUid} : {})}))
    }
    sock.onmessage = e => {
      if (ws !== sock || offline) return
      lastHeard = Date.now()
      if (e.data === 'pong') return
      let m
      try { m = JSON.parse(e.data) } catch { return }
      receive(m)
    }
    sock.onclose = e => {
      if (ws !== sock) return
      ws = null; open = false
      lost()
      // Refused before getting in, without saying why (a server older than the 'limited'
      // message): retrying every few seconds would only be refused again, so stop and say so
      if (e?.code === 4429 && !welcomed && !closed) return refuse('limited', {retryMs: 60000, why: creating || resuming ? 'creates' : 'guesses'})
      // 4000: this browser joined the same game again (another tab, or the installed app). That
      // one has the connection now. Taking it back would cut that one off, and the two would
      // swap for ever, so this one waits until it's the one being looked at (see wake).
      if (!closed && !offline && e?.code !== 4000) retry()
    }
    sock.onerror = () => {}
  }
  function retry() {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(connect, BACKOFF[Math.min(tries++, BACKOFF.length - 1)])
  }
  function drop() { const s = ws; ws = null; open = false; try { s?.close() } catch {} lost() }
  // Cut off for more than a moment: as far as this phone knows, the others have gone (they'll
  // be back in the snapshot when it reconnects). A short blip changes nothing.
  function lost() {
    if (lostTimer || closed) return
    lostTimer = setTimeout(() => { lostTimer = null; if (!open) for (const id of [...peers]) removePeer(id) }, LOST_MS)
  }
  // Come back at once when the network or the screen does
  const wake = () => {
    if (closed || offline) return
    if (!ws) { tries = 0; connect(); return }
    if (!open) return
    // A phone back from sleep can hold a connection that died without a word: ask, and if no
    // answer comes soon, start a new one instead of waiting for the next heartbeat to notice
    const sock = ws, asked = Date.now()
    try { sock.send('ping') } catch {}
    clearTimeout(wakeTimer)
    wakeTimer = setTimeout(() => {
      if (ws !== sock || closed || offline || lastHeard >= asked) return
      drop(); tries = 0; connect()
    }, WAKE_MS)
  }
  const onVisible = () => { if (document.visibilityState === 'visible') wake() }
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', onVisible)
  // Keep the connection alive through phone networks, and notice when it has silently died
  const beat = setInterval(() => {
    if (test && !!window.__offline !== offline) {
      offline = !!window.__offline
      if (offline) drop(); else { tries = 0; connect() }
    }
    if (!open || offline) return
    if (Date.now() - lastHeard > DEAD_MS) { drop(); retry(); return }
    try { ws.send('ping') } catch {}
  }, test ? Math.min(PING_MS, 100) : PING_MS)

  function receive(m) {
    if (m.type === 'welcome') return welcome(m)
    if (m.type === 'nogame' || m.type === 'taken' || m.type === 'outdated' || m.type === 'kicked') return refuse(m.type)
    if (m.type === 'limited') return refuse('limited', {retryMs: Number(m.retryMs) || 60000, why: m.why === 'creates' ? 'creates' : 'guesses'})
    if (m.type === 'state') states[m.name]?._recv(m)
    else if (m.type === 'ustate') userStates[m.name]?._recv(m.from, m.v)
    else if (m.type === 'join') addPeer(m.userId)
    else if (m.type === 'left') removePeer(m.userId)
    else if (m.type === 'action') actions[m.name]?._msg(m.data, m.from)
    else if (m.type === 'req') actions[m.name]?._req(m)
    else if (m.type === 'res') waiting.get(m.rid)?.(m.value)
  }
  // The server won't have this phone in the game: stop for good (no retries) and say why
  function refuse(kind, info) {
    closed = true; drop()
    onRoomError?.(kind, info)
    errorCbs.forEach(cb => cb(new Error(kind)))
  }
  function addPeer(id) {
    if (peers.has(id) || id === self) return
    peers.add(id)
    joinCbs.forEach(cb => cb({userId: id, peerId: id}))
  }
  function removePeer(id) {
    if (!peers.has(id)) return
    peers.delete(id)
    leaveCbs.forEach(cb => cb({userId: id, peerId: id}))
    for (const us of Object.values(userStates)) us._evict(id)
  }
  // A full snapshot, on every (re)connect: catch up with everything missed
  function welcome(m) {
    tries = 0
    clearTimeout(lostTimer); lostTimer = null
    creating = false // the room exists now; a reconnect joins it,
    resuming = true // or makes it again if the server deleted it while this phone was away
    welcomed = true
    self = m.self
    const online = new Set(m.online)
    for (const id of [...peers]) if (!online.has(id)) removePeer(id)
    for (const [name, st] of Object.entries(states)) st._snapshot(m.states?.[name])
    for (const [name, us] of Object.entries(userStates)) us._snapshot(m.ustates?.[name] ?? {}, online)
    for (const id of online) addPeer(id)
    // What I've published, again: the room forgot it when I dropped off
    for (const [name, us] of Object.entries(userStates)) if (us._hasOwn) post({type: 'ustate', name, v: us._own})
  }

  const room = {
    makeState(name, init, {maxBytes = DEFAULT_MAX_BYTES, validate} = {}) {
      const cbs = []
      let seq = 0
      const st = {
        _v: init, _at: 0, _pending: 0, // _pending: the seq of my write the server hasn't confirmed
        get: () => st._v,
        set: async v => {
          if (tooBig(v, maxBytes)) throw new Error(`state ${name} over ${maxBytes} bytes`)
          if (validate && !validate(v)) throw new Error(`state validation failed for "${name}"`)
          st._v = v
          st._pending = ++seq
          post({type: 'state', name, v, seq})
        },
        onChange: cb => cbs.push(cb),
        _recv: m => {
          if (m.by === self) {
            // My write landed: it's the newest the server had at that moment
            if (m.seq === st._pending) { st._pending = 0; st._at = m.at }
            return
          }
          // While a write of mine is on its way, older writes from others don't replace it
          if (st._pending || m.at < st._at || (validate && !safe(validate, m.v))) return
          st._at = m.at
          if (same(st._v, m.v)) return
          st._v = m.v
          cbs.forEach(cb => cb(m.v))
        },
        _snapshot: s => {
          // A write the server never confirmed (I was cut off): send it again
          if (st._pending) { st._pending = ++seq; post({type: 'state', name, v: st._v, seq}); return }
          if (!s || s.at < st._at || (validate && !safe(validate, s.v))) return
          st._at = s.at
          if (same(st._v, s.v)) return
          st._v = s.v
          cbs.forEach(cb => cb(s.v))
        },
      }
      states[name] = st
      return st
    },
    makeUserState(name, init, {maxBytes = DEFAULT_MAX_BYTES, validate} = {}) {
      const vals = {}, cbs = []
      const us = {
        _own: init, _hasOwn: false,
        get: id => id in vals ? vals[id] : init,
        has: id => id in vals,
        getAll: () => ({...vals}),
        set: async v => {
          if (tooBig(v, maxBytes)) throw new Error(`user state ${name} over ${maxBytes} bytes`)
          if (validate && !validate(v)) throw new Error(`state validation failed for "${name}"`)
          const id = self ?? await selfP
          const prev = vals[id]
          vals[id] = v; us._own = v; us._hasOwn = true
          cbs.forEach(cb => cb(v, {self: true, userId: id, prev}))
          post({type: 'ustate', name, v})
        },
        onChange: cb => cbs.push(cb),
        _recv: (id, v) => {
          if (id === self || tooBig(v, maxBytes) || (validate && !safe(validate, v))) return
          const prev = vals[id]
          if (id in vals && same(prev, v)) return
          vals[id] = v
          cbs.forEach(cb => cb(v, {self: false, userId: id, prev}))
        },
        _evict: id => {
          if (!(id in vals) || id === self) return
          const prev = vals[id]
          delete vals[id]
          cbs.forEach(cb => cb(undefined, {self: false, userId: id, prev, removed: true}))
        },
        _snapshot: (byId, online) => {
          for (const id of Object.keys(vals)) if (id !== self && !(id in byId)) us._evict(id)
          for (const [id, v] of Object.entries(byId)) if (online.has(id)) us._recv(id, v)
        },
      }
      userStates[name] = us
      return us
    },
    makeAction(name) {
      let onMsg = null, onReq = null
      const act = {
        send: async data => { await post({type: 'action', name, data}) },
        onMessage: cb => { onMsg = cb },
        onRequest: cb => { onReq = cb },
        request: (data, {target, timeoutMs = 3000} = {}) => new Promise((resolve, reject) => {
          const rid = Math.random().toString(36).slice(2)
          const timer = setTimeout(() => { waiting.delete(rid); reject(new Error('timeout')) }, timeoutMs)
          waiting.set(rid, v => { clearTimeout(timer); waiting.delete(rid); resolve(v) })
          post({type: 'req', name, rid, to: String(target), data})
        }),
        _msg: (data, from) => onMsg?.(data, {userId: from, peerId: from}),
        _req: async m => {
          let value
          try { value = await onReq?.(m.data, {userId: m.from, peerId: m.from}) } catch {}
          if (test && window.__dropReplies > 0) { window.__dropReplies--; return } // a lost reply
          post({type: 'res', rid: m.rid, to: m.from, value})
        },
      }
      actions[name] = act
      return act
    },
    getPeers: () => Object.fromEntries([...peers].map(id => [id, {userId: id}])),
    getSelf: () => test ? new Promise(r => setTimeout(() => selfP.then(id => r({userId: id})), 300 / speed)) : selfP.then(id => ({userId: id})),
    onUserJoin: cb => joinCbs.push(cb),
    onUserLeave: cb => leaveCbs.push(cb),
    onError: cb => errorCbs.push(cb),
    // Take another player out of the game: the server closes their connection (they can join again)
    kick: id => { post({type: 'kick', to: String(id)}) },
    // An open connection to the server (for "No connection")
    isConnected: () => open && !offline,
    // The server has said the game exists, so its code can be shared (a new game isn't made
    // until the server has agreed to it)
    isReady: () => welcomed,
    leave: async () => {
      if (open) { try { ws.send(JSON.stringify({type: 'leave'})) } catch {} }
      closed = true
      clearInterval(beat); clearTimeout(retryTimer); clearTimeout(wakeTimer)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', onVisible)
      drop()
    },
  }
  connect()
  return room
}
