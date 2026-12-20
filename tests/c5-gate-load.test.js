// #360 real. A gate cut by time can push a good unit up the ladder.
// Evidencia: the synthetic timeout raised the rung before the fix. The workflow now marks the unit unverified, and a completed assertion failure still raises the rung.
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { WT_BIN, makeRepo, compile, commitIn, runBin } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')
const { gateCommand } = require('../plugins/aether/lib/wt-gate.js')
const ladder = require('../plugins/aether/lib/ladder.js')

const config = ladder.loadLadder()
const TIMEOUT_MS = 1000
const STARTED_AT = 5000

function fixture(t) {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)], {
    execution: [`- Test command: \`${process.execPath} -e ""\``],
  }))
  const { runId } = args
  const { path: worktree } = runBin(WT_BIN, ['ensure', runId, 'task-1'], repo.dir).json
  commitIn(repo, worktree, 'src/t1/a.js', 'one\n', 'add a')

  const gate = (now, outputTail = '') => gateCommand(repo.dir, runId, 'task-1', {
    timeoutMs: TIMEOUT_MS,
    runTests(cwd, command, { timeoutMs }) {
      assert.equal(cwd, worktree)
      assert.match(command, / -e /)
      assert.equal(timeoutMs, TIMEOUT_MS)
      const timedOut = now - STARTED_AT >= timeoutMs
      return { timedOut, exitCode: timedOut ? null : outputTail ? 1 : 0, outputTail }
    },
  })
  return { args, gate }
}

test('#360: a gate cut by time is reported as a cut, not as a failing test of the work', (t) => {
  const result = fixture(t).gate(6001, 'not ok 1 - partial output')
  assert.equal(result.pass, false)
  assert.equal(result.timedOut, true)
  assert.deepEqual(result.findings, [ladder.GATE_CUT])
})

test('#360: a cut gate is retried or marked unverified and does not climb the ladder as a defect', async (t) => {
  const { args, gate } = fixture(t)
  const result = await runWorkflow(args, {
    ops: (call, fallback) => call.kind === 'ops:gate' ? gate(6001) : fallback(call),
  })
  assert.ifError(result.error)
  const [unit] = result.result.units
  assert.equal(unit.status, 'blocked')
  assert.match(unit.reason, /gate-cut: .*unverified/)
  assert.equal(unit.ladder.rises.failed, 0)
  assert.equal(result.calls.filter((call) => call.role === 'implementer').length, 1)
})

test('#360: a gate that fails an assertion within the time is a defect of the work', (t) => {
  const gate = fixture(t).gate(5999, 'not ok 1 - assertion failed')
  assert.equal(gate.timedOut, false)
  assert.deepEqual(gate.findings, [{ file: 'npm test', what: 'falló: assertion failed', own: null }])
  const result = ladder.judge(ladder.newState(config), { kind: 'fix', findings: gate.findings }, config)
  assert.equal(result.next.kind, 'rise')
})

test('#360: the cut is decided by the clock value passed in, with no real waiting', (t) => {
  const { gate } = fixture(t)
  const deadline = STARTED_AT + TIMEOUT_MS
  assert.equal(gate(deadline - 1).pass, true)
  assert.equal(gate(deadline).timedOut, true)
})
