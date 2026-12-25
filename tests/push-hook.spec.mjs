import {test, expect} from '@playwright/test'
import {spawnSync} from 'node:child_process'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

// The hook that puts the sync server live before a push to main (.githooks/pre-push) and the script
// it does that with (scripts/deploy-worker.sh), run for real in throwaway repositories. Nothing
// leaves this machine: npx is a stand-in that only writes down which server/ it was given, and
// GitHub is a folder behind a stand-in for ssh. No browser is started.

const PROJECT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SITE = 'git@github.com:wmak/BioRhythm.git' // the repository the site is published from
const SKIP = {SKIP_WORKER_DEPLOY: '1'}
const BROKEN = {DEPLOY_EXIT: '1'} // the stand-in deploy fails
let dir // this test's own folder, in the temp folder

// Git sets GIT_DIR, GIT_INDEX_FILE and more for its hooks, and this suite runs inside one
// (.githooks/pre-commit). Passed on, they would turn the commands below on the real repository. So
// these get an environment of their own, with only PATH from outside, and run nowhere but in the
// test's folder. That's their home folder too: none of the user's git settings (signing, say), and
// no Cloudflare login.
function run(where, command, args, env = {}, input = '') {
  const cwd = realpathSync(join(dir, where))
  if (!(cwd + sep).startsWith(dir + sep)) throw new Error(`not in the test's folder: ${cwd}`)
  const r = spawnSync(command, args, {cwd, input, encoding: 'utf8', timeout: 15000, env: {
    PATH: `${dir}/bin:${process.env.PATH}`, HOME: dir, TMPDIR: `${dir}/tmp`, LC_ALL: 'C', npm_config_offline: 'true',
    GIT_CONFIG_GLOBAL: `${dir}/.gitconfig`, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: dir, GIT_TEMPLATE_DIR: '',
    GIT_SSH_COMMAND: `${dir}/bin/ssh`, GIT_ALLOW_PROTOCOL: 'file:ssh', GIT_TERMINAL_PROMPT: '0', ...env,
  }})
  if (r.error) throw r.error
  return {status: r.status, out: r.stdout + r.stderr}
}
const git = (where, ...args) => run(where, 'git', args)
const push = (where, ...args) => git(where, 'push', ...args)
const pushWith = (env, where, ...args) => run(where, 'git', ['push', ...args], env)
function ok(result) {
  expect(result.status, result.out).toBe(0)
  return result.out
}

function script(name, ...lines) {
  mkdirSync(join(dir, dirname(name)), {recursive: true})
  writeFileSync(join(dir, name), ['#!/bin/sh', ...lines, ''].join('\n'), {mode: 0o755})
}
// An empty repository to push to; the ones on "GitHub" are github/owner/name, in lower case
const bare = where => ok(git('.', 'init', '-q', '--bare', where))
const clone = (where, from = SITE) => ok(git('.', 'clone', '-q', '-c', 'core.hooksPath=.githooks', from, where))
function change(where, file, text) {
  writeFileSync(join(dir, where, file), text)
  ok(git(where, 'commit', '-qam', `${file}: ${text}`))
}
const server = (where, version) => change(where, 'server/version.txt', version)
const app = (where, version) => change(where, 'app.js', version)
// Every server that was put live, oldest first: its version.txt, and any extra arguments
const live = () => existsSync(join(dir, 'live')) ? readFileSync(join(dir, 'live'), 'utf8').trim().split('\n') : []
// A file on main, in a repository that was pushed to
const onMain = (file, where = 'github/wmak/biorhythm') => ok(git(where, 'show', `main:${file}`))

test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'bio-push-hook-')))
  for (const d of ['tmp', 'mac/server', 'mac/scripts', 'mac/.githooks']) mkdirSync(join(dir, d), {recursive: true})
  // No tidying up by git in the background, which could still be busy when the folder is deleted
  writeFileSync(join(dir, '.gitconfig'), `[user]\nname = Test\nemail = test@example.invalid\n[init]\ndefaultBranch = main
[receive]\nadvertisePushOptions = true\nautogc = false\ndenyDeleteCurrent = ignore\n[gc]\nauto = 0\n[maintenance]\nauto = false\n`)
  // Called as: npx --yes wrangler@… deploy [extra arguments], in the server/ to deploy
  script('bin/npx', '[ "$1 $3" = "--yes deploy" ] || exit 9', 'shift 3', 'echo "$(cat version.txt)${*:+ $*}" >> "$HOME/live"', 'exit ${DEPLOY_EXIT:-0}')
  // Its last argument is the command for the other side: git-receive-pack 'wmak/BioRhythm.git'
  script('bin/ssh', 'for command; do :; done', 'eval "set -- $command"',
    `repo=$(printf %s "$2" | tr '[:upper:]' '[:lower:]')`, 'repo=${repo#/}', 'exec git "${1#git-}" "$HOME/github/${repo%.git}"')
  // One checkout, "mac", with version 1 of everything on main; clone() makes other machines'
  bare('github/wmak/biorhythm')
  for (const f of ['.githooks/pre-push', 'scripts/deploy-worker.sh']) cpSync(join(PROJECT, f), join(dir, 'mac', f))
  writeFileSync(join(dir, 'mac/server/version.txt'), 'v1')
  writeFileSync(join(dir, 'mac/app.js'), 'app 1')
  ok(git('mac', 'init', '-q'))
  ok(git('mac', 'config', 'core.hooksPath', '.githooks'))
  ok(git('mac', 'remote', 'add', 'origin', SITE))
  ok(git('mac', 'add', '-A'))
  ok(git('mac', 'commit', '-qm', 'version 1'))
  ok(push('mac', '-q', '--no-verify', 'origin', 'main'))
})
test.afterEach(() => rmSync(dir, {recursive: true, force: true}))

test("a push from a checkout that hasn't fetched main never puts its older server live", () => {
  clone('linux')
  server('mac', 'v2')
  ok(push('mac', 'origin', 'main'))
  expect(live()).toEqual(['v2'])
  // Git refuses this push, but it runs the hook first
  app('linux', 'app 2')
  const stopped = push('linux', 'origin', 'main')
  expect(live()).toEqual(['v2'])
  expect(stopped.status, stopped.out).not.toBe(0)
  expect(stopped.out).toMatch(/pre-push: .*\(git fetch origin main\)/)
  // After a pull it goes through, and v2 is still the live server
  ok(git('linux', 'pull', '-q', '--rebase', 'origin', 'main'))
  expect(ok(push('linux', 'origin', 'main'))).not.toContain('pre-push')
  expect(live()).toEqual(['v2'])
  expect(onMain('app.js')).toBe('app 2')
  // The machines take turns: what the other one deployed is never deployed again from here
  server('linux', 'v3')
  ok(push('linux', 'origin', 'main'))
  ok(git('mac', 'pull', '-q', '--rebase', 'origin', 'main'))
  app('mac', 'app 3')
  expect(ok(push('mac', 'origin', 'main'))).not.toContain('pre-push')
  expect(live()).toEqual(['v2', 'v3'])
})

test("a push refused after its deploy doesn't leave the wrong server live past the next push", () => {
  clone('linux')
  server('mac', 'v2')
  ok(push('mac', 'origin', 'main'))
  // Main takes no forced pushes there. Each of these would bring back the older server, so it deploys
  // that first: one puts something else in main's place, the other takes the last change out of it
  ok(git('github/wmak/biorhythm', 'config', 'receive.denyNonFastForwards', 'true'))
  app('linux', 'app 2')
  const expected = ['v2']
  for (const [where, what] of [['linux', 'main'], ['mac', 'HEAD~1:main']]) {
    ok(git(where, 'fetch', '-q', 'origin', 'main'))
    expect(push(where, '--force', 'origin', what).status).not.toBe(0)
    expected.push('v1')
    expect(live()).toEqual(expected)
    ok(git(where, 'pull', '-q', '--rebase', 'origin', 'main'))
    app(where, `from ${where}`)
    ok(push(where, 'origin', 'main'))
    expected.push('v2')
    expect(live()).toEqual(expected)
    app(where, `from ${where} again`)
    expect(ok(push(where, 'origin', 'main'))).not.toContain('pre-push')
    expect(live()).toEqual(expected)
  }
})

test('a push forced over commits this checkout has never seen is stopped until they are fetched', () => {
  clone('linux')
  server('mac', 'v2')
  ok(push('mac', 'origin', 'main'))
  app('linux', 'app 2')
  for (const force of [['--force'], ['--force', '--dry-run']]) {
    const stopped = push('linux', ...force, 'origin', 'main')
    expect(live()).toEqual(['v2'])
    expect(stopped.status, stopped.out).not.toBe(0)
  }
  expect(onMain('server/version.txt')).toBe('v2')
  // Now it's meant: main has the older server again, so that goes live
  ok(git('linux', 'fetch', '-q', 'origin', 'main'))
  ok(push('linux', '--force', 'origin', 'main'))
  expect(live()).toEqual(['v2', 'v1'])
  expect(onMain('server/version.txt')).toBe('v1')
})

test('a server change pushed without deploying goes live with the next push to main, once', () => {
  server('mac', 'v2')
  const skipped = ok(pushWith(SKIP, 'mac', 'origin', 'main'))
  expect(live()).toEqual([])
  app('mac', 'app 2')
  ok(push('mac', 'origin', 'main'))
  expect(live()).toEqual(['v2'])
  app('mac', 'app 3')
  expect(ok(push('mac', 'origin', 'main'))).not.toContain('pre-push')
  expect(live()).toEqual(['v2'])
  expect(skipped).toMatch(/pre-push: .*SKIP_WORKER_DEPLOY.*not deployed.*next push to main/)
})

test('a skipped deploy stays due until it is made: skipped again, tried, sent elsewhere, from another worktree', () => {
  server('mac', 'v2')
  ok(pushWith(SKIP, 'mac', 'origin', 'main'))
  app('mac', 'app 2')
  ok(pushWith(SKIP, 'mac', 'origin', 'main'))
  app('mac', 'app 3')
  ok(push('mac', '--dry-run', 'origin', 'main'))
  bare('backup')
  ok(push('mac', '../backup', 'main'))
  expect(live()).toEqual([])
  // A failed deploy stops the push
  const failed = pushWith(BROKEN, 'mac', 'origin', 'main')
  expect(live()).toEqual(['v2'])
  expect(failed.status, failed.out).not.toBe(0)
  expect(onMain('app.js')).toBe('app 2')
  ok(git('mac', 'worktree', 'add', '-q', '--detach', '../worktree'))
  ok(push('worktree', 'origin', 'HEAD:main'))
  expect(live()).toEqual(['v2', 'v2'])
  app('mac', 'app 4')
  ok(push('mac', 'origin', 'main'))
  expect(live()).toEqual(['v2', 'v2'])
})

test('a dry run of a push that skips the deploy leaves nothing due', () => {
  server('mac', 'v2')
  ok(pushWith(SKIP, 'mac', '--dry-run', 'origin', 'main'))
  ok(git('mac', 'reset', '-q', '--hard', 'HEAD~1'))
  app('mac', 'app 2')
  ok(push('mac', 'origin', 'main'))
  expect(live()).toEqual([])
})

test('deploying by hand makes up for a skipped deploy, if it has that change and really deploys', () => {
  const byHand = (env, ...args) => run('mac/server', '../scripts/deploy-worker.sh', args, env)
  const due = () => ok(push('mac', '--dry-run', 'origin', 'main')).includes('would deploy')
  server('mac', 'v2')
  app('mac', 'app 2')
  ok(pushWith(SKIP, 'mac', 'origin', 'main'))
  app('mac', 'app 3')
  expect(due()).toBe(true)
  ok(byHand({}, 'HEAD', '--dry-run'))
  expect(byHand(BROKEN, 'HEAD').status).not.toBe(0)
  ok(byHand({}, 'HEAD~3')) // the server from before the change
  expect(due()).toBe(true)
  ok(byHand({}, 'HEAD~2')) // the change itself: an older commit than the one pushed, with the same server
  expect(due()).toBe(false)
  expect(live()).toEqual(['v2 --dry-run', 'v2', 'v1', 'v2'])
  // A later commit has it too
  server('mac', 'v3')
  ok(pushWith(SKIP, 'mac', 'origin', 'main'))
  server('mac', 'v4')
  ok(byHand({}, 'HEAD'))
  ok(git('mac', 'reset', '-q', '--hard', 'HEAD~1'))
  app('mac', 'app 4')
  expect(due()).toBe(false)
})

test('a dry run deploys nothing, and says what a push would do', () => {
  server('mac', 'v2')
  ok(git('mac', 'branch', '-q', '-u', 'origin/main'))
  for (const args of [['push', '--dry-run', 'origin', 'main'], ['push', '-n'], ['push', 'origin', 'main', '-nv'], ['push', '-fn', 'origin', 'HEAD:main'],
    ['push', '--dry', 'origin', 'main'], ['push', '-n', '-o', 'text', 'origin', 'main'], ['push', '-no', 'text', 'origin', 'main'],
    ['-c', 'alias.try=push --dry-run', 'try', 'origin', 'main']]) {
    // How it ended isn't checked: after a dry run with -o, git itself can die of a broken pipe
    const {out} = git('mac', ...args)
    expect(live(), args.join(' ')).toEqual([])
    expect(out).toMatch(/pre-push: server\/ changed.* would deploy/)
  }
  expect(ok(push('mac', '--dry-run', 'origin', 'main'))).toContain('main -> main')
  expect(onMain('server/version.txt')).toBe('v1')
})

test('a push that only looks like a dry run deploys', () => {
  ok(git('mac', 'checkout', '-q', '-b', 'fix-n'))
  const expected = []
  for (const args of [['push', 'origin', 'fix-n:main'], ['push', '-on', 'origin', 'HEAD:main'], ['push', '-o', 'a -n b', 'origin', 'HEAD:main'],
    ['push', '--push-option', '--dry-run', 'origin', 'HEAD:main'], ['push', '--dry-run', '--no-dry-run', 'origin', 'HEAD:main'],
    ['-c', `core.sshCommand=${dir}/bin/ssh -n`, 'push', 'origin', 'HEAD:main']]) {
    expected.push(`v2.${expected.length}`)
    server('mac', expected.at(-1))
    ok(git('mac', ...args))
    expect(live(), args.join(' ')).toEqual(expected)
    expect(onMain('server/version.txt')).toBe(expected.at(-1))
  }
  // So does one whose command line can't be read: better a deploy too many than one too few
  script('bin/ps', 'exit 1')
  server('mac', 'v3')
  ok(push('mac', '--dry-run', 'origin', 'HEAD:main'))
  expect(live()).toEqual([...expected, 'v3'])
})

test("main pushed to any repository but the site's own deploys nothing, and says why", () => {
  ok(git('mac', 'remote', 'add', 'backup', '../backup'))
  ok(git('mac', 'remote', 'add', 'fork', 'git@github.com:someone/BioRhythm.git'))
  for (const [remote, where] of [['backup', 'backup'], ['fork', 'github/someone/biorhythm']]) {
    bare(where)
    for (const version of [`new on ${remote}`, `later on ${remote}`]) {
      server('mac', version)
      const out = ok(push('mac', remote, 'main'))
      expect(live()).toEqual([])
      expect(out).toMatch(/pre-push: .*published from.*not deployed\n/)
      expect(onMain('server/version.txt', where)).toBe(version)
    }
    // Nothing to say when server/ is already as it is there
    app('mac', `app on ${remote}`)
    expect(ok(push('mac', remote, 'main'))).not.toContain('pre-push')
  }
  // Nor about another branch
  expect(ok(push('mac', 'origin', 'main:try'))).not.toContain('pre-push')
  expect(live()).toEqual([])
  // The site's own repository, by its address instead of its name
  ok(push('mac', 'ssh://git@github.com/WMAK/biorhythm', 'main'))
  expect(live()).toEqual(['later on fork'])
  // Someone else's own copy: their repository is the origin there, and their site comes from it
  clone('theirs', 'git@github.com:someone/BioRhythm.git')
  server('theirs', 'theirs')
  ok(push('theirs', 'origin', 'main'))
  expect(live()).toEqual(['later on fork', 'theirs'])
})

test("any form of its address is the site's repository, and none is ever shown", () => {
  const before = ok(git('mac', 'rev-parse', 'HEAD')).trim()
  server('mac', 'v2')
  const after = ok(git('mac', 'rev-parse', 'HEAD')).trim()
  // The hook on its own, called as git does it (https can't have a stand-in as ssh does). Does it deploy?
  const deploys = (origin, name, url) => {
    ok(git('mac', 'remote', 'set-url', 'origin', origin))
    const was = live().length
    const out = ok(run('mac', '.githooks/pre-push', [name, url], {}, `refs/heads/main ${after} refs/heads/main ${before}\n`))
    expect(out).not.toMatch(/hunter2|github\.com|biorhythm/i)
    return live().length > was
  }
  const same = [SITE, 'https://github.com/wmak/BioRhythm.git', 'https://GitHub.com/WMAK/biorhythm/', 'https://hunter2@github.com/wmak/BioRhythm',
    'https://wmak:hunter2@github.com:443/wmak/BioRhythm.git', 'github.com:wmak/BioRhythm', 'ssh://git@github.com/wmak/BioRhythm.git',
    'ssh://git@ssh.github.com:443/wmak/BioRhythm.git', 'git@github-wmak:wmak/BioRhythm.git']
  same.forEach((url, i) => {
    const origin = same[(i + 1) % same.length]
    expect(deploys(origin, url, url), `${url}, origin ${origin}`).toBe(true)
  })
  for (const url of ['https://hunter2@github.com/wmak/BioRhythm-old.git', 'git@github.com:someone/BioRhythm.git', 'https://gitlab.com/wmak/BioRhythm.git',
    'https://hunter2@example.com/github.com/wmak/BioRhythm.git', 'nas:github.com/wmak/BioRhythm.git', '/srv/github.com/wmak/BioRhythm.git',
    '../github.com/wmak/BioRhythm.git', 'file:///srv/github.com/wmak/BioRhythm.git']) {
    expect(deploys(SITE, url, url), url).toBe(false)
  }
  // An origin that isn't on GitHub publishes nothing: say, another folder this one was cloned from
  expect(deploys('/srv/github/biorhythm', 'origin', '/srv/github/biorhythm')).toBe(false)
  // One that's kept from being pushed to by accident still tells which repository it is
  ok(git('mac', 'remote', 'set-url', '--push', 'origin', 'no_push'))
  expect(deploys(SITE, 'live', SITE)).toBe(true)
})

test('a new main, a detached HEAD and several branches at once deploy as before; deleting main does not', () => {
  bare('github/new/biorhythm')
  ok(git('mac', 'remote', 'set-url', 'origin', 'git@github.com:new/BioRhythm.git'))
  ok(push('mac', 'origin', 'main'))
  expect(live()).toEqual(['v1'])
  ok(git('mac', 'checkout', '-q', '--detach'))
  server('mac', 'v2')
  ok(push('mac', 'origin', 'main:aaa', 'HEAD:main', 'main:zzz'))
  expect(live()).toEqual(['v1', 'v2'])
  expect(ok(push('mac', 'origin', ':main'))).not.toContain('pre-push')
  expect(live()).toEqual(['v1', 'v2'])
})

test('main without a server/ folder has nothing to deploy, and says so', () => {
  ok(git('mac', 'rm', '-q', '-r', 'server'))
  ok(git('mac', 'commit', '-qm', 'no server'))
  expect(ok(push('mac', 'origin', 'main'))).toMatch(/pre-push: .*nothing was deployed\n/)
  expect(live()).toEqual([])
})
