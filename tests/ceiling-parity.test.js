'use strict'

// Status and refusal agree at each ceiling (spec 068, task 3; R3 and R4). For the time, cost and quota ceilings, the
// status of the open run names the ceiling if and only if every opening gate refuses the launch: `aether-delegate
// begin` (lib/delegate-task.js), `aether-plan compile` (through its bin, which holds that gate) and the opening of
// /aether:design (lib/seat-calls.js). Every record is synthetic: a tempDir repository and a data dir of its own.

const test = require('node:test')
const assert = require('node:assert/strict')
const { makeRepo, writePlan, runBin, PLAN_BIN } = require('./helpers.js')
const { setupRuns, A, HOUR, MIN } = require('./run-session-fixture.js')
const { task, plan } = require('./plan-fixtures.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const delegate = require('../plugins/aether/lib/delegate-task.js')
const seatCalls = require('../plugins/aether/lib/seat-calls.js')

const PLAIN = 'sess-plain-0000'
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const CEILINGS = ['time', 'cost', 'quota']
// The reason of each ceiling, as launchRefusal words it. The refusal text is the same for every gate.
const REASON = { time: /time ceiling/, cost: /spend ceiling/, quota: /quota brake/ }
const REFUSED = /autonomous run \S+ (reached its (time|spend) ceiling|is paused by the quota brake)/

// A repository with one open run of session A, at its ceiling or under it. The clock is the real one, because the
// compile gate is a bin that reads it: every moment of the run is set relative to it.
function setupAtCeiling(t, ceiling, { atCeiling = true } = {}) {
  const repo = makeRepo(t)
  const s = setupRuns(t, { repo })
  const now = Date.now()
  if (ceiling === 'time') {
    s.open(A, { hours: 1 }, now - (atCeiling ? 2 : 0.5) * HOUR)
  } else if (ceiling === 'cost') {
    s.open(A, { usd: 10 }, now - 10 * MIN)
    autonomy.spend(repo.dir, atCeiling ? 12 : 5, 'seat-test', { now, dataDir: s.dataDir, session: A })
  } else {
    s.open(A, { hours: 1 }, now - 10 * MIN)
    if (atCeiling) {
      autonomy.recordCrossing(
        repo.dir,
        { kind: 'five_hour', percentUsed: 80, resetsAt: new Date(now + HOUR).toISOString(), threshold: 80 },
        { now, dataDir: s.dataDir, session: A },
      )
    }
  }
  return { repo, dataDir: s.dataDir, now }
}

// The three opening gates, as the launch of `session` reaches each one. Each reports whether it refused for a ceiling,
// whether it went through, and why. A gate that fails for another reason neither refuses nor goes through, so a case
// under the ceiling cannot pass just because the launch broke first.
function gates(s, session) {
  const env = { AETHER_DATA_DIR: s.dataDir, CLAUDE_CODE_SESSION_ID: session }
  return [
    {
      label: 'aether-delegate begin',
      run: async () => {
        const plan = await delegate.begin(
          { session, event: { subagent_type: 'general-purpose', description: 'gate', prompt: 'AETHER-TASK: gate-task\nDo the work.' } },
          { dataDir: s.dataDir, cwd: s.repo.dir, now: () => s.now, settings: NATIVE, newId: () => 'gate', pickPair: async () => ({ pick: null, quota: [] }) },
        )
        return { refused: REFUSED.test(plan.deny || ''), accepted: !plan.deny && plan.kind !== 'refused', reason: plan.deny || '' }
      },
    },
    {
      label: 'aether-plan compile',
      run: async () => {
        const file = writePlan(s.repo.dir, plan([task(1), task(2)]))
        const r = runBin(PLAN_BIN, ['compile', file, '--no-lanes'], s.repo.dir, env)
        const message = (r.json && r.json.errors && r.json.errors[0]) || ''
        return { refused: REFUSED.test(message), accepted: r.status === 0 && Boolean(r.json?.runId), reason: message || r.stderr }
      },
    },
    {
      label: 'the opening of /aether:design',
      run: async () => {
        const r = seatCalls.start(
          s.repo.dir,
          { seat: 'writer', session, feature: 'specs/068-estabilizacion-1-0', superdelegation: 'off', harnesses: 'grok', digest: 'gate' },
          { env, now: s.now },
        )
        // No message file was written for the seat: past the gate, the round stops there.
        return { refused: r.refused === true, accepted: r.unavailable === 'message', reason: r.reason || '' }
      },
    },
  ]
}

const statusOf = (s) => autonomy.status(s.repo.dir, { session: A, dataDir: s.dataDir, now: s.now })

for (const ceiling of CEILINGS) {
  test(`at the ${ceiling} ceiling, status.stop and every gate refuse together`, async (t) => {
    const s = setupAtCeiling(t, ceiling)
    assert.equal(statusOf(s).stop, ceiling)
    for (const gate of gates(s, A)) {
      const r = await gate.run()
      assert.equal(r.refused, true, `${gate.label} must refuse at ${ceiling}: ${r.reason}`)
      assert.match(r.reason, REASON[ceiling])
    }
  })

  test(`under the ${ceiling} ceiling, status has no stop and no gate refuses`, async (t) => {
    const s = setupAtCeiling(t, ceiling, { atCeiling: false })
    assert.equal(statusOf(s).stop, null)
    for (const gate of gates(s, A)) {
      const r = await gate.run()
      assert.equal(r.refused, false, `${gate.label} must not refuse under the ${ceiling} ceiling: ${r.reason}`)
      assert.equal(r.accepted, true, `${gate.label} must go through under the ${ceiling} ceiling: ${r.reason}`)
    }
  })

  test(`a session that is not a Lead session is not refused at the ${ceiling} ceiling`, async (t) => {
    const s = setupAtCeiling(t, ceiling)
    assert.equal(statusOf(s).stop, ceiling)
    for (const gate of gates(s, PLAIN)) {
      const r = await gate.run()
      assert.equal(r.refused, false, `${gate.label} must not refuse a plain session: ${r.reason}`)
      assert.equal(r.accepted, true, `${gate.label} must let a plain session through: ${r.reason}`)
    }
  })
}
