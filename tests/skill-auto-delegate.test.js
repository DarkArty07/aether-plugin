'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { tempDir } = require('./helpers.js')
const task = require('../plugins/aether/lib/delegate-task.js')

const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const call = (prompt) => ({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt } })
const TECHNICAL = 'AETHER-TASK: t-1\nAETHER-OWNS: src/app.js\nAETHER-TESTS: npm test\nAdd the retry to the HTTP client in src/app.js.'

// The stub spawner records each launch of the background search and never finishes it: begin must not wait for it.
// The search is on here (the suite turns it off for every other test, tests/helpers.js), and it never reaches the network.
function world(t) {
  const dataDir = tempDir(t, 'aether-data-')
  const spawned = []
  let n = 0
  const spawner = (cmd, args, opts) => {
    spawned.push({ cmd, args, opts })
    return { unref() {} }
  }
  const deps = {
    dataDir,
    cwd: dataDir,
    now: () => 1000 + (n += 1),
    settings: NATIVE,
    newId: () => `gen-${n}`,
    pickPair: async () => ({ pick: null, quota: [] }),
    spawner,
    env: { AETHER_AUTO_SKILLS: '1' },
  }
  return { deps, spawned }
}

test('delegate-task begin: spawns background auto-skills for editing delegates without blocking and skips read-only', async (t) => {
  const { deps, spawned } = world(t)
  const plan = await task.begin(call(TECHNICAL), deps)
  assert.equal(plan.deny, undefined)
  assert.equal(plan.kind, 'first')
  assert.equal(spawned.length, 1, 'an editing delegate starts one search')
  const args = spawned[0].args
  assert.equal(args[args.indexOf('--trigger') + 1], 'delegate')
  assert.ok(args[args.indexOf('--text') + 1].includes('Add the retry'), 'the search reads the task text')
  assert.equal(spawned[0].opts.detached, true, 'the search runs detached, in the background')

  const readOnly = await task.begin(call('AETHER-TASK: t-2\nSummarize src/app.js.'), deps)
  assert.equal(readOnly.deny, undefined)
  assert.equal(readOnly.kind, 'first')
  assert.equal(spawned.length, 1, 'a read-only delegate does not search')
})

test('delegate-task begin: the background search carries the session, so the run and the brief of that session see it (finding 2)', async (t) => {
  const { deps, spawned } = world(t)
  await task.begin(call(TECHNICAL), deps)
  assert.equal(spawned.length, 1)
  const args = spawned[0].args
  assert.equal(args[args.indexOf('--session') + 1], 's1', 'the spawn names the delegate session')
})

test('delegate-task begin: a failed background search does not delay or refuse the launch', async (t) => {
  const { deps } = world(t)
  deps.spawner = () => {
    throw new Error('spawn EAGAIN')
  }
  const plan = await task.begin(call(TECHNICAL), deps)
  assert.equal(plan.deny, undefined)
  assert.equal(plan.kind, 'first')
  assert.equal(plan.args.model, 'haiku')
})

test('delegate-task begin: a refused delegate starts no background search', async (t) => {
  const { deps, spawned } = world(t)
  const plan = await task.begin(call('AETHER-TASK: t-3\nAETHER-OWNS: site/** tests/test_site.py\nWork.'), deps)
  assert.equal(typeof plan.deny, 'string')
  assert.equal(spawned.length, 0)
})

test('delegate-task begin: a delegate refused on its manual skills starts no background search either', async (t) => {
  const { deps, spawned } = world(t)
  const plan = await task.begin(call(`${TECHNICAL}\nAETHER-SKILLS: no-such-skill-zz`), deps)
  assert.equal(plan.kind, 'refused')
  assert.ok(plan.args.prompt.includes('was not launched'), 'the call is told the task did not launch')
  assert.equal(spawned.length, 0, 'the search starts only once the launch is written')
})
