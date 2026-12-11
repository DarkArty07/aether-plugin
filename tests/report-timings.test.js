'use strict'

// Spec 036 task 7 (R18, R19): run durations in the report. recordTiming appends one line per
// timing, timingsOf totals them by class, the report shows them with the quota wait among them,
// and a gate pass writes one gate line.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { useDataDir, tempDir, makeRepo, compile, commitIn, runBin, WT_BIN, PLUGIN } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { T0, MIN, finishedRun } = require('./report-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')
const { CLASSES, recordTiming, timingsOf, quotaWaitOf } = require('../plugins/aether/lib/run-timings.js')
const { gateCommand } = require('../plugins/aether/lib/wt-gate.js')
const { report } = require('../plugins/aether/lib/report.js')

const iso = (ms) => new Date(ms).toISOString()

test('recordTiming appends one line with the class, ms and an ISO date', (t) => {
  useDataDir(t)
  const { args } = finishedRun(t)
  recordTiming(args.runDir, 'gate', 1500)
  const lines = fs.readFileSync(path.join(args.runDir, 'timings.jsonl'), 'utf8').trim().split('\n')
  const gates = lines.map((line) => JSON.parse(line)).filter((entry) => entry.class === 'gate')
  assert.equal(gates.length, 1)
  const entry = gates[0]
  assert.equal(entry.class, 'gate')
  assert.equal(entry.ms, 1500)
  assert.equal(entry.at, iso(Date.parse(entry.at)))
})

test('the recorded classes are gate, merge-tests, baseline and wait-stuck, without wait-quota', () => {
  assert.deepEqual(CLASSES, ['gate', 'merge-tests', 'baseline', 'wait-stuck'])
})

test('recordTiming throws on a class it does not record', () => {
  assert.throws(() => recordTiming('/no/such/dir', 'wait-quota', 10), /unknown timing class/)
  assert.throws(() => recordTiming('/no/such/dir', 'model', 10), /unknown timing class/)
})

test('recordTiming never throws on a failed write', (t) => {
  const blocked = path.join(tempDir(t), 'a-file')
  fs.writeFileSync(blocked, 'in the way\n')
  recordTiming(path.join(blocked, 'run'), 'gate', 10)
  assert.equal(fs.readFileSync(blocked, 'utf8'), 'in the way\n')
})

test('recordTiming writes nothing and does not throw on a duration that is not a number', (t) => {
  const runDir = tempDir(t)
  recordTiming(runDir, 'wait-stuck', NaN)
  recordTiming(runDir, 'wait-stuck', undefined)
  assert.equal(fs.existsSync(path.join(runDir, 'timings.jsonl')), false)
})

test('recordTiming does not create a missing run directory', (t) => {
  const missing = path.join(tempDir(t), 'missing-run')
  recordTiming(missing, 'gate', 100)
  assert.equal(fs.existsSync(missing), false)
})

test('timingsOf totals by class', (t) => {
  useDataDir(t)
  const { args } = finishedRun(t)
  const before = timingsOf(args.runDir)
  recordTiming(args.runDir, 'gate', 1000)
  recordTiming(args.runDir, 'gate', 2000)
  recordTiming(args.runDir, 'baseline', 500)
  const timings = timingsOf(args.runDir)
  assert.deepEqual(timings.byClass.gate, { count: 2, ms: 3000 })
  assert.equal(timings.byClass.baseline.count, before.byClass.baseline.count + 1)
  assert.equal(timings.byClass.baseline.ms, before.byClass.baseline.ms + 500)
  assert.equal(timings.totalMs, before.totalMs + 3500)
})

test('timingsOf on a missing file or bad lines reports none', (t) => {
  useDataDir(t)
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)], { execution: ['- Test command: `true`'] }), ['--no-baseline'])
  assert.equal(fs.existsSync(path.join(args.runDir, 'timings.jsonl')), false)
  assert.deepEqual(timingsOf(args.runDir), { byClass: {}, totalMs: 0, none: true })
  fs.writeFileSync(path.join(args.runDir, 'timings.jsonl'), 'not json\n{"class":"gate"}\n')
  assert.deepEqual(timingsOf(args.runDir), { byClass: {}, totalMs: 0, none: true })
})

test('the report of a fixture run with a timings file shows each class and the total', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  const before = timingsOf(args.runDir)
  recordTiming(args.runDir, 'gate', 1000)
  recordTiming(args.runDir, 'gate', 2000)
  recordTiming(args.runDir, 'baseline', 500)
  const r = report(repo.dir, args.runId, { tests: false })
  assert.deepEqual(r.timings.byClass.gate, { count: 2, ms: 3000 })
  assert.equal(r.timings.byClass.baseline.count, before.byClass.baseline.count + 1)
  assert.equal(r.timings.byClass.baseline.ms, before.byClass.baseline.ms + 500)
  assert.equal(r.timings.totalMs, before.totalMs + 3500)
  const note = r.notes.find((n) => n.startsWith('not a model: '))
  const wallMatch = /^not a model: (\d+)ms of 1800000ms$/.exec(note || '')
  assert.ok(wallMatch, r.notes.join('\n'))
  const wallMs = Number(wallMatch[1])
  assert.ok(wallMs >= 2000 && wallMs <= r.timings.totalMs, `wallMs=${wallMs}, totalMs=${r.timings.totalMs}`)
})

test('a fixture run without the file reports as before, with no timings key', (t) => {
  useDataDir(t)
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)], { execution: ['- Test command: `true`'] }), ['--no-baseline'])
  const resultFile = path.join(args.runDir, 'result.json')
  fs.writeFileSync(resultFile, JSON.stringify({ runId: args.runId, units: [] }) + '\n')
  fs.utimesSync(resultFile, new Date(T0 + 30 * MIN), new Date(T0 + 30 * MIN))
  const before = report(repo.dir, args.runId, { tests: false })
  assert.equal('timings' in before, false)
  assert.equal(before.notes.some((note) => note.startsWith('not a model:')), false)
  recordTiming(args.runDir, 'gate', 1000)
  assert.equal('timings' in report(repo.dir, args.runId, { tests: false }), true)
  fs.rmSync(path.join(args.runDir, 'timings.jsonl'))
  assert.deepEqual(report(repo.dir, args.runId, { tests: false }), before)
})

function gateUnit(t) {
  const repo = makeRepo(t)
  const check = "if (require('fs').existsSync('src/t1/bad.js')) { console.log('not ok 1 - tests/new.test.js'); process.exit(1) }\nconsole.log('# pass 12')\n"
  commitIn(repo, repo.dir, 'check.js', check, 'add the check')
  const args = compile(repo, plan([task(1), task(2)], { execution: ['- Test command: `node check.js`'] }))
  const created = runBin(WT_BIN, ['ensure', args.runId, 'task-1'], repo.dir).json
  return { repo, args, wt: created.path }
}

test('a gate pass writes one gate line', (t) => {
  const u = gateUnit(t)
  commitIn(u.repo, u.wt, 'src/t1/a.js', 'one\n', 'add a')
  const g = gateCommand(u.repo.dir, u.args.runId, 'task-1')
  assert.equal(g.pass, true)
  const lines = fs.readFileSync(path.join(u.args.runDir, 'timings.jsonl'), 'utf8').trim().split('\n')
  const gates = lines.map((line) => JSON.parse(line)).filter((entry) => entry.class === 'gate')
  assert.equal(gates.length, 1)
  const entry = gates[0]
  assert.equal(entry.class, 'gate')
  assert.ok(Number.isInteger(entry.ms) && entry.ms >= 0, `ms is ${entry.ms}`)
})

function autonomyRun(mainRoot, pauses) {
  const dir = path.join(mainRoot, '.aether', 'autonomy', 'owner-run')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ id: 'owner-run', quotaPauses: pauses }) + '\n')
}

const pause = (runId, started, resumeAt) => ({ started: iso(started), resumeAt: iso(resumeAt), savedUnits: [{ swarmRun: runId, task: 'task-1' }] })

test('quotaWaitOf counts the pauses that name the run, from started to resumeAt', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  autonomyRun(repo.dir, [pause(args.runId, T0, T0 + 5 * MIN)])
  assert.deepEqual(quotaWaitOf(repo.dir, args.runId, T0 + 30 * MIN), { count: 1, ms: 5 * MIN })
})

test('quotaWaitOf skips a pause that names another swarm run or cannot be read', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  autonomyRun(repo.dir, [pause('20260101-000000-abcd', T0, T0 + 5 * MIN)])
  assert.deepEqual(quotaWaitOf(repo.dir, args.runId, T0 + 30 * MIN), { count: 0, ms: 0 })
  fs.writeFileSync(path.join(repo.dir, '.aether', 'autonomy', 'owner-run', 'run.json'), 'not json\n')
  assert.deepEqual(quotaWaitOf(repo.dir, args.runId, T0 + 30 * MIN), { count: 0, ms: 0 })
})

test('quotaWaitOf counts a pause with a later resumeAt only up to now', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  autonomyRun(repo.dir, [pause(args.runId, T0, T0 + 60 * MIN)])
  assert.deepEqual(quotaWaitOf(repo.dir, args.runId, T0 + 10 * MIN), { count: 1, ms: 10 * MIN })
})

test('a finished run merged through aether-wt shows baseline and merge-tests', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  const created = runBin(WT_BIN, ['ensure', args.runId, 'task-1'], repo.dir)
  assert.equal(created.status, 0, created.stdout)
  commitIn(repo, created.json.path, 'src/t1/a.js', 'one\n', 'add a')
  const merged = runBin(WT_BIN, ['merge', args.runId, 'task-1'], repo.dir)
  assert.equal(merged.status, 0, merged.stdout)
  assert.equal(merged.json.merged, true)
  const reportBin = path.join(PLUGIN, 'bin', 'aether-report')
  const r = runBin(reportBin, ['--run', args.runId, '--no-tests'], repo.dir)
  assert.equal(r.status, 0, r.stdout)
  const byClass = r.json.timings.byClass
  assert.equal(byClass.baseline.count, 1)
  assert.ok(Number.isInteger(byClass.baseline.ms) && byClass.baseline.ms >= 0, `baseline ms is ${byClass.baseline.ms}`)
  assert.equal(byClass['merge-tests'].count, 1)
  assert.ok(Number.isInteger(byClass['merge-tests'].ms) && byClass['merge-tests'].ms >= 0, `merge-tests ms is ${byClass['merge-tests'].ms}`)
})

test('the report of a quota-waited run shows a wait-quota entry', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  autonomyRun(repo.dir, [pause(args.runId, T0, T0 + 5 * MIN)])
  const r = report(repo.dir, args.runId, { tests: false })
  assert.deepEqual(r.timings.byClass['wait-quota'], { count: 1, ms: 5 * MIN })
  assert.equal(r.timings.byClass.baseline.count, 1)
  assert.equal(r.timings.totalMs, 5 * MIN + r.timings.byClass.baseline.ms)
  assert.ok(r.notes.includes(`not a model: ${r.timings.totalMs}ms of 1800000ms`), r.notes.join('\n'))
})

test('quotaWaitOf skips a pause whose started is after now', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  autonomyRun(repo.dir, [pause(args.runId, T0 + 20 * MIN, T0 + 30 * MIN)])
  assert.deepEqual(quotaWaitOf(repo.dir, args.runId, T0 + 10 * MIN), { count: 0, ms: 0 })
})

test('the not-a-model note uses the union of intervals while per-class figures stay summed', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  const lines = [
    { class: 'gate', ms: 20 * MIN, at: iso(T0 + 25 * MIN) }, // [5, 25] minutes
    { class: 'gate', ms: 20 * MIN, at: iso(T0 + 30 * MIN) }, // [10, 30]: union is 25 minutes
    { class: 'merge-tests', ms: 2 * MIN, at: iso(T0 + 2 * MIN) }, // disjoint: 27 minutes in total
  ]
  fs.writeFileSync(path.join(args.runDir, 'timings.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  const r = report(repo.dir, args.runId, { tests: false })
  assert.deepEqual(r.timings.byClass.gate, { count: 2, ms: 40 * MIN })
  assert.deepEqual(r.timings.byClass['merge-tests'], { count: 1, ms: 2 * MIN })
  assert.equal(r.timings.totalMs, 42 * MIN)
  assert.ok(r.timings.totalMs > r.speed.run.ms, 'the summed work exceeds the run clock')
  assert.ok(r.notes.includes(`not a model: ${27 * MIN}ms of 1800000ms`), r.notes.join('\n'))
})

test('the not-a-model union includes overlapping quota pauses only once', (t) => {
  useDataDir(t)
  const { repo, args } = finishedRun(t)
  autonomyRun(repo.dir, [pause(args.runId, T0, T0 + 5 * MIN), pause(args.runId, T0 + 2 * MIN, T0 + 4 * MIN)])
  fs.writeFileSync(path.join(args.runDir, 'timings.jsonl'), [
    { class: 'gate', ms: 3 * MIN, at: iso(T0 + 6 * MIN) },
    { class: 'gate', ms: 0, at: iso(T0 + 7 * MIN) },
    { class: 'gate', ms: 100, at: 'invalid' },
    { class: 'unknown', ms: 10 * MIN, at: iso(T0 + 10 * MIN) },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\nnot json\n')
  const r = report(repo.dir, args.runId, { tests: false })
  // Overlapping pauses merge before they are added (spec 054 R31, final review finding 9): 5 min, not 7.
  assert.deepEqual(r.timings.byClass['wait-quota'], { count: 2, ms: 5 * MIN })
  assert.deepEqual(r.timings.byClass.gate, { count: 3, ms: 3 * MIN + 100 })
  assert.ok(r.notes.includes(`not a model: ${6 * MIN}ms of 1800000ms`), r.notes.join('\n'))
})

test('C6: compile and merge timings through the stubbed workflow reach the report', async (t) => {
  useDataDir(t)
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)], { execution: ['- Test command: `true`'] }))
  const run = await runWorkflow(args, {
    implementer: () => {
      const created = runBin(WT_BIN, ['ensure', args.runId, 'task-1'], repo.dir)
      assert.equal(created.status, 0, created.stdout)
      commitIn(repo, created.json.path, 'src/t1/a.js', 'one\n', 'add a')
      const sha = repo.git('-C', created.json.path, 'rev-parse', 'HEAD')
      return { status: 'DONE', summary: 'wrote a', head: sha, tests: 'true: pass' }
    },
    ops: (call, wt) => {
      if (call.command.verb === 'gate' || call.command.verb === 'merge') {
        const res = runBin(WT_BIN, [call.command.verb, ...call.command.rest], repo.dir)
        assert.equal(res.status, 0, res.stdout + res.stderr)
        if (call.command.verb === 'merge') assert.equal(res.json.merged, true, JSON.stringify(res.json))
        return res.json
      }
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.units.find((unit) => unit.id === 'task-1').status, 'merged')
  fs.writeFileSync(path.join(args.runDir, 'result.json'), JSON.stringify(run.result) + '\n')
  const r = report(repo.dir, args.runId, { tests: false })
  assert.equal(r.timings.byClass.baseline.count, 1)
  assert.equal(r.timings.byClass.gate.count, 1)
  assert.equal(r.timings.byClass['merge-tests'].count, 1)
  for (const klass of ['baseline', 'gate', 'merge-tests']) {
    assert.ok(Number.isInteger(r.timings.byClass[klass].ms) && r.timings.byClass[klass].ms >= 0, `${klass} has a duration`)
  }
})
