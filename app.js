// BioRhythm. This file starts the app: it loads each part (app/*.js) and opens the game named
// in the address, if any. Start reading at app/sync.js for how a game works.
import {$, DEMO, demo, store} from './app/env.js'
import {cleanCode, lobbyByLink, useSeat} from './app/lobby.js'
import {myName} from './app/prefs.js'
import {game, room, roomCode, startGame, switchGame, rejoin} from './app/sync.js'
import {takeRelayFromLink} from './app/relay.js'
import {leaveTable, startTable, tableMode} from './app/table.js'
import './app/input.js'
import './app/peers.js'
import './app/queues.js'
import './app/art.js'
import './app/player.js'
import './app/dice.js'
import './app/log.js'
import './app/menu.js'

// ---------- Deep link: #CODE joins directly ----------
export function openFromHash() {
  // An invite link is #CODE, optionally followed by ~ and relay details (see app/relay.js)
  const [codePart, relayPart] = location.hash.slice(1).split('~')
  const hashCode = cleanCode(codePart)
  if (hashCode.length !== 4) return
  const newRelay = takeRelayFromLink(hashCode, relayPart)
  if (relayPart) history.replaceState(null, '', '#' + hashCode) // keep the details out of the address bar and history
  if (hashCode === roomCode) { if (newRelay) rejoin(); return } // same game: just reconnect through the relay
  if (store.get('biorhythm:tableRoom', null) === hashCode && !room) return startTable(hashCode, null)
  // A refresh mid-game goes straight back in, even if no name was typed
  if (!myName && !store.get(`biorhythm:room:${hashCode}`, null)) { lobbyByLink(hashCode); $('name').focus(); return }
  // L6: a link to another game, opened mid-game, asks first, and keeps this game on the phone
  // (going back to its link picks up where it was)
  if (room && !confirm(`Leave game ${roomCode} and join ${hashCode}?`)) { history.replaceState(null, '', '#' + roomCode); return }
  if (tableMode) { leaveTable().then(() => startTable(hashCode, null)); return }
  const go = () => startGame(hashCode, null)
  room ? switchGame().then(go) : go()
}
if (demo && DEMO !== 'table') document.body.classList.add('demo-phone') // phone width even in a wide window
if (demo) {
  // Straight into the demo game: the table display, or a player seat
  if (DEMO === 'table') startTable('DEMO', null)
  else { useSeat(demo.demoSeat()); startGame('DEMO', null) } // ?seat=1 or 2, as the other windows show it
} else openFromHash()
// Pasting a different #CODE into an open page switches games
window.addEventListener('hashchange', openFromHash)
