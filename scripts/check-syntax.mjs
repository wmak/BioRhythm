// Fails fast if any browser module has a syntax error (node --check treats .js as CommonJS here,
// so each file is checked as an ES module copy).
import {copyFileSync, mkdtempSync, readdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'bio-syntax-'))
let bad = 0
const parts = readdirSync('app').filter(f => f.endsWith('.js')).map(f => 'app/' + f)
for (const f of ['app.js', ...parts, 'server/rules.js', 'server/game.js', 'sentry.js', 'release.js', 'demo.js', 'sw.js', 'server/room-core.js', 'server/worker.js', 'scripts/demo-server.mjs', 'scripts/demo-bots.mjs', 'scripts/demo-seats.mjs', 'scripts/ws-server.mjs', 'scripts/shot.mjs']) {
  const copy = join(dir, f.replace(/\//g, '_').replace(/\.js$/, '.mjs'))
  copyFileSync(f, copy)
  try { execFileSync(process.execPath, ['--check', copy], {stdio: 'pipe'}) }
  catch (e) { bad++; console.error(`Syntax error in ${f}:\n${e.stderr.toString().split('\n').slice(0, 6).join('\n')}`) }
}
if (bad) process.exit(1)
console.log('syntax ok')
