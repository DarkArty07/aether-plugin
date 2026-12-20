'use strict'

// The run's merge lock: a merge commits before it runs the tests and resets the branch when they
// fail, so it holds <runDir>/merging meanwhile, and a lane call's checks read git only between merges.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { WT_BIN, NO_LANES_CONFIG, commitIn } = require('./helpers.js')
const { task } = require('./plan-fixtures.js')
const { ensure, merge, settleUnit, writeUnverifiedMarker } = require('../plugins/aether/lib/worktrees.js')
const work = require('../plugins/aether/lib/lane-work.js')
const fx = require('./lane-fixtures.js')

const IMPLEMENT = 'task-1-1-implement'
const DONE = JSON.stringify({ status: 'DONE', summary: 'Wrote it.', head: '', tests: '1/1 pass', concerns: '', question: '' })
const lockOf = (args) => path.join(args.runDir, 'merging')
const tipOf = (args) => fx.git(args.repoRoot, 'rev-parse', args.integration.branch)
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function setTestCommand(args, command) {
  const file = path.join(args.runDir, 'graph.json')
  const graph = JSON.parse(fs.readFileSync(file, 'utf8'))
  graph.testCommand = command
  fs.writeFileSync(file, JSON.stringify(graph))
}

// A unit of the run with one commit inside its Owns.
function unitWithWork(repo, args, n) {
  const unit = ensure(repo.dir, args.runId, `task-${n}`).path
  commitIn(repo, unit, `src/t${n}/a.js`, `${n}\n`, `add t${n}`)
  return unit
}

// The pid of a process that has exited.
function deadPid() {
  return spawnSync(process.execPath, ['-e', '']).pid
}

// A merge whose tests fail, acted out by another process: it takes the lock, commits on the
// integration branch, leaves an untracked file while its "tests" run for holdMs, then undoes both and
// drops the lock. Resolves once the commit and the file are there, to { exited }.
async function failingMerge(args, holdMs) {
  const script = `
    const fs = require('node:fs')
    const { execFileSync } = require('node:child_process')
    const [lock, dir, holdMs] = process.argv.slice(1)
    const git = (...a) => execFileSync('git', a, { cwd: dir })
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, time: Date.now() }), { flag: 'wx' })
    fs.writeFileSync(dir + '/merged.txt', 'm\\n')
    git('add', 'merged.txt')
    git('commit', '-q', '-m', 'Merge M')
    fs.writeFileSync(dir + '/test-output.tmp', 'x\\n')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(holdMs))
    fs.rmSync(dir + '/test-output.tmp')
    git('reset', '-q', '--hard', 'HEAD~1')
    fs.rmSync(lock)
  `
  const child = spawn(process.execPath, ['-e', script, lockOf(args), args.repoRoot, String(holdMs)], { stdio: 'ignore' })
  const exited = new Promise((resolve) => child.once('exit', resolve))
  const output = path.join(args.repoRoot, 'test-output.tmp')
  const deadline = Date.now() + 15000
  while (!fs.existsSync(output) && Date.now() < deadline) await pause(20)
  assert.ok(fs.existsSync(output), 'the simulated merge did not start')
  return { exited }
}

test('merge holds the run lock while it runs, through passing and failing tests, and drops it after', (t) => {
  const { repo, args } = fx.laneRun(t, [task(1), task(2)])
  unitWithWork(repo, args, 1)
  unitWithWork(repo, args, 2)
  setTestCommand(args, `test -f '${lockOf(args)}'`)
  assert.equal(merge(repo.dir, args.runId, 'task-1').merged, true)
  assert.equal(fs.existsSync(lockOf(args)), false)
  setTestCommand(args, `test -f '${lockOf(args)}' && exit 3`)
  const failed = merge(repo.dir, args.runId, 'task-2')
  assert.deepEqual([failed.merged, failed.exitCode, failed.reverted], [false, 3, true])
  assert.equal(fs.existsSync(lockOf(args)), false)
})

test('merge waits for a live guard released on the third wait', (t) => {
  const { repo, args } = fx.laneRun(t)
  unitWithWork(repo, args, 1)
  const guard = lockOf(args) + '.guard'
  const marker = `${process.pid}-${'c'.repeat(32)}`
  fs.mkdirSync(guard)
  fs.writeFileSync(path.join(guard, marker), '')
  const wait = t.mock.method(Atomics, 'wait', () => {
    if (wait.mock.callCount() === 3) {
      fs.unlinkSync(path.join(guard, marker))
      fs.rmdirSync(guard)
    }
    return 'timed-out'
  })
  assert.equal(merge(repo.dir, args.runId, 'task-1').merged, true)
  assert.ok(wait.mock.callCount() >= 3)
  assert.equal(fs.existsSync(guard), false)
})

test('merge stops waiting after 25 waits for an invalid guard', (t) => {
  const { repo, args } = fx.laneRun(t)
  unitWithWork(repo, args, 1)
  const guard = lockOf(args) + '.guard'
  fs.mkdirSync(guard)
  fs.writeFileSync(path.join(guard, 'invalid'), '')
  const wait = t.mock.method(Atomics, 'wait', () => 'timed-out')
  assert.throws(() => merge(repo.dir, args.runId, 'task-1'))
  assert.equal(wait.mock.callCount(), 25)
})

test('merge replaces a stale lock, whether its process is gone or it is older than 30 minutes', (t) => {
  const { repo, args } = fx.laneRun(t, [task(1), task(2)])
  unitWithWork(repo, args, 1)
  unitWithWork(repo, args, 2)
  fs.writeFileSync(lockOf(args), JSON.stringify({ pid: deadPid(), time: Date.now() }))
  assert.equal(merge(repo.dir, args.runId, 'task-1').merged, true)
  assert.equal(fs.existsSync(lockOf(args)), false)
  fs.writeFileSync(lockOf(args), JSON.stringify({ pid: process.pid, time: Date.now() - 31 * 60 * 1000 }))
  assert.equal(merge(repo.dir, args.runId, 'task-2').merged, true)
  assert.equal(fs.existsSync(lockOf(args)), false)
})

test('a delayed guard recovery leaves a successor intact and a dead guard can be reclaimed', (t) => {
  const { repo, args } = fx.laneRun(t)
  const lock = lockOf(args)
  const guard = lock + '.guard'
  const stale = `${deadPid()}-${'a'.repeat(32)}`
  const live = `${process.pid}-${'b'.repeat(32)}`
  const successor = guard + '-successor'
  fs.mkdirSync(guard)
  fs.writeFileSync(path.join(guard, stale), '')
  fs.mkdirSync(successor)
  fs.writeFileSync(path.join(successor, live), '')
  const unlink = fs.unlinkSync
  const interleave = t.mock.method(fs, 'unlinkSync', (file) => {
    if (file === path.join(guard, stale)) {
      // Another contender removes the old guard and publishes its own before this unlink.
      unlink(file)
      fs.rmdirSync(guard)
      fs.renameSync(successor, guard)
    }
    unlink(file)
  })

  assert.throws(() => ensure(repo.dir, args.runId, 'task-1'), /merge lock.*retry/i)
  assert.deepEqual(fs.readdirSync(guard), [live])
  assert.equal(fs.existsSync(lock), false)
  assert.equal(repo.git('branch', '--list', `aether/${args.runId}/task-1`), '')

  interleave.mock.restore()
  fs.renameSync(path.join(guard, live), path.join(guard, stale))
  assert.equal(ensure(repo.dir, args.runId, 'task-1').created, true)
  assert.equal(fs.existsSync(guard), false)
  assert.equal(fs.existsSync(lock), false)
})

test('ensure recovers a reused guard PID only with a different start time', (t) => {
  const { repo, args } = fx.laneRun(t)
  const lock = lockOf(args)
  const guard = lock + '.guard'
  const pid = process.pid
  const statFile = `/proc/${pid}/stat`
  // Field 22 follows 18 numeric fields after the state. The command can contain a closing parenthesis.
  const statPrefix = `${pid} (guard ) holder) S ${'0 '.repeat(18)}`
  let stat
  const read = fs.readFileSync
  t.mock.method(fs, 'readFileSync', (file, ...options) => {
    if (file !== statFile) return read(file, ...options)
    if (stat === null) throw Object.assign(new Error('stat unavailable'), { code: 'EACCES' })
    return stat
  })
  const marker = `${pid}-100-${'a'.repeat(32)}`
  fs.mkdirSync(guard)
  fs.writeFileSync(path.join(guard, marker), '')
  const wait = t.mock.method(Atomics, 'wait', () => {
    assert.ok(wait.mock.callCount() <= 8, 'ensure exceeded its retry limit')
    return 'timed-out'
  })

  for (const contents of [statPrefix + '100', statPrefix + 'invalid', null]) {
    stat = contents
    assert.throws(() => ensure(repo.dir, args.runId, 'task-1'), /merge lock.*retry/i)
    assert.deepEqual(fs.readdirSync(guard), [marker])
    assert.equal(fs.existsSync(lock), false)
  }
  assert.equal(wait.mock.callCount(), 6)

  // Signal 0 still succeeds for this PID, but it now has a different start time.
  stat = statPrefix + '200'
  const published = []
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (from, to) => {
    rename(from, to)
    if (to === guard) published.push(...fs.readdirSync(guard))
  })
  assert.equal(ensure(repo.dir, args.runId, 'task-1').created, true)
  assert.equal(published.length, 2)
  for (const name of published) assert.match(name, new RegExp(`^${pid}-200-[0-9a-f]{32}$`))
  assert.equal(fs.existsSync(guard), false)
  assert.equal(fs.existsSync(lock), false)
})

// The first publication takes the lock. A successor wins the guard before the release attempt.
function contendOnRelease(t, args) {
  const lock = lockOf(args)
  const guard = lock + '.guard'
  const marker = `${process.pid}-${'a'.repeat(32)}`
  let publications = 0
  let successor
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === guard && ++publications === 2) {
      const previous = JSON.parse(fs.readFileSync(lock, 'utf8'))
      successor = JSON.stringify({ pid: process.pid, time: previous.time + 1 })
      fs.mkdirSync(guard)
      fs.writeFileSync(path.join(guard, marker), '')
      fs.writeFileSync(lock, successor)
    }
    rename(from, to)
  })
  const wait = t.mock.method(Atomics, 'wait', () => {
    assert.ok(wait.mock.callCount() <= 2, 'release exceeded its retry limit')
    return 'timed-out'
  })
  const warn = t.mock.method(console, 'warn', () => {})

  return ({ warning = true } = {}) => {
    assert.equal(wait.mock.callCount(), 2)
    assert.deepEqual(fs.readdirSync(guard), [marker])
    assert.equal(fs.readFileSync(lock, 'utf8'), successor)
    if (warning) {
      assert.equal(warn.mock.callCount(), 1)
      const message = warn.mock.calls[0].arguments.join(' ')
      assert.match(message, /merge lock cleanup pending/i)
      assert.ok(message.includes(lock))
    }
  }
}

test('merge preserves the tested result when merge lock release is contended', (t) => {
  const { repo, args } = fx.laneRun(t)
  unitWithWork(repo, args, 1)
  const before = tipOf(args)
  const assertPending = contendOnRelease(t, args)

  const result = merge(repo.dir, args.runId, 'task-1')
  const tip = tipOf(args)
  assert.notEqual(tip, before)
  assert.deepEqual(result, { merged: true, commit: tip })
  assert.equal(fs.existsSync(path.join(args.runDir, 'unverified', 'task-1.json')), false)
  assertPending()
})

test('settle preserves the tested result when merge lock release is contended', (t) => {
  const { repo, args } = fx.laneRun(t)
  unitWithWork(repo, args, 1)
  const { commit } = merge(repo.dir, args.runId, 'task-1')
  assert.equal(commit, tipOf(args))
  writeUnverifiedMarker(repo.dir, args.runId, 'task-1', commit)
  const assertPending = contendOnRelease(t, args)

  assert.deepEqual(settleUnit(repo.dir, args.runId, 'task-1'), { settled: true, task: 'task-1', commit, tip: commit })
  assert.equal(fs.existsSync(path.join(args.runDir, 'unverified', 'task-1.json')), false)
  assertPending()
})

test('merge preserves the original exception when merge lock release is contended', (t) => {
  const { repo, args } = fx.laneRun(t)
  const assertPending = contendOnRelease(t, args)

  assert.throws(() => merge(repo.dir, args.runId, 'task-2'), /task-2 is not in run/)
  assertPending()
})

test('ensure refuses to create a unit when merge lock release is contended', (t) => {
  const { repo, args } = fx.laneRun(t)
  const assertPending = contendOnRelease(t, args)

  assert.throws(() => ensure(repo.dir, args.runId, 'task-1'), /merge lock.*retry/i)
  assert.equal(repo.git('branch', '--list', `aether/${args.runId}/task-1`), '')
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'worktrees', args.runId, 'task-1')), false)
  assertPending({ warning: false })
})

test('a snapshot and a check taken during a merge that fails its tests wait for it, and see no change', { timeout: 60000 }, async (t) => {
  const { repo, args } = fx.laneRun(t)
  work.prepareImplementer(repo.dir, args.runId, 'task-1')
  const tip = tipOf(args)
  const quiet = work.snapshot(repo.dir, args.runId, { taskId: 'task-1' })

  const first = await failingMerge(args, 800)
  const before = work.snapshot(repo.dir, args.runId, { taskId: 'task-1' })
  assert.equal(fs.existsSync(lockOf(args)), false)
  assert.deepEqual(before, quiet)
  assert.equal(before.integration.tip, tip)
  await first.exited

  const second = await failingMerge(args, 800)
  assert.deepEqual(work.checkIntegration(repo.dir, args.runId, before), { ok: true })
  assert.equal(tipOf(args), tip)
  await second.exited
})

test('a stale lock does not hold up a snapshot or a check', { timeout: 20000 }, (t) => {
  const { repo, args } = fx.laneRun(t)
  for (const lock of [
    { pid: deadPid(), time: Date.now() },
    { pid: process.pid, time: Date.now() - 31 * 60 * 1000 },
  ]) {
    fs.writeFileSync(lockOf(args), JSON.stringify(lock))
    const startedAt = Date.now()
    const before = work.snapshot(repo.dir, args.runId)
    assert.deepEqual(work.checkIntegration(repo.dir, args.runId, before), { ok: true })
    assert.ok(Date.now() - startedAt < 5000)
  }
})

test('a merge that fails its tests in the middle of a lane call does not block the call', { timeout: 60000 }, async (t) => {
  const { repo, args } = fx.laneRun(t, [task(1), task(2)])
  const env = fx.laneEnv(t)
  ensure(repo.dir, args.runId, 'task-1')
  unitWithWork(repo, args, 2)
  setTestCommand(args, 'sleep 2; exit 1')
  const tip = tipOf(args)
  // Lane setup uses ensure, which requires a verified integration tip before starting.
  const message = ['You are implementing task-1: Task 1 title.', 'FAKE-AGY: sleep 3', 'FAKE-AGY: write src/t1/a.js one', 'FAKE-AGY: commit add a', `FAKE-AGY: answer ${DONE}`].join('\n')
  const digest = fx.writePrompt(args, IMPLEMENT, message)
  const flags = ['--role', 'implementer', '--task', 'task-1', '--model', 'gemini-4-hydrogen', '--effort', 'xhigh', '--digest', digest]
  assert.equal(fx.lane(args, 'start', [IMPLEMENT, ...flags], env).json.started, true)

  const merging = spawn(process.execPath, [WT_BIN, 'merge', args.runId, 'task-2'], {
    cwd: repo.dir,
    env: { ...process.env, AETHER_LANES_CONFIG: NO_LANES_CONFIG },
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  let mergeOut = ''
  merging.stdout.on('data', (chunk) => (mergeOut += chunk))
  const merged = new Promise((resolve) => merging.once('close', resolve))
  const deadline = Date.now() + 15000
  while (tipOf(args) === tip && Date.now() < deadline) await pause(20)
  assert.notEqual(tipOf(args), tip, 'the merge commit did not appear')

  const done = fx.waitDone(args, IMPLEMENT, env)
  await merged
  assert.deepEqual([JSON.parse(mergeOut).reason, JSON.parse(mergeOut).reverted], ['tests', true])
  assert.equal(done.status, 'ok', done.detail)
  assert.equal(tipOf(args), tip)
})

for (const exitCode of [0, 1]) {
  test(`units start on the verified base during a merge (test exit ${exitCode})`, { timeout: 30000 }, async (t) => {
    const { repo, args } = fx.laneRun(t, [task(1), task(2), task(3)])
    const resumed = ensure(repo.dir, args.runId, 'task-1')
    commitIn(repo, repo.dir, 'verified.txt', 'verified\n', 'advance verified integration')
    unitWithWork(repo, args, 2)
    const base = tipOf(args)
    const ready = path.join(args.runDir, 'tests-ready')
    const release = path.join(args.runDir, 'tests-release')
    setTestCommand(args, `touch '${ready}'; n=0; until test -f '${release}'; do
      n=$((n + 1)); test "$n" -lt 200 || exit 2; sleep 0.05
    done; exit ${exitCode}`)
    const child = spawn(process.execPath, [WT_BIN, 'merge', args.runId, 'task-2'], {
      cwd: repo.dir,
      env: { ...process.env, AETHER_LANES_CONFIG: NO_LANES_CONFIG },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    const closed = new Promise((resolve) => child.once('close', resolve))
    let provisional
    try {
      const deadline = Date.now() + 5000
      while (!fs.existsSync(ready) && Date.now() < deadline) await pause(20)
      assert.ok(fs.existsSync(ready), 'merge tests did not reach the barrier')
      provisional = tipOf(args)
      assert.notEqual(provisional, base)
      const marker = path.join(args.runDir, 'unverified', 'task-2.json')
      assert.deepEqual(JSON.parse(fs.readFileSync(marker, 'utf8')), { before: base, commit: provisional })
      assert.equal(ensure(repo.dir, args.runId, 'task-1').path, resumed.path)
      const created = work.prepareImplementer(repo.dir, args.runId, 'task-3')
      for (const workdir of [resumed.path, created.workdir]) {
        assert.equal(repo.git('-C', workdir, 'rev-parse', 'HEAD'), base)
      }
      assert.ok(fs.existsSync(lockOf(args)))
      assert.equal(tipOf(args), provisional)
    } finally {
      fs.writeFileSync(release, '')
      await closed
    }
    const result = JSON.parse(output)
    assert.equal(result.merged, exitCode === 0)
    if (exitCode !== 0) assert.equal(result.reverted, true)
    const expected = exitCode === 0 ? provisional : base
    assert.equal(tipOf(args), expected)
    for (const id of ['task-1', 'task-3']) {
      const unit = ensure(repo.dir, args.runId, id)
      assert.equal(repo.git('-C', unit.path, 'rev-parse', 'HEAD'), expected)
    }
  })
}
