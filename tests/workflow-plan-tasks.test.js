'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile, commitIn } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')

const planTasks = ['task-1', 'task-2', 'task-3']
const markdown = plan([task(1), task(2), task(3)])
const reviewers = (run) => run.calls.filter((call) => call.role === 'reviewer')
const batch = (repo) => compile(repo, markdown, ['--only', 'task-1,task-2'])

test('a batch that integrates all of its own units does not review while the plan has tasks left (#361)', async (t) => {
  const run = await runWorkflow(batch(makeRepo(t)))
  assert.equal(run.error, null, run.error?.stack)
  assert.deepEqual(run.result.units.map((unit) => unit.status), ['merged', 'merged'])
  assert.equal(run.result.finalReview.status, 'deferred')
  assert.match(run.result.finalReview.reason, /task-3/)
  assert.equal(reviewers(run).length, 0)
})

test('the last batch integrates everything and the integrated set is reviewed once', async (t) => {
  const repo = makeRepo(t)
  const first = batch(repo)
  const initial = await runWorkflow(first)
  assert.equal(initial.error, null, initial.error?.stack)
  assert.equal(initial.result.finalReview.status, 'deferred')
  assert.equal(reviewers(initial).length, 0)
  fs.writeFileSync(path.join(first.runDir, 'result.json'), JSON.stringify(initial.result))
  commitIn(repo, repo.dir, 'src/by-hand.js', 'integrated\n', 'integrated by hand')
  const last = compile(repo, markdown, ['--run', first.runId, '--only', 'task-3'])
  assert.deepEqual(last.earlierUnits.map((unit) => unit.id), ['task-1', 'task-2'])
  const run = await runWorkflow(last)
  assert.equal(run.error, null, run.error?.stack)
  assert.deepEqual(run.result.units.map((unit) => [unit.id, unit.status]), [['task-3', 'merged']])
  assert.equal(run.result.finalReview.status, 'done')
  const calls = reviewers(run)
  assert.equal(calls.length, 1)
  for (const id of planTasks) assert.match(calls[0].prompt, new RegExp(`- ${id} \\(.*\\): merged`))
})

test('alreadyMerged counts toward plan completion', async (t) => {
  const args = batch(makeRepo(t))
  const run = await runWorkflow({ ...args, alreadyMerged: ['task-3'] })
  assert.equal(run.error, null, run.error?.stack)
  assert.equal(run.result.finalReview.status, 'done')
  assert.equal(reviewers(run).length, 1)
})

test('an empty relaunch names tasks left outside its merged selection', async (t) => {
  const args = batch(makeRepo(t))
  const run = await runWorkflow({ ...args, waves: [], tasks: {}, alreadyMerged: ['task-1', 'task-2'] })
  assert.equal(run.error, null, run.error?.stack)
  assert.equal(run.result.finalReview.status, 'deferred')
  assert.match(run.result.finalReview.reason, /task-3/)
  assert.equal(reviewers(run).length, 0)
})

test('input.review === true forces the review with tasks left', async (t) => {
  const run = await runWorkflow({ ...batch(makeRepo(t)), review: true })
  assert.equal(run.error, null, run.error?.stack)
  assert.equal(run.result.finalReview.status, 'done')
  assert.equal(reviewers(run).length, 1)
})

test('arguments without planTasks behave as before', async (t) => {
  const args = batch(makeRepo(t))
  delete args.planTasks
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error?.stack)
  assert.equal(run.result.finalReview.status, 'done')
  assert.equal(reviewers(run).length, 1)
})

test('a complete run (no --only) reviews as before', async (t) => {
  const args = compile(makeRepo(t), markdown)
  assert.deepEqual(args.planTasks, planTasks)
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error?.stack)
  assert.equal(run.result.finalReview.status, 'done')
  assert.equal(reviewers(run).length, 1)
})

test('a planTasks entry that is not a task id is rejected', async (t) => {
  const run = await runWorkflow({ ...batch(makeRepo(t)), planTasks: ['task-1', 'bad-id'] })
  assert.equal(run.error?.message, 'aether:run args are missing or invalid: planTasks')
  assert.equal(run.calls.length, 0)
})
