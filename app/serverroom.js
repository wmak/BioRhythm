// The connection to the sync server (server/room-core.js): one WebSocket per phone, to the
// Cloudflare Worker in real games and to the local demo server in tests and local runs. The
// server keeps the game; this only carries messages both ways, keeps the connection alive, and
// knows which other phones are connected right now (presence). See app/store.js for the game.
//
// Tests (?testroom): ?uid= picks this phone's id, ?lat=N delays everything it sends by N–2N ms
// (in order per kind), ?pv= plays an older phone, window.__offline = true makes it act like a
// sleeping phone (it drops its connection and hears nothing), and window.__dropReplies = n
// ignores the server's answers to its next n messages of changes (as if they were lost).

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

// The message format this code speaks (see MIN_PV and PROTOCOL in server/room-core.js)
export const PROTOCOL_VERSION = 3

// url: the server's address (ws://… or wss://…), without the room. code: the game code.
// create: this phone is starting the game (only creating makes a room).
// resume: this phone has this game saved: if the server has deleted it (a day after its last
// use), it comes back from this phone's copy rather than being refused.
// hello(): what goes in every hello: {as: 'phone'|'table', profile, start?, ledger?, seed?}
// onMessage(m): everything the room sends about the game (welcome, reload, upd, saved)
// onDown(): the connection dropped (nothing more goes until the next one's welcome)
// rejoin: a player who was removed chose to come back (the Join button, or yes when asked).
// onRoomError(kind, info): 'nogame', 'taken', 'outdated', 'kicked' ({away}: removed while this
// phone was away, refused as it reconnected), 'full', 'serverold', 'left' (the player left the
// game in another tab of this browser: the server's youleft) or
//   'limited' (info {retryMs, why: 'guesses' | 'creates'})
// speed: tests run timers this many times faster. test: the test hooks above.
// uid: the local demo's windows each play a fixed seat (the local server accepts it)
// The id a test page (or a demo window, uid) plays instead of the one from its secret
function testIdOf(test, uid) {
  if (uid || !test) return uid
  const q = new URLSearchParams(location.search)
  const id = q.get('uid') || localStorage.getItem('testroom:uid') || Math.random().toString(36).slice(2, 10)
  localStorage.setItem('testroom:uid', id)
  return id
}
export function joinServerRoom({url, code, create = false, resume = false, rejoin = false, hello = () => ({}), onMessage, onRoomError, onDown, speed = 1, test = false, uid = null}) {
  const q = new URLSearchParams(location.search)
  const secret = mySecret()
  const testUid = testIdOf(test, uid)
  const selfP = testUid ? Promise.resolve(testUid) : uidOf(secret)
  let self = testUid
  selfP.then(id => { self = id })

  const PING_MS = 20000 / speed, DEAD_MS = PING_MS * 2.5
  const BACKOFF = [1000, 2000, 5000, 10000].map(n => n / speed)
  const peers = new Set()
  const joinCbs = [], leaveCbs = []
  let ws = null, open = false, closed = false, creating = create, resuming = resume && !create
  let welcomed = false // the server has said the game exists (at least once)
  // This connection has had its welcome: only then does anything of the game go on it (sent
  // before, a change made after a reset of mine the server hasn't had yet would be refused)
  let live = false
  let leaving = null // {id, done}: my leave, until the server answers it
  let tries = 0, retryTimer = null, lastHeard = 0, offline = false, lostTimer = null
  const LOST_MS = 2000 / speed, WAKE_MS = 4000 / speed
  // How long an attempt may take to connect. A network that takes it and never answers (a captive
  // portal, a router with no way out) would otherwise hold it for minutes, long after the network is
  // fine again. Longer each time nothing answers, so a very slow network still gets through.
  const CONNECT_MS = [8000, 12000, 20000, 30000].map(n => n / speed)
  let connectTimer = null, connectAt = 0, unanswered = 0 // (given up on since the last connection)
  let wakeTimer = null
  let replaced = false // the last connection was taken over by another tab (4000): wait to be looked at
  let up = false, downAt = Date.now() // in the game now, or since when not (for "No connection")

  // ?lat=N: each message goes out N–2N ms later, in order per kind (like the real network,
  // where different kinds can overtake each other)
  const lat = test ? (+q.get('lat') || 0) / speed : 0
  const lanes = {}
  const rawSend = m => { if (open && live && !offline) { ws.send(JSON.stringify(m)); return true } return false }
  const post = m => {
    if (closed || offline || !open || !live) return false
    if (!lat) return rawSend(m)
    lanes[m.type] = (lanes[m.type] ?? Promise.resolve()).then(() => new Promise(r => setTimeout(r, lat + Math.random() * lat))).then(() => rawSend(m))
    return true
  }

  function connect() {
    if (closed || offline || ws) return
    clearTimeout(retryTimer)
    let sock
    try { sock = new WebSocket(`${url}/room/${code}`) } catch { retry(); return }
    ws = sock
    connectAt = Date.now()
    clearTimeout(connectTimer)
    connectTimer = setTimeout(() => {
      if (ws !== sock || open) return
      unanswered++
      drop(); retry()
    }, CONNECT_MS[Math.min(unanswered, CONNECT_MS.length - 1)])
    sock.onopen = async () => {
      if (ws !== sock) return
      clearTimeout(connectTimer)
      open = true; unanswered = 0
      lastHeard = Date.now()
      const pv = test && q.get('pv') !== null ? +q.get('pv') : PROTOCOL_VERSION // tests: ?pv= plays an older phone
      const extra = hello() ?? {}
      if (!resuming) delete extra.seed
      sock.send(JSON.stringify({type: 'hello', pv, secret, ...extra, ...(creating ? {create: true} : {}), ...(resuming ? {resume: true} : {}), ...(rejoin ? {rejoin: true} : {}), ...(testUid ? {uid: testUid} : {})}))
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
      if (leaving) { leaving.done(false); return }
      // Refused before getting in, without saying why (a server older than the 'limited'
      // message): retrying every few seconds would only be refused again, so stop and say so
      if (e?.code === 4429 && !welcomed && !closed) return refuse('limited', {retryMs: 60000, why: creating || resuming ? 'creates' : 'guesses'})
      // 4000: this browser joined the same game again (another tab, or the installed app). That
      // one has the connection now. Taking it back would cut that one off, and the two would
      // swap for ever, so this one waits until it's the one being looked at (see wake).
      replaced = e?.code === 4000
      if (!closed && !offline && !replaced) retry()
    }
    sock.onerror = () => {}
  }
  function retry() {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(connect, BACKOFF[Math.min(tries++, BACKOFF.length - 1)])
  }
  function drop() { const s = ws; ws = null; open = false; clearTimeout(connectTimer); try { s?.close() } catch {} lost() }
  // Cut off for more than a moment: as far as this phone knows, the others' phones have gone
  // (they're back in the snapshot when it reconnects). A short blip changes nothing.
  function lost() {
    if (live) { live = false; onDown?.() }
    if (up) { up = false; downAt = Date.now() }
    if (lostTimer || closed) return
    lostTimer = setTimeout(() => { lostTimer = null; if (!open) for (const id of [...peers]) removePeer(id) }, LOST_MS)
  }
  // Come back at once when the network or the screen does
  const wake = () => {
    if (closed || offline) return
    // Replaced by another tab: only being looked at takes the game back, not the network
    // returning ('online' fires in every tab, and this one connecting would cut off the one in use)
    if (!ws && replaced && document.visibilityState !== 'visible') return
    // Still connecting, and not just begun: from before the phone slept, or on a network that has
    // gone since. Start again rather than wait for it.
    if (ws && !open && Date.now() - connectAt >= WAKE_MS) drop()
    if (!ws) { tries = 0; connect(); return }
    // A phone back from sleep can hold a connection that died without a word: ask, and if no
    // answer comes soon, start a new one instead of waiting for the next heartbeat to notice (one
    // that has just begun connecting gets the same time)
    const sock = ws, asked = Date.now()
    if (open) try { sock.send('ping') } catch {}
    clearTimeout(wakeTimer)
    wakeTimer = setTimeout(() => {
      if (ws !== sock || closed || offline || lastHeard >= asked) return
      drop(); tries = 0; connect()
    }, WAKE_MS)
  }
  const onVisible = () => { if (document.visibilityState === 'visible') wake() }
  // Replaced, in a window that stayed on screen (two side by side, the other since closed): being
  // used again (focused, or tapped) is being looked at, so it takes the game back then
  const onUsed = () => { if (replaced && !ws) wake() }
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('focus', onUsed)
  window.addEventListener('pointerdown', onUsed, true)
  // Keep the connection alive through phone networks, and notice when it has silently died.
  // A beat that comes late (a hidden tab's timers run once a minute at most) hasn't been pinging:
  // silence then only means no pings, so ask first (as on waking) instead of dropping at once.
  const BEAT_MS = test ? Math.min(PING_MS, 100) : PING_MS
  let lastBeat = Date.now()
  const beat = setInterval(() => {
    const late = Date.now() - lastBeat > BEAT_MS * 1.5
    lastBeat = Date.now()
    if (test && !!window.__offline !== offline) {
      offline = !!window.__offline
      if (offline) drop(); else { tries = 0; connect() }
    }
    if (!open || offline) return
    if (Date.now() - lastHeard > DEAD_MS) { if (late) wake(); else { drop(); retry() } return }
    try { ws.send('ping') } catch {}
  }, BEAT_MS)

  function receive(m) {
    // Leaving: only the answer to my leave matters now (the game on this phone is closed)
    if (leaving) { if (m.ack?.some?.(a => a?.id === leaving.id && a.ok)) leaving.done(true); return }
    if (m.type === 'welcome') {
      // A server from before the game server (its deploy was skipped): nothing here would work.
      // A newer one that still welcomes this phone speaks its format too (it's deployed first)
      if (!(m.v >= PROTOCOL_VERSION)) return refuse('serverold')
      tries = 0
      clearTimeout(lostTimer); lostTimer = null
      creating = false // the room exists now; a reconnect joins it,
      rejoin = false // (back in: a reconnect needn't say so again)
      resuming = true // or brings it back if the server deleted it while this phone was away
      welcomed = true
      live = true
      up = true
      self = m.self
      const online = new Set(m.online)
      for (const id of [...peers]) if (!online.has(id)) removePeer(id)
      onMessage?.(m)
      for (const id of online) addPeer(id)
      return
    }
    if (m.type === 'kicked') return refuse('kicked', {away: !!m.away})
    // The player left the game from another tab (its goodbye): this one is out too
    if (m.type === 'youleft') return refuse('left')
    if (m.type === 'nogame' || m.type === 'taken' || m.type === 'outdated' || m.type === 'full') return refuse(m.type)
    if (m.type === 'limited') return refuse('limited', {retryMs: Number(m.retryMs) || 60000, why: m.why === 'creates' ? 'creates' : 'guesses'})
    if (m.type === 'join') return addPeer(m.userId)
    if (m.type === 'left') return removePeer(m.userId)
    if (m.ack && test && window.__dropReplies > 0) { window.__dropReplies--; const {ack, ...rest} = m; m = rest } // a lost answer
    onMessage?.(m)
  }
  // The server won't have this phone in the game: stop for good (no retries) and say why
  function refuse(kind, info) {
    closed = true; drop()
    onRoomError?.(kind, info)
  }
  function addPeer(id) {
    if (peers.has(id) || id === self) return
    peers.add(id)
    joinCbs.forEach(cb => cb(id))
  }
  function removePeer(id) {
    if (!peers.has(id)) return
    peers.delete(id)
    leaveCbs.forEach(cb => cb(id))
  }

  function close() {
    closed = true
    clearInterval(beat); clearTimeout(retryTimer); clearTimeout(wakeTimer)
    window.removeEventListener('online', wake)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('focus', onUsed)
    window.removeEventListener('pointerdown', onUsed, true)
    drop()
  }

  connect()
  return {
    // Send a message about the game. False if it couldn't go now (not connected).
    send: m => post(m),
    getPeers: () => Object.fromEntries([...peers].map(id => [id, {userId: id}])),
    isOnline: id => peers.has(id),
    getSelf: () => selfP.then(id => ({userId: id})),
    selfId: () => self,
    // The id a test page or demo window plays (null on a real phone: its id comes from its secret)
    testId: () => testUid,
    onUserJoin: cb => joinCbs.push(cb),
    onUserLeave: cb => leaveCbs.push(cb),
    // An open connection to the server (for "No connection")
    isConnected: () => open && !offline && welcomed,
    // How long it has been without a connection (0 while connected)
    downFor: () => open && !offline && up ? 0 : Date.now() - downAt,
    // The server has said the game exists, so its code can be shared (a new game isn't made
    // until the server has agreed to it)
    isReady: () => welcomed,
    // Leave the game on purpose: the server takes this phone out of it (a table, its seats too).
    // Resolves true once the server has answered, false if it couldn't be sent or no answer came
    // in time (then the caller says goodbye later, see goodbye below). Nothing else is heard or
    // sent meanwhile, and the connection never comes back.
    // ops: my changes the server may not have yet, carried out just before I leave
    leave: (ops = []) => new Promise(resolve => {
      clearInterval(beat); clearTimeout(retryTimer); clearTimeout(wakeTimer)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onUsed)
      window.removeEventListener('pointerdown', onUsed, true)
      if (!open || !live || offline || closed) { close(); resolve(false); return }
      closed = true
      const id = 'leave-' + Date.now().toString(36)
      const timer = setTimeout(() => leaving?.done(false), 3000 / speed)
      leaving = {id, done: ok => { clearTimeout(timer); leaving = null; close(); resolve(ok) }}
      try { ws.send(JSON.stringify({type: 'leave', id, ...(ops.length ? {ops} : {})})) } catch { leaving.done(false) }
    }),
    // Stop connecting, and stay in the game (another game was opened, or this one refused us)
    close: () => close(),
  }
}

// A goodbye: this phone left a game while it couldn't tell the server (no connection, or no
// answer in time). A connection just to say so: the server takes this player out of the game if
// it's still in it (a table, its seats too) and answers 'bye', game or no game; it never lets
// this connection into the game. Resolves 'bye', 'limited' (try later) or null (no answer).
// close() stops it (the game was opened again: it mustn't take this phone out now).
// as: what this phone was in the game as it left ('phone' or 'table'; older entries don't say).
export function goodbye({url, code, test = false, uid = null, ops = [], as, timeoutMs = 10000}) {
  const testUid = testIdOf(test, uid)
  let sock = null, done
  const result = new Promise(r => { done = r })
  const finish = v => { if (!done) return; const d = done; done = null; clearTimeout(timer); try { sock?.close() } catch {} d(v) }
  const timer = setTimeout(() => finish(null), timeoutMs)
  try { sock = new WebSocket(`${url}/room/${code}`) } catch { finish(null) }
  if (sock) {
    sock.onopen = () => { if (done) sock.send(JSON.stringify({type: 'hello', pv: PROTOCOL_VERSION, secret: mySecret(), bye: true, as, ...(ops.length ? {ops} : {}), ...(testUid ? {uid: testUid} : {})})) }
    sock.onmessage = e => {
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (m?.type === 'bye') finish('bye')
      else if (m?.type === 'limited') finish('limited')
    }
    sock.onclose = () => finish(null)
    sock.onerror = () => {}
  }
  return {result, close: () => finish(null)}
}
