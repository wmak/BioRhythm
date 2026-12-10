// Relay servers (TURN) for phones that can't reach each other directly, e.g. on mobile data or
// office Wi-Fi. The details come from three places, all optional:
//   1. turn.js: built into the site for everyone (empty unless filled in);
//   2. typed into the invite screen on this phone (kept on this phone);
//   3. an invite link or QR code from someone who typed them in (kept for that game only).
// Typed details travel to the other players inside the link, after the room code, so they never
// need to be published with the site. Anyone given the link can read them.
import {TURN_SERVERS} from '../turn.js'
import {store} from './env.js'

const MINE = 'biorhythm:relay' // {host, user, pass} typed on this phone
const roomKey = code => `biorhythm:relay:${code}` // the same, received in a link for one game
const ok = r => !!r && [r.host, r.user, r.pass].every(v => typeof v === 'string' && v.length > 0 && v.length <= 300) &&
  /^[\w.:\-?=&/, ]+$/.test(r.host) && hostsIn(r.host).length > 0

// The relay details in use for a game: its link's, else this phone's own
export const relayFor = code => { const r = store.get(roomKey(code), null) ?? store.get(MINE, null); return ok(r) ? r : null }
export const myRelay = () => { const r = store.get(MINE, null); return ok(r) ? r : null }
// Typed on the invite screen (null removes them). They also apply to the game that is open.
export function setMyRelay(r, code) {
  if (ok(r)) store.set(MINE, {host: r.host.trim(), user: r.user, pass: r.pass}); else store.del(MINE)
  if (code) store.del(roomKey(code))
  return ok(r)
}

// What the browser needs: one entry per address. Whatever was typed or pasted (a plain name, a
// name with a port, a turn: address, or a provider's whole list), only the server names matter:
// each gets the usual four addresses (ports 80 and 443, the last one encrypted: that one passes
// strict networks). A stun. name is not a relay, so it is left out.
const hostsIn = text => [...new Set((text.toLowerCase().match(/[a-z0-9-]+(\.[a-z0-9-]+)+/g) ?? []).filter(h => !/^stun\./.test(h)))].slice(0, 2)
function expand(r) {
  return hostsIn(r.host).flatMap(h => [`turn:${h}:80`, `turn:${h}:80?transport=tcp`, `turn:${h}:443`, `turns:${h}:443?transport=tcp`])
    .map(u => ({urls: u, username: r.user, credential: r.pass}))
}
export function relayServers(code) {
  const built = TURN_SERVERS.filter(s => s && /^turns?:/i.test([].concat(s.urls)[0] ?? ''))
  const r = relayFor(code)
  return [...built, ...(r ? expand(r) : [])]
}

// In a link: #CODE~<details>. Text-safe base64 of [host, user, pass].
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))
export const relayInLink = code => { const r = relayFor(code); return r ? '~' + b64(JSON.stringify([r.host, r.user, r.pass])) : '' }
// Reads the details from a link's ending and keeps them for that game. Returns true if they are
// new for this phone (so an open game should reconnect to use them).
export function takeRelayFromLink(code, part) {
  if (!code || !part || part.length > 2000) return false
  let r
  try { const [host, user, pass] = JSON.parse(unb64(part)); r = {host, user, pass} } catch { return false }
  if (!ok(r)) return false
  const before = JSON.stringify(relayFor(code))
  store.set(roomKey(code), r)
  return JSON.stringify(relayFor(code)) !== before
}

// Relay details passed on by another player already in the game (see shareRelay in sync.js).
// Taken only by a phone that has none for this game. Returns true if it took them, so the
// caller reconnects to use them.
export function takeRelayFromPeer(code, r) {
  if (!code || relayFor(code) || !ok(r)) return false
  store.set(roomKey(code), {host: r.host, user: r.user, pass: r.pass})
  return true
}

// Asks the relay for an address, which proves the server name, username and password all work
// from this network. Resolves to 'ok', 'refused' (wrong username or password), 'unreachable'
// (wrong server name, or this network blocks it) or 'none' (no relay set up).
export function testRelay(code, timeoutMs = 8000) {
  const servers = relayServers(code)
  if (!servers.length || !window.RTCPeerConnection) return Promise.resolve('none')
  return new Promise(resolve => {
    let pc, refused = false, done = false
    const finish = result => { if (done) return; done = true; clearTimeout(timer); try { pc?.close() } catch {} ; resolve(result) }
    const timer = setTimeout(() => finish(refused ? 'refused' : 'unreachable'), timeoutMs)
    try {
      pc = new RTCPeerConnection({iceServers: servers, iceTransportPolicy: 'relay'})
      pc.createDataChannel('check')
      pc.onicecandidate = e => { if (e.candidate?.candidate.includes(' typ relay')) finish('ok') }
      // The server answered but wouldn't give an address: browsers report 400 to 403 or an "allocate" error
      pc.onicecandidateerror = e => { if ((e.errorCode >= 400 && e.errorCode <= 403) || /allocate|unauthor|credential|forbidden/i.test(e.errorText ?? '')) refused = true }
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') finish(refused ? 'refused' : 'unreachable') }
      pc.createOffer().then(o => pc.setLocalDescription(o)).catch(() => finish('unreachable'))
    } catch { finish('unreachable') }
  })
}
