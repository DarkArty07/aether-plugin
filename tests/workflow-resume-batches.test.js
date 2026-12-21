'use strict'

// Issues #363 and #361 (spec 068, C4): a plan of three tasks runs in two `--only` batches. Batch 1 ends with task-2
// unmerged after its first attempt (the interruption): its attempt stays on its ladder and its work is kept as a
// patch. The integration branch then advances by hand, and batch 2 resumes task-2 through `ensure`. A batch that
// leaves plan tasks undone defers the final review; the batch that completes the plan reviews the integrated set once.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile, commitIn } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')

const TASKS = [task(1), task(2), task(3)]
const retry = (title) => ({ verdict: 'retry', findings: [{ severity: 'important', title, file: 'src/t2/a.js:3', evidence: `evidence of ${title}` }], ruling: `Retry: ${title}.`, guidance: 'fix it', question: '' })
const block = (ruling) => ({ verdict: 'block', findings: [], ruling, guidance: '', question: '' })
const reviewers = (run) => run.calls.filter((c) => c.role === 'reviewer')
const reviewLog = (run) => run.logs.filter((line) => line.startsWith('final review on '))
const ensureCalls = (run) => run.calls.filter((c) => c.kind === 'ops:ensure')
const implementerCalls = (run, unit) => run.calls.filter((c) => c.role === 'implementer' && c.unit === unit)
const statusesOf = (run) => run.result.units.map((u) => [u.id, u.status])
const unitOf = (run, id) => run.result.units.find((u) => u.id === id)
const ladderAttempts = (args, unit) => JSON.parse(fs.readFileSync(path.join(args.runDir, 'ladder', `${unit}.json`), 'utf8')).state.attempts

// Batch 1, `--only task-1,task-2`: task-1 merges; task-2 is sent back once and then blocked, so the batch ends with it
// unmerged, its attempt on its ladder and its work kept as a patch. Nothing reviews: task-3 is still undone.
async function firstBatch(t) {
  const repo = makeRepo(t)
  const args = compile(repo, plan(TASKS), ['--only', 'task-1,task-2'])
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-2' ? (call.n === 1 ? retry('gap') : block('Block: needs the owner.')) : approve(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  // The Lead saves the launch's result in the run directory, where the next compile reads it.
  fs.writeFileSync(path.join(args.runDir, 'result.json'), JSON.stringify(run.result))
  return { repo, args, run }
}

// The integration branch moves on by hand, as another unit's integration would have moved it; then batch 2 compiles
// `--only task-2,task-3` against the run of batch 1.
function secondBatch(repo, args) {
  commitIn(repo, repo.dir, 'src/by-hand.js', 'integrated by hand\n', 'integrated by hand')
  return compile(repo, plan(TASKS), ['--run', args.runId, '--only', 'task-2,task-3'])
}

test('three tasks in two --only batches, an interruption and a resume with an advanced base (#363, #361)', async (t) => {
  const { repo, args, run: first } = await firstBatch(t)
  assert.deepEqual(statusesOf(first), [
    ['task-1', 'merged'],
    ['task-2', 'blocked'],
  ])
  assert.equal(first.result.finalReview.status, 'deferred')
  assert.match(first.result.finalReview.reason, /Plan tasks remaining: task-3\./)
  assert.equal(reviewers(first).length, 0, 'batch 1 never reviews')
  assert.equal(reviewLog(first).length, 0)
  assert.equal(ladderAttempts(args, 'task-2'), 1, 'the interrupted attempt stays on the ladder')

  const resumed = secondBatch(repo, args)
  assert.deepEqual(resumed.earlierUnits.map((u) => u.id), ['task-1'])
  assert.deepEqual(resumed.planTasks, ['task-1', 'task-2', 'task-3'])
  assert.deepEqual(resumed.waves.flat().sort(), ['task-2', 'task-3'])

  const second = await runWorkflow(resumed, { ensure: { 'task-2': { advanced: true } } })
  assert.equal(second.error, null, second.error && second.error.stack)
  assert.deepEqual(statusesOf(second).sort(), [
    ['task-2', 'merged'],
    ['task-3', 'merged'],
  ])
  // Every unit goes through ensure before its attempt: the resumed task-2 and the new task-3 alike.
  const ensures = ensureCalls(second)
  assert.deepEqual(ensures.map((c) => c.unit).sort(), ['task-2', 'task-3'])
  for (const id of ['task-2', 'task-3']) {
    const ensureAt = second.calls.findIndex((c) => c.kind === 'ops:ensure' && c.unit === id)
    assert.ok(ensureAt < second.calls.indexOf(implementerCalls(second, id)[0]), `ensure comes before the attempt of ${id}`)
  }
  assert.equal(implementerCalls(second, 'task-3').length, 1)

  assert.equal(second.result.finalReview.status, 'done')
  assert.equal(reviewLog(second).length, 1, 'the batch that completes the plan reviews once')
  assert.ok(reviewers(second).length >= 1)
  for (const id of ['task-1', 'task-2', 'task-3']) {
    assert.ok(
      reviewers(second).some((c) => new RegExp(`- ${id} \\(.*\\): merged`).test(c.prompt)),
      `the review covers ${id}`,
    )
  }
  const diff = second.calls.find((c) => c.kind === 'ops:diff')
  assert.match(diff.command.line, new RegExp(`aether-wt diff ${args.runId} --final`))
})

test('a resumed unit whose base conflicts ends blocked, with no attempt on the ladder, and the batch defers the review', async (t) => {
  const { repo, args } = await firstBatch(t)
  const resumed = secondBatch(repo, args)
  const second = await runWorkflow(resumed, { ensure: { 'task-2': { conflict: ['src/t2/a.js'] } } })
  assert.equal(second.error, null, second.error && second.error.stack)

  const blocked = unitOf(second, 'task-2')
  assert.equal(blocked.status, 'blocked')
  assert.match(blocked.reason, /^blocked-base-conflict: src\/t2\/a\.js/)
  assert.equal(blocked.attempts, 0, 'no attempt is counted in this batch')
  assert.equal(ladderAttempts(args, 'task-2'), 1, 'the ladder keeps the batch 1 attempt only')
  assert.equal(implementerCalls(second, 'task-2').length, 0)
  assert.equal(unitOf(second, 'task-3').status, 'merged')

  assert.equal(second.result.finalReview.status, 'deferred')
  assert.match(second.result.finalReview.reason, /^1 blocked, 0 skipped, 0 not run\. /)
  assert.equal(reviewers(second).length, 0)
  assert.equal(reviewLog(second).length, 0)
})

test('batch 1 interrupted before any integration is relaunched without paying twice for a stored patch', async (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan(TASKS), ['--only', 'task-1,task-2'])
  // Nothing integrates in batch 1: each unit is sent back once and then blocked, so both keep their work as a patch.
  const first = await runWorkflow(args, {
    supervisor: (call, approve) => (call.n === 1 ? retry('gap') : block('Block: interrupted before integration.')),
  })
  assert.equal(first.error, null, first.error && first.error.stack)
  assert.deepEqual(statusesOf(first), [
    ['task-1', 'blocked'],
    ['task-2', 'blocked'],
  ])
  fs.writeFileSync(path.join(args.runDir, 'result.json'), JSON.stringify(first.result))
  const attemptsBefore = { 'task-1': ladderAttempts(args, 'task-1'), 'task-2': ladderAttempts(args, 'task-2') }
  const storedBefore = { 'task-1': unitOf(first, 'task-1').patch, 'task-2': unitOf(first, 'task-2').patch }
  assert.equal(storedBefore['task-1'], path.join(args.runDir, 'patches', 'task-1.patch'))
  assert.equal(storedBefore['task-2'], path.join(args.runDir, 'patches', 'task-2.patch'))

  // The relaunch compiles the same batch again. Its units resume through ensure and take one new attempt each:
  // the stored attempts are not run again, so no unit pays for the same attempt twice.
  const relaunch = compile(repo, plan(TASKS), ['--run', args.runId, '--only', 'task-1,task-2'])
  assert.equal(relaunch.earlierUnits, undefined, 'nothing was integrated, so no earlier unit is handed over')
  const second = await runWorkflow(relaunch)
  assert.equal(second.error, null, second.error && second.error.stack)
  assert.deepEqual(statusesOf(second), [
    ['task-1', 'merged'],
    ['task-2', 'merged'],
  ])
  for (const id of ['task-1', 'task-2']) {
    assert.equal(implementerCalls(second, id).length, 1, `${id} takes one new attempt`)
    assert.equal(ladderAttempts(args, id), attemptsBefore[id] + 1, `${id} counts the stored attempt once and the new one once`)
    const ensureAt = second.calls.findIndex((c) => c.kind === 'ops:ensure' && c.unit === id)
    assert.ok(ensureAt !== -1 && ensureAt < second.calls.indexOf(implementerCalls(second, id)[0]), `${id} is advanced before its attempt`)
  }
  // The batch covers only task-1 and task-2 of the three-task plan, so the review stays deferred and names task-3.
  assert.equal(second.result.finalReview.status, 'deferred')
  assert.match(second.result.finalReview.reason, /Plan tasks remaining: task-3\./)
  assert.equal(reviewLog(second).length, 0)
})
