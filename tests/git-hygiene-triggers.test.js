'use strict'

// Spec 062, git hygiene triggers: the sweep runs at approve (R7), at a session start (R9 a) and after a push or a merge to
// main (R9 b), and the session's directory is kept in its mark (R6). Every repository is a throwaway one with a bare
// remote; the data folder, the shared folder and /proc are temporary folders, and no network is used.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, makeRepo, tempDir, runBin, compile, commitIn } = require('./helpers.js')
const task = require('../plugins/aether/lib/delegate-task.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const wt = require('../plugins/aether/lib/worktrees.js')
const run = require('../plugins/aether/lib/run.js')
const { approve } = require('../plugins/aether/lib/delegate-approve.js')
const { markSession, markerFile, readMark, touchSession } = require('../plugins/aether/lib/session.js')
const { main } = require('../plugins/aether/lib/session-start.js')
const { posttool } = require('../plugins/aether/lib/continuity-posttool.js')
const { task: planTask, plan } = require('./plan-fixtures.js')

const AUTONOMY = path.join(PLUGIN, 'bin', 'aether-autonomy')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const OWNS = 'AETHER-OWNS: src/**\n'
const SESSION = 'sess-approve-1'
const MERGE_QUOTE = 'apruebo merge a main en todas las futuras ocasiones'
const LEAD = 'hyg-lead-1'
const ENGLISH = { LANG: 'en_US.UTF-8' }
const DAY = 24 * 60 * 60 * 1000

function brief(id, more = '') {
  return `AETHER-TASK: ${id}\n${more}Do the work.`
}

// The launch of a Claude delegate, as the delegate tests begin it.
function world(t, cwd) {
  const dataDir = tempDir(t, 'aether-data-')
  let n = 0
  const deps = {
    dataDir,
    cwd,
    now: () => 1000 + (n += 1),
    settings: NATIVE,
    newId: () => `gen-${n}`,
    pickPair: async () => ({ pick: null, quota: [] }),
  }
  return { dataDir, deps }
}

const call = (prompt) => ({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt } })

// A repository on feature/x (makeRepo) whose main is pushed to a bare origin, with origin/HEAD at main.
function repoWithOrigin(t) {
  const repo = makeRepo(t)
  const origin = path.join(tempDir(t, 'hyg-origin-'), 'origin.git')
  const init = spawnSync('git', ['init', '-q', '--bare', origin], { encoding: 'utf8' })
  assert.equal(init.status, 0, init.stderr)
  assert.equal(spawnSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: origin, encoding: 'utf8' }).status, 0)
  repo.git('remote', 'add', 'origin', origin)
  repo.git('push', '-q', '-u', 'origin', 'main')
  repo.git('remote', 'set-head', 'origin', 'main')
  return { repo, origin }
}

// Moves origin's main forward from a second clone, so the local origin/main is behind until a fetch.
function advanceOrigin(t, origin) {
  const other = path.join(tempDir(t, 'hyg-other-'), 'clone')
  const clone = spawnSync('git', ['clone', '-q', '-b', 'main', origin, other], { encoding: 'utf8' })
  assert.equal(clone.status, 0, clone.stderr)
  const git = (...args) => spawnSync('git', args, { cwd: other, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Aether Test', GIT_AUTHOR_EMAIL: 'aether-test@example.invalid', GIT_COMMITTER_NAME: 'Aether Test', GIT_COMMITTER_EMAIL: 'aether-test@example.invalid' } })
  fs.writeFileSync(path.join(other, 'advanced.txt'), 'advanced\n')
  git('add', 'advanced.txt')
  git('commit', '-q', '-m', 'advance')
  assert.equal(git('push', '-q', 'origin', 'main').status, 0)
}

// The local reference of origin's main, as the sweep reads it.
const remoteMainOf = (repo) => repo.git('rev-parse', 'refs/remotes/origin/main')

// A side branch with one commit, the way a Claude delegate's worktree holds its edit.
function sideWorktree(t, repo, file, content) {
  const dir = path.join(tempDir(t, 'aether-side-'), 'wt')
  repo.git('worktree', 'add', '-q', '-b', `side/${path.basename(file).replace(/\W/g, '')}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, dir)
  commitIn(repo, dir, file, content, 'delegate edit')
  return dir
}

function packageJson(pass) {
  const body = pass
    ? "require('fs').writeFileSync('marker.txt','ok')"
    : "require('fs').writeFileSync('marker.txt','fail'); process.exit(1)"
  return JSON.stringify({ scripts: { test: `node -e ${JSON.stringify(body)}` } }) + '\n'
}

function commitPackage(repo, pass) {
  fs.writeFileSync(path.join(repo.dir, 'package.json'), packageJson(pass))
  repo.git('add', 'package.json')
  repo.git('commit', '-q', '-m', 'test script')
}

// A branch and worktree that carry one commit and are merged into the checkout's branch with a merge commit, so main holds
// their work and their own commit is not their creation. A worktree like this one is old enough for the sweep to take.
function mergedWorktree(t, repo, name, { push = false } = {}) {
  const dir = path.join(tempDir(t, 'hyg-merged-'), name)
  repo.git('worktree', 'add', '-q', '-b', `feat/${name}`, dir, 'main')
  commitIn(repo, dir, `${name}.txt`, `${name}\n`, `work ${name}`)
  repo.git('merge', '-q', '--no-ff', '--no-edit', `feat/${name}`)
  if (push) repo.git('push', '-q', 'origin', 'main')
  return dir
}

function fakeProc(root, procs) {
  for (const [pid, { comm, ppid, start }] of Object.entries(procs)) {
    const dir = path.join(root, pid)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'stat'), [pid, `(${comm})`, 'S', ppid, ...Array(17).fill('0'), start, '0'].join(' ') + '\n')
  }
}

function verdictsOf(dataDir, id) {
  return log.readEntries(dataDir, { task: id }).filter((entry) => entry.kind === 'verdict')
}

// The environment of an approve: its data folder, a shared folder of its own, and the English locale.
function approveEnv(t, dataDir, extra = {}) {
  return { AETHER_DATA_DIR: dataDir, AETHER_SHARED_DIR: tempDir(t, 'aether-shared-'), ...ENGLISH, ...extra }
}

// The registry of this session's merge-main grant, as the approve tests give it.
function grantMergeMain(t, repo) {
  const config = tempDir(t, 'aether-claude-')
  const folder = path.join(config, 'projects', '-repo')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, `${SESSION}.jsonl`), `${JSON.stringify({ type: 'user', isSidechain: false, origin: { kind: 'human' }, entrypoint: 'sdk-cli', timestamp: '2026-10-09T19:32:31.611Z', message: { role: 'user', content: MERGE_QUOTE } })}\n`)
  const env = { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: SESSION }
  const grant = runBin(AUTONOMY, ['grant', '--class', 'merge-main', '--quote', MERGE_QUOTE], repo.dir, env)
  assert.equal(grant.status, 0, grant.stdout + grant.stderr)
  return env
}

// ---- R6: the session's directory in its mark ------------------------------------------------------------------------

test('R6: touchSession keeps the folder it is given, and a mark without one is read and touched without error', (t) => {
  const data = tempDir(t, 'aether-data-')
  markSession(data, LEAD, 1000, { repo: '/some/repo' })
  assert.equal(touchSession(data, LEAD, 2000, { cwd: '/some/repo/.claude/worktrees/x' }), true)
  let mark = readMark(data, LEAD)
  assert.equal(mark.cwd, '/some/repo/.claude/worktrees/x')
  assert.equal(mark.lastActivity, 2000)

  // A call without the folder keeps the one the mark has, and a mark written by an older version has none.
  assert.equal(touchSession(data, LEAD, 3000), true)
  assert.equal(readMark(data, LEAD).cwd, '/some/repo/.claude/worktrees/x')
  markSession(data, LEAD, 4000, { repo: '/some/repo' })
  assert.equal('cwd' in readMark(data, LEAD), false)
  assert.equal(touchSession(data, LEAD, 5000, { cwd: '' }), true, 'an empty folder is not written')
  assert.equal('cwd' in readMark(data, LEAD), false)
  mark = JSON.parse(fs.readFileSync(markerFile(data, LEAD), 'utf8'))
  assert.equal(mark.lastActivity, 5000)
})

// ---- R7: approve ----------------------------------------------------------------------------------------------------

test('R7: approve of a Claude delegate on a work branch removes its worktree and its branch', async (t) => {
  const { repo } = repoWithOrigin(t)
  commitPackage(repo, true)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('claude', OWNS)), deps)
  const side = sideWorktree(t, repo, 'src/a.js', 'from the delegate\n')
  const branch = repo.git('-C', side, 'branch', '--show-current')
  const r = await approve(repo.dir, { task: 'claude', worktree: side, env: approveEnv(t, dataDir) })
  assert.equal(r.approved, true, JSON.stringify(r))
  assert.equal(r.merged, true)
  assert.equal(r.tests, 'passed')
  assert.equal(r.cleanup.removed, true, JSON.stringify(r.cleanup))
  assert.equal(r.cleanup.branchRemoved, true)
  assert.equal(fs.existsSync(side), false, 'the delegate worktree is gone')
  assert.equal(repo.git('branch', '--list', branch), '', 'its branch is gone')
  assert.equal(r.cleanup.sweep, undefined, 'a work branch runs no sweep')
})

test('R7: approve of a Claude delegate merged into an unpushed local main removes the worktree, then runs the sweep', async (t) => {
  const { repo } = repoWithOrigin(t)
  repo.git('switch', '-q', 'main')
  commitPackage(repo, true)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('local-main', OWNS)), deps)
  const side = sideWorktree(t, repo, 'src/a.js', 'onto main\n')
  const branch = repo.git('-C', side, 'branch', '--show-current')
  // The delegate's commit is in the local main's history and not in origin/main, which is what a push would move.
  assert.notEqual(spawnSync('git', ['merge-base', '--is-ancestor', repo.git('-C', side, 'rev-parse', 'HEAD'), 'origin/main'], { cwd: repo.dir }).status, 0)
  const env = approveEnv(t, dataDir, grantMergeMain(t, repo))
  const r = await approve(repo.dir, { task: 'local-main', worktree: side, env })
  assert.equal(r.approved, true, JSON.stringify(r))
  assert.equal(r.merged, true)
  assert.equal(r.branch, 'main')
  assert.equal(r.cleanup.removed, true, JSON.stringify(r.cleanup))
  assert.equal(r.cleanup.branchRemoved, true)
  assert.equal(fs.existsSync(side), false)
  assert.equal(repo.git('branch', '--list', branch), '')
  assert.equal(r.cleanup.sweep.reference.name, 'origin/HEAD', 'the whole sweep ran against the remote main')
  assert.equal(r.cleanup.sweep.checkout.branch, 'main')
  assert.equal(fs.readFileSync(path.join(repo.dir, 'src', 'a.js'), 'utf8'), 'onto main\n')
})

test('R7: approve of an external delegate removes its merged unit and keeps the unit still in flight and the run folder', async (t) => {
  const { repo } = repoWithOrigin(t)
  commitPackage(repo, true)
  const args = compile(repo, plan([planTask(1), planTask(2)], { execution: ['- Test command: `true`'] }))
  const merged = wt.ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, merged.path, 'src/t1/a.js', 'from the unit\n', 'unit edit')
  const inFlight = wt.ensure(repo.dir, args.runId, 'task-2')
  commitIn(repo, inFlight.path, 'src/t2/b.js', 'still working\n', 'unit two work')
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('ext', OWNS)), deps)
  log.appendEntry(dataDir, {
    kind: 'result', task: 'ext', attempt: 1, session: 's1', time: 5000, ok: true,
    pair: { harness: 'grok', model: 'grok-4.7' }, branch: `aether/${args.runId}/task-1`, worktree: merged.path, checks: { ok: true },
  })
  const r = await approve(repo.dir, { task: 'ext', env: approveEnv(t, dataDir) })
  assert.equal(r.approved, true, JSON.stringify(r))
  assert.equal(r.merged, true, JSON.stringify(r))
  assert.equal(r.tests, 'passed')
  assert.ok(r.cleanup, 'cleanup is in the output')
  assert.equal(fs.existsSync(merged.path), false, JSON.stringify(r.cleanup))
  assert.equal(fs.existsSync(inFlight.path), true, 'the unit still in flight stays')
  assert.equal(fs.existsSync(run.runDir(repo.dir, args.runId)), true, 'the run folder stays')
  assert.equal(fs.readFileSync(path.join(repo.dir, 'src', 't1', 'a.js'), 'utf8'), 'from the unit\n')
})

test('R7: approve removes nothing and adds no cleanup when the tests are red', async (t) => {
  const { repo } = repoWithOrigin(t)
  commitPackage(repo, false)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('red', OWNS)), deps)
  const side = sideWorktree(t, repo, 'src/a.js', 'kept\n')
  const branch = repo.git('-C', side, 'branch', '--show-current')
  const r = await approve(repo.dir, { task: 'red', worktree: side, env: approveEnv(t, dataDir) })
  assert.equal(r.merged, true)
  assert.equal(r.tests, 'failed')
  assert.equal('cleanup' in r, false)
  assert.equal(fs.existsSync(side), true, 'the worktree stays')
  assert.notEqual(repo.git('branch', '--list', branch), '', 'the branch stays')
})

test('R7: approve keeps the worktree and says why when an ignored .env is in it', async (t) => {
  const { repo } = repoWithOrigin(t)
  fs.writeFileSync(path.join(repo.dir, '.gitignore'), '.env\n')
  repo.git('add', '.gitignore')
  repo.git('commit', '-q', '-m', 'ignore env')
  commitPackage(repo, true)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('env', OWNS)), deps)
  const side = sideWorktree(t, repo, 'src/a.js', 'with env\n')
  fs.writeFileSync(path.join(side, '.env'), 'SECRET=1\n')
  const r = await approve(repo.dir, { task: 'env', worktree: side, env: approveEnv(t, dataDir) })
  assert.equal(r.merged, true, JSON.stringify(r))
  assert.equal(r.tests, 'passed')
  assert.equal(r.cleanup.removed, false)
  assert.match(r.cleanup.reason, /ignored files: \.env/)
  assert.equal(fs.existsSync(path.join(side, '.env')), true, 'the .env is not deleted')
})

test('R7: approve with a dirty worktree is refused before the merge, and the worktree stays', async (t) => {
  const { repo } = repoWithOrigin(t)
  commitPackage(repo, true)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('dirty', OWNS)), deps)
  const side = sideWorktree(t, repo, 'src/a.js', 'committed\n')
  fs.writeFileSync(path.join(side, 'src', 'b.js'), 'not committed\n')
  const before = repo.git('rev-parse', 'HEAD')
  const r = await approve(repo.dir, { task: 'dirty', worktree: side, env: approveEnv(t, dataDir) })
  assert.equal(r.approved, false)
  assert.equal(r.merged, false)
  assert.match(r.reason, /not committed/)
  assert.equal('cleanup' in r, false)
  assert.equal(repo.git('rev-parse', 'HEAD'), before)
  assert.equal(fs.existsSync(path.join(side, 'src', 'b.js')), true, 'the worktree keeps its work')
})

test('R7: approve does not remove the worktree of an earlier attempt of the same task', async (t) => {
  const { repo } = repoWithOrigin(t)
  commitPackage(repo, true)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('again', OWNS)), deps)
  const earlier = sideWorktree(t, repo, 'src/old.js', 'attempt one\n')
  const current = sideWorktree(t, repo, 'src/a.js', 'attempt two\n')
  const r = await approve(repo.dir, { task: 'again', worktree: current, env: approveEnv(t, dataDir) })
  assert.equal(r.merged, true, JSON.stringify(r))
  assert.equal(r.cleanup.removed, true)
  assert.equal(fs.existsSync(current), false)
  assert.equal(fs.existsSync(earlier), true, 'the earlier attempt keeps its worktree')
})

test('R7: a task declared infeasible keeps its worktree', async (t) => {
  const { repo } = repoWithOrigin(t)
  commitPackage(repo, true)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(brief('nope', OWNS)), deps)
  const side = sideWorktree(t, repo, 'src/a.js', 'unfinished\n')
  const verdict = await task.verdict({ task: 'nope', verdict: 'infeasible', reason: 'cannot be done here', worktree: side }, { dataDir, cwd: repo.dir })
  assert.equal(verdict.ok, true, JSON.stringify(verdict))
  assert.equal(fs.existsSync(side), true, 'the worktree of an infeasible task stays')
})

// ---- R9 a: the session start --------------------------------------------------------------------------------------

// A Lead session of the repository on main, with a fake claude process that owns the session.
function leadWorld(t, repo, data) {
  const proc = tempDir(t, 'aether-proc-')
  fakeProc(proc, { 1: { comm: 'init', ppid: 0, start: 1 }, 300: { comm: 'claude', ppid: 1, start: 4242 }, 301: { comm: 'node', ppid: 300, start: 4243 } })
  const env = { ...process.env, ...ENGLISH, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: data, AETHER_SHARED_DIR: tempDir(t, 'aether-shared-'), CLAUDE_CONFIG_DIR: tempDir(t, 'aether-config-') }
  delete env.LC_ALL
  delete env.LC_MESSAGES
  delete env.CLAUDE_ENV_FILE
  const start = (session, source = 'startup', agent = 'aether:lead') => {
    let out = ''
    main({
      input: { hook_event_name: 'SessionStart', session_id: session, source, agent_type: agent },
      env, cwd: repo.dir, procRoot: proc, from: 301, stdout: { write: (s) => { out += s } },
    })
    return out === '' ? null : JSON.parse(out)
  }
  return { env, start, proc }
}

test('R9 a: a Lead session start sweeps once per stamp and puts the line in systemMessage and in the context', (t) => {
  const { repo } = repoWithOrigin(t)
  repo.git('switch', '-q', 'main')
  const data = tempDir(t, 'aether-data-')
  const lead = leadWorld(t, repo, data)
  const first = mergedWorktree(t, repo, 'done-one', { push: true })
  const firstOut = lead.start(LEAD)
  assert.ok(firstOut, 'the start prints its output')
  assert.equal(fs.existsSync(first), false, 'the merged worktree is removed')
  const expected = 'Git hygiene: removed 1 worktree(s) and 1 branch(es) that main already contains'
  assert.ok(firstOut.systemMessage.includes(expected), firstOut.systemMessage)
  assert.ok(firstOut.hookSpecificOutput.additionalContext.includes(expected))
  assert.equal(fs.readdirSync(path.join(data, 'sweep')).filter((name) => name.endsWith('-hygiene.json')).length, 1, 'the stamp is written')

  // A second merged worktree within 10 minutes: the stamp is not due, so nothing is swept and no line is given.
  const second = mergedWorktree(t, repo, 'done-two', { push: true })
  const secondOut = lead.start(LEAD)
  assert.equal(fs.existsSync(second), true, 'no sweep inside the stamp interval')
  assert.doesNotMatch(secondOut?.systemMessage ?? '', /Git hygiene/)
})

test('R9 a: a session that is not a Lead of Aether gets no sweep: no fetch, no stamp, no line', (t) => {
  const { repo, origin } = repoWithOrigin(t)
  repo.git('switch', '-q', 'main')
  const data = tempDir(t, 'aether-data-')
  const lead = leadWorld(t, repo, data)
  const merged = mergedWorktree(t, repo, 'stays', { push: true })
  advanceOrigin(t, origin)
  const before = remoteMainOf(repo)
  const out = lead.start('hyg-plain-1', 'startup', 'general-purpose')
  assert.equal(out, null, 'a plain session prints nothing from the hygiene')
  assert.equal(remoteMainOf(repo), before, 'no fetch ran')
  assert.equal(fs.existsSync(merged), true, 'nothing is removed')
  assert.equal(fs.existsSync(path.join(data, 'sweep')), false, 'no stamp is written')
})

// ---- R9 b: after a push or a merge to main --------------------------------------------------------------------------

test('R9 b: the PostToolUse of a git push in a Lead session runs the sweep and gives its line', (t) => {
  const { repo } = repoWithOrigin(t)
  repo.git('switch', '-q', 'main')
  const data = tempDir(t, 'aether-data-')
  markSession(data, LEAD, Date.now(), { repo: repo.dir })
  const merged = mergedWorktree(t, repo, 'pushed', { push: true })
  const ctx = { env: { ...process.env, ...ENGLISH }, home: tempDir(t, 'aether-home-'), dataDir: data }
  const out = posttool({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git push origin main' }, cwd: repo.dir, session_id: LEAD }, ctx)
  assert.ok((out?.additionalContext ?? '').includes('Git hygiene: removed 1 worktree(s) and 1 branch(es)'), JSON.stringify(out))
  assert.equal(fs.existsSync(merged), false)
})

test('R9 b: the PostToolUse of a git status runs no sweep', (t) => {
  const { repo } = repoWithOrigin(t)
  repo.git('switch', '-q', 'main')
  const data = tempDir(t, 'aether-data-')
  markSession(data, LEAD, Date.now(), { repo: repo.dir })
  const merged = mergedWorktree(t, repo, 'status', { push: true })
  const ctx = { env: { ...process.env, ...ENGLISH }, home: tempDir(t, 'aether-home-'), dataDir: data }
  const out = posttool({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: repo.dir, session_id: LEAD }, ctx)
  assert.doesNotMatch(out?.additionalContext ?? '', /Git hygiene/)
  assert.equal(fs.existsSync(merged), true, 'the merged worktree stays')
})

test('R9 b: in a plain session the PostToolUse of a git push does not fetch, write a stamp or give a line', (t) => {
  const { repo, origin } = repoWithOrigin(t)
  repo.git('switch', '-q', 'main')
  const data = tempDir(t, 'aether-data-')
  const merged = mergedWorktree(t, repo, 'plain', { push: true })
  advanceOrigin(t, origin)
  const before = remoteMainOf(repo)
  const ctx = { env: { ...process.env, ...ENGLISH }, home: tempDir(t, 'aether-home-'), dataDir: data }
  const out = posttool({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git push origin main' }, cwd: repo.dir, session_id: 'hyg-plain-2' }, ctx)
  assert.doesNotMatch(out?.additionalContext ?? '', /Git hygiene/)
  assert.equal(remoteMainOf(repo), before, 'no fetch ran')
  assert.equal(fs.existsSync(merged), true, 'nothing is removed')
  assert.equal(fs.existsSync(path.join(data, 'sweep')), false, 'no stamp is written')
})
