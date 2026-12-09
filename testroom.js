// Test-only stand-in for Trystero's room, used by the automated tests (?testroom). It speaks
// over the demo server's local message bus instead of public relays, so several browser pages
// on one machine can play a real game together. Normal games never load this file.
//
// Test hooks on window: __offline = true makes this page act like a sleeping phone (it stops
// sending and hearing anything); __dropReplies = n silently drops the next n replies it owes.
//
// Like Trystero, a phone that drops off takes its per-user state with it until it returns.
//
// It is deliberately as strict as Trystero where the app could get it wrong: getSelf() answers
// a moment late, peer ids differ from user ids, and a state write over maxBytes (16 KB unless
// given) fails with a rejected promise and isn't sent. A `validate` option works like
// Trystero's: a value that fails it is refused on set and dropped when received.

// The app's waiting timers run this many times faster in tests (see SPEED in app/env.js); this
// stand-in network's timers follow suit. ?speed=N overrides it.
export const DEFAULT_SPEED = 10
const SPEED = Math.max(1, +(new URLSearchParams(location.search).get('speed') ?? DEFAULT_SPEED) || 1)
// The heartbeat is a real HTTP request per phone, so it's sped up less: every 100 ms at most
const POLL_MS = Math.max(100, Math.round(500 / SPEED))
const GONE_MS = 4 * POLL_MS
const SELF_DELAY_MS = Math.round(300 / SPEED)
const DEFAULT_MAX_BYTES = 16 * 1024
const peerId = userId => 'peer-' + userId
const safe = (fn, v) => { try { return !!fn(v) } catch { return false } }
const tooBig = (v, max) => new TextEncoder().encode(JSON.stringify(v)).length > max

export function testJoinRoom(_config, roomName) {
  // Like Trystero, keep the same id across reloads on this browser
  const self = new URLSearchParams(location.search).get('uid') || localStorage.getItem('testroom:uid') || Math.random().toString(36).slice(2, 10)
  localStorage.setItem('testroom:uid', self)
  const peers = new Map() // userId -> last heard
  const joinCbs = [], leaveCbs = []
  const states = {}, userStates = {}, actions = {}
  const waiting = new Map() // request id -> resolve
  let closed = false

  // ?lat=N simulates a real network: each message arrives N–2N ms later. Messages of one kind
  // stay in order (like a WebRTC data channel), but different kinds can overtake each other.
  const lat = (+new URLSearchParams(location.search).get('lat') || 0) / SPEED // scaled like every other wait
  const lanes = {}
  const send = m => fetch('/__demo/msg', {method: 'POST', body: JSON.stringify({...m, room: roomName, from: self})}).catch(() => {})
  const post = m => {
    if (closed || window.__offline) return Promise.resolve()
    if (!lat) return send(m)
    const lane = m.type + ':' + (m.name ?? '')
    lanes[lane] = (lanes[lane] ?? Promise.resolve()).then(() => new Promise(r => setTimeout(r, lat + Math.random() * lat))).then(() => send(m))
    return lanes[lane]
  }

  const es = new EventSource('/__demo/bus?room=' + encodeURIComponent(roomName)) // only this room's messages
  es.onmessage = e => {
    let m
    try { m = JSON.parse(e.data) } catch { return }
    if (closed || window.__offline || m.room !== roomName || m.from === self) return
    const known = peers.has(m.from)
    peers.set(m.from, Date.now())
    if (!known && m.type !== 'leave') { joinCbs.forEach(cb => cb({userId: m.from, peerId: peerId(m.from)})); resendAll() }
    if (m.type === 'hello') resendAll()
    if (m.type === 'leave') gone(m.from)
    if (m.type === 'state') states[m.name]?._recv(m.v, m.at)
    if (m.type === 'ustate') userStates[m.name]?._recv(m.from, m.v, m.at)
    if (m.type === 'action') actions[m.name]?._msg(m.data, m.from)
    if (m.type === 'req' && m.to === self) actions[m.name]?._req(m)
    if (m.type === 'res' && m.to === self) waiting.get(m.rid)?.(m.value)
  }
  es.onopen = () => post({type: 'hello'})

  // Presence: a heartbeat, and anyone silent for a while counts as gone (like a sleeping phone)
  let wasOffline = false
  const beat = setInterval(() => {
    // Coming back from "asleep": say hello so everyone resends what was missed
    if (wasOffline && !window.__offline) post({type: 'hello'})
    wasOffline = !!window.__offline
    post({type: 'ping'})
    for (const [id, at] of peers) if (Date.now() - at > GONE_MS) gone(id)
  }, POLL_MS)

  // Like Trystero: a user who drops off is gone, and so is everything they published (each
  // per-user state reports it with value undefined and removed: true). They resend it on return.
  function gone(id) {
    peers.delete(id)
    leaveCbs.forEach(cb => cb({userId: id, peerId: peerId(id)}))
    for (const us of Object.values(userStates)) us._evict(id)
  }

  // A newcomer (or someone waking up) gets everyone's current values
  function resendAll() {
    for (const [name, st] of Object.entries(states)) if (st._at) post({type: 'state', name, v: st._v, at: st._at})
    for (const [name, us] of Object.entries(userStates)) if (us._hasOwn) post({type: 'ustate', name, v: us._own, at: us._at})
  }

  return {
    makeState(name, init, {maxBytes = DEFAULT_MAX_BYTES, validate} = {}) {
      const cbs = []
      const st = {
        _v: init, _at: 0,
        get: () => st._v,
        set: async v => {
          if (tooBig(v, maxBytes)) throw new Error(`state ${name} over ${maxBytes} bytes`)
          if (validate && !validate(v)) throw new Error(`state validation failed for "${name}"`)
          // Like Trystero's hybrid clock: a write is always stamped after the value it replaces,
          // even if that came from a phone whose clock runs ahead
          st._v = v; st._at = Math.max(Date.now(), st._at + 1); post({type: 'state', name, v, at: st._at})
        },
        onChange: cb => cbs.push(cb),
        _recv: (v, at) => { if (validate && !safe(validate, v)) return; if (at >= st._at) { st._v = v; st._at = at; cbs.forEach(cb => cb(v)) } },
      }
      states[name] = st
      return st
    },
    makeUserState(name, init, {maxBytes = DEFAULT_MAX_BYTES, validate} = {}) {
      const vals = {}, cbs = []
      const ats = {} // userId -> stamp of the value held: like Trystero, an older one never replaces it
      const us = {
        _own: init, _hasOwn: false, _at: 0,
        get: id => id in vals ? vals[id] : init,
        has: id => id in vals,
        getAll: () => ({...vals}),
        set: async v => {
          if (tooBig(v, maxBytes)) throw new Error(`user state ${name} over ${maxBytes} bytes`)
          if (validate && !validate(v)) throw new Error(`state validation failed for "${name}"`)
          const prev = vals[self]
          vals[self] = v; us._own = v; us._hasOwn = true; us._at = Math.max(Date.now(), us._at + 1)
          cbs.forEach(cb => cb(v, {self: true, userId: self, prev}))
          post({type: 'ustate', name, v, at: us._at})
        },
        onChange: cb => cbs.push(cb),
        // Messages travel as separate HTTP posts and can arrive out of order; the stamp keeps
        // the newest (a record without one, e.g. injected by a test, counts as 0)
        _recv: (id, v, at = 0) => {
          if (tooBig(v, maxBytes) || (validate && !safe(validate, v))) return
          if (at < (ats[id] ?? 0)) return
          ats[id] = at
          const prev = vals[id]
          if (JSON.stringify(prev) === JSON.stringify(v)) return
          vals[id] = v
          cbs.forEach(cb => cb(v, {self: false, userId: id, prev}))
        },
        _evict: id => {
          if (!(id in vals)) return
          const prev = vals[id]
          delete vals[id]
          cbs.forEach(cb => cb(undefined, {self: false, userId: id, prev, removed: true}))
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
          post({type: 'req', name, rid, to: String(target).replace(/^peer-/, ''), data})
        }),
        _msg: (data, from) => onMsg?.(data, {userId: from, peerId: peerId(from)}),
        _req: async m => {
          const value = await onReq?.(m.data, {userId: m.from, peerId: peerId(m.from)})
          if (window.__dropReplies > 0) { window.__dropReplies--; return } // simulate a lost reply
          post({type: 'res', name, rid: m.rid, to: m.from, value})
        },
      }
      actions[name] = act
      return act
    },
    getPeers: () => Object.fromEntries([...peers.keys()].map(id => [peerId(id), {userId: id}])),
    getSelf: () => new Promise(r => setTimeout(() => r({userId: self}), SELF_DELAY_MS)),
    onUserJoin: cb => joinCbs.push(cb),
    onUserLeave: cb => leaveCbs.push(cb),
    onError: () => {},
    leave: async () => { await post({type: 'leave'}); closed = true; clearInterval(beat); es.close() },
  }
}
