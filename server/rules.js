// The game's rules for changing a player's counters, in one place. The real game (app.js) and
// the demo's simulated players (demo.js) both use these, so the demo can't drift from the game.
//
// Every kind of change one phone can ask another to make to its own counters. Each rule is a
// pure function from a player's counters to new counters. The owner's phone applies it for real
// (applyOp), the table applies it to its own seats, and the sender applies the same rule to the
// owner's last published record to show the change straight away, until the owner's record
// includes it (project). A new kind of change needs only a rule here and a check in validChange;
// it then gets instant display, queuing while asleep, retries and reset/revert handling for free.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? Math.round(v) : 0))
export const LIFE_LO = -999, LIFE_HI = 9999
// The most one change can move a counter: life from its lowest to its highest (a total typed in
// can go anywhere); commander damage, poison and tax, which only go by taps, 200
export const MAX_D = LIFE_HI - LIFE_LO
export const MAX_D_TAPS = 200
export const maxD = op => (op?.kind || 'life') === 'life' ? MAX_D : MAX_D_TAPS

export const CHANGES = {
  // A life change with set (a total typed in) makes life exactly that, whatever else changed it
  // meanwhile; d is still the difference it made where it was typed (for the Log, and for a
  // server from before set, which adds d instead)
  life: (s, op) => ({...s, life: clamp(op.set ?? s.life + op.d, LIFE_LO, LIFE_HI)}),
  cmd: (s, op) => {
    // (only the counters' own entries: a source named like something every object has isn't one)
    const arr = [...(Object.hasOwn(s.cmd, op.src) && Array.isArray(s.cmd[op.src]) ? s.cmd[op.src] : [0, 0])]
    const next = clamp((arr[op.i] || 0) + op.d, 0, 999)
    const applied = next - (arr[op.i] || 0)
    arr[op.i] = next
    return {...s, cmd: {...s.cmd, [op.src]: arr}, life: clamp(s.life - applied, LIFE_LO, LIFE_HI)} // commander damage is also life loss
  },
  poison: (s, op) => ({...s, poison: Math.max(0, Math.min(99, s.poison + op.d))}),
  tax: (s, op) => { const tax = [...s.tax]; tax[op.i] = clamp((tax[op.i] || 0) + op.d, 0, 99); return {...s, tax} },
}
export const kindOf = op => op.kind || 'life'
export function validChange(op) {
  // (a kind is a name: an array ["cmd"] would read as one, and skip the checks below)
  if (!op || (op.kind != null && typeof op.kind !== 'string') || !Object.hasOwn(CHANGES, kindOf(op)) || !Number.isInteger(op.d) || !op.d || Math.abs(op.d) > maxD(op)) return false
  if (op.set !== undefined) return kindOf(op) === 'life' && Number.isInteger(op.set) && op.set >= LIFE_LO && op.set <= LIFE_HI
  if (op.kind === 'cmd') return typeof op.src === 'string' && op.src.length <= 40 && [0, 1].includes(op.i)
  if (op.kind === 'tax') return [0, 1].includes(op.i)
  return true
}
export const countersOf = p => ({life: p.life, cmd: p.cmd || {}, poison: p.poison || 0, tax: p.tax || [0, 0]})
export const applyChange = (p, op) => validChange(op) ? CHANGES[kindOf(op)](countersOf(p), op) : countersOf(p)
// Dice in one roll at most (a roll of several is one message, one Log line)
export const ROLL_DICE_MAX = 20
// How long a die spins (ms): SPIN_MS normally; rolls made in a row from the Menu's dice sheet spin
// shorter, down to SPIN_MIN_MS. The roll carries its length so every phone spins as long.
export const SPIN_MS = 650, SPIN_MIN_MS = 150
export const cleanSpin = s => Number.isInteger(s) && s >= SPIN_MIN_MS && s < SPIN_MS ? s : null
