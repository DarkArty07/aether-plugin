// #360 real. A gate cut by time can push a good unit up the ladder.
// Evidencia: the synthetic timeout raised the rung before the fix. A completed assertion failure still raises it.
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { WT_BIN, makeRepo, compile, commitIn, runBin } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { gateCommand } = require('../plugins/aether/lib/wt-gate.js')
const ladder = require('../plugins/aether/lib/ladder.js')

const config = ladder.loadLadder()
const TIMEOUT_MS = 1000

function fixture(t) {
  const repo = makeRepo(t)
  const { runId } = compile(repo, plan([task(1)], {
    execution: [`- Test command: \`${process.execPath} -e ""\``],
  }))
  const { path: worktree } = runBin(WT_BIN, ['ensure', runId, 'task-1'], repo.dir).json
  commitIn(repo, worktree, 'src/t1/a.js', 'one\n', 'add a')

  return (now, outputTail = '') => gateCommand(repo.dir, runId, 'task-1', {
    timeoutMs: TIMEOUT_MS,
    runTests(cwd, command, { timeoutMs }) {
      assert.equal(cwd, worktree)
      assert.match(command, / -e /)
      assert.equal(timeoutMs, TIMEOUT_MS)
      const timedOut = now - 5000 >= timeoutMs
      return { timedOut, exitCode: timedOut ? null : outputTail ? 1 : 0, outputTail }
    },
  })
}

test('#360: a gate cut by time is reported as a cut, not as a failing test of the work', (t) => {
  const gate = fixture(t)(6001, 'not ok 1 - partial output')
  assert.equal(gate.pass, false)
  assert.equal(gate.timedOut, true)
  assert.deepEqual(gate.findings, [ladder.GATE_CUT])
})

test('#360: a cut gate is retried or marked unverified and does not climb the ladder as a defect', (t) => {
  const { findings } = fixture(t)(6001)
  const state = ladder.newState(config)
  const result = ladder.judge(state, { kind: 'fix', findings }, config)
  assert.equal(result.state.step, state.step)
  assert.equal(result.next.kind, 'blocked')
  assert.equal(result.next.cause, 'gate-cut')
})

test('#360: a gate that fails an assertion within the time is a defect of the work', (t) => {
  const gate = fixture(t)(5999, 'not ok 1 - assertion failed')
  assert.equal(gate.timedOut, false)
  assert.deepEqual(gate.findings, [{ file: 'npm test', what: 'falló: assertion failed', own: null }])
  const result = ladder.judge(ladder.newState(config), { kind: 'fix', findings: gate.findings }, config)
  assert.equal(result.next.kind, 'rise')
})

test('#360: the cut is decided by the clock value passed in, with no real waiting', (t) => {
  const gate = fixture(t)
  assert.equal(gate(5999).pass, true)
  assert.equal(gate(6000).timedOut, true)
})
