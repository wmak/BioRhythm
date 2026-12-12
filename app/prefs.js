// What this phone remembers between games: name, colour, commanders, art and new-game choices.
import {COLORS, DEFAULT_LIFE, MORE_COLORS, OLD_COLORS, OLD_MORE_COLORS, cleanText, store} from './env.js'

export let myName = cleanText(store.get('biorhythm:name', ''), 16)
export const setMyName = n => { myName = n }
export let myColor = store.get('biorhythm:color', COLORS[Math.floor(Math.random() * COLORS.length)])
if (OLD_COLORS.includes(myColor)) myColor = COLORS[OLD_COLORS.indexOf(myColor)]
if (OLD_MORE_COLORS.includes(myColor)) myColor = MORE_COLORS[OLD_MORE_COLORS.indexOf(myColor)]
store.set('biorhythm:color', myColor) // keep the first random pick, so a refresh doesn't change it
export let newGameLife = store.get('biorhythm:startLife', DEFAULT_LIFE)
export let myCommanders = store.get('biorhythm:commanders', 1) // 2 = partners
export let myArt = store.get('biorhythm:art', [null, null]) // [{full, thumb} | null, ...] per commander
export let newGameLedger = store.get('biorhythm:ledger', false) // the mode a new game starts in
export const setMyColor = c => { myColor = c }
export const setNewGameLife = n => { newGameLife = n }
export const setMyCommanders = n => { myCommanders = n }
export const setMyArt = a => { myArt = a }
export const setNewGameLedger = on => { newGameLedger = on }
