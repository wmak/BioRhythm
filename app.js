// BioRhythm. This file starts the app: it loads each part (app/*.js) and opens the game named
// in the address, if any. Start reading at app/sync.js for how a game works.
import {$, DEMO, demo, store} from './app/env.js'
import {ask} from './app/ask.js'
import './app/insets.js'
import {cleanCode, lobbyByLink, paintBack, useSeat} from './app/lobby.js'
import {myName} from './app/prefs.js'
import {room, roomCode, startGame, switchGame} from './app/sync.js'
import {hasCopy} from './app/store.js'
import {leaveTable, startTable, tableMode} from './app/table.js'
import './app/input.js'
import './app/peers.js'
import './app/art.js'
import './app/player.js'
import './app/dice.js'
import './app/log.js'
import './app/menu.js'
import './app/mana.js'
import {sendGoodbyes} from './app/goodbyes.js'

// ---------- Deep link: #CODE joins directly ----------
export async function openFromHash() {
  // An invite link is #CODE. (Old links may carry ~ and relay details after it: ignored. An old
  // 4-letter code still gets as far as the server, which says there's no such game.)
  const hashCode = cleanCode(location.hash.slice(1).split('~')[0])
  if (hashCode.length < 4) return
  if (hashCode === roomCode) return
  if (store.get('biorhythm:tableRoom', null) === hashCode && !room) return startTable(hashCode, null)
  // A refresh mid-game goes straight back in, even if no name was typed
  if (!myName && !hasCopy(hashCode)) { lobbyByLink(hashCode); $('name').focus(); return }
  // L6: a link to another game, opened mid-game, asks first, and keeps this game on the phone
  // (going back to its link picks up where it was)
  if (room) {
    const here = roomCode
    const yes = await ask({title: `Join game ${hashCode}?`, text: `You'll leave game ${here}. It stays on this phone: open its link again to pick up where it was.`, ok: 'Join'})
    if (roomCode !== here) return // the game changed while the question was open
    if (!yes) { history.replaceState(null, '', '#' + roomCode); return }
  }
  // (a table too: it stops without leaving, so its seats and layout stay in that game)
  if (tableMode) { leaveTable({leave: false, forget: false}).then(() => startTable(hashCode, null)); return }
  const go = () => startGame(hashCode, null)
  room ? switchGame().then(go) : go()
}
if (demo && DEMO !== 'table') document.body.classList.add('demo-phone') // phone width even in a wide window
if (demo) {
  // Straight into the demo game: the table display, or a player seat
  if (DEMO === 'table') startTable(demo.demoCode(), null)
  else { useSeat(demo.demoSeat()); startGame(demo.demoCode(), null) } // ?seat=1 or 2, as the other windows show it
} else openFromHash()
paintBack() // the home page's Back to game button, if no game was opened
// Goodbyes to games left while the server couldn't be told (after the game in the address is
// opened: one for that game has just been dropped)
sendGoodbyes()
// Pasting a different #CODE into an open page switches games
window.addEventListener('hashchange', openFromHash)
