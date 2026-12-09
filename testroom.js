// Test-only stand-in for Trystero's room, used by the automated tests (?testroom). It speaks
// over the demo server's local message bus instead of public relays, so several browser pages
// on one machine can play a real game together. Normal games never load this file.
//
// Test hooks on window: __offline = true makes this page act like a sleeping phone (it stops
// sending and hearing anything); __dropReplies = n silently drops the next n replies it owes.

const POLL_MS = 500
const GONE_MS = 2000

export function testJoinRoom(_config, roomName) {
  // Like Trystero, keep the same id across reloads on this browser
  const self = new URLSearchParams(location.search).get('uid') || localStorage.getItem('testroom:uid') || Math.random().toString(36).slice(2, 10)
  localStorage.setItem('testroom:uid', self)
  const peers = new Map() // userId -> last heard
  const joinCbs = [], leaveCbs = []
  const states = {}, userStates = {}, actions = {}
  const waiting = new Map() // request id -> resolve
  let closed = false

  const post = m => {
    if (closed || window.__offline) return Promise.resolve()
    return fetch('/__demo/msg', {method: 'POST', body: JSON.stringify({...m, room: roomName, from: self})}).catch(() => {})
  }

  const es = new EventSource('/__demo/bus')
  es.onmessage = e => {
    let m
    try { m = JSON.parse(e.data) } catch { return }
    if (closed || window.__offline || m.room !== roomName || m.from === self) return
    const known = peers.has(m.from)
    peers.set(m.from, Date.now())
    if (!known && m.type !== 'leave') { joinCbs.forEach(cb => cb({userId: m.from, peerId: m.from})); resendAll() }
    if (m.type === 'hello') resendAll()
    if (m.type === 'leave') { peers.delete(m.from); leaveCbs.forEach(cb => cb({userId: m.from, peerId: m.from})) }
    if (m.type === 'state') states[m.name]?._recv(m.v, m.at)
    if (m.type === 'ustate') userStates[m.name]?._recv(m.from, m.v)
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
    for (const [id, at] of peers) if (Date.now() - at > GONE_MS) { peers.delete(id); leaveCbs.forEach(cb => cb({userId: id, peerId: id})) }
  }, POLL_MS)

  // A newcomer (or someone waking up) gets everyone's current values
  function resendAll() {
    for (const [name, st] of Object.entries(states)) if (st._at) post({type: 'state', name, v: st._v, at: st._at})
    for (const [name, us] of Object.entries(userStates)) if (us._hasOwn) post({type: 'ustate', name, v: us._own})
  }

  return {
    makeState(name, init) {
      const cbs = []
      const st = {
        _v: init, _at: 0,
        get: () => st._v,
        set: v => { st._v = v; st._at = Date.now(); post({type: 'state', name, v, at: st._at}) },
        onChange: cb => cbs.push(cb),
        _recv: (v, at) => { if (at >= st._at) { st._v = v; st._at = at; cbs.forEach(cb => cb(v)) } },
      }
      states[name] = st
      return st
    },
    makeUserState(name, init) {
      const vals = {}, cbs = []
      const us = {
        _own: init, _hasOwn: false,
        get: id => vals[id],
        getAll: () => ({...vals}),
        set: v => {
          const prev = vals[self]
          vals[self] = v; us._own = v; us._hasOwn = true
          cbs.forEach(cb => cb(v, {self: true, userId: self, prev}))
          post({type: 'ustate', name, v})
        },
        onChange: cb => cbs.push(cb),
        _recv: (id, v) => {
          const prev = vals[id]
          if (JSON.stringify(prev) === JSON.stringify(v)) return
          vals[id] = v
          cbs.forEach(cb => cb(v, {self: false, userId: id, prev}))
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
          post({type: 'req', name, rid, to: target, data})
        }),
        _msg: (data, from) => onMsg?.(data, {userId: from, peerId: from}),
        _req: async m => {
          const value = await onReq?.(m.data, {userId: m.from, peerId: m.from})
          if (window.__dropReplies > 0) { window.__dropReplies--; return } // simulate a lost reply
          post({type: 'res', name, rid: m.rid, to: m.from, value})
        },
      }
      actions[name] = act
      return act
    },
    getPeers: () => Object.fromEntries([...peers.keys()].map(id => [id, {userId: id}])),
    getSelf: async () => ({userId: self}),
    onUserJoin: cb => joinCbs.push(cb),
    onUserLeave: cb => leaveCbs.push(cb),
    onError: () => {},
    leave: async () => { await post({type: 'leave'}); closed = true; clearInterval(beat); es.close() },
  }
}
