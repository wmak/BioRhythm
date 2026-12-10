// Demo mode, on this machine only (the game runs in the local demo server: npm run demo).
// ?demo is a player window (?seat=1 or 2), ?demo=table the table display. They all join one game,
// with simulated players (scripts/demo-bots.mjs) acting like phones whose windows aren't open.
// ?humans=1 on every window: one person ("You") and three simulated players.
// ?room=DMTxxx: a separate demo game whose simulated players sit still (for tests).
// Normal games never load any of this.
import {humansFor} from './scripts/demo-seats.mjs'

export const DEMO_CODE = 'DEMDEM'
const params = () => new URLSearchParams(location.search)
// This player window's seat (?seat=1 or 2)
export function demoSeat() {
  const hs = humansFor(params().get('humans'))
  return hs[Math.max(1, Math.min(hs.length, parseInt(params().get('seat')) || 1)) - 1]
}
export const demoCode = () => { const r = params().get('room'); return r && /^DMT[A-Z0-9]{3}$/.test(r) ? r : DEMO_CODE }
// Each window plays its own seat (the local server accepts the id), the table its own
export const demoUid = asTable => asTable ? 'demo-table' : demoSeat().id
// What the server sets the demo game up with, when the first window opens it
export const demoSetup = () => ({humans: parseInt(params().get('humans')) || 2})
