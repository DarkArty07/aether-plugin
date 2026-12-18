'use strict'

// Dry plans of the named case set key4 and of --cases comma lists, and the refusals of --cases. Plans
// make no live call, and a run without --paid-call stops before anything is spawned.
const assert = require('node:assert/strict')
const test = require('node:test')
const { main } = require('../scripts/lead-eval.js')

const KEY4 = ['research-382-sessions', 'research-sync-cause', 'implementation-reservation', 'implementation-price-regression']

test('a dry plan with --cases key4 lists exactly the four cases, and count is 4 x repeats x models', () => {
  const plan = main(['plan', '--model', 'model-a', '--model', 'model-b', '--repeat', '3', '--budget-usd', '48', '--cases', 'key4'])
  assert.equal(plan.mode, 'plan')
  assert.equal(plan.split, 'pilot')
  assert.deepEqual(plan.cases, KEY4)
  assert.equal(plan.count, 4 * 3 * 2)
  assert.equal(plan.perCase, 2)
  assert.equal(plan.sessionUsd, null)
  assert.deepEqual(plan.models, ['model-a', 'model-b'])
})

test('a dry plan with key4 prints the budget that starts every session at its cap, from --session-usd when given', () => {
  const equal = main(['plan', '--model', 'model-a', '--budget-usd', '10', '--cases', 'key4'])
  assert.equal(equal.perCase, 2.5)
  assert.equal(equal.minBudgetUsdIfEachCostsCap, 10)

  const capped = main(['plan', '--model', 'model-a', '--budget-usd', '10', '--session-usd', '1.5', '--cases', 'key4'])
  assert.equal(capped.sessionUsd, 1.5)
  assert.equal(capped.minBudgetUsdIfEachCostsCap, 6)
})

test('a single-case plan prints the minimum too; a run with key4 refuses without --paid-call before it starts', () => {
  const plan = main(['plan', '--model', 'model-a', '--budget-usd', '10', '--case', 'direct-typo'])
  assert.equal(plan.minBudgetUsdIfEachCostsCap, 10)
  assert.throws(() => main(['run', '--model', 'model-a', '--budget-usd', '10', '--cases', 'key4']), /Live runs require --paid-call and --out NEW_FILE\./)
})

test('--cases key4 with --split holdout is refused: key4 is a pilot set', () => {
  assert.throws(() => main(['plan', '--split', 'holdout', '--model', 'model-a', '--budget-usd', '10', '--cases', 'key4']),
    /The key4 set is a pilot set: it does not take --split holdout\./)
})

test('--cases key4 with an explicit --split pilot is accepted', () => {
  const plan = main(['plan', '--split', 'pilot', '--model', 'model-a', '--budget-usd', '10', '--cases', 'key4'])
  assert.deepEqual(plan.cases, KEY4)
})

test('--cases and --case together are refused, in either order', () => {
  assert.throws(() => main(['plan', '--model', 'model-a', '--budget-usd', '10', '--cases', 'key4', '--case', 'direct-typo']),
    /Use --case or --cases, not both\./)
  assert.throws(() => main(['plan', '--model', 'model-a', '--budget-usd', '10', '--case', 'direct-typo', '--cases', 'key4']),
    /Use --case or --cases, not both\./)
})

test('--cases takes a comma list of ids, which must be pilot cases, each once', () => {
  const pair = main(['plan', '--model', 'model-a', '--budget-usd', '10', '--cases', 'swarm-approved-plan,direct-typo'])
  assert.deepEqual(pair.cases, ['direct-typo', 'swarm-approved-plan'])
  assert.equal(pair.count, 2)
  assert.throws(() => main(['plan', '--model', 'model-a', '--budget-usd', '10', '--cases', 'direct-retention']),
    /Unknown, duplicate or out-of-split case/)
  assert.throws(() => main(['plan', '--model', 'model-a', '--budget-usd', '10', '--cases', 'direct-typo,direct-typo']),
    /Unknown, duplicate or out-of-split case/)
  assert.throws(() => main(['plan', '--model', 'model-a', '--budget-usd', '10', '--cases', 'KEY4']),
    /Unknown, duplicate or out-of-split case/)
})

test('the help text names --cases, the key4 set, the holdout refusal and the minimum budget', () => {
  const help = main([])
  assert.match(help, /--cases SET/)
  assert.match(help, /key4/)
  assert.match(help, /--split holdout with key4 is refused|--cases key4 with --split holdout is refused/)
  assert.match(help, /minBudgetUsdIfEachCostsCap/)
  assert.match(help, /--case ID \| --cases SET/)
})
