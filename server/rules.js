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

export const CHANGES = {
  life: (s, op) => ({...s, life: clamp(s.life + op.d, -999, 9999)}),
  cmd: (s, op) => {
    // (only the counters' own entries: a source named like something every object has isn't one)
    const arr = [...(Object.hasOwn(s.cmd, op.src) && Array.isArray(s.cmd[op.src]) ? s.cmd[op.src] : [0, 0])]
    const next = clamp((arr[op.i] || 0) + op.d, 0, 999)
    const applied = next - (arr[op.i] || 0)
    arr[op.i] = next
    return {...s, cmd: {...s.cmd, [op.src]: arr}, life: clamp(s.life - applied, -999, 9999)} // commander damage is also life loss
  },
  poison: (s, op) => ({...s, poison: Math.max(0, Math.min(99, s.poison + op.d))}),
  tax: (s, op) => { const tax = [...s.tax]; tax[op.i] = clamp((tax[op.i] || 0) + op.d, 0, 99); return {...s, tax} },
}
export const kindOf = op => op.kind || 'life'
export function validChange(op) {
  if (!op || !Object.hasOwn(CHANGES, kindOf(op)) || !Number.isInteger(op.d) || !op.d || Math.abs(op.d) > 200) return false
  if (op.kind === 'cmd') return typeof op.src === 'string' && op.src.length <= 40 && [0, 1].includes(op.i)
  if (op.kind === 'tax') return [0, 1].includes(op.i)
  return true
}
export const countersOf = p => ({life: p.life, cmd: p.cmd || {}, poison: p.poison || 0, tax: p.tax || [0, 0]})
export const applyChange = (p, op) => validChange(op) ? CHANGES[kindOf(op)](countersOf(p), op) : countersOf(p)
