'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { choose } = require('../plugins/aether/lib/superdelegation.js')
const { loadPairs } = require('../plugins/aether/lib/pairs.js')
const lanes = require('../plugins/aether/lib/lanes.js')
const seats = require('../plugins/aether/lib/seats.js')

const CONFIG = path.join(__dirname, '..', 'plugins', 'aether', 'config')
const read = (...parts) => JSON.parse(fs.readFileSync(path.join(CONFIG, ...parts), 'utf8'))
const { pairs } = loadPairs()
const config = lanes.loadConfig(lanes.CONFIG_FILE)
const OPEN = { usable: true, unknown: false, mark: null, resetsAt: '2026-12-05T00:00:00Z' }
const DRY = { usable: false, unknown: false, mark: null, resetsAt: '2026-12-05T00:00:00Z' }
// The world of Gemini 4 Neon: only agy installed, the Hydrogen and Neon groups open, every other group dry.
const world = ({ claude = DRY } = {}) => ({ agy: { installed: true, groups: { hydrogen: OPEN, neon: OPEN, claude } } })
const ask = (role, model, effort, harnesses = world()) => choose({ pairs, reference: { model, effort }, harnesses, role, lanes: config })
const pickedId = (decision) => (decision.picked ? decision.picked.id : null)

test('an implementer call on Haiku or Sonnet lands on Hydrogen medium, and Opus high on Hydrogen high', () => {
  assert.equal(pickedId(ask('implementer', 'haiku', 'high')), 'agy/gemini-4-hydrogen@medium')
  assert.equal(pickedId(ask('implementer', 'haiku', 'xhigh')), 'agy/gemini-4-hydrogen@medium')
  assert.equal(pickedId(ask('implementer', 'sonnet', 'high')), 'agy/gemini-4-hydrogen@medium')
  assert.equal(pickedId(ask('implementer', 'opus', 'high')), 'agy/gemini-4-hydrogen@high')
})

test('an implementer call on Opus xhigh lands on Neon high, the cheapest pair that reaches its points', () => {
  assert.equal(pickedId(ask('implementer', 'opus', 'xhigh')), 'agy/gemini-4-neon@high')
})

test('the supervisor and the reviewer on Opus high take Neon medium, and on Opus xhigh Neon high', () => {
  for (const role of ['supervisor', 'reviewer']) {
    assert.equal(pickedId(ask(role, 'opus', 'high')), 'agy/gemini-4-neon@medium', role)
    assert.equal(pickedId(ask(role, 'opus', 'xhigh')), 'agy/gemini-4-neon@high', role)
  }
})

test('a design seat takes Neon: the Writer, the Judge and the Examiner through lib/seats.js', () => {
  for (const seat of ['writer', 'judge', 'examiner']) {
    const chosen = seats.chooseSeat({ config, pairs, seat, harnesses: world(), offered: () => true, exclude: [] })
    assert.ok(chosen.external, `${seat} has an external pair`)
    assert.equal(chosen.external.harness, 'agy', seat)
    assert.equal(chosen.external.model, 'gemini-4-neon', seat)
  }
})

test('no candidate of any call is Argon or Carbon: neither id is in the shipped table or in the pairs the rule reads', () => {
  const calls = [
    ['implementer', 'haiku', 'high'],
    ['implementer', 'opus', 'xhigh'],
    ['supervisor', 'opus', 'xhigh'],
    ['reviewer', 'opus', 'high'],
  ]
  for (const [role, model, effort] of calls) {
    for (const candidate of ask(role, model, effort).candidates) {
      assert.doesNotMatch(candidate.id, /argon|carbon/, `${role} ${model} ${effort}`)
    }
  }
  assert.equal(pairs.some((pair) => /argon|carbon/.test(`${pair.id} ${pair.slug} ${pair.model} ${pair.family}`)), false)
  const agy = config.harnesses.agy
  assert.equal(Object.hasOwn(agy.models, 'gemini-4-argon'), false)
  assert.equal(Object.hasOwn(agy.groups, 'argon'), false)
  assert.equal(agy.models['gemini-4-neon'].group, 'neon')
  assert.equal(agy.groups.neon, 'Gemini Models')
})

test('the Neon rows of the table are the four efforts agy lists, with the figures of Artificial Analysis of 2026-12-01', () => {
  const neon = pairs.filter((pair) => pair.model === 'gemini-4-neon')
  assert.deepEqual(neon.map((pair) => [pair.effort, pair.slug, pair.group]), [
    ['low', 'gemini-4-neon-low', 'neon'],
    ['medium', 'gemini-4-neon-medium', 'neon'],
    ['high', 'gemini-4-neon-high', 'neon'],
    ['xhigh', 'gemini-4-neon', 'neon'],
  ])
  assert.deepEqual(neon.map((pair) => pair.intelligence), [44.1, 54.9, 59.8, 61.5])
  assert.deepEqual(neon.map((pair) => pair.costPerTaskUsd), [0.882, 1.905, 3.743, 6.445])
  assert.ok(neon.every((pair) => pair.checked === '2026-12-01'))
})

test('harness-models.json lists the twenty ids agy 1.5.21 gives, and compare finds no new and no retired id', () => {
  const { compare } = require('../plugins/aether/lib/model-listing.js')
  const table = read('models', 'harness-models.json')
  const listed = [
    'gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low',
    'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-carbon-low',
    'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low',
    'gemini-pro-orchestrator-neon', 'gemini-pro-orchestrator', 'gemini-pro-orchestrator-argon',
    'claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high',
    'claude-sonnet-5-5-low', 'claude-sonnet-5-5-medium', 'claude-sonnet-5-5-high',
  ]
  assert.equal(listed.length, 20)
  assert.deepEqual(compare('agy', listed, table), { new: [], retired: [] })
  const agy = table.harnesses.agy
  assert.equal(agy.capturedAt, '2026-12-01')
  assert.equal(agy.listedBy, 'agy models (agy 1.5.21)')
  assert.equal(agy.superseded['gemini-4-argon'].by, 'gemini-4-neon')
  assert.equal(agy.superseded['gemini-4-argon'].on, '2026-12-01')
  assert.match(agy.outOfScope['gemini-4-carbon'].reason, /dejamos fuera a carbon y argon/)
})

test('models.json and the README carry Neon in use and no Argon or Carbon candidate', () => {
  const index = read('models', 'models.json')
  const neon = index.models.find((entry) => entry.harness === 'agy' && entry.model === 'gemini-4-neon')
  assert.ok(neon, 'Neon is in use')
  assert.deepEqual(neon.efforts, ['low', 'medium', 'high', 'xhigh'])
  assert.deepEqual(neon.lane, { roles: ['implementer', 'supervisor', 'reviewer', 'judge', 'writer', 'examiner'] })
  assert.equal(index.models.some((entry) => /argon|carbon/.test(entry.model)), false)
  assert.ok(index.superseded.some((entry) => entry.id === 'gemini-4-argon' && entry.supersededBy === 'gemini-4-neon'))
  assert.ok(index.outOfScope.some((entry) => entry.model === 'gemini-4-carbon'))
})

test('the prices of Neon are US$ 3 in, 15 out and 0.15 cache read per million tokens', () => {
  const price = read('prices.json').models['gemini-4-neon']
  assert.deepEqual([price.input, price.output, price.cacheRead], [3, 15, 0.15])
  assert.equal(Object.hasOwn(read('prices.json').models, 'gemini-4-argon'), false)
})
