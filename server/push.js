// Web Push with no text, as the Worker sends one when a phone on a break is called back (see
// Game.call). The phone's browser push service (Google's for Chrome, Mozilla's for Firefox…)
// wakes the phone, and its service worker (sw.js) shows the notification. With no text there's
// nothing to encrypt: the request only has to prove it comes from this app (VAPID: a short token
// signed with the app's private key, whose public half the phone signed up with, app/env.js).
//
// privateJwk: the private key as a JSON Web Key (the Worker's secret VAPID_PRIVATE_KEY).
// subject: how a push service can reach whoever runs the app (an https: address).
// Returns the push service's HTTP status (201 sent; 404 or 410: that phone's address is gone).
const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const b64urlBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const text = s => new TextEncoder().encode(s)

let keyFor = null // {jwk, key, pub}: the imported key, kept for the next push
async function signingKey(privateJwk) {
  if (keyFor?.jwk === privateJwk) return keyFor
  const jwk = typeof privateJwk === 'string' ? JSON.parse(privateJwk) : privateJwk
  const key = await crypto.subtle.importKey('jwk', {kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d}, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['sign'])
  // The public key as the phone knows it: 0x04, then x and y
  const pub = b64url(new Uint8Array([4, ...b64urlBytes(jwk.x), ...b64urlBytes(jwk.y)]))
  keyFor = {jwk: privateJwk, key, pub}
  return keyFor
}

export async function vapidPush(endpoint, {privateJwk, subject, fetch: send = fetch, now = Date.now()}) {
  const {key, pub} = await signingKey(privateJwk)
  const head = b64url(text(JSON.stringify({typ: 'JWT', alg: 'ES256'})))
  const body = b64url(text(JSON.stringify({aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject})))
  const sig = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, key, text(`${head}.${body}`))
  const res = await send(endpoint, {method: 'POST', headers: {
    Authorization: `vapid t=${head}.${body}.${b64url(sig)}, k=${pub}`,
    TTL: '600', // a call-back older than 10 minutes isn't worth waking a phone for
    Urgency: 'high',
  }})
  return res.status
}
