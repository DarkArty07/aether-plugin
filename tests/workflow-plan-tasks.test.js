'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')

test('partial plan defers review, unless forced', async (t) => {
  const args = compile(makeRepo(t), plan([task(1), task(2), task(3)]), ['--only', 'task-1,task-2'])
  assert.deepEqual(args.planTasks, ['task-1', 'task-2', 'task-3'])
  const run = await runWorkflow(args)
  assert.ifError(run.error)
  assert.equal(run.result.finalReview.status, 'deferred')
  assert.match(run.result.finalReview.reason, /every plan task is merged/)
  assert.match(run.result.finalReview.reason, /task-3/)
  assert.equal(run.calls.filter(c => c.role === 'reviewer').length, 0)
  const forceArgs = compile(makeRepo(t), plan([task(1), task(2), task(3)]), ['--only', 'task-1,task-2'])
  const forced = await runWorkflow({ ...forceArgs, review: true })
  assert.equal(forced.calls.filter(c => c.role === 'reviewer').length, 1)
})

test('old arguments and complete plans review; invalid plan ids are rejected', async (t) => {
  const args = compile(makeRepo(t), plan([task(1)]))
  const complete = await runWorkflow(args)
  assert.equal(complete.calls.filter(c => c.role === 'reviewer').length, 1)
  const { planTasks, ...old } = compile(makeRepo(t), plan([task(1)]))
  const previous = await runWorkflow(old)
  assert.equal(previous.calls.filter(c => c.role === 'reviewer').length, 1)
  const invalid = await runWorkflow({ ...args, planTasks: ['bad'] })
  assert.match(invalid.error.message, /planTasks/)
})

test('the last batch reviews the integrated plan once', async (t) => {
  const args = compile(makeRepo(t), plan([task(1), task(2), task(3)]), ['--only', 'task-3'])
  const earlierUnits = [1, 2].map(n => ({ id: `task-${n}`, title: `task ${n}`, area: args.tasks['task-3'].area, status: 'merged', owns: [], minors: [], tiers: [] }))
  const run = await runWorkflow({ ...args, earlierUnits })
  assert.equal(run.result.finalReview.status, 'done')
  const reviewers = run.calls.filter((call) => call.role === 'reviewer')
  assert.equal(reviewers.length, 1)
  for (const id of args.planTasks) {
    assert.match(reviewers[0].prompt, new RegExp(`- ${id} \\(.*\\): merged`))
  }
})
