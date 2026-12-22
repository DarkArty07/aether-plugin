'use strict'

// Spec 062, git hygiene: the sweep (R1 to R6, R8, R10) and removeMergedWorktree (R7). Each test works in throwaway repositories
// with a bare remote; the reference time, the /proc tree, the data folder and the shared folder are passed in, never read from
// the machine. Pushes here go to the bare remote of the test, through git, and no network is used.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { human, QUOTE, OFF_QUOTE } = require('./run-session-fixture.js')
const { sweep, removeMergedWorktree } = require('../plugins/aether/lib/git-hygiene.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const { markSession, markerFile } = require('../plugins/aether/lib/session.js')

const DAY = 24 * 60 * 60 * 1000
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Aether Test', GIT_AUTHOR_EMAIL: 'aether-test@example.invalid',
  GIT_COMMITTER_NAME: 'Aether Test', GIT_COMMITTER_EMAIL: 'aether-test@example.invalid',
}
// The ignore rules of every fixture repository: what the R2 (b) rule must tell apart.
const IGNORE = ['node_modules/', 'tsconfig.json', '**/.claude-plugin/types/', '.env', '.superpowers/', '.aether/', '.godot/', ''].join('\n')
const RUN = '20261215-101010-abcd'

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY, GIT_TERMINAL_PROMPT: '0' } })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr || r.stdout}`)
  return r.stdout.trim()
}

// A repository on main with the ignore rules committed. With remote, a bare origin holding main, whose HEAD is main.
function fixture(t, { remote = true } = {}) {
  const base = tempDir(t, 'hygiene-')
  const dir = path.join(base, 'main')
  fs.mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(dir, '.gitignore'), IGNORE)
  fs.writeFileSync(path.join(dir, 'README.md'), 'base\n')
  git(dir, 'add', '.gitignore', 'README.md')
  git(dir, 'commit', '-q', '-m', 'base')
  const origin = path.join(base, 'origin.git')
  if (remote) {
    git(base, 'init', '-q', '--bare', origin)
    git(origin, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    git(dir, 'remote', 'add', 'origin', origin)
    git(dir, 'push', '-q', '-u', 'origin', 'main')
    git(dir, 'remote', 'set-head', 'origin', 'main')
  }
  return { base, dir, origin, dataDir: path.join(base, 'data'), sharedDir: path.join(base, 'shared'), procRoot: path.join(base, 'proc') }
}

// The options of a sweep: its reference time is now, or a day later (every new worktree and branch is then old).
const opts = (f, extra = {}) => ({ dataDir: f.dataDir, sharedDir: f.sharedDir, procRoot: f.procRoot, now: Date.now(), ...extra })
const old = (f, extra = {}) => opts(f, { now: Date.now() + DAY + 3600 * 1000, ...extra })

function addWorktree(f, name, branch, from = 'main') {
  fs.mkdirSync(path.join(f.base, 'wt'), { recursive: true })
  const dir = path.join(f.base, 'wt', name)
  git(f.dir, 'worktree', 'add', '-q', '-b', branch, dir, from)
  return dir
}

function commitIn(dir, file, text, message = 'change') {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  fs.writeFileSync(path.join(dir, file), text)
  git(dir, 'add', file)
  git(dir, 'commit', '-q', '-m', message)
}

// Commits on main of the checkout and pushes it to origin.
function publishMain(f, file = 'publish.txt') {
  commitIn(f.dir, file, `${file}\n`, `publish ${file}`)
  git(f.dir, 'push', '-q', 'origin', 'main')
}

// Moves origin's main forward from a second clone, so the checkout falls behind until the next fetch.
function advanceOrigin(f, file) {
  const other = path.join(f.base, `other-${Math.random().toString(36).slice(2, 8)}`)
  git(f.base, 'clone', '-q', f.origin, other)
  git(other, 'config', 'commit.gpgsign', 'false')
  commitIn(other, file, `${file}\n`, `advance ${file}`)
  git(other, 'push', '-q', 'origin', 'main')
}

// A /proc entry of a fake process: its name, its parent and its start time (field 22 of stat), as readStat reads them.
function fakeProcess(procRoot, pid, { comm, ppid = 1, start = 1000 }) {
  const dir = path.join(procRoot, String(pid))
  fs.mkdirSync(dir, { recursive: true })
  const fields = ['S', String(ppid), ...Array(17).fill('0'), String(start)]
  fs.writeFileSync(path.join(dir, 'stat'), `${pid} (${comm}) ${fields.join(' ')}\n`)
}

const pointCwd = (procRoot, pid, dir) => fs.symlinkSync(dir, path.join(procRoot, String(pid), 'cwd'))

// A Lead session of this repository whose claude process is alive, with the directory it last worked in.
function liveSession(f, id, { pid, start, cwd, repo = f.dir }) {
  fakeProcess(f.procRoot, pid, { comm: 'claude', start })
  markSession(f.dataDir, id, Date.now(), { repo, claude: { pid, start } })
  if (cwd === undefined) return
  const file = markerFile(f.dataDir, id)
  const mark = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, `${JSON.stringify({ ...mark, cwd })}\n`)
}

// The line of a sweep, or the empty text when there is none (for matches).
const linesOf = (result) => result.line ?? ''

// A grant to push for one session, through the same registry the guard reads (a quote in its transcript).
function grantPush(f, session) {
  const configDir = path.join(f.base, 'claude')
  const folder = path.join(configDir, 'projects', '-home-owner-project')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, `${session}.jsonl`), [human(QUOTE, '2026-12-15T09:50:00.000Z'), human(OFF_QUOTE, '2026-12-15T09:51:00.000Z')].join('\n') + '\n')
  const r = autonomy.grant(f.dir, { class: 'push', quote: QUOTE, session, scope: 'session' }, { configDir })
  assert.equal(r.ok, true, r.reason)
  return configDir
}

const branchNames = (dir) => git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n').filter(Boolean)

test('R2 and R3: a worktree merged into main and old goes with its branch; the checkout stays put', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'old', 'feat-old')
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-old'])
  assert.equal(fs.existsSync(wt), false)
  assert.ok(r.removed.branches.some((b) => b.name === 'feat-old'))
  assert.equal(branchNames(f.dir).includes('feat-old'), false)
  assert.equal(r.checkout.advanced, false)
  assert.equal(r.reference.name, 'origin/HEAD')
  assert.equal(r.reference.fetched, true)
  assert.equal(r.reference.fetchError, null)
})

test('R4: a worktree just created for new work, with no commit of its own, is recent and stays', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'new', 'feat-new')
  const r = sweep(f.dir, opts(f))
  assert.equal(fs.existsSync(wt), true)
  assert.ok(r.kept.some((k) => k.kind === 'worktree' && k.name === 'feat-new' && k.reason === 'recent'))
})

test('R4: a branch with commits of its own already in main goes even when it was created today', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'own', 'feat-own')
  commitIn(wt, 'own.txt', 'own\n', 'own work')
  git(f.dir, 'merge', '-q', '--no-ff', '-m', 'merge feat-own', 'feat-own')
  git(f.dir, 'push', '-q', 'origin', 'main')
  const r = sweep(f.dir, opts(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-own'])
  assert.equal(fs.existsSync(wt), false)
  assert.ok(r.removed.branches.some((b) => b.name === 'feat-own'))
})

test('R2: a dirty worktree and a locked one stay, with the reason', (t) => {
  const f = fixture(t)
  const dirty = addWorktree(f, 'dirty', 'feat-dirty')
  fs.writeFileSync(path.join(dirty, 'scratch.txt'), 'untracked\n')
  const locked = addWorktree(f, 'locked', 'feat-locked')
  git(f.dir, 'worktree', 'lock', locked)
  const r = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(dirty), true)
  assert.equal(fs.existsSync(locked), true)
  assert.ok(r.kept.some((k) => k.name === 'feat-dirty' && /^dirty/.test(k.reason)))
  assert.ok(r.kept.some((k) => k.name === 'feat-locked' && k.reason === 'locked'))
})

test('R2: a worktree with an unfinished merge stays', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'merging', 'feat-merging')
  fs.writeFileSync(path.join(git(wt, 'rev-parse', '--path-format=absolute', '--git-dir'), 'MERGE_HEAD'), `${git(wt, 'rev-parse', 'HEAD')}\n`)
  const r = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(wt), true)
  assert.ok(r.kept.some((k) => k.name === 'feat-merging' && k.reason === 'an operation is unfinished'))
})

test('R2 b: an ignored .env keeps the worktree and its line names it once per tip, again when the tip moves', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'env', 'feat-env')
  fs.writeFileSync(path.join(wt, '.env'), 'SECRET=1\n')
  const first = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(wt), true)
  assert.match(linesOf(first), /kept for ignored files: feat-env \(e\.g\. \.env\)/)
  assert.ok(first.kept.some((k) => k.name === 'feat-env' && k.announced === true))
  const second = sweep(f.dir, old(f))
  assert.equal(second.line, null)
  // The tip moves to a commit main already has: still merged, and the line names the worktree again.
  publishMain(f, 'moved.txt')
  git(wt, 'merge', '-q', '--ff-only', 'main')
  const third = sweep(f.dir, old(f))
  assert.match(linesOf(third), /feat-env/)
})

test('R2 b: a worktree whose only ignored file is node_modules goes; packages/x/node_modules counts too', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'deps', 'feat-deps')
  fs.mkdirSync(path.join(wt, 'packages', 'x', 'node_modules', 'y'), { recursive: true })
  fs.writeFileSync(path.join(wt, 'packages', 'x', 'node_modules', 'y', 'index.js'), '\n')
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-deps'])
  assert.equal(fs.existsSync(wt), false)
})

test('R2 b: the files Claude Code writes into a plugin folder are regenerable; .superpowers/ is kept and named once', (t) => {
  const f = fixture(t)
  const plugin = addWorktree(f, 'plugin', 'feat-plugin')
  fs.mkdirSync(path.join(plugin, 'plugins', 'aether', '.claude-plugin', 'types'), { recursive: true })
  fs.writeFileSync(path.join(plugin, 'plugins', 'aether', 'tsconfig.json'), '{}\n')
  fs.writeFileSync(path.join(plugin, 'plugins', 'aether', '.claude-plugin', 'types', 'index.d.ts'), '\n')
  const drafts = addWorktree(f, 'drafts', 'feat-drafts')
  fs.mkdirSync(path.join(drafts, '.superpowers'))
  fs.writeFileSync(path.join(drafts, '.superpowers', 'draft.md'), 'draft\n')
  const first = sweep(f.dir, old(f))
  assert.deepEqual(first.removed.worktrees.map((w) => w.branch), ['feat-plugin'])
  assert.equal(fs.existsSync(drafts), true)
  assert.match(linesOf(first), /feat-drafts \(e\.g\. \.superpowers\/\)/)
  assert.equal(sweep(f.dir, old(f)).line, null)
})

test('R2 b (issue 373): a worktree whose only ignored content is .aether/tmp/seats/s1/message.md goes', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'aether-tmp', 'feat-aether-tmp')
  fs.mkdirSync(path.join(wt, '.aether', 'tmp', 'seats', 's1'), { recursive: true })
  fs.writeFileSync(path.join(wt, '.aether', 'tmp', 'seats', 's1', 'message.md'), 'seat\n')
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-aether-tmp'])
  assert.equal(fs.existsSync(wt), false)
})

test('R2 b (issue 373): a worktree whose .aether/ is empty goes', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'aether-empty', 'feat-aether-empty')
  fs.mkdirSync(path.join(wt, '.aether'))
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-aether-empty'])
  assert.equal(fs.existsSync(wt), false)
})

test('R2 b (issue 373): a worktree with .aether/continuity/note.md stays and names .aether/', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'aether-cont', 'feat-aether-cont')
  fs.mkdirSync(path.join(wt, '.aether', 'continuity'), { recursive: true })
  fs.writeFileSync(path.join(wt, '.aether', 'continuity', 'note.md'), 'note\n')
  const r = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(wt), true)
  assert.match(linesOf(r), /kept for ignored files: feat-aether-cont \(e\.g\. \.aether\/\)/)
})

// Issue #372: what the Godot editor leaves in the .godot/ folder of a project: imported files and its caches.
function godotCache(project, { credentials = false } = {}) {
  const dir = path.join(project, '.godot')
  fs.mkdirSync(path.join(dir, 'imported'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'imported', 'icon.svg-1234.ctex'), 'cache\n')
  fs.writeFileSync(path.join(dir, 'uid_cache.bin'), 'cache\n')
  const file = path.join(dir, 'export_credentials.cfg')
  if (credentials) fs.writeFileSync(file, '[preset.0]\n\nscript_encryption_key="k3y"\n')
  return file
}

test('R2 b (issue 372): a worktree whose only ignored content is the Godot cache goes, at the root or in a subfolder', (t) => {
  const f = fixture(t)
  const root = addWorktree(f, 'godot', 'feat-godot')
  godotCache(root)
  const nested = addWorktree(f, 'godot-nested', 'feat-godot-nested')
  godotCache(path.join(nested, 'games', 'quest'))
  const dry = sweep(f.dir, old(f, { dryRun: true }))
  assert.deepEqual(dry.removed.worktrees.map((w) => w.branch).sort(), ['feat-godot', 'feat-godot-nested'])
  assert.equal(fs.existsSync(root) && fs.existsSync(nested), true, 'a dry run removes nothing')
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch).sort(), ['feat-godot', 'feat-godot-nested'])
  assert.equal(fs.existsSync(root) || fs.existsSync(nested), false)
})

test('R2 b (issue 372): a .godot/ that holds the export credentials keeps its worktree, and the line names that file', (t) => {
  const f = fixture(t)
  const root = addWorktree(f, 'keys', 'feat-keys')
  const nested = addWorktree(f, 'keys-nested', 'feat-keys-nested')
  // The rule of this third one lists what is inside .godot/ one by one, not the folder whole.
  const listed = addWorktree(f, 'keys-listed', 'feat-keys-listed')
  fs.writeFileSync(path.join(listed, '.gitignore'), IGNORE.replace('.godot/', '.godot/*'))
  git(listed, 'commit', '-q', '-am', 'ignore what is inside .godot')
  git(f.dir, 'merge', '-q', '--ff-only', 'feat-keys-listed')
  git(f.dir, 'push', '-q', 'origin', 'main')
  const files = [godotCache(root, { credentials: true }), godotCache(path.join(nested, 'games', 'quest'), { credentials: true }), godotCache(listed, { credentials: true })]
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees, [])
  for (const file of files) assert.match(fs.readFileSync(file, 'utf8'), /script_encryption_key="k3y"/)
  const reasonOf = (name) => r.kept.find((k) => k.kind === 'worktree' && k.name === name).reason
  assert.equal(reasonOf('feat-keys'), 'ignored files: .godot/export_credentials.cfg')
  assert.equal(reasonOf('feat-keys-nested'), 'ignored files: games/quest/.godot/export_credentials.cfg')
  assert.equal(reasonOf('feat-keys-listed'), 'ignored files: .godot/export_credentials.cfg')
  assert.match(linesOf(r), /feat-keys \(e\.g\. \.godot\/export_credentials\.cfg\)/)
})

test('R2 b (issue 372): the Godot cache does not cover another ignored file of the same worktree', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'godot-env', 'feat-godot-env')
  godotCache(wt)
  fs.writeFileSync(path.join(wt, '.env'), 'SECRET=1\n')
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees, [])
  assert.equal(fs.readFileSync(path.join(wt, '.env'), 'utf8'), 'SECRET=1\n')
  assert.match(linesOf(r), /feat-godot-env \(e\.g\. \.env\)/)
})

test('R2 c: a worktree under the checkout .aether/ stays (its runs sweep it)', (t) => {
  const f = fixture(t)
  const dir = path.join(f.dir, '.aether', 'worktrees', RUN, 'task-1')
  git(f.dir, 'worktree', 'add', '-q', '-b', 'feat-aether-wt', dir, 'main')
  const r = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(dir), true)
  assert.ok(r.kept.some((k) => k.name === 'feat-aether-wt' && /\.aether/.test(k.reason)))
})

test('R2 c: an unmerged worktree under .aether/worktrees/<run>/<unit> stays, and the line does not name it', (t) => {
  const f = fixture(t)
  const dir = path.join(f.dir, '.aether', 'worktrees', RUN, 'task-1')
  git(f.dir, 'worktree', 'add', '-q', '-b', 'feat-aether-unmerged', dir, 'main')
  commitIn(dir, 'u.txt', 'u\n', 'unmerged work')
  const r = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(dir), true)
  assert.ok(r.kept.some((k) => k.name === 'feat-aether-unmerged' && /\.aether/.test(k.reason)))
  assert.doesNotMatch(linesOf(r), /feat-aether-unmerged|did not touch/)
})

test('R3 e: an aether/<run>/ branch merged into main stays while its run folder exists, and goes after', (t) => {
  const f = fixture(t)
  git(f.dir, 'branch', `aether/${RUN}/task-1`)
  fs.mkdirSync(path.join(f.dir, '.aether', 'runs', RUN), { recursive: true })
  const kept = sweep(f.dir, old(f))
  assert.ok(branchNames(f.dir).includes(`aether/${RUN}/task-1`))
  assert.ok(kept.kept.some((k) => k.name === `aether/${RUN}/task-1` && k.reason === 'its run is still open'))
  fs.rmSync(path.join(f.dir, '.aether', 'runs', RUN), { recursive: true, force: true })
  const gone = sweep(f.dir, old(f))
  assert.equal(branchNames(f.dir).includes(`aether/${RUN}/task-1`), false)
  assert.ok(gone.removed.branches.some((b) => b.name === `aether/${RUN}/task-1`))
})

test('R3 e: an unmerged aether/<run>/ branch whose run folder exists stays, and the line does not name it', (t) => {
  const f = fixture(t)
  git(f.dir, 'checkout', '-q', '-b', `aether/${RUN}/task-1`)
  commitIn(f.dir, 'u.txt', 'u\n', 'unmerged run work')
  git(f.dir, 'checkout', '-q', 'main')
  fs.mkdirSync(path.join(f.dir, '.aether', 'runs', RUN), { recursive: true })
  const r = sweep(f.dir, old(f))
  assert.ok(branchNames(f.dir).includes(`aether/${RUN}/task-1`))
  assert.ok(r.kept.some((k) => k.name === `aether/${RUN}/task-1` && k.reason === 'its run is still open'))
  assert.doesNotMatch(linesOf(r), /task-1|did not touch/)
})

test('R6: a worktree is in use by the sweeping directory, a live session or a live harness process, and not otherwise', (t) => {
  const f = fixture(t)
  fs.mkdirSync(f.procRoot)
  const mine = addWorktree(f, 'mine', 'feat-mine')
  const bySession = addWorktree(f, 'session', 'feat-session')
  const byProcess = addWorktree(f, 'process', 'feat-process')
  const deadSession = addWorktree(f, 'dead', 'feat-dead')
  const free = addWorktree(f, 'free', 'feat-free')
  liveSession(f, 'sess-live-0001', { pid: 900011, start: 8888, cwd: bySession })
  fakeProcess(f.procRoot, 900012, { comm: 'claude', start: 4321 })
  pointCwd(f.procRoot, 900012, byProcess)
  // A session whose claude process is gone does not keep its worktree, even with its cwd still in the marker.
  liveSession(f, 'sess-dead-0002', { pid: 900013, start: 2222, cwd: deadSession })
  fs.rmSync(path.join(f.procRoot, '900013'), { recursive: true, force: true })
  const r = sweep(mine, old(f))
  assert.ok(r.kept.some((k) => k.name === 'feat-mine' && k.reason === 'it is the directory of this session'))
  assert.ok(r.kept.some((k) => k.name === 'feat-session' && k.reason === 'in use'))
  assert.ok(r.kept.some((k) => k.name === 'feat-process' && k.reason === 'in use'))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch).sort(), ['feat-dead', 'feat-free'])
  assert.equal(fs.existsSync(free), false)
  assert.equal(fs.existsSync(deadSession), false)
})

test('R6: a mark without cwd, from the older version, is read without error and counts only by its process', (t) => {
  const f = fixture(t)
  fs.mkdirSync(f.procRoot)
  const wt = addWorktree(f, 'legacy', 'feat-legacy')
  liveSession(f, 'sess-legacy-1', { pid: 900021, start: 3030 })
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-legacy'])
  assert.equal(fs.existsSync(wt), false)
})

test('R5: the checkout fast-forwards when it is clean on main and no other session works in it', (t) => {
  const f = fixture(t)
  advanceOrigin(f, 'new.txt')
  const r = sweep(f.dir, opts(f))
  assert.equal(r.checkout.advanced, true)
  assert.equal(r.checkout.behind, 1)
  assert.equal(fs.existsSync(path.join(f.dir, 'new.txt')), true)
  assert.equal(git(f.dir, 'rev-parse', 'HEAD'), git(f.dir, 'rev-parse', 'origin/main'))
})

test('R5: it does not move when dirty, on another branch, or with another session in it, and says why', (t) => {
  const dirty = fixture(t)
  advanceOrigin(dirty, 'a.txt')
  fs.writeFileSync(path.join(dirty.dir, 'scratch.txt'), 'untracked\n')
  const d = sweep(dirty.dir, opts(dirty))
  assert.equal(d.checkout.advanced, false)
  assert.match(d.checkout.reason, /uncommitted/)
  assert.match(linesOf(d), /main is 1 commit\(s\) behind and did not advance/)

  const branch = fixture(t)
  advanceOrigin(branch, 'b.txt')
  git(branch.dir, 'checkout', '-q', '-b', 'work')
  const b = sweep(branch.dir, opts(branch))
  assert.equal(b.checkout.advanced, false)
  assert.match(b.checkout.reason, /is on work, not on main/)

  const other = fixture(t)
  advanceOrigin(other, 'c.txt')
  fs.mkdirSync(other.procRoot)
  fakeProcess(other.procRoot, 900030, { comm: 'claude', start: 6060 })
  pointCwd(other.procRoot, 900030, other.dir)
  const o = sweep(other.dir, opts(other))
  assert.equal(o.checkout.advanced, false)
  assert.match(o.checkout.reason, /another session/)
})

test('R5: the sweeping session does not count as another: its own claude process may have its cwd in the checkout', (t) => {
  const f = fixture(t)
  advanceOrigin(f, 'self.txt')
  fs.mkdirSync(f.procRoot)
  fakeProcess(f.procRoot, process.pid, { comm: 'node', ppid: 900040 })
  fakeProcess(f.procRoot, 900040, { comm: 'claude', start: 7070 })
  pointCwd(f.procRoot, 900040, f.dir)
  const r = sweep(f.dir, opts(f))
  assert.equal(r.checkout.advanced, true)
})

test('R1: a local merge into main that is not pushed removes nothing; after the push it goes', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'local', 'feat-local')
  commitIn(wt, 'local.txt', 'local\n', 'local work')
  git(f.dir, 'merge', '-q', '--no-ff', '-m', 'merge locally', 'feat-local')
  const before = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(wt), true)
  assert.ok(before.kept.some((k) => k.name === 'feat-local' && k.reason === 'unmerged'))
  git(f.dir, 'push', '-q', 'origin', 'main')
  const after = sweep(f.dir, old(f))
  assert.deepEqual(after.removed.worktrees.map((w) => w.branch), ['feat-local'])
})

test('R1: with a remote that has no origin/HEAD, origin/main or origin/master, nothing is removed and the line says so', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'stranded', 'feat-stranded')
  const empty = path.join(f.base, 'empty.git')
  git(f.base, 'init', '-q', '--bare', empty)
  git(f.dir, 'remote', 'set-url', 'origin', empty)
  const r = sweep(f.dir, old(f))
  assert.equal(r.reference.name, null)
  assert.equal(fs.existsSync(wt), true)
  assert.deepEqual(r.removed, { worktrees: [], branches: [], remote: [] })
  assert.match(linesOf(r), /cannot find origin\/HEAD, origin\/main or origin\/master, so nothing was removed/)
})

test('R1: without a remote there is no fetch and no fetch line; the reference is the local main', (t) => {
  const f = fixture(t, { remote: false })
  const wt = addWorktree(f, 'local-only', 'feat-local-only')
  const r = sweep(f.dir, old(f))
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-local-only'])
  assert.equal(fs.existsSync(wt), false)
  assert.equal(r.reference.name, 'main')
  assert.equal(r.reference.fetched, false)
  assert.equal(r.reference.fetchError, null)
  assert.doesNotMatch(linesOf(r), /could not fetch/)
})

test('R1: a fetch that fails does not stop the sweep: it uses the last fetch and says so', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'offline', 'feat-offline')
  git(f.dir, 'remote', 'set-url', 'origin', path.join(f.base, 'missing.git'))
  const r = sweep(f.dir, old(f))
  assert.equal(r.reference.fetched, false)
  assert.ok(r.reference.fetchError)
  assert.equal(fs.existsSync(wt), false)
  assert.match(linesOf(r), /could not fetch origin/)
})

test('R1: with --no-fetch (fetch: false) there is no fetch attempt and no fetch line', (t) => {
  const f = fixture(t)
  addWorktree(f, 'quiet', 'feat-quiet')
  const r = sweep(f.dir, old(f, { fetch: false }))
  assert.equal(r.reference.fetched, false)
  assert.equal(r.reference.fetchError, null)
  assert.doesNotMatch(linesOf(r), /could not fetch/)
})

test('R3 a and R8: protected names (staging, gh-pages, release, hotfix) stay, local and remote', (t) => {
  const f = fixture(t)
  for (const name of ['staging', 'gh-pages', 'release/1.0', 'hotfix/x']) git(f.dir, 'branch', name)
  git(f.dir, 'push', '-q', 'origin', 'staging', 'gh-pages')
  const r = sweep(f.dir, old(f))
  const names = branchNames(f.dir)
  for (const name of ['staging', 'gh-pages', 'release/1.0', 'hotfix/x']) assert.ok(names.includes(name), name)
  assert.ok(git(f.origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').includes('staging'))
  assert.deepEqual(r.removed.remote, [])
  assert.ok(r.kept.some((k) => k.kind === 'remote' && k.name === 'staging' && k.reason === 'protected'))
})

test('R3 a and R8: a branch published to origin stays locally; without a push grant its remote command is listed once', (t) => {
  const f = fixture(t)
  git(f.dir, 'branch', 'feat-pub')
  git(f.dir, 'push', '-q', 'origin', 'feat-pub')
  const first = sweep(f.dir, old(f))
  assert.ok(branchNames(f.dir).includes('feat-pub'))
  assert.ok(first.kept.some((k) => k.kind === 'branch' && k.name === 'feat-pub' && k.reason === 'published on origin'))
  assert.match(linesOf(first), /git push origin --delete feat-pub/)
  assert.deepEqual(first.removed.remote, [])
  assert.equal(sweep(f.dir, old(f)).line, null)
})

test('R8: with a push grant of the session, a merged remote branch goes; the local one goes on the next sweep', (t) => {
  const f = fixture(t)
  const session = 'sess-push-0001'
  const configDir = grantPush(f, session)
  git(f.dir, 'branch', 'feat-gone')
  git(f.dir, 'push', '-q', 'origin', 'feat-gone')
  const r = sweep(f.dir, old(f, { sessionId: session, configDir }))
  assert.deepEqual(r.removed.remote, [{ name: 'feat-gone' }])
  assert.equal(git(f.origin, 'branch', '--list', 'feat-gone'), '')
  const next = sweep(f.dir, old(f, { sessionId: session, configDir }))
  assert.equal(branchNames(f.dir).includes('feat-gone'), false)
  assert.ok(next.removed.branches.some((b) => b.name === 'feat-gone'))
})

test('R8: a branch pushed today with no commit of its own stays while its tracking ref is recent, and goes a day later', (t) => {
  const f = fixture(t)
  const session = 'sess-push-0002'
  const configDir = grantPush(f, session)
  git(f.dir, 'branch', 'fresh')
  git(f.dir, 'push', '-q', 'origin', 'fresh')
  const today = sweep(f.dir, opts(f, { sessionId: session, configDir }))
  assert.deepEqual(today.removed.remote, [])
  assert.ok(today.kept.some((k) => k.kind === 'remote' && k.name === 'fresh' && k.reason === 'recent'))
  const later = sweep(f.dir, old(f, { sessionId: session, configDir }))
  assert.deepEqual(later.removed.remote, [{ name: 'fresh' }])
})

test('R8: a branch that reached main by a merge commit goes in the sweep after the push of main, even with one reflog entry from today', (t) => {
  const f = fixture(t)
  const session = 'sess-push-0003'
  const configDir = grantPush(f, session)
  git(f.dir, 'checkout', '-q', '-b', 'feat-m')
  commitIn(f.dir, 'm.txt', 'm\n', 'feat-m work')
  git(f.dir, 'push', '-q', 'origin', 'feat-m')
  git(f.dir, 'checkout', '-q', 'main')
  git(f.dir, 'merge', '-q', '--no-ff', '-m', 'merge feat-m', 'feat-m')
  git(f.dir, 'push', '-q', 'origin', 'main')
  const r = sweep(f.dir, opts(f, { sessionId: session, configDir }))
  assert.deepEqual(r.removed.remote, [{ name: 'feat-m' }])
})

test('R10: an unmerged worktree is named once per tip, and again when its tip moves', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'unm', 'feat-unm')
  commitIn(wt, 'u.txt', 'u\n', 'unmerged work')
  const first = sweep(f.dir, opts(f))
  assert.match(linesOf(first), /did not touch 1 unmerged: feat-unm/)
  assert.equal(sweep(f.dir, opts(f)).line, null)
  commitIn(wt, 'v.txt', 'v\n', 'more work')
  assert.match(linesOf(sweep(f.dir, opts(f))), /feat-unm/)
})

test('R10: the line in Spanish, with the counts of removed worktrees and branches', (t) => {
  const f = fixture(t)
  addWorktree(f, 'es', 'feat-es')
  const r = sweep(f.dir, old(f, { spanish: true }))
  assert.match(r.line, /^Higiene de git: quité 1 worktree\(s\) y 1 rama\(s\) que main ya contiene/)
})

test('--dry-run changes nothing: the worktree, the branch and the marks stay as they were', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'dry', 'feat-dry')
  const unmerged = addWorktree(f, 'dry-unm', 'feat-dry-unm')
  commitIn(unmerged, 'x.txt', 'x\n', 'unmerged')
  const r = sweep(f.dir, old(f, { dryRun: true }))
  assert.equal(r.dryRun, true)
  assert.deepEqual(r.removed.worktrees.map((w) => w.branch), ['feat-dry'])
  assert.match(linesOf(r), /feat-dry-unm/)
  assert.equal(fs.existsSync(wt), true)
  assert.equal(branchNames(f.dir).includes('feat-dry'), true)
  assert.equal(fs.existsSync(path.join(f.sharedDir, 'hygiene')), false)
})

test('without /proc the line says so, and the removal still happens', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'after', 'feat-after')
  const r = sweep(f.dir, old(f))
  assert.equal(fs.existsSync(wt), false)
  assert.match(linesOf(r), /without \/proc/)
})

test('R5: the checkout on another branch: git branch -d refuses, and update-ref removes only the tip checked', (t) => {
  const f = fixture(t)
  git(f.dir, 'branch', 'work')
  git(f.dir, 'checkout', '-q', '-b', 'old-branch')
  commitIn(f.dir, 'old.txt', 'old\n', 'old work')
  git(f.dir, 'checkout', '-q', 'main')
  git(f.dir, 'merge', '-q', '--no-ff', '-m', 'merge old-branch', 'old-branch')
  git(f.dir, 'push', '-q', 'origin', 'main')
  git(f.dir, 'checkout', '-q', 'work')
  const r = sweep(f.dir, old(f))
  assert.ok(r.removed.branches.some((b) => b.name === 'old-branch'))
  assert.equal(branchNames(f.dir).includes('old-branch'), false)
  assert.equal(branchNames(f.dir).includes('work'), true)
})

test('removeMergedWorktree (R7): a delegate worktree merged into the work branch of the checkout goes with its branch', (t) => {
  const f = fixture(t, { remote: false })
  git(f.dir, 'checkout', '-q', '-b', 'feature')
  const wt = addWorktree(f, 'agent-1', 'worktree-agent-1')
  commitIn(wt, 'agent.txt', 'agent\n', 'agent work')
  git(f.dir, 'merge', '-q', '--no-ff', '-m', 'merge agent', 'worktree-agent-1')
  const r = removeMergedWorktree(f.dir, wt, { env: {} })
  assert.equal(r.removed, true, r.reason)
  assert.equal(r.reason, null)
  assert.equal(r.branchRemoved, true)
  assert.equal(fs.existsSync(wt), false)
  assert.equal(branchNames(f.dir).includes('worktree-agent-1'), false)
})

test('removeMergedWorktree (R7): the same with an unpushed local main', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'agent-2', 'worktree-agent-2')
  commitIn(wt, 'agent2.txt', 'agent\n', 'agent work')
  git(f.dir, 'merge', '-q', '--no-ff', '-m', 'merge agent 2', 'worktree-agent-2')
  const r = removeMergedWorktree(f.dir, wt, { env: {} })
  assert.equal(r.removed, true, r.reason)
  assert.equal(r.branchRemoved, true)
  assert.equal(fs.existsSync(wt), false)
})

test('removeMergedWorktree (R7): a dirty worktree and one with an ignored .env stay, and say why', (t) => {
  const f = fixture(t)
  const dirty = addWorktree(f, 'agent-3', 'worktree-agent-3')
  fs.writeFileSync(path.join(dirty, 'half.txt'), 'half\n')
  const envWt = addWorktree(f, 'agent-4', 'worktree-agent-4')
  fs.writeFileSync(path.join(envWt, '.env'), 'SECRET=1\n')
  const a = removeMergedWorktree(f.dir, dirty, { env: {} })
  assert.equal(a.removed, false)
  assert.match(a.reason, /uncommitted/)
  assert.equal(fs.existsSync(dirty), true)
  const b = removeMergedWorktree(f.dir, envWt, { env: {} })
  assert.equal(b.removed, false)
  assert.match(b.reason, /\.env/)
  assert.equal(fs.existsSync(envWt), true)
})

test('R2 b (issue 373): removeMergedWorktree removes a worktree whose only ignored content is .aether/tmp/x', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'agent-tmp', 'worktree-agent-tmp')
  fs.mkdirSync(path.join(wt, '.aether', 'tmp'), { recursive: true })
  fs.writeFileSync(path.join(wt, '.aether', 'tmp', 'x'), 'scratch\n')
  git(f.dir, 'merge', '-q', '--ff-only', 'worktree-agent-tmp')
  const r = removeMergedWorktree(f.dir, wt, { env: {} })
  assert.equal(r.removed, true, r.reason)
  assert.equal(r.branchRemoved, true)
  assert.equal(fs.existsSync(wt), false)
})

test('R2 b (issue 372): removeMergedWorktree removes a worktree with the Godot cache, and keeps one whose .godot/ holds the export credentials', (t) => {
  const f = fixture(t)
  const cache = addWorktree(f, 'agent-godot', 'worktree-agent-godot')
  godotCache(cache)
  const gone = removeMergedWorktree(f.dir, cache, { env: {} })
  assert.equal(gone.removed, true, gone.reason)
  assert.equal(fs.existsSync(cache), false)
  const keys = addWorktree(f, 'agent-keys', 'worktree-agent-keys')
  const file = godotCache(keys, { credentials: true })
  const kept = removeMergedWorktree(f.dir, keys, { env: {} })
  assert.equal(kept.removed, false)
  assert.equal(kept.reason, 'ignored files: .godot/export_credentials.cfg')
  assert.equal(fs.existsSync(file), true)
})

test('removeMergedWorktree (R7): a worktree whose HEAD is not in the checkout HEAD stays', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'agent-5', 'worktree-agent-5')
  commitIn(wt, 'five.txt', 'five\n', 'not merged')
  const r = removeMergedWorktree(f.dir, wt, { env: {} })
  assert.equal(r.removed, false)
  assert.match(r.reason, /not in the checkout HEAD/)
  assert.equal(fs.existsSync(wt), true)
})

test('removeMergedWorktree (R7): a dry run reports what it would remove and removes nothing', (t) => {
  const f = fixture(t)
  const wt = addWorktree(f, 'agent-6', 'worktree-agent-6')
  git(f.dir, 'merge', '-q', '--ff-only', 'worktree-agent-6')
  const r = removeMergedWorktree(f.dir, wt, { dryRun: true, env: {} })
  assert.equal(r.removed, true)
  assert.equal(fs.existsSync(wt), true)
  assert.equal(branchNames(f.dir).includes('worktree-agent-6'), true)
})

// Spec 036 R12 and spec 062 R9 b: the PostToolUse path loads neither guard.js nor git-hygiene.js until a Bash command lands work.
const LIB = path.join(__dirname, '..', 'plugins', 'aether', 'lib')
function loadedInChild(modules, file) {
  const script = [
    `require(${JSON.stringify(path.join(LIB, file))})`,
    `const loaded = Object.keys(require.cache).map((p) => p.replace(/\\\\/g, '/'))`,
    `const hit = ${JSON.stringify(modules)}.filter((m) => loaded.some((p) => p.endsWith('lib/' + m)))`,
    'if (hit.length) { console.error("loaded: " + hit.join(", ")); process.exit(1) }',
  ].join('; ')
  return spawnSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), encoding: 'utf8' })
}

test('requiring continuity-posttool.js loads neither guard.js nor git-hygiene.js', () => {
  const r = loadedInChild(['guard.js', 'git-hygiene.js'], 'continuity-posttool.js')
  assert.equal(r.status, 0, r.stderr)
})

test('requiring git-hygiene.js does not load guard.js', () => {
  const r = loadedInChild(['guard.js'], 'git-hygiene.js')
  assert.equal(r.status, 0, r.stderr)
})

test('landsWork is true for a push or a merge to main, and false for git status', (t) => {
  const { landsWork } = require('../plugins/aether/lib/git-hygiene.js')
  const cwd = tempDir(t, 'hyg-lands-')
  assert.equal(landsWork('git push origin main', cwd, {}), true)
  assert.equal(landsWork('git status', cwd, {}), false)
})
