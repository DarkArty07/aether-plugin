'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { choose } = require('../plugins/aether/lib/superdelegation.js')
const { loadPairs } = require('../plugins/aether/lib/pairs.js')

const { pairs } = loadPairs()
// The model pages the pairs are checked against, by slug: the speed of a pair is the page's, as is its intelligence.
const PAGES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'aether', 'config', 'models', 'aa-pages.json'), 'utf8')).pages
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const AA = {
  'gpt-6.2-sol': { base: 'gpt-6-2-sol', points: [35.9, 47.9, 51.1, 51.8, 53.8] },
  'gpt-6.1-terra': { base: 'gpt-6-1-terra', points: [25, 33.7, 37.9, 41.1, 47] },
  'gpt-6-luna': { base: 'gpt-6-luna', points: [8.9, 16.3, 18.8, 20.6, 24.4] },
}
// The cost per index task that AA's model pages gave on 2026-11-17 (spec 022, redone by the 2026-11-17 reading):
// all fifteen pairs are measured, none is an estimate any more.
const MEASURED = {
  'gpt-6.2-sol': [0.22, 0.474, 0.648, 0.733, 1.142],
  'gpt-6.1-terra': [0.078, 0.204, 0.312, 0.459, 1.082],
  'gpt-6-luna': [0.005, 0.052, 0.106, 0.16, 0.27],
}

test('the table has the fifteen pairs of Sol, Terra and Luna with the figures of the photo of the model pages, read on 2026-12-21 (R12)', () => {
  assert.equal(pairs.filter((pair) => pair.harness === 'codex').length, 15)
  for (const [model, { base, points }] of Object.entries(AA)) {
    EFFORTS.forEach((effort, i) => {
      const row = pairs.find((pair) => pair.id === `codex/${model}@${effort}`)
      assert.ok(row, `${model} at ${effort}`)
      assert.deepEqual([row.harness, row.group, row.family, row.model, row.effort], ['codex', 'codex', model, model, effort])
      assert.equal(row.slug, effort === 'max' ? base : `${base}-${effort}`)
      assert.equal(row.intelligence, points[i])
      // Speed and time to first token come from the same page as the intelligence, read on 2026-12-21 (Luna medium included).
      const page = PAGES[row.slug]
      assert.equal(page?.readOn, '2026-12-21', `${row.slug} has a page read on 2026-12-21`)
      assert.equal(row.outputTokensPerSecond, page.figures.outputTokensPerSecond.value, `${row.id} output tokens per second is the page's`)
      assert.equal(row.timeToFirstTokenS, page.figures.timeToFirstTokenS.value, `${row.id} time to first token is the page's`)
      assert.equal(row.checked, '2026-12-21')
      assert.equal(row.costEstimate, undefined, 'a measured cost carries no estimate mark')
      assert.equal(typeof row.costPerTaskUsd, 'number')
    })
  }
})

test('the cost of each Codex pair is the one AA measured, and none is marked as an estimate (R13 of spec 022, redone on 2026-11-17)', () => {
  for (const [model, costs] of Object.entries(MEASURED)) {
    EFFORTS.forEach((effort, i) => assert.equal(pairs.find((pair) => pair.id === `codex/${model}@${effort}`).costPerTaskUsd, costs[i], `${model} at ${effort}`))
  }
  assert.equal(pairs.filter((pair) => pair.harness === 'codex' && pair.costEstimate !== undefined).length, 0)
})

// Every cupo renews at the same moment, so only the cost and the points decide.
const open = { usable: true, unknown: false, mark: null, resetsAt: '2026-11-17T00:00:00.000Z' }
const view = (group) => ({ installed: true, groups: { [group]: open } })
const CODEX_ONLY = { codex: view('codex') }
const ALL = { agy: { installed: true, groups: { neon: open, hydrogen: open, claude: open } }, grok: view('grok'), muse: view('muse'), codex: view('codex') }
const picked = (model, effort, harnesses) => choose({ pairs, reference: { model, effort }, harnesses }).picked?.id ?? null

// On the scale AA published on 2026-10-29, re-read on 2026-11-17 with GPT-6.2 Sol in place of GPT-6.1 Sol. The steps
// the owner approved on 2026-11-17 are Terra low, Terra medium, Sol low and Sol medium; with AA's costs of
// 2026-10-30 they were Terra low, Sol low, Terra high and Sol xhigh.
// Compatibility calls still use the score of the named native pair. Routed tasks use levels.
test('the 5.6 catalog covers Sonnet high on Codex and needs native Opus high', () => {
  for (const harnesses of [CODEX_ONLY, ALL]) {
    assert.equal(picked('haiku', 'high', harnesses), 'codex/gpt-6.1-terra@medium')
    assert.equal(picked('haiku', 'xhigh', harnesses), 'codex/gpt-6.1-terra@medium')
    assert.equal(picked('sonnet', 'high', harnesses), 'codex/gpt-6.2-sol@max')
    assert.equal(picked('opus', 'high', harnesses), null)
    assert.equal(picked('opus', 'xhigh', harnesses), null)
  }
})

test('R18: Luna max is in the table and under Haiku high minus 1 point, so only the Haiku low ask reaches Luna: at Luna medium', () => {
  assert.ok(pairs.some((pair) => pair.id === 'codex/gpt-6-luna@max'))
  assert.equal(picked('haiku', 'low', CODEX_ONLY), 'codex/gpt-6-luna@medium')
  for (const reference of pairs.filter((pair) => pair.harness === 'claude' && pair.id !== 'claude/haiku@low')) {
    const id = picked(reference.model, reference.effort, CODEX_ONLY)
    assert.ok(id === null || !id.startsWith('codex/gpt-6-luna'), `${reference.id} -> ${id}`)
  }
})

test('all fifteen reference choices, with Codex alone and all harnesses open', () => {
  const decisions = {
    haiku: ['gpt-6-luna@medium', 'gpt-6.1-terra@low', 'gpt-6.1-terra@medium', 'gpt-6.1-terra@medium', 'gpt-6.1-terra@medium'],
    sonnet: ['gpt-6.2-sol@medium', 'gpt-6.2-sol@high', 'gpt-6.2-sol@max', null, null],
    opus: [null, null, null, null, null],
  }
  const agy = { 'sonnet-xhigh': 'high', 'sonnet-max': 'xhigh', 'opus-low': 'xhigh', 'opus-medium': 'xhigh' }
  for (const [model, choices] of Object.entries(decisions)) {
    for (const [i, name] of choices.entries()) {
      const effort = EFFORTS[i]
      const expected = name && 'codex/' + name
      const neon = agy[model + '-' + effort]
      assert.equal(picked(model, effort, CODEX_ONLY), expected)
      assert.equal(picked(model, effort, ALL), neon ? 'agy/gemini-4-neon@' + neon : expected)
    }
  }
})
