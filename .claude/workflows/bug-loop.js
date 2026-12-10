export const meta = {
  name: 'bug-loop',
  description: 'Find bugs (Fable, high), verify them, fix in parallel (Opus, medium), test; repeat until a round finds nothing',
  whenToUse: 'A full bug sweep of BioRhythm that ends with fixes in the working tree (never committed)',
  phases: [
    { title: 'Find', detail: 'one Fable reviewer per area', model: 'fable' },
    { title: 'Verify', detail: 'one skeptic per finding', model: 'fable' },
    { title: 'Fix', detail: 'one Opus fixer per file group', model: 'opus' },
    { title: 'Test', detail: 'npm test, repair what the fixes broke', model: 'opus' },
  ],
}

// args (all optional): { maxRounds: 4 }
const MAX_ROUNDS = (args && args.maxRounds) || 4

const AREAS = [
  {
    key: 'server',
    files: 'server/room-core.js, server/worker.js, server/game.js, server/rules.js, scripts/demo-server.mjs',
    focus: 'the Cloudflare Worker and Durable Object room: hello/join/resume/kick flow, close codes, per-network limits, batched saves and alarms, room expiry, message size and rate budgets, anything a hostile client could abuse',
  },
  {
    key: 'sync',
    files: 'app/serverroom.js, app/sync.js, app/store.js, app/goodbyes.js, app/peers.js, app/lobby.js, app/env.js',
    focus: 'the phone side of networking: reconnects, replaced/kicked/limited/outdated handling, offline actions and the outbox, catching up, leaving and rejoining, state that can diverge between phones or be lost',
  },
  {
    key: 'ui',
    files: 'app.js, app/player.js, app/table.js, app/menu.js, app/log.js, app/dice.js, app/art.js, app/input.js, app/prefs.js, index.html, style.css',
    focus: 'game behaviour and screens: life/commander damage/counters, holds and taps, the Log, the status dot and its spinners, the invite sheet and player list, the table view, small Android Firefox screens, anything a player would see go wrong',
  },
]

const FINDINGS = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'repo-relative path of the main file' },
          line: { type: 'integer' },
          title: { type: 'string', description: 'the bug in under 12 words' },
          detail: { type: 'string', description: 'what goes wrong and why, citing the code' },
          scenario: { type: 'string', description: 'concrete steps or inputs that trigger it' },
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['file', 'line', 'title', 'detail', 'scenario', 'severity'],
      },
    },
  },
  required: ['findings'],
}

const VERDICT = {
  type: 'object',
  properties: {
    real: { type: 'boolean' },
    reason: { type: 'string' },
    files: { type: 'array', items: { type: 'string' }, description: 'every repo-relative file a fix must touch' },
  },
  required: ['real', 'reason', 'files'],
}

const FIXED = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          outcome: { type: 'string', enum: ['fixed', 'skipped'] },
          note: { type: 'string' },
        },
        required: ['title', 'outcome', 'note'],
      },
    },
  },
  required: ['results'],
}

const TESTED = {
  type: 'object',
  properties: {
    passing: { type: 'boolean' },
    summary: { type: 'string', description: 'what failed and what was changed to fix it' },
  },
  required: ['passing', 'summary'],
}

const RULES = `Rules: never commit, push or switch branches. Never skip, delete or weaken a test. Don't edit HANDOFF.md. Don't save screenshots.`

const key = f => `${f.file}::${f.title.toLowerCase()}`
const seen = new Map()      // key -> finding, everything ever reported (so refuted ones don't come back)
const fixed = [], skipped = [], refuted = [], minor = []
const testRuns = []
let round = 0

while (round < MAX_ROUNDS) {
  round++
  log(`Round ${round} of at most ${MAX_ROUNDS}`)

  // Find: one reviewer per area. Barrier: we dedupe across all areas before verifying.
  const already = [...seen.values()].map(f => `- ${f.file}: ${f.title}`).join('\n') || '(none)'
  const found = (await parallel(AREAS.map(a => () => agent(
    `You are reviewing BioRhythm, a Commander life counter (static site + Cloudflare Worker sync; see README.md and HANDOFF.md for how it fits together). Find real correctness bugs in this area.

Area: ${a.key}
Main files: ${a.files} (follow calls into other files when needed)
Look for: ${a.focus}

Report only bugs you can tie to specific code and a concrete trigger. No style, naming, refactoring or "could be cleaner" notes. Severity: high = data loss, a broken game, or abuse of the server; medium = wrong behaviour a player would notice; low = rare or cosmetic.

Already reported in earlier rounds, don't repeat these:
${already}

Do not edit any files. ${RULES}`,
    { label: `find:${a.key}#${round}`, phase: 'Find', model: 'fable', effort: 'high', schema: FINDINGS },
  )))).filter(Boolean).flatMap(r => r.findings)

  const fresh = []
  for (const f of found) {
    if (seen.has(key(f))) continue
    seen.set(key(f), f)
    if (f.severity === 'low') minor.push(f)
    else fresh.push(f)
  }
  log(`Round ${round}: ${found.length} reported, ${fresh.length} new high/medium`)
  if (!fresh.length) { log('Nothing new worth fixing; stopping.'); break }

  // Verify: one skeptic per finding, in parallel.
  const verdicts = await parallel(fresh.map(f => () => agent(
    `Try to refute this bug report for BioRhythm. Read the code and decide whether it really happens. If you are unsure, say real=false.

File: ${f.file}:${f.line}
Bug: ${f.title}
Detail: ${f.detail}
Trigger: ${f.scenario}

If it is real, list every file a fix would need to touch. Do not edit any files. ${RULES}`,
    { label: `verify:${f.file.split('/').pop()}:${f.line}`, phase: 'Verify', model: 'fable', effort: 'high', schema: VERDICT },
  ).then(v => ({ f, v }))))

  const confirmed = []
  for (const r of verdicts.filter(Boolean)) {
    if (r.v && r.v.real) confirmed.push({ ...r.f, files: r.v.files.length ? r.v.files : [r.f.file] })
    else refuted.push({ ...r.f, why: r.v ? r.v.reason : 'verifier failed' })
  }
  log(`Round ${round}: ${confirmed.length} confirmed, ${fresh.length - confirmed.length} refuted`)
  if (!confirmed.length) { log('Nothing confirmed; stopping.'); break }

  // Fix: group bugs whose files overlap, so no two fixers edit the same file.
  const groups = []
  for (const b of confirmed) {
    const hits = groups.filter(g => b.files.some(x => g.files.has(x)))
    const g = { bugs: [b], files: new Set(b.files) }
    for (const h of hits) { h.bugs.forEach(x => g.bugs.push(x)); h.files.forEach(x => g.files.add(x)); groups.splice(groups.indexOf(h), 1) }
    groups.push(g)
  }

  const fixes = await parallel(groups.map((g, i) => () => agent(
    `Fix these confirmed bugs in BioRhythm. Other agents are editing other files at the same time, so edit ONLY these files: ${[...g.files].join(', ')}. If a fix needs another file, skip it and say why.

${g.bugs.map((b, j) => `${j + 1}. ${b.title} (${b.file}:${b.line})
   ${b.detail}
   Trigger: ${b.scenario}`).join('\n\n')}

Make the smallest change that fixes each bug, matching the surrounding style. Add or extend a Playwright test in tests/ only if no other fixer owns that test file (if unsure, don't). Do NOT run npm test or Playwright (other fixers share the test server port); \`node --check <file>\` is fine. ${RULES}`,
    { label: `fix:${[...g.files][0].split('/').pop()}${g.files.size > 1 ? `+${g.files.size - 1}` : ''}#${round}`, phase: 'Fix', model: 'opus', effort: 'medium', schema: FIXED },
  )))
  for (const r of fixes.filter(Boolean).flatMap(x => x.results)) (r.outcome === 'fixed' ? fixed : skipped).push({ round, ...r })

  // Test: one agent runs the suite and repairs what the fixes broke.
  const t = await agent(
    `Run \`npm test\` in /Users/wmak/development/biorhythm. If anything fails, work out whether this round's bug fixes caused it (see \`git diff\`) and fix the app code so the tests pass. If a failure is a known timing flake (it passes on rerun), rerun it to confirm and say so. Report whether the suite passes at the end. ${RULES}`,
    { label: `test#${round}`, phase: 'Test', model: 'opus', effort: 'medium', schema: TESTED },
  )
  testRuns.push({ round, ...(t || { passing: false, summary: 'test agent failed' }) })
  if (t && !t.passing) { log('Tests still failing after repair; stopping so you can look.'); break }
}

return {
  rounds: round,
  fixed,
  skipped,
  refuted: refuted.map(f => ({ file: f.file, title: f.title, why: f.why })),
  minorNotFixed: minor.map(f => ({ file: f.file, line: f.line, title: f.title })),
  tests: testRuns,
}
