// The local demo's seats (see demo.js and scripts/demo-bots.mjs): two people with a player window
// each, and simulated players. Their commander art is hard-coded (looked up once on Scryfall), so
// the demo never calls Scryfall's API: these are image files on cards.scryfall.io.
export const ART = {
  muldrotha: {name: 'Muldrotha, the Gravetide', artist: 'Jason Rainville', url: 'https://cards.scryfall.io/art_crop/front/7/0/705b4d97-2f50-47f7-9053-d748f4337553.jpg?1783904538'},
  thrasios: {name: 'Thrasios, Triton Hero', artist: 'Josu Hernaiz', url: 'https://cards.scryfall.io/art_crop/front/2/1/21e27b91-c7f1-4709-aa0d-8b5d81b22a0a.jpg?1783937081'},
  tymna: {name: 'Tymna the Weaver', artist: 'Winona Nelson', url: 'https://cards.scryfall.io/art_crop/front/b/c/bc7cbe9b-324e-42b8-94e2-36e91cb32163.jpg?1783937081'},
  edgar: {name: 'Edgar Markov', artist: 'Volkan Baǵa', url: 'https://cards.scryfall.io/art_crop/front/a/5/a577ba08-0aa8-45be-aa83-d5078770127c.jpg?1783908078'},
}
export const BOTS = [
  {id: 'demo-mira', name: 'Mira', color: '#a7c7f9', commanders: 1, art: [ART.muldrotha]},
  {id: 'demo-tobias', name: 'Tobias', color: '#a8e6b0', commanders: 2, art: [ART.thrasios, ART.tymna]},
  {id: 'demo-quinn', name: 'Quinn', color: '#cdb4f6', commanders: 2}, // partners, none picked: shows the A / B fallback
]
// The human seats: each is a player window's own phone, or a simulated seat where that window isn't open
export const HUMANS = [
  {id: 'demo-you', name: 'You', color: '#f9e29c', commanders: 1},
  {id: 'demo-you2', name: 'Sam', color: '#f4a6a6', commanders: 1},
]
// The people at the demo table (every window must use the same ?humans=): two by default
// (Ash and Sam), or one ("You") with three simulated players
export function humansFor(count) {
  const hs = HUMANS.slice(0, Math.max(1, Math.min(HUMANS.length, parseInt(count) || 2)))
  return hs.length > 1 ? hs.map((h, k) => k ? h : {...h, name: 'Ash'}) : hs
}
