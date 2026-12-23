'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, makeRepo, runBin, tempDir, useDataDir } = require('./helpers.js')
const { A, HOUR, T0, setupRuns } = require('./run-session-fixture.js')
const { progressOf } = require('../plugins/aether/lib/progress.js')
const delegateLog = require('../plugins/aether/lib/delegate-log.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const { writeJson } = require('../plugins/aether/lib/run.js')

const LIB = path.join(PLUGIN, 'lib', 'progress.js')
const BIN = path.join(PLUGIN, 'bin', 'aether-report')
const SESSION = 'sess-progress-1111'
const RUN = '20261211-222658-1960'
const MIN = 60 * 1000
const NOW = Date.parse('2026-12-11T22:30:00.000Z')

// Sets the mtime of a folder, its files and its folders to `ms`, so the newest write of the folder is that time.
function ageTree(dir, ms) {
  const when = new Date(ms)
  for (const entry of fs.readdirSync(dir, { recursive: true })) fs.utimesSync(path.join(dir, entry), when, when)
  fs.utimesSync(dir, when, when)
}

// A swarm run of `units` units, written by `session`. The units in `merged` have a merge commit on the integration branch
// (feature/x, the branch makeRepo leaves checked out); the units in `running` have a unit worktree folder and no merge.
// The run folder is aged to `written`.
function makeSwarm(repo, runId, { session = SESSION, units = 5, merged = [], running = [], written = NOW - 4 * MIN } = {}) {
  const dir = path.join(repo.dir, '.aether', 'runs', runId)
  const tasks = Object.fromEntries(Array.from({ length: units }, (_, i) => [`task-${i + 1}`, { number: i + 1 }]))
  writeJson(path.join(dir, 'graph.json'), { integration: { branch: 'feature/x' }, tasks })
  writeJson(path.join(dir, 'state.json'), { session, compiledAt: new Date(written).toISOString() })
  for (const id of merged) repo.git('commit', '--allow-empty', '-q', '-m', `Merge aether/${runId}/${id}`)
  for (const id of running) fs.mkdirSync(path.join(repo.dir, '.aether', 'worktrees', runId, id), { recursive: true })
  ageTree(dir, written)
  return dir
}

function logEntry(dataDir, entry) {
  fs.mkdirSync(path.join(dataDir, 'delegates'), { recursive: true })
  assert.equal(delegateLog.appendEntry(dataDir, entry), true)
}

test('a swarm with 3 done and 2 running shows both counts and its last write', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  makeSwarm(repo, RUN, { merged: ['task-1', 'task-2', 'task-3'], running: ['task-4', 'task-5'] })
  const out = progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW })
  assert.equal(out.active, true)
  assert.match(out.text, /3 done/)
  assert.match(out.text, /2 running/)
  assert.match(out.text, /4 min/)
  assert.equal(out.text, 'Aether · swarm 3 done, 2 running · last 4 min ago')
})

test('no work: active is false and the text is empty', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  assert.deepEqual(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }), { active: false, text: '' })
  assert.deepEqual(progressOf({ cwd: repo.dir, dataDir, session: null, now: NOW }), { active: false, text: '' })
})

test('a finished swarm, one with launch-end.json, is not active', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  const dir = makeSwarm(repo, RUN, { merged: ['task-1'], running: ['task-2'] })
  assert.equal(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }).active, true)
  writeJson(path.join(dir, 'launch-end.json'), { endedAt: new Date(NOW).toISOString() })
  assert.deepEqual(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }), { active: false, text: '' })
})

test('a swarm of another session is ignored', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  makeSwarm(repo, RUN, { session: 'sess-other-2222', merged: ['task-1'], running: ['task-2'] })
  assert.deepEqual(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }), { active: false, text: '' })
  assert.equal(progressOf({ cwd: repo.dir, dataDir, session: 'sess-other-2222', now: NOW }).active, true)
})

test('a delegate open and one closed: only the open one counts, with its last line', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  const launch = { session: SESSION, step: 1, attempt: 1, launchKind: 'first' }
  logEntry(dataDir, { ...launch, kind: 'launch', time: NOW - 4 * MIN, task: 'task-a' })
  logEntry(dataDir, { ...launch, kind: 'launch', time: NOW - 30 * MIN, task: 'task-b' })
  logEntry(dataDir, { session: SESSION, kind: 'verdict', time: NOW - 20 * MIN, task: 'task-b', attempt: 1, step: 1, verdict: 'approved' })
  const out = progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW })
  assert.equal(out.text, 'Aether · 1 delegate open · last 4 min ago')
  assert.equal(out.active, true)
})

test('several open delegates are counted in the plural', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  const launch = { session: SESSION, kind: 'launch', step: 1, attempt: 1, launchKind: 'first' }
  logEntry(dataDir, { ...launch, time: NOW - 4 * MIN, task: 'task-a' })
  logEntry(dataDir, { ...launch, time: NOW - 9 * MIN, task: 'task-b' })
  assert.match(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }).text, /^Aether · 2 delegates open · last 4 min ago$/)
})

test('an open autonomous run shows its hours', (t) => {
  const { repo, dataDir, open } = setupRuns(t, { ids: [A] })
  assert.equal(open(A, { hours: 8 }, T0).ok, true)
  const out = progressOf({ cwd: repo.dir, dataDir, session: A, now: T0 + 2.5 * HOUR })
  assert.deepEqual(out, { active: true, text: 'Aether · run 2.5 of 8 h' })
})

test('the parts of a session that has several join with " | "', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  makeSwarm(repo, RUN, { merged: ['task-1'], running: ['task-2'] })
  logEntry(dataDir, { session: SESSION, kind: 'launch', step: 1, attempt: 1, launchKind: 'first', time: NOW - 4 * MIN, task: 'task-a' })
  assert.equal(
    progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }).text,
    'Aether · swarm 1 done, 1 running · last 4 min ago | 1 delegate open · last 4 min ago',
  )
})

test('aether-report --progress --session S prints the JSON line and exits 0, with no work or with a delegate open', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  const quiet = runBin(BIN, ['--progress', '--session', SESSION], repo.dir, { AETHER_DATA_DIR: dataDir })
  assert.equal(quiet.status, 0, quiet.stderr)
  assert.equal(quiet.stdout.trim(), '{"active":false,"text":""}')
  logEntry(dataDir, { session: SESSION, kind: 'launch', step: 1, attempt: 1, launchKind: 'first', time: Date.now() - 4 * MIN, task: 'task-a' })
  const busy = runBin(BIN, ['--progress', '--session', SESSION], repo.dir, { AETHER_DATA_DIR: dataDir })
  assert.equal(busy.status, 0, busy.stderr)
  assert.equal(busy.json.active, true)
  assert.match(busy.json.text, /^Aether · 1 delegate open · last \d+ min ago$/)
})

test('aether-report --progress refuses a --session with no value and an unknown argument, with its usage', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  for (const args of [['--progress', '--session'], ['--progress', '--session', '--line'], ['--progress', '--line']]) {
    const r = runBin(BIN, args, repo.dir, { AETHER_DATA_DIR: dataDir })
    assert.equal(r.status, 1, args.join(' '))
    assert.deepEqual(r.json, { error: 'usage: aether-report --progress [--session <id>]' }, args.join(' '))
  }
})

test('no model request is made: progressOf starts only git, and reads files', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  makeSwarm(repo, RUN, { merged: ['task-1'], running: ['task-2'] })
  logEntry(dataDir, { session: SESSION, kind: 'launch', step: 1, attempt: 1, launchKind: 'first', time: NOW - 4 * MIN, task: 'task-a' })
  // A preloaded recorder logs the command of every process the module starts, before the module loads its own bindings.
  const scratch = tempDir(t, 'aether-progress-spawn-')
  const spawnLog = path.join(scratch, 'spawns.txt')
  const recorder = path.join(scratch, 'record-spawns.cjs')
  fs.writeFileSync(
    recorder,
    [
      "const childProcess = require('node:child_process')",
      "const { appendFileSync } = require('node:fs')",
      "for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync']) {",
      '  const real = childProcess[name]',
      '  childProcess[name] = function (command, ...rest) {',
      `    appendFileSync(${JSON.stringify(spawnLog)}, String(command) + '\\n')`,
      '    return real.call(this, command, ...rest)',
      '  }',
      '}',
    ].join('\n'),
  )
  const code = `process.stdout.write(JSON.stringify(require(${JSON.stringify(LIB)}).progressOf({ cwd: ${JSON.stringify(repo.dir)}, dataDir: ${JSON.stringify(dataDir)}, session: ${JSON.stringify(SESSION)}, now: ${NOW} })))`
  const r = spawnSync(process.execPath, ['--require', recorder, '-e', code], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).active, true)
  assert.deepEqual([...new Set(fs.readFileSync(spawnLog, 'utf8').trim().split('\n'))], ['git'])
})

// The run folder of a delegate, shaped as lane-delegate.js writes it: no plan, one task-1 with area and tierReason 'delegate'.
function makeDelegateRun(repo, runId, { session = SESSION, written = NOW - 2 * MIN } = {}) {
  const dir = path.join(repo.dir, '.aether', 'runs', runId)
  writeJson(path.join(dir, 'graph.json'), {
    runId,
    plan: null,
    spec: null,
    integration: { branch: 'feature/x', base: 'abc', firstBase: 'abc', watched: false },
    tasks: { 'task-1': { number: 1, title: 'delegate', tier: 'haiku', tierReason: 'delegate', effort: 'low', review: 'high', area: 'delegate', owns: [], dependsOn: [] } },
    waves: [['task-1']],
    maxAgents: 1,
  })
  writeJson(path.join(dir, 'state.json'), { runId, status: 'compiled', plan: null, compiledAt: new Date(written).toISOString(), launches: 1, session })
  fs.mkdirSync(path.join(repo.dir, '.aether', 'worktrees', runId, 'task-1'), { recursive: true })
  ageTree(dir, written)
  return dir
}

test('an external delegate run, with the shape lane-delegate.js writes, is not a swarm', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  makeDelegateRun(repo, RUN)
  assert.deepEqual(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }), { active: false, text: '' })
})

test('reading the progress of a run paused for quota, past its resumeAt, writes nothing and does not end the pause', (t) => {
  const s = setupRuns(t, { ids: [A] })
  const id = s.open(A, { hours: 8 }, T0).run.id
  const crossing = { kind: 'five_hour', percentUsed: 96, resetsAt: new Date(T0 + 3 * HOUR).toISOString(), threshold: 95, notify: { sent: true, reason: null } }
  autonomy.recordCrossing(s.repo.dir, crossing, { now: T0 + MIN, dataDir: s.dataDir, session: A })
  const resumeAt = Date.parse(s.read(id).quotaPauses[0].resumeAt)
  assert.equal(s.read(id).quotaPauses[0].resumed, null)
  const before = s.raw(id)
  const now = resumeAt + 5 * MIN
  const out = progressOf({ cwd: s.repo.dir, dataDir: s.dataDir, session: A, now })
  assert.equal(out.active, true)
  assert.equal(s.raw(id), before)
  assert.equal(s.read(id).quotaPauses[0].resumed, null)
})

test('ages below one minute format in whole seconds', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  makeSwarm(repo, RUN, { merged: ['task-1', 'task-2', 'task-3'], running: ['task-4', 'task-5'], written: NOW - 12 * 1000 })
  assert.equal(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW }).text, 'Aether · swarm 3 done, 2 running · last 12 s ago')
  assert.equal(progressOf({ cwd: repo.dir, dataDir, session: SESSION, now: NOW - 12 * 1000 }).text, 'Aether · swarm 3 done, 2 running · last 0 s ago')
})

test('a relaunch belongs to both sessions and a silent abandoned worktree is stalled (#365)', (t) => {
  const repo = makeRepo(t)
  const dataDir = useDataDir(t)
  const dir = makeSwarm(repo, RUN, { running: ['task-2'] })
  writeJson(path.join(dir, 'state.json'), { session: SESSION, sessions: [SESSION, 'resumed'] })
  const show = (session) => progressOf({ cwd: repo.dir, dataDir, session, now: NOW })
  const work = path.join(repo.dir, '.aether', 'worktrees', RUN, 'task-2')
  for (const folder of [dir, work]) ageTree(folder, NOW - 45 * MIN)
  assert.equal(show(SESSION).text, show('resumed').text)
  assert.match(show('resumed').text, /0 running, 1 stalled swarm/)
  assert.equal(show('unrelated').active, false)
  fs.writeFileSync(path.join(work, 'active'), 'work')
  ageTree(work, NOW - MIN)
  assert.match(show('resumed').text, /1 running · last 1 min ago/)
})
