'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')
const { loadLadder } = require('../plugins/aether/lib/ladder.js')

const L = loadLadder()
const [RUNG1, RUNG2, RUNG3] = L.rungs
const LONG = "Run this command with the Bash tool, once, exactly as written, with the Bash tool's timeout set to 600000:"

const one = (t) => compile(makeRepo(t), plan([task(1)]))
// What the real gate gives when a subtest `adds` fails in `tests/a.test.js`: the file is the path-like name of the same output (rule 3 of Task 9).
const failing = (file, what, detail = '') => ({ pass: false, checks: 'fail', findings: [{ file, what }], detail, tests: '', knownFailures: [], timedOut: false, files: [] })
const gateOn = (n, answer) => (call, wt) => (call.kind === 'ops:gate' && call.n <= n ? (typeof answer === 'function' ? answer(call) : answer) : wt(call))
const attempts = (run) => run.calls.filter((c) => c.role === 'implementer' && c.unit === 'task-1')
const supervisions = (run) => run.calls.filter((c) => c.role === 'supervisor' && c.unit === 'task-1')
const gates = (run) => run.calls.filter((c) => c.kind === 'ops:gate' && c.unit === 'task-1')
const unitOf = (run) => run.result.units.find((u) => u.id === 'task-1')

test('a gate that fails sends the attempt back with its findings, calls no supervisor and rises one rung', async (t) => {
  const run = await runWorkflow(one(t), { ops: gateOn(1, failing('tests/a.test.js', 'falló: adds', 'AssertionError at line 9')) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(attempts(run).length, 2)
  assert.equal(supervisions(run).length, 1, 'only the second attempt reaches a supervisor')
  assert.match(attempts(run)[1].prompt, /tests\/a\.test\.js/)
  assert.match(attempts(run)[1].prompt, /falló: adds/)
  assert.match(attempts(run)[1].prompt, /AssertionError at line 9/)
  assert.deepEqual(attempts(run).map((c) => c.effort), [RUNG1.effort, RUNG2.effort])
  const u = unitOf(run)
  assert.deepEqual([u.status, u.ladder.gateRejections, u.ladder.rises.failed], ['merged', 1, 1])
  assert.equal('corrections' in u.ladder, false)
})

test('the gate is sent with the long timeout, after the implementer and before the supervisor', async (t) => {
  const run = await runWorkflow(one(t))
  const gate = gates(run)[0]
  assert.ok(gate.prompt.startsWith(LONG))
  assert.match(gate.prompt, /aether-wt gate \d{8}-\d{6}-[0-9a-f]{4} task-1/)
  const at = (event) => run.events.indexOf(event)
  assert.ok(at('end implementer task-1') < at('start ops:gate task-1'))
  assert.ok(at('end ops:gate task-1') < at('start supervisor task-1'))
})

test('a gate answer whose checks are a list still reads as a pass to the supervisor', async (t) => {
  const run = await runWorkflow(one(t), { ops: (call, wt) => (call.kind === 'ops:gate' ? { pass: true, checks: [{ name: 'tests', pass: true }], findings: [], detail: '', tests: '12 passed', knownFailures: [], timedOut: false, files: [] } : wt(call)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.match(supervisions(run)[0].prompt, /## Gate evidence\nChecks: pass\nTests: 12 passed/)
})

test('a gate that passes gives the supervisor its evidence', async (t) => {
  const run = await runWorkflow(one(t))
  assert.match(supervisions(run)[0].prompt, /## Gate evidence\nChecks: pass\nTests: # pass 12/)
})

test('known failures are named in the evidence', async (t) => {
  const run = await runWorkflow(one(t), { ops: gateOn(9, { pass: true, checks: 'pass', findings: [], detail: '', tests: 'known failures only: tests/old.test.js', knownFailures: ['tests/old.test.js'], timedOut: false, files: [] }) })
  assert.match(supervisions(run)[0].prompt, /Known failures: tests\/old\.test\.js/)
})

test('a test run cut at the limit stays unverified without supervision or a rise (#360)', async (t) => {
  const cut = { ...failing('npm test', 'superó el tiempo límite'), timedOut: true }
  const run = await runWorkflow(one(t), { ops: gateOn(1, cut) })
  assert.ifError(run.error)
  assert.equal(attempts(run).length, 1)
  assert.equal(supervisions(run).length, 0)
  const u = unitOf(run)
  assert.equal(u.status, 'blocked')
  assert.match(u.reason, /gate-cut: .*unverified/)
  assert.equal(u.ladder.gateRejections, 1)
  assert.deepEqual(u.ladder.rises, { failed: 0, infeasible: 0 })
})

test('the same gate finding twice rises two rungs without blocking', async (t) => {
  const run = await runWorkflow(one(t), { ops: gateOn(2, failing('tests/a.test.js', 'la prueba falló')) })
  assert.deepEqual(attempts(run).map((c) => c.model), [RUNG1.model, RUNG2.model, RUNG3.model])
  assert.equal(supervisions(run).length, 1)
  assert.deepEqual(unitOf(run).ladder.rises, { failed: 2, infeasible: 0 })
})

test('a file outside Owns found by the gate goes back with its name', async (t) => {
  const run = await runWorkflow(one(t), { ops: gateOn(1, failing('src/other/x.js', 'fuera de Owns')) })
  assert.match(attempts(run)[1].prompt, /src\/other\/x\.js/)
  assert.match(attempts(run)[1].prompt, /fuera de Owns/)
})

test('the same file outside Owns twice blocks the unit as a plan error, without climbing (issue 179)', async (t) => {
  const run = await runWorkflow(one(t), { ops: gateOn(9, failing('src/other/x.js', 'fuera de Owns')) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(attempts(run).map((c) => c.model), [RUNG1.model, RUNG2.model])
  assert.equal(supervisions(run).length, 0)
  const u = unitOf(run)
  assert.equal(u.status, 'blocked')
  assert.match(u.reason, /blocked-outside-owns/)
  assert.match(u.reason, /plan error/)
  assert.match(u.reason, /src\/other\/x\.js/)
})

test('the gate also runs on an attempt that was rescued without its report', async (t) => {
  const run = await runWorkflow(one(t), {
    implementer: () => null,
    ops: (call, wt) => (call.kind === 'ops:salvage' ? { salvaged: true, files: ['src/t1/a.js'], committed: ['src/t1/a.js'], left: [], head: 'abc1234', package: '/tmp/p.diff' } : wt(call)),
  })
  assert.equal(gates(run).length, 1)
  const at = (event) => run.events.indexOf(event)
  assert.ok(at('end ops:gate task-1') < at('start supervisor task-1'))
})

test('a gate command that fails does not stop the supervisor: the evidence says the checks did not run', async (t) => {
  const run = await runWorkflow(one(t), { ops: (call, wt) => (call.kind === 'ops:gate' ? { error: 'the bin crashed' } : wt(call)) })
  assert.match(supervisions(run)[0].prompt, /Checks: not run \(.*the bin crashed.*\)/)
  assert.equal(unitOf(run).status, 'merged')
})

test('a retry after a merge conflict runs the gate again', async (t) => {
  const run = await runWorkflow(one(t), {
    ops: (call, wt) => (call.kind === 'ops:merge' && call.n === 1 ? { merged: false, reason: 'conflict', files: ['src/shared.js'], detail: 'CONFLICT' } : wt(call)),
  })
  assert.equal(gates(run).length, 2)
  assert.deepEqual(unitOf(run).ladder.rises, { failed: 0, infeasible: 0 })
  assert.equal('corrections' in unitOf(run).ladder, false)
})

test('no more than two gates run at once, and every unit still gets its turn', async (t) => {
  const args = compile(makeRepo(t), plan([task(1), task(2), task(3), task(4)]))
  let running = 0
  let most = 0
  const run = await runWorkflow(args, {
    ops: async (call, wt) => {
      if (call.kind !== 'ops:gate') return wt(call)
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 15))
      running--
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(run.result.units.map((u) => u.status), ['merged', 'merged', 'merged', 'merged'])
  assert.equal(run.calls.filter((c) => c.kind === 'ops:gate').length, 4)
  assert.ok(most >= 1 && most <= 2, `${most} gates ran at once`)
})
