'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, makeRepo, tempDir, runBin, commitIn, compile } = require('./helpers.js')
const task = require('../plugins/aether/lib/delegate-task.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const wt = require('../plugins/aether/lib/worktrees.js')
const run = require('../plugins/aether/lib/run.js')
const { task: planTask, plan } = require('./plan-fixtures.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-delegate')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const NO_WORKTREE = 'approve needs the worktree of the attempt (--worktree) or the checks of its result'
const READ_ONLY = 'the Owns is corrected only on a task that edits; judge this one with aether-delegate verdict'
const OWNS = 'AETHER-OWNS: src/a/**\n'
const PASS_TESTS = 'AETHER-TESTS: node -e "process.exit(0)"\n'
const CORRECTED = ['--owns', 'src/b/**', '--owns-reason', 'typo in AETHER-OWNS']
const FIX = { reason: 'typo in AETHER-OWNS', from: ['src/a/**'], to: ['src/b/**'] }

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
const BRIEF = (id, more = '') => `AETHER-TASK: ${id}\n${more}Do the work.`

// A side branch with one commit, the way a Claude delegate's worktree holds its edit.
function sideWorktree(t, repo, file, content) {
  const dir = path.join(tempDir(t, 'aether-side-'), 'wt')
  repo.git('worktree', 'add', '-q', '-b', `side/${path.basename(file).replace(/\W/g, '')}-${Date.now()}`, dir)
  commitIn(repo, dir, file, content, 'delegate edit')
  return dir
}

function approve(repo, dataDir, args) {
  return runBin(BIN, ['approve', ...args], repo.dir, { AETHER_DATA_DIR: dataDir })
}

function verdicts(dataDir, id) {
  return log.readEntries(dataDir, { task: id }).filter((entry) => entry.kind === 'verdict')
}

function refusals(dataDir, id) {
  return log.readEntries(dataDir, { task: id }).filter((entry) => entry.kind === 'approve-refused')
}

test('approve with a corrected Owns closes the task', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('t1', OWNS + PASS_TESTS)), deps)
  const side = sideWorktree(t, repo, 'src/b/x.js', 'moved\n')
  const r = approve(repo, dataDir, ['--task', 't1', '--worktree', side, ...CORRECTED])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, true)
  assert.equal(fs.readFileSync(path.join(repo.dir, 'src', 'b', 'x.js'), 'utf8'), 'moved\n')
  const entries = log.readEntries(dataDir, { task: 't1' })
  const last = entries.at(-1)
  assert.equal(last.kind, 'verdict')
  assert.equal(last.verdict, 'approved')
  assert.deepEqual(last.ownsFix, FIX)
  assert.equal(last.next.kind, 'done', 'the approve closes the ladder: no rise')
  assert.equal(entries.filter((entry) => entry.kind === 'launch').length, 1, 'no new launch')
})

test('a red test refuses the corrected Owns, with the check reason and no merge', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('t2', OWNS + 'AETHER-TESTS: node -e "process.exit(1)"\n')), deps)
  const side = sideWorktree(t, repo, 'src/b/x.js', 'moved\n')
  const before = repo.git('rev-parse', 'HEAD')
  const r = approve(repo, dataDir, ['--task', 't2', '--worktree', side, ...CORRECTED])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, false)
  assert.equal(r.json.merged, false)
  assert.match(r.json.reason, /^checks failed: tests failed: node -e "process\.exit\(1\)" exited 1$/)
  assert.equal(repo.git('rev-parse', 'HEAD'), before)
  assert.equal(verdicts(dataDir, 't2').length, 0)
  assert.equal(refusals(dataDir, 't2').length, 1)
})

test('a file outside the corrected Owns refuses it', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('t3', OWNS + PASS_TESTS)), deps)
  const side = sideWorktree(t, repo, 'src/b/x.js', 'moved\n')
  commitIn(repo, side, 'docs/x.md', 'x\n', 'outside the corrected owns')
  const r = approve(repo, dataDir, ['--task', 't3', '--worktree', side, ...CORRECTED])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, false)
  assert.equal(r.json.merged, false)
  assert.match(r.json.reason, /checks failed: files outside owns: docs\/x\.md/)
  assert.equal(verdicts(dataDir, 't3').length, 0)
})

test('--owns and --owns-reason go together: one alone is refused', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('t4', OWNS + PASS_TESTS)), deps)
  const side = sideWorktree(t, repo, 'src/b/x.js', 'moved\n')
  const onlyOwns = approve(repo, dataDir, ['--task', 't4', '--worktree', side, '--owns', 'src/b/**'])
  assert.equal(onlyOwns.status, 0, onlyOwns.stdout + onlyOwns.stderr)
  assert.equal(onlyOwns.json.approved, false)
  assert.match(onlyOwns.json.reason, /--owns and --owns-reason go together/)
  const onlyReason = approve(repo, dataDir, ['--task', 't4', '--worktree', side, '--owns-reason', 'typo'])
  assert.equal(onlyReason.status, 0, onlyReason.stdout + onlyReason.stderr)
  assert.equal(onlyReason.json.approved, false)
  assert.match(onlyReason.json.reason, /--owns and --owns-reason go together/)
  const verdictOnly = runBin(BIN, ['verdict', '--task', 't4', '--verdict', 'approve', '--worktree', side, '--owns', 'src/b/**'], repo.dir, { AETHER_DATA_DIR: dataDir })
  assert.equal(verdictOnly.status, 0, verdictOnly.stdout + verdictOnly.stderr)
  assert.equal(verdictOnly.json.ok, false)
  assert.match(verdictOnly.json.error, /--owns and --owns-reason go together/)
  assert.equal(verdicts(dataDir, 't4').length, 0)
})

test('a read-only task is refused the corrected Owns with the exact message', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('ro')), deps)
  const r = approve(repo, dataDir, ['--task', 'ro', ...CORRECTED])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, false)
  assert.equal(r.json.merged, false)
  assert.equal(r.json.reason, READ_ONLY)
  assert.equal(verdicts(dataDir, 'ro').length, 0)
})

test('the corrected Owns uses no cached result: no worktree refuses with NO_WORKTREE, and a worktree runs the tests again', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  const counter = path.join(tempDir(t, 'aether-count-'), 'runs.txt')
  const tests = `AETHER-TESTS: node -e "require('fs').appendFileSync('${counter}', 'x')"\n`
  await task.begin(call(BRIEF('t6', OWNS + tests)), deps)
  log.appendEntry(dataDir, {
    kind: 'result', task: 't6', attempt: 1, session: 's1', time: 5000, ok: true, pair: null,
    checks: { kind: 'edits', ok: true, empty: false, outside: [], tests: 'pass', failures: [], reasons: [] },
  })
  const owns = ['src/b/**']
  const missing = await task.verdict({ task: 't6', verdict: 'approve', owns, ownsReason: 'typo' }, deps)
  assert.equal(missing.ok, false)
  assert.equal(missing.error, NO_WORKTREE)
  assert.equal(fs.existsSync(counter), false, 'no test ran without a worktree')
  const side = sideWorktree(t, repo, 'src/b/x.js', 'moved\n')
  const judged = await task.verdict({ task: 't6', verdict: 'approve', worktree: side, owns, ownsReason: 'typo' }, deps)
  assert.equal(judged.ok, true, judged.error)
  assert.equal(fs.readFileSync(counter, 'utf8'), 'x', 'the tests ran once, although the cached result was green')
})

test('verdict --verdict approve with --owns and --owns-reason behaves as approve', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('t7', OWNS + PASS_TESTS)), deps)
  const side = sideWorktree(t, repo, 'src/b/x.js', 'moved\n')
  const r = runBin(BIN, ['verdict', '--task', 't7', '--verdict', 'approve', '--worktree', side, ...CORRECTED], repo.dir, { AETHER_DATA_DIR: dataDir })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.ok, true, JSON.stringify(r.json))
  assert.equal(r.json.verdict, 'approved')
  assert.deepEqual(verdicts(dataDir, 't7').at(-1).ownsFix, FIX)
})

test('the verdict fix takes no --owns: a fix verdict with --owns is refused', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('t8', OWNS + PASS_TESTS)), deps)
  const r = runBin(BIN, ['verdict', '--task', 't8', '--verdict', 'fix', '--finding', 'src/a/x.js: add the case', ...CORRECTED], repo.dir, { AETHER_DATA_DIR: dataDir })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.ok, false)
  assert.match(r.json.error, /--owns is for the approve verdict/)
  assert.equal(verdicts(dataDir, 't8').length, 0)
})

// An external pair's unit (a branch aether/<run>/task-1 with its worktree), as the launch of a delegate on another
// harness leaves it: its run graph carries the Owns of the launch, and the result names the unit.
function externalUnit(t, repo, dataDir, id, files) {
  const args = compile(repo, plan([planTask(1, { owns: '`src/a/**`' })], { execution: ['- Test command: `true`'] }))
  const unit = wt.ensure(repo.dir, args.runId, 'task-1')
  for (const [file, content] of Object.entries(files)) commitIn(repo, unit.path, file, content, 'unit edit')
  log.appendEntry(dataDir, {
    kind: 'result', task: id, attempt: 1, session: 's1', time: 5000, ok: true,
    pair: { harness: 'grok', model: 'grok-4.7' }, branch: `aether/${args.runId}/task-1`, worktree: unit.path, checks: { ok: true },
  })
  return { runId: args.runId, unit }
}

test('an external delegate approved with a corrected Owns merges the file outside the launch Owns (C7, R10, R11)', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('ext-fix', OWNS + PASS_TESTS)), deps)
  externalUnit(t, repo, dataDir, 'ext-fix', { 'src/b/x.js': 'moved\n' })
  const r = approve(repo, dataDir, ['--task', 'ext-fix', ...CORRECTED])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, true, JSON.stringify(r.json))
  assert.equal(fs.readFileSync(path.join(repo.dir, 'src', 'b', 'x.js'), 'utf8'), 'moved\n')
  const last = log.readEntries(dataDir, { task: 'ext-fix' }).at(-1)
  assert.equal(last.kind, 'verdict')
  assert.deepEqual(last.ownsFix, FIX)
  assert.equal(log.readEntries(dataDir, { task: 'ext-fix' }).filter((entry) => entry.kind === 'launch').length, 1, 'no new launch')
})

test('an external delegate file outside the corrected Owns too is still refused, and nothing merges (C7, R11)', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('ext-out', OWNS + PASS_TESTS)), deps)
  externalUnit(t, repo, dataDir, 'ext-out', { 'src/b/x.js': 'moved\n', 'docs/x.md': 'x\n' })
  const before = repo.git('rev-parse', 'HEAD')
  const r = approve(repo, dataDir, ['--task', 'ext-out', ...CORRECTED])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, false, JSON.stringify(r.json))
  assert.equal(r.json.merged, false)
  assert.match(r.json.reason, /files outside owns: docs\/x\.md/)
  assert.equal(repo.git('rev-parse', 'HEAD'), before)
  assert.equal(verdicts(dataDir, 'ext-out').length, 0)
})

test('verdict --verdict approve with a corrected Owns puts it in the unit graph, so aether-wt merge takes the file (#325, revision final 3, hallazgo 12)', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('ext-verdict', OWNS + PASS_TESTS)), deps)
  const { runId } = externalUnit(t, repo, dataDir, 'ext-verdict', { 'src/b/x.js': 'moved\n' })
  const judged = runBin(BIN, ['verdict', '--task', 'ext-verdict', '--verdict', 'approve', ...CORRECTED], repo.dir, { AETHER_DATA_DIR: dataDir })
  assert.equal(judged.status, 0, judged.stdout + judged.stderr)
  assert.equal(judged.json.ok, true, JSON.stringify(judged.json))
  const graph = run.readJson(path.join(run.runDir(repo.dir, runId), 'graph.json'))
  assert.deepEqual(graph.tasks['task-1'].owns, ['src/b/**'], 'the unit graph holds the corrected Owns')
  const merged = spawnSync(process.execPath, [path.join(PLUGIN, 'bin', 'aether-wt'), 'merge', runId, 'task-1'], { cwd: repo.dir, encoding: 'utf8' })
  assert.equal(merged.status, 0, merged.stdout + merged.stderr)
  assert.equal(fs.readFileSync(path.join(repo.dir, 'src', 'b', 'x.js'), 'utf8'), 'moved\n')
})

test('a missing graph.json gives approve a reason and throws nothing: the verdict is kept, no merge (#325, revision final 3, hallazgo 13)', async (t) => {
  const repo = makeRepo(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('ext-nograph', OWNS + PASS_TESTS)), deps)
  const { runId } = externalUnit(t, repo, dataDir, 'ext-nograph', { 'src/b/x.js': 'moved\n' })
  fs.rmSync(path.join(run.runDir(repo.dir, runId), 'graph.json'))
  const before = repo.git('rev-parse', 'HEAD')
  const r = approve(repo, dataDir, ['--task', 'ext-nograph', ...CORRECTED])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, false)
  assert.match(r.json.reason, /graph\.json/)
  assert.equal(repo.git('rev-parse', 'HEAD'), before)
  assert.equal(verdicts(dataDir, 'ext-nograph').at(-1).verdict, 'approved')
})
