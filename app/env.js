// BioRhythm: what every part of the app needs. The demo and test switches, constants, storage,
// and the checks applied to anything another phone sends (text, colours, pictures).


// Monitoring (sentry.js): safe no-ops when it's off, blocked or not loaded. Never pass names or room codes.
export const obs = window.obs ?? {log() {}, error() {}, span: (_n, _a, fn) => fn()}

// Demo mode: ?demo (player view) or ?demo=table (table display). Loaded only when asked for,
// so normal games never touch it.
// The demo's simulated players live in the local demo server (scripts/demo-bots.mjs), so the demo
// only works from it: on this machine, or reached from a phone through another address that
// forwards to it (DEV_SERVER: its pages say so, see DEV_MARK in scripts/demo-server.mjs).
const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
const DEV_SERVER = !!document.querySelector('meta[name="biorhythm-dev-server"]')
const HERE = LOCAL || DEV_SERVER
export const DEMO = HERE ? new URLSearchParams(location.search).get('demo') : null
export const demo = DEMO === null ? null : await import('../demo.js')
// ?debug, here only: a readout of the page's size and the phone's safe areas (app/debug.js)
if (HERE && new URLSearchParams(location.search).has('debug')) import('./debug.js')
// Automated tests only (?testroom): test hooks in the server connection (app/serverroom.js) and
// faster timers. The tests run against the local demo server's copy of the sync server.
export const testroom = new URLSearchParams(location.search).has('testroom') ? {DEFAULT_SPEED: 10} : null
// Tests only: timers that just wait (grace periods, retries, Log grouping, animations) run SPEED
// times faster under ?testroom, so the suite takes seconds instead of a minute. Touch timings
// (hold for ±5) stay real. ?speed=1 runs a test page at real speed. Real games are never scaled.
export const SPEED = testroom ? Math.max(1, +(new URLSearchParams(location.search).get('speed') ?? testroom.DEFAULT_SPEED) || 1) : 1
export const ms = n => Math.round(n / SPEED)
export const APP_ID = 'biorhythm.wmak.io'
// The public half of the key the server signs pushes with (server/push.js; the private half is
// the Worker's secret VAPID_PRIVATE_KEY). Phones sign up for pushes with it (app/player.js).
export const VAPID_PUBLIC = 'BF7z03StKBqhgyT-FssGTGpDBFU-XTHaVA0JKYXkiZelW1Z44KRkrcb1VK2wI8qxjr_vzcHCahtFColQMfkmtY8'
// Game codes: 6 characters from 31, with look-alikes left out (no 0/O, 1/I/L). About 890 million
// codes; the server only lets a phone join a game someone created, and limits guessing.
export const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LEN = 6
// Shown in two halves, K7Q-M3X, and typed with or without the dash
// In the crowded header, only the first 3 letters (the connection page shows the whole code)
export const shortCode = code => (code ?? '').slice(0, 3)
export const showCode = code => code && code.length === CODE_LEN ? code.slice(0, 3) + '-' + code.slice(3) : code ?? ''
// The sync server (server/worker.js). A page served from this machine uses the local demo
// server's copy instead (scripts/demo-server.mjs), and only there can ?sync= point elsewhere:
// on the real site a link could otherwise send a game to anyone's server. The demo server reached
// from another address is the same server, through that address (wss when it's https), no ?sync=.
export const SYNC_URL = LOCAL
  ? new URLSearchParams(location.search).get('sync') || `ws://${location.host}`
  : DEV_SERVER ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`
  : 'wss://biorhythm-sync.dry-hall-a8a7.workers.dev'
// Pastels: soft on pure black, still distinct as thin outlines and names
export const COLORS = ['#f9e29c', '#f4a6a6', '#a8e6b0', '#a7c7f9', '#cdb4f6', '#f7b2d9', '#99e2d6', '#f6c89f']
// Phones that kept one of the old default colours move to the pastel in the same place
export const OLD_COLORS = ['#f5b942', '#ef5b5b', '#4ade80', '#60a5fa', '#c084fc', '#f472b6', '#2dd4bf', '#fb923c']
// 8 more to pick from, spread to fill the defaults' gaps in hue and lightness
export const MORE_COLORS = ['#ec8d7a', '#d2ea97', '#c4ecfe', '#8ca0ea', '#d98dc9', '#f6f3dc', '#72c298', '#a9aab4']
// Phones that picked one of the earlier 8 move to the new one in the same place
export const OLD_MORE_COLORS = ['#f9b4a0', '#d4ec9a', '#bfe6f5', '#b5bdf7', '#e3b3ef', '#e8d3b0', '#b7f0d8', '#d6d6e0']
export const HOLD_MS = 450
export const HOLD_REPEAT_MS = 350
export const HOLD_STEP = 5
export const CMD_LETHAL = 21
export const POISON_LETHAL = 10
export const ART_FULL_PX = 900 // kept on this phone for my own panel
export const ART_THUMB_PX = 220 // sent to other players
export const ART_THUMB_MAX_CHARS = 20000 // the small copy kept on this phone (other phones get the Scryfall address)

export const $ = id => document.getElementById(id)
// In the demo, ?ns=… gives each frame of the split view its own storage (same origin)
export const NS = demo ? new URLSearchParams(location.search).get('ns') : null
export const key = k => NS ? `ns-${NS}|${k}` : k
export const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(key(k))) ?? d } catch { return d } },
  // Never throws: a full storage must not stop the game (the value just isn't kept). Returns
  // whether it was saved.
  set: (k, v) => {
    try { localStorage.setItem(key(k), JSON.stringify(v)); return true }
    catch (err) { console.warn('storage full, not saved:', k, err); return false }
  },
  del: k => localStorage.removeItem(key(k))
}
// A demo starts clean each time: everything its frame kept for this demo game (its copy, changes
// on their way, rolls already shown…), since the demo server starts the game afresh when it restarts
if (demo) {
  const code = demo.demoCode()
  for (const k of Object.keys(localStorage)) {
    if (!(NS ? k.startsWith(`ns-${NS}|`) : !k.startsWith('ns-'))) continue
    if (k.endsWith(':' + code)) localStorage.removeItem(k)
  }
}

// Every game leaves a few things on the phone (its copy of the game, changes on their way, ...), all under keys
// ending in its code. A game not opened for ROOM_KEEP_MS is forgotten when the app starts, so old
// games don't fill the phone's storage. biorhythm:rooms remembers when each game was last used.
const ROOM_KEEP_MS = 7 * 24 * 60 * 60 * 1000
const ROOM_KEY = /^biorhythm:[A-Za-z]+:([A-Z0-9]{4,6})$/
export const roomsSeen = () => { const r = store.get('biorhythm:rooms', {}); return r && typeof r === 'object' && !Array.isArray(r) ? r : {} }
const touched = {code: null, at: 0}
// Called whenever a game is opened or saved (at most once a minute, unless it's another game than
// the last: the home page offers the newest)
export function touchRoom(code) {
  if (!code || demo || (touched.code === code && Date.now() - touched.at < 60000)) return
  Object.assign(touched, {code, at: Date.now()})
  store.set('biorhythm:rooms', {...roomsSeen(), [code]: Date.now()})
}
function forgetOldRooms() {
  if (demo) return
  // Never the game being opened, nor the one this phone is the table for
  const keep = new Set([location.hash.slice(1).toUpperCase(), store.get('biorhythm:tableRoom', null)])
  const rooms = roomsSeen(), now = Date.now(), codes = new Set()
  for (const k of Object.keys(localStorage)) { const m = k.match(ROOM_KEY); if (m) codes.add(m[1]) }
  for (const code of codes) {
    if (!Number.isFinite(rooms[code])) rooms[code] = now // saved before games were tracked: count from now
    if (keep.has(code) || now - rooms[code] < ROOM_KEEP_MS) continue
    for (const k of Object.keys(localStorage)) if (k.match(ROOM_KEY)?.[1] === code) localStorage.removeItem(k)
    delete rooms[code]
  }
  for (const code of Object.keys(rooms)) if (!codes.has(code)) delete rooms[code]
  store.set('biorhythm:rooms', rooms)
}
forgetOldRooms()

// Commander names: short form ("Thrasios, Triton Hero" -> "Thrasios"), shared in each player's
// record as cmdNames so others can label partners by name instead of A / B
// A commander's short name, for small labels: up to a comma or " // ", and a title after " the "
// when all before it is a name (Thrasios, Triton Hero → Thrasios; Tymna the Weaver → Tymna;
// Prince Imrahil the Fair → Prince Imrahil). " of " is kept: Agent of the Iron Throne stays whole.
export function shortCmd(n) {
  const s = (n || '').split(/,| \/\/ /)[0].trim()
  const m = s.match(/^(.+?) the /i)
  return m && m[1].split(' ').every(w => /^\p{Lu}/u.test(w)) ? m[1] : s
}
// Commander art behind a commander damage tile (unnamed / no art stays black)
// Art comes from other phones, so only image data (or, for the demo bots, Scryfall's image
// server) ever goes into a CSS url(): anything else could break out of it. Another phone's
// image must also be small: a tiny file can claim huge dimensions and stall decoding (L5).
export const ART_PEER_MAX_PX = 1024
export const artOk = new Map() // data URL -> whether its size is acceptable
export function imageSize(u) {
  const b = atob(u.slice(u.indexOf(',') + 1))
  const at = i => b.charCodeAt(i)
  if (b.startsWith('\x89PNG')) return [(at(16) << 24 | at(17) << 16 | at(18) << 8 | at(19)) >>> 0, (at(20) << 24 | at(21) << 16 | at(22) << 8 | at(23)) >>> 0]
  if (at(0) === 0xff && at(1) === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (at(i) !== 0xff) return null
      const m = at(i + 1)
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [at(i + 7) << 8 | at(i + 8), at(i + 5) << 8 | at(i + 6)]
      i += 2 + (at(i + 2) << 8 | at(i + 3))
    }
  }
  return null
}
export function safeArt(u, own = false) {
  if (typeof u !== 'string') return null
  if (/^https:\/\/cards\.scryfall\.io\/[\w\-./?=&]+$/.test(u)) return u
  if (!/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(u)) return null
  if (own) return u // made on this phone from a picture the user chose
  if (u.length > 60000) return null
  if (!artOk.has(u)) {
    let ok = false
    try { const wh = imageSize(u); ok = !!wh && wh[0] > 0 && wh[1] > 0 && wh[0] <= ART_PEER_MAX_PX && wh[1] <= ART_PEER_MAX_PX } catch {}
    if (artOk.size > 50) artOk.clear()
    artOk.set(u, ok)
  }
  return artOk.get(u) ? u : null
}
export function artBg(el, url, own = false) {
  url = safeArt(url, own)
  if (!url) return
  el.style.backgroundImage = `linear-gradient(rgba(0,0,0,.35), rgba(0,0,0,.35)), url(${url})`
  el.classList.add('has-art')
}
// Text from other phones (names, Log lines): no control, zero-width or direction-changing
// characters, and never longer than it needs to be
export const cleanText = (s, max = 40) => typeof s === 'string'
  ? s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim().slice(0, max) : ''
export const listOfIds = v => Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.length <= 64).slice(0, 16) : []
export const cleanColor = c => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#9a93ad'
// Lists other phones publish (their Log, the table's own seats): always a list of objects
export const listOf = v => Array.isArray(v) ? v.filter(e => e && typeof e === 'object' && !Array.isArray(e)) : []
// A phone's Log: only entries with a believable time, and only so many per phone, so one phone
// can't push everyone else's out of the Log (M2)
export const HIST_PEER_MAX = 90

export const DEFAULT_LIFE = 40 // Commander
