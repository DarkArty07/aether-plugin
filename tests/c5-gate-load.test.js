// #360 real. A time-cut gate can escalate a good unit as a defect.
// Evidencia: a cut-only verdict currently rises; assertion failures still rise.
'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const ladder = require('../plugins/aether/lib/ladder.js')
const config = ladder.loadLadder()

test('#360: a cut gate is retried or marked unverified and does not climb the ladder as a defect', () => {
  const state = ladder.newState(config)
  const result = ladder.judge(state, { kind: 'fix', findings: [ladder.GATE_CUT] }, config)
  assert.equal(result.state.step, state.step)
})

test('#360: a gate that fails an assertion within the time is a defect of the work', () => {
  const state = ladder.newState(config)
  const result = ladder.judge(state, { kind: 'fix', findings: [{ file: 'test.js', what: 'assertion failed' }] }, config)
  assert.equal(result.next.kind, 'rise')
})
