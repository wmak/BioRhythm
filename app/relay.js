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
  /^[\w.:\-?=&/, ]+$/.test(r.host)

// The relay details in use for a game: its link's, else this phone's own
export const relayFor = code => { const r = store.get(roomKey(code), null) ?? store.get(MINE, null); return ok(r) ? r : null }
export const myRelay = () => { const r = store.get(MINE, null); return ok(r) ? r : null }
// Typed on the invite screen (null removes them). They also apply to the game that is open.
export function setMyRelay(r, code) {
  if (ok(r)) store.set(MINE, {host: r.host.trim(), user: r.user, pass: r.pass}); else store.del(MINE)
  if (code) store.del(roomKey(code))
  return ok(r)
}

// What the browser needs: one entry per address. A plain server name gets the usual four
// addresses (ports 80 and 443, the last one encrypted: that one passes strict networks).
function expand(r) {
  const urls = r.host.split(/[\s,]+/).filter(Boolean).flatMap(h => /^turns?:/i.test(h) ? [h]
    : /^stuns?:/i.test(h) ? [] : [`turn:${h}:80`, `turn:${h}:80?transport=tcp`, `turn:${h}:443`, `turns:${h}:443?transport=tcp`])
  return urls.slice(0, 8).map(u => ({urls: u, username: r.user, credential: r.pass}))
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
