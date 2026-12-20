'use strict'

// A resumed unit (one whose ladder already holds an attempt) goes through `aether-wt ensure` before its next attempt,
// so it starts on the advanced base; a base conflict blocks it with no attempt counted and no ladder step.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')

const OPS_MODULE = path.join(__dirname, '..', 'plugins', 'aether', 'hooks', 'ops-command.mjs')

const one = (t) => compile(makeRepo(t), plan([task(1)]))
const retry = (title) => ({ verdict: 'retry', findings: [{ severity: 'important', title, file: 'src/t1/a.js:3', evidence: `evidence of ${title}` }], ruling: `Retry: ${title}.`, guidance: 'fix it', question: '' })
const verdict = (kind, ruling, extra = {}) => ({ verdict: kind, findings: [], ruling, guidance: '', question: '', ...extra })
const unitOf = (run, id = 'task-1') => run.result.units.find((u) => u.id === id)
const ensureCalls = (run) => run.calls.filter((c) => c.kind === 'ops:ensure')
const implementerCalls = (run) => run.calls.filter((c) => c.role === 'implementer')
const ladderAttempts = (args) => JSON.parse(fs.readFileSync(path.join(args.runDir, 'ladder', 'task-1.json'), 'utf8')).state.attempts

// A first run that rejects one attempt (retry) and then blocks the unit: the relaunch resumes it with one attempt on its ladder.
async function resumable(t) {
  const args = one(t)
  const first = await runWorkflow(args, {
    supervisor: (call) => (call.n === 1 ? retry('gap') : verdict('block', 'Block: needs the owner.', { question: 'Which format?' })),
  })
  assert.equal(unitOf(first).status, 'blocked')
  assert.equal(ladderAttempts(args), 1, 'the first run spends one attempt')
  return args
}

test('the exact ensure prompt the workflow sends is accepted by the mod (parseOpsPrompt)', async (t) => {
  const { parseOpsPrompt } = await import(OPS_MODULE)
  const args = await resumable(t)
  const run = await runWorkflow(args)
  assert.equal(ensureCalls(run).length, 1)
  const call = ensureCalls(run)[0]
  const parsed = parseOpsPrompt(call.prompt)
  assert.notEqual(parsed, null, call.prompt)
  assert.equal(parsed.bin, 'aether-wt')
  assert.deepEqual(parsed.args, ['ensure', args.runId, 'task-1'])
})

test('a unit with attempts > 0 calls ensure before its next attempt', async (t) => {
  const args = await resumable(t)
  const run = await runWorkflow(args)
  const ensureAt = run.calls.findIndex((c) => c.kind === 'ops:ensure' && c.unit === 'task-1')
  const implementAt = run.calls.findIndex((c) => c.role === 'implementer' && c.unit === 'task-1')
  assert.notEqual(ensureAt, -1, 'the resumed unit runs ensure')
  assert.ok(ensureAt < implementAt, 'ensure comes before the implementer')
  assert.equal(unitOf(run).status, 'merged')
})

test('an advanced base is used and the attempt runs as usual', async (t) => {
  const args = await resumable(t)
  const run = await runWorkflow(args, { ensure: { 'task-1': { advanced: true } } })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(unitOf(run).status, 'merged')
  assert.equal(implementerCalls(run).length, 1, 'the resumed attempt runs once')
  assert.equal(ladderAttempts(args), 2, 'the attempt is recorded as usual')
})

test('a base conflict blocks the unit as blocked-base-conflict with no attempt counted and no ladder step', async (t) => {
  const args = await resumable(t)
  const run = await runWorkflow(args, { ensure: { 'task-1': { conflict: ['src/t1/a.js'] } } })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = unitOf(run)
  assert.equal(unit.status, 'blocked')
  assert.match(unit.reason, /^blocked-base-conflict: src\/t1\/a\.js/)
  assert.equal(unit.attempts, 0, 'no attempt is counted in this run')
  assert.equal(ladderAttempts(args), 1, 'the earlier attempt only')
  assert.equal(implementerCalls(run).length, 0)
})

test('blocked-base-conflict does not open the Lead wait (it is not a STUCK reason)', async (t) => {
  const args = await resumable(t)
  const run = await runWorkflow(args, { stuckWait: 120, ensure: { 'task-1': { conflict: ['src/t1/a.js'] } } })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(unitOf(run).status, 'blocked')
  assert.match(unitOf(run).reason, /^blocked-base-conflict: /)
  assert.equal(run.calls.filter((c) => c.kind === 'ops:stuck').length, 0, 'no stuck wait is opened')
  assert.equal(run.ticks.length, 0, 'no wait clock runs')
})

test('a unit with no recorded attempt does not run the ensure step', async (t) => {
  const args = one(t)
  const run = await runWorkflow(args)
  assert.equal(unitOf(run).status, 'merged')
  assert.equal(ensureCalls(run).length, 0)
})

test('the unit branch and patch are named in the block message for recovery', async (t) => {
  const args = await resumable(t)
  const run = await runWorkflow(args, { ensure: { 'task-1': { conflict: ['src/t1/a.js'] } } })
  const reason = unitOf(run).reason
  assert.ok(reason.includes(`aether/${args.runId}/task-1`), reason)
  assert.ok(reason.includes(`${args.runDir}/patches/task-1.patch`), reason)
})

for (const error of ['integration merge lock is busy; retry the operation', 'integration has unverified state without a proven base; retry ensure after recovery']) {
  test(`retries a transient ensure error: ${error}`, async (t) => {
    const args = await resumable(t)
    let reads = 0
    const run = await runWorkflow(args, { ensure: { get 'task-1'() { return ++reads === 1 ? { error } : { advanced: true } } } })
    assert.equal(unitOf(run).status, 'merged')
    assert.equal(ensureCalls(run).length, 2)
    assert.equal(ladderAttempts(args), 2)
  })
}

test('persistent transient ensure errors stop before an attempt', async (t) => {
  const args = await resumable(t)
  const error = 'integration merge lock is busy; retry the operation'
  const run = await runWorkflow(args, { ensure: { 'task-1': { error } } })
  assert.equal(ensureCalls(run).length, 3)
  assert.equal(unitOf(run).status, 'blocked')
  assert.match(unitOf(run).reason, /integration merge lock is busy/)
  assert.equal(unitOf(run).attempts, 0)
  assert.equal(ladderAttempts(args), 1)
  assert.equal(implementerCalls(run).length, 0)
})

test('a conflict after a transient error blocks without an attempt', async (t) => {
  const args = await resumable(t)
  let reads = 0
  const run = await runWorkflow(args, { ensure: { get 'task-1'() { return ++reads === 1 ? { error: 'integration merge lock is busy; retry the operation' } : { conflict: ['src/t1/a.js'] } } } })
  assert.equal(ensureCalls(run).length, 2)
  assert.match(unitOf(run).reason, /^blocked-base-conflict:/)
  assert.equal(ladderAttempts(args), 1)
  assert.equal(implementerCalls(run).length, 0)
})

test('a non-transient ensure error is not retried', async (t) => {
  const args = await resumable(t)
  const run = await runWorkflow(args, { ensure: { 'task-1': { error: 'unexpected failure' } } })
  assert.equal(ensureCalls(run).length, 1)
  assert.equal(unitOf(run).status, 'blocked')
  assert.equal(ladderAttempts(args), 1)
  assert.equal(implementerCalls(run).length, 0)
})
