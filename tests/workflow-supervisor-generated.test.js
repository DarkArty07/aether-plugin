'use strict'
// Spec 056 (R14, #350, final review 2 finding 14): the supervisor's prompt names the task's generated-file
// patterns, and the supervisor's Outside Owns rule excludes those files.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile, PLUGIN } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')

const pinned = { tier: 'haiku xhigh — complete code' }

// One compiled task. The generated-file line goes into the plan's Aether Execution, as a real plan declares it.
function oneTask(t, execution) {
  const repo = makeRepo(t)
  return compile(repo, plan([task(1, pinned)], { execution }))
}

async function supervisorPromptOf(args) {
  const run = await runWorkflow(JSON.stringify(args))
  assert.equal(run.error, null, run.error && run.error.stack)
  const call = run.calls.find((c) => c.role === 'supervisor' && c.unit === 'task-1')
  assert.ok(call, 'the supervisor reviewed task-1')
  return call.prompt
}

test('a task with generated patterns gets a Generated files line under its Owns line in the supervisor prompt (spec 056, R14)', async (t) => {
  const args = oneTask(t, ['- Test command: `true`', '- Generated files: `*.uid`'])
  assert.deepEqual(args.tasks['task-1'].generated, ['*.uid'], 'the compiled task carries the pattern')
  const prompt = await supervisorPromptOf(args)
  const lines = prompt.split('\n')
  const owns = lines.findIndex((l) => l.startsWith('Owns: '))
  assert.ok(owns !== -1, 'the prompt has an Owns line')
  assert.match(lines[owns + 1], /^Generated files: \*\.uid \(a file that matches one, in the same folder as a file the Owns names, is the unit's own\)$/)
})

test('a task without generated patterns gets the same supervisor prompt as before, with no Generated files line (spec 056, R14)', async (t) => {
  const args = oneTask(t, ['- Test command: `true`'])
  assert.deepEqual(args.tasks['task-1'].generated, [])
  const prompt = await supervisorPromptOf(args)
  assert.ok(!prompt.includes('Generated files'), 'no generated line without patterns')
  const lines = prompt.split('\n')
  const owns = lines.findIndex((l) => l.startsWith('Owns: '))
  assert.equal(lines[owns + 1], '', 'the Owns line is followed by the blank line, as before')
})

test('the supervisor rule excludes the generated files the prompt names (spec 056, R14)', () => {
  const text = fs.readFileSync(path.join(PLUGIN, 'agents', 'supervisor.md'), 'utf8')
  const line = text.split('\n').find((l) => l.includes('**Outside Owns:**'))
  assert.ok(line, 'the Outside Owns rule is there')
  assert.match(line, /Generated files/)
})
