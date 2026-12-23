'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { WT_BIN, makeRepo, compile, commitIn, runBin, tempDir, ageRun } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { stampFile } = require('../plugins/aether/lib/tree-clean.js')

const show = (repo, spec) => spawnSync('git', ['show', spec], { cwd: repo.dir, encoding: 'utf8' }).stdout
const owned = (...parts) => parts.join('/')

function writeAt(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

function unit(t) {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const one = runBin(WT_BIN, ['ensure', args.runId, 'task-1'], repo.dir).json
  return { repo, args, one }
}

function pauseFor(repo, swarmRun, branch) {
  const dir = path.join(repo.dir, '.aether', 'autonomy', 'auto-20261021-100000-abcd')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({
    quotaPauses: [{ savedUnits: [{ swarmRun, task: 'task-1', branch, head: null }] }],
  }))
}

test('ensure commits the work it finds in the worktree before handing it back', (t) => {
  const { repo, args, one } = unit(t)
  assert.deepEqual([one.created, one.salvaged], [true, false])
  writeAt(path.join(one.path, 'src', 't1', 'draft.js'), 'draft\n')
  const second = runBin(WT_BIN, ['ensure', args.runId, 'task-1'], repo.dir).json
  assert.deepEqual([second.created, second.salvaged], [false, true])
  assert.equal(show(repo, `${one.branch}:${owned('src', 't1', 'draft.js')}`), 'draft\n')
  const clean = runBin(WT_BIN, ['ensure', args.runId, 'task-1'], repo.dir).json
  assert.equal(clean.salvaged, false)
})

test('remove commits the unit before deleting its worktree', (t) => {
  const { repo, args, one } = unit(t)
  commitIn(repo, one.path, owned('src', 't1', 'a.js'), 'a\n', 'add a')
  writeAt(path.join(one.path, 'src', 't1', 'draft.js'), 'draft\n')
  const r = runBin(WT_BIN, ['remove', args.runId, 'task-1'], repo.dir)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(Object.keys(r.json).sort(), ['patch', 'removed'])
  assert.equal(r.json.removed, true)
  const patch = fs.readFileSync(r.json.patch, 'utf8')
  assert.ok(patch.includes(owned('src', 't1', 'a.js')), 'the committed file is in the patch')
  assert.ok(patch.includes(owned('src', 't1', 'draft.js')), 'the draft committed by the salvage is in the patch')
  assert.equal(fs.existsSync(one.path), false)
  assert.equal(repo.git('branch', '--list', one.branch), '')
})

test('sweep --finish without a marker keeps the patch and the run directory (R6)', (t) => {
  const { repo, args, one } = unit(t)
  const junk = path.join(repo.dir, '.aether', 'autonomy', 'auto-20261021-100000-eeee')
  fs.mkdirSync(junk, { recursive: true })
  fs.writeFileSync(path.join(junk, 'run.json'), '{')
  writeAt(path.join(one.path, 'src', 't1', 'wip.js'), 'wip\n')
  const r = runBin(WT_BIN, ['sweep', '--run', args.runId, '--finish'], repo.dir)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.json.savedBranches, [])
  assert.equal(r.json.finished, false)
  assert.equal(fs.existsSync(args.runDir), true)
  const patch = path.join(args.runDir, 'patches', 'task-1.patch')
  assert.deepEqual(r.json.patches, [patch])
  assert.match(fs.readFileSync(patch, 'utf8'), /wip/)
  assert.deepEqual(r.json.remaining, { worktrees: [], branches: [] })
  assert.deepEqual(r.json.retainedBranches, [])
})

test('the patch of a unit the Lead adopted does not keep the run directory (R7)', (t) => {
  const { repo, args, one } = unit(t)
  commitIn(repo, one.path, owned('src', 't1', 'a.js'), 'a\n', 'add a')
  const removed = runBin(WT_BIN, ['remove', args.runId, 'task-1'], repo.dir)
  assert.equal(fs.existsSync(removed.json.patch), true)
  const kept = runBin(WT_BIN, ['sweep', '--run', args.runId, '--finish'], repo.dir)
  assert.equal(kept.json.finished, false, 'while the unit is not integrated its patch keeps the run')
  commitIn(repo, repo.dir, owned('src', 't1', 'a.js'), 'a\n', 'apply task 1 by hand')
  const adopted = runBin(WT_BIN, ['adopt', args.runId, 'task-1', '--commit', repo.git('rev-parse', 'HEAD').trim(), '--reason', 'by hand'], repo.dir)
  assert.equal(adopted.status, 0, adopted.stdout + adopted.stderr)
  const r = runBin(WT_BIN, ['sweep', '--run', args.runId, '--finish'], repo.dir)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.finished, true)
  assert.equal(fs.existsSync(args.runDir), false)
})

test('commits past the base, with no marker, are retained with their patch (R6)', (t) => {
  const { repo, args, one } = unit(t)
  commitIn(repo, one.path, owned('src', 't1', 'a.js'), 'a\n', 'add a')
  const r = runBin(WT_BIN, ['sweep', '--run', args.runId, '--finish'], repo.dir)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.json.savedBranches, [])
  assert.equal(r.json.finished, false)
  assert.deepEqual(r.json.retainedBranches, [one.branch])
  assert.notEqual(repo.git('branch', '--list', one.branch), '')
  assert.equal(fs.existsSync(args.runDir), true)
  const patch = path.join(args.runDir, 'patches', 'task-1.patch')
  assert.deepEqual(r.json.patches, [patch])
  assert.match(fs.readFileSync(patch, 'utf8'), /\+a/)
})

test('a recorded pause keeps a branch that only points at its base', (t) => {
  const { repo, args, one } = unit(t)
  pauseFor(repo, args.runId, one.branch)
  const r = runBin(WT_BIN, ['sweep', '--run', args.runId, '--finish'], repo.dir)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.json.savedBranches, [{ task: 'task-1', branch: one.branch, head: repo.git('rev-parse', one.branch) }])
  assert.equal(repo.git('rev-parse', one.branch), repo.git('rev-parse', 'feature/x'))
  assert.equal(r.json.finished, false)
  assert.equal(fs.existsSync(args.runDir), true)
  assert.deepEqual(r.json.remaining, { worktrees: [], branches: [one.branch] })
})

test('a second sweepStale soon after the first walks /proc no more, and the first still sweeps stale runs (issue 180)', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const { repo, args, one } = unit(t)
  // A lane call's directory, so the first sweep has lane processes to look for and walks /proc.
  fs.mkdirSync(path.join(args.runDir, 'lanes', 'call-1'), { recursive: true })
  ageRun(args, 48)
  const data = tempDir(t, 'aether-data-')
  let walks = 0
  const real = fs.readdirSync
  t.mock.method(fs, 'readdirSync', function (dir, ...rest) {
    if (dir === '/proc') walks++
    return real.call(this, dir, ...rest)
  })
  const first = sweepStale(repo.dir, { now: Date.now(), dataDir: data })
  assert.deepEqual(first, { swept: [args.runId] })
  assert.ok(walks >= 1, 'the first sweep looks for lane processes')
  assert.equal(fs.existsSync(one.path), false, 'the stale worktree is swept')
  assert.ok(Number.isFinite(JSON.parse(fs.readFileSync(stampFile(data, repo.dir, 'stale'), 'utf8')).at), 'the sweep leaves its stamp in the data directory')
  const seen = walks
  const second = sweepStale(repo.dir, { now: Date.now(), dataDir: data })
  assert.deepEqual(second, { swept: [] })
  assert.equal(walks, seen, 'the second sweep walks /proc no more')
})

test('the stamp of one repository does not keep another repository from being swept (R18, issue 186)', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const { repo: repoA, args: argsA, one: oneA } = unit(t)
  const { repo: repoB, args: argsB, one: oneB } = unit(t)
  ageRun(argsA, 48)
  ageRun(argsB, 48)
  const data = tempDir(t, 'aether-data-')
  const firstA = sweepStale(repoA.dir, { now: Date.now(), dataDir: data })
  assert.deepEqual(firstA, { swept: [argsA.runId] })
  assert.equal(fs.existsSync(oneA.path), false)
  const firstB = sweepStale(repoB.dir, { now: Date.now(), dataDir: data })
  assert.deepEqual(firstB, { swept: [argsB.runId] })
  assert.equal(fs.existsSync(oneB.path), false)
})

test('after save, sweep keeps the branch and stale records the run once', (t) => {
  const data = tempDir(t, 'aether-data-')
  const { repo, args, one } = unit(t)
  assert.equal(runBin(WT_BIN, ['save', args.runId], repo.dir).status, 0)
  writeAt(path.join(one.path, 'src', 't1', 'wip.js'), 'wip\n')
  const finish = runBin(WT_BIN, ['sweep', '--run', args.runId, '--finish'], repo.dir)
  assert.equal(finish.status, 0, finish.stdout + finish.stderr)
  assert.deepEqual(finish.json.savedBranches.map((b) => b.task), ['task-1'])
  assert.equal(finish.json.savedBranches[0].head, repo.git('rev-parse', one.branch))
  assert.equal(finish.json.finished, false)
  assert.equal(fs.existsSync(args.runDir), true)
  assert.deepEqual(finish.json.remaining.worktrees, [])
  assert.equal(finish.json.patches.length, 1)
  assert.equal(show(repo, `${one.branch}:${owned('src', 't1', 'wip.js')}`), 'wip\n')
  assert.match(repo.git('log', '-1', '--format=%s', one.branch), /aether: task-1 work saved/)
  ageRun(args, 3)
  const stale = () => runBin(WT_BIN, ['sweep', '--stale', '--hours', '2'], repo.dir, { AETHER_DATA_DIR: data })
  const first = stale()
  assert.equal(first.status, 0, first.stdout + first.stderr)
  assert.deepEqual(first.json, { swept: [] })
  ageRun(args, 3)
  const second = stale()
  assert.deepEqual(second.json, { swept: [] })
  const log = fs.readFileSync(path.join(data, 'runs.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(log.map((e) => e.status), ['interrupted-saved'])
  assert.deepEqual(Object.keys(log[0]).sort(), ['harness', 'repo', 'runId', 'status', 'sweptAt'])
  assert.equal(log[0].runId, args.runId)
  assert.ok(repo.git('branch', '--list', one.branch).includes(one.branch))
  assert.equal(fs.existsSync(args.runDir), true)
})

// A delegate run's unit worktree and branch are made here, with the graph.json that lane-delegate.js writes.
const HOUR_MS = 3600 * 1000
const DELEGATE_RUN = '20261201-090000-d3e1'
const SWARM_RUN_WITH_CALLS = '20261129-072603-c8db'
const SWARM_RUN_PAUSED = '20261119-003054-1f9b'

function delegateUnit(repo, runId) {
  const worktree = path.join(repo.dir, '.aether', 'worktrees', runId, 'task-1')
  fs.mkdirSync(path.dirname(worktree), { recursive: true })
  repo.git('worktree', 'add', '-b', `aether/${runId}/task-1`, worktree)
  return worktree
}

// Ages a tree the way tests/helpers.js does: every entry and the root get the same old mtime.
function ageTree(dir, hours) {
  const when = new Date(Date.now() - hours * HOUR_MS)
  for (const entry of fs.readdirSync(dir, { recursive: true })) fs.utimesSync(path.join(dir, entry), when, when)
  fs.utimesSync(dir, when, when)
}

// The run's state.json names the session that launched it (compile writes it; here it is set by hand).
function launchedBy(args, session) {
  const file = path.join(args.runDir, 'state.json')
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), session }))
}

function records(dataDir) {
  const file = path.join(dataDir, 'runs.jsonl')
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

// The graph.json of a delegate run as lane-delegate.js writes it (lane-delegate.js:440-459).
function delegateGraph(repo, runId) {
  return {
    runId,
    repoRoot: repo.dir,
    runDir: path.join(repo.dir, '.aether', 'runs', runId),
    plan: null,
    spec: null,
    integration: { branch: repo.git('branch', '--show-current'), worktree: repo.dir, base: repo.git('rev-parse', 'HEAD'), firstBase: repo.git('rev-parse', 'HEAD'), watched: false },
    testCommand: 'true',
    ladder: { haiku: 2, sonnet: 2, opus: 1 },
    maxAgents: 1,
    waves: [['task-1']],
    tasks: {
      'task-1': { number: 1, title: 'delegate', tier: 'haiku', tierReason: 'delegate', effort: 'low', review: 'high', area: 'delegate', owns: ['src/**'], dependsOn: [] },
    },
  }
}

function delegateRun(t, graph = delegateGraph) {
  const repo = makeRepo(t)
  const worktree = delegateUnit(repo, DELEGATE_RUN)
  const runDir = path.join(repo.dir, '.aether', 'runs', DELEGATE_RUN)
  writeAt(path.join(runDir, 'graph.json'), typeof graph === 'function' ? JSON.stringify(graph(repo, DELEGATE_RUN)) : graph)
  ageTree(runDir, 30)
  ageTree(path.join(repo.dir, '.aether', 'worktrees', DELEGATE_RUN), 30)
  return { repo, worktree, runDir }
}

test('R17: the worktree task-1 of a delegate run is cleaned and leaves no abandoned record', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const { repo, worktree } = delegateRun(t)
  const data = tempDir(t, 'aether-data-')
  sweepStale(repo.dir, { now: Date.now(), dataDir: data })
  assert.equal(fs.existsSync(worktree), false, 'the delegate worktree is cleaned')
  assert.equal(records(data).some((line) => line.runId === DELEGATE_RUN), false, 'runs.jsonl has no line for the delegate run')
})

test('R17: isDelegateRunGraph is told by shape: a swarm graph, a graph with plan not null, and no graph are not delegate runs', (t) => {
  const { isDelegateRunGraph } = require('../plugins/aether/lib/run.js')
  const repo = makeRepo(t)
  const delegate = delegateGraph(repo, DELEGATE_RUN)
  assert.equal(isDelegateRunGraph(delegate), true)
  assert.equal(isDelegateRunGraph({ ...delegate, plan: 'specs/001/tasks.md' }), false, 'a plan that is not null')
  const swarm = compile(repo, plan([task(1)]))
  assert.equal(isDelegateRunGraph(JSON.parse(fs.readFileSync(path.join(swarm.runDir, 'graph.json'), 'utf8'))), false, 'a compiled swarm graph')
  assert.equal(isDelegateRunGraph({ ...delegate, tasks: { 'task-1': { ...delegate.tasks['task-1'], area: 'src' } } }), false, 'a task-1 with no delegate marker')
  assert.equal(isDelegateRunGraph(null), false)
  assert.equal(isDelegateRunGraph(undefined), false)
})

test('R17: an unreadable graph.json preserves unverified work and leaves no abandoned record', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const data = tempDir(t, 'aether-data-')
  const { repo, worktree } = delegateRun(t, '{ not json')
  const unsaved = path.join(worktree, 'unsaved.txt')
  writeAt(unsaved, 'recover this')
  ageTree(path.dirname(worktree), 30)
  assert.doesNotThrow(() => sweepStale(repo.dir, { now: Date.now(), dataDir: data }))
  assert.equal(fs.readFileSync(unsaved, 'utf8'), 'recover this')
  assert.equal(records(data).some((line) => line.status === 'abandoned'), false)
})

test('R18: a swarm run with calls in the window is neither marked nor swept (20261129-072603-c8db)', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const { repo, args, one } = unit(t)
  const data = tempDir(t, 'aether-data-')
  launchedBy(args, 's9')
  ageRun(args, 30)
  writeAt(path.join(data, 'usage', 's9', 'usage.jsonl'), '{}\n')
  assert.deepEqual(sweepStale(repo.dir, { now: Date.now(), dataDir: data }), { swept: [] })
  assert.equal(fs.existsSync(one.path), true, 'the worktree of the live run stays')
  assert.equal(fs.existsSync(args.runDir), true)
  assert.deepEqual(records(data), [])
})

test('R18: a swarm run whose session is the active one is not swept', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const { markSession } = require('../plugins/aether/lib/session.js')
  const { repo, args, one } = unit(t)
  const data = tempDir(t, 'aether-data-')
  launchedBy(args, 's9')
  ageRun(args, 30)
  markSession(data, 's9', Date.now(), { repo: repo.dir })
  assert.deepEqual(sweepStale(repo.dir, { now: Date.now(), dataDir: data }), { swept: [] })
  assert.equal(fs.existsSync(one.path), true, 'the worktree of the active session stays')
  assert.deepEqual(records(data), [])
})

test('R19: an interrupted swarm run is recorded once as paused (20261119-003054-1f9b)', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  writeAt(path.join(args.runDir, 'saved.json'), '{}\n')
  ageRun(args, 30)
  const data = tempDir(t, 'aether-data-')
  sweepStale(repo.dir, { now: Date.now(), dataDir: data })
  sweepStale(repo.dir, { now: Date.now() + 11 * 60 * 1000, dataDir: data })
  const log = records(data)
  assert.deepEqual(log.map((line) => line.status), ['paused'])
  assert.equal(log[0].runId, args.runId)
  assert.equal(log.some((line) => line.status === 'abandoned'), false)
})

test('R19: a paused line is not counted as finalized or abandoned by lastRecordStatus', (t) => {
  const { lastRecordStatus, hasRecordStatus } = require('../plugins/aether/lib/worktrees.js')
  const run = require('../plugins/aether/lib/run.js')
  const data = tempDir(t, 'aether-data-')
  run.appendRecord({ runId: SWARM_RUN_PAUSED, status: 'paused', sweptAt: new Date().toISOString(), repo: '/repo' }, data)
  assert.equal(lastRecordStatus(SWARM_RUN_PAUSED, data), 'paused')
  assert.equal(hasRecordStatus(SWARM_RUN_PAUSED, 'finalized', data), false)
  assert.equal(hasRecordStatus(SWARM_RUN_PAUSED, 'abandoned', data), false)
  assert.equal(hasRecordStatus(SWARM_RUN_PAUSED, 'paused', data), true)
})

test('a swarm run with no sign of life and no pause is still recorded abandoned', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  ageRun(args, 30)
  const data = tempDir(t, 'aether-data-')
  sweepStale(repo.dir, { now: Date.now(), dataDir: data })
  assert.deepEqual(records(data).map((line) => [line.runId, line.status]), [[args.runId, 'abandoned']])
})

test('R18: usage of a relaunch protects an otherwise stale swarm', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const { repo, args, one } = unit(t)
  const data = tempDir(t)
  writeAt(path.join(args.runDir, 'state.json'), JSON.stringify({ session: 'first', sessions: ['first', 'new'] }))
  ageRun(args, 30)
  writeAt(path.join(data, 'usage', 'new', 'part.json'), '{}')
  assert.deepEqual(sweepStale(repo.dir, { dataDir: data }), { swept: [] })
  assert.equal(fs.existsSync(one.path), true)
  assert.deepEqual(records(data), [])
})

test('R19: preserved patches record the interruption only once across repeated sweeps', (t) => {
  const { sweepStale } = require('../plugins/aether/lib/worktrees.js')
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  const data = tempDir(t)
  const patch = path.join(args.runDir, 'patches', 'task-1.patch')
  writeAt(path.join(args.runDir, 'saved.json'), '{}')
  writeAt(patch, 'unfinished')
  for (const now of [Date.now(), Date.now() + 3600000]) {
    ageRun(args, 30)
    assert.deepEqual(sweepStale(repo.dir, { now, dataDir: data }), { swept: [] })
    assert.equal(fs.readFileSync(patch, 'utf8'), 'unfinished')
  }
  assert.deepEqual(records(data).map((r) => r.status), ['paused'])
})
