// The local demo's game (npm run demo, split.html): made by the local demo server when the first
// demo window opens it, with every seat in it, and simulated players that change their own
// counters every few seconds, through the same game rules as any phone. A seat whose window is
// open is that person's; the others are simulated. Demo games for tests (DMT…) sit still.
import {Game} from '../server/game.js'
import {BOTS, humansFor} from './demo-seats.mjs'

const TICK_MS = 6000
export const DEMO_RE = /^(DEMDEM|DMT[A-Z0-9]{3})$/

export function demoRoom(core, code, setup) {
  if (core.load()) return
  const now = Date.now()
  const humans = humansFor(setup?.humans)
  const seats = [...humans, ...BOTS.slice(0, 4 - humans.length)]
  core.g = Game.create({id: now, start: 40, now})
  for (const s of seats) {
    core.g.join(s.id, 'phone', {name: s.name, color: s.color, commanders: s.commanders ?? 1,
      cmdNames: (s.art ?? []).map(a => a.name), art: (s.art ?? []).map(a => a.url)})
  }
  core.setMeta({schema: 2, created: now, active: now, members: []})
  core.dirty.all = true
  core.changed({now: true})
  if (!code.startsWith('DEM')) return // a test's demo game: nobody moves unless the test does
  const timer = setInterval(() => {
    if (!core.load()) { clearInterval(timer); return }
    const online = core.online()
    const ids = seats.map(s => s.id).filter(id => !online.has(id) && core.g.players[id])
    if (!ids.length) return
    const who = ids[Math.floor(Math.random() * ids.length)]
    const roll = Math.random(), amount = 1 + Math.floor(Math.random() * 3)
    const others = BOTS.filter(b => b.id !== who && core.g.players[b.id])
    const src = others[Math.floor(Math.random() * others.length)]
    const op = roll < 0.55 ? {kind: 'life', d: -amount}
      : roll < 0.85 ? {kind: 'life', d: amount}
      : roll < 0.96 && src ? {kind: 'cmd', src: src.id, i: src.commanders === 2 ? Math.floor(Math.random() * 2) : 0, d: amount}
      : {kind: 'poison', d: 1}
    core.botAct(who, {type: 'ops', ops: [{id: 'bot' + Math.random().toString(36).slice(2, 10), to: who, base: core.g.game.rewind, ...op}]})
  }, TICK_MS)
  timer.unref?.()
}
