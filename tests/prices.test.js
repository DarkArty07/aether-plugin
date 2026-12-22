'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPrices, ratesFor, priceEntry, priceModelUsage } = require('../plugins/aether/lib/prices.js')

const prices = loadPrices()
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`)
const MILLION = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6 }

test('prices.json holds the OpenRouter snapshot for each model, per million tokens', () => {
  assert.equal(prices.per, 1e6)
  assert.deepEqual(prices.cacheWriteTtl, { main: '1h', agents: '5m' })
  assert.deepEqual(prices.models.opus, { ids: ['claude-opus-5-6', 'claude-opus-5-5'], input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 })
  assert.deepEqual(prices.models.sonnet, { ids: ['claude-sonnet-5-6', 'claude-sonnet-5-5'], input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4 })
  assert.deepEqual(prices.models.haiku, {
    ids: ['claude-haiku-5-5'],
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite5m: 0.125,
    cacheWrite1h: 0.2,
    longPrompt: { minPromptTokens: 100000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite5m: 0.625, cacheWrite1h: 1 },
  })
  assert.ok(Object.values(prices.sources).every((url) => url.startsWith('https://openrouter.ai/') || url.startsWith('https://platform.claude.com/') || url.startsWith('https://dev.meta.ai/') || url.startsWith('specs/') || url.startsWith('plugins/aether/config/models/')))
})

test('grok-4.7 is priced at the OpenRouter list of its xAI endpoint, and its cache writes at the input price', () => {
  assert.deepEqual(prices.models['grok-4.7'], { ids: ['grok-4.7'], input: 2, output: 6, cacheRead: 0.5, cacheWrite5m: 2, cacheWrite1h: 2, checked: '2026-10-22' })
  assert.equal(prices.sources['grok-4.7'], 'https://openrouter.ai/api/v1/models/x-ai/grok-4.7/endpoints')
  assert.equal(ratesFor(prices, 'grok-4.7').family, 'grok-4.7')
  close(priceEntry({ model: 'grok-4.7', agent: 'lane', input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 0 }, prices), 2 + 6 + 0.5)
})

// Issue 205: a Lead on Fable 5.2 counted US$ 0. The row prices the spend report only; the models index still keeps
// Fable out of the ladder (A43). Figures: OpenRouter's Anthropic endpoint, equal to Anthropic's own pricing page.
test('Fable 5.2 is priced at the OpenRouter list of its Anthropic endpoint, so a Lead that runs on it has a cost', () => {
  assert.deepEqual(prices.models.fable, { ids: ['claude-fable-5-2'], input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16, checked: '2026-11-11' })
  assert.equal(prices.sources.fable, 'https://openrouter.ai/api/v1/models/anthropic/claude-fable-5.2/endpoints')
  assert.equal(ratesFor(prices, 'claude-fable-5-2').family, 'fable')
  assert.equal(ratesFor(prices, 'claude-fable-5-1'), null)
  close(priceEntry({ model: 'claude-fable-5-2', agent: 'lane', input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 0 }, prices), 8 + 40 + 0.2)
})

test('GPT-6.1 Terra reads its cache at 0.05 (AA, 2026-12-18) with the input, output and writes unchanged, and no Astra has a price', () => {
  assert.deepEqual(prices.models['gpt-6.1-terra'], { ids: ['gpt-6.1-terra'], input: 1, output: 5, cacheRead: 0.05, cacheWrite5m: 1, cacheWrite1h: 1, checked: '2026-12-18' })
  assert.equal(Object.keys(prices.models).some((key) => /astra/.test(key)), false)
})

test('ratesFor matches exact ids and ids with a suffix, and nothing else', () => {
  assert.equal(ratesFor(prices, 'claude-sonnet-5-5').family, 'sonnet')
  assert.equal(ratesFor(prices, 'claude-sonnet-5-5-20261001').family, 'sonnet')
  assert.equal(ratesFor(prices, 'claude-opus-5-5[1m]').family, 'opus')
  assert.equal(ratesFor(prices, 'claude-opus-4-1'), null)
  assert.equal(ratesFor(prices, null), null)
})

test('priceEntry bills cache writes at 1 hour for the main session and 5 minutes for agents', () => {
  close(priceEntry({ model: 'claude-opus-5-5', agent: null, ...MILLION }, prices), 4 + 20 + 0.2 + 8)
  close(priceEntry({ model: 'claude-opus-5-5', agent: 'a1', ...MILLION }, prices), 4 + 20 + 0.2 + 5)
  close(priceEntry({ model: 'claude-sonnet-5-5', agent: 'a1', ...MILLION }, prices), 2 + 10 + 0.1 + 2.5)
})

test('Haiku prompts of 100,000 tokens or more take the long-prompt prices', () => {
  const entry = { model: 'claude-haiku-5-5', agent: 'a1', input: 0, output: 1000, cacheRead: 0, cacheWrite: 0 }
  close(priceEntry({ ...entry, input: 99999 }, prices), (99999 * 0.1 + 1000 * 0.5) / 1e6)
  close(priceEntry({ ...entry, input: 40000, cacheRead: 50000, cacheWrite: 10000 }, prices), (40000 * 0.5 + 1000 * 2.5 + 50000 * 0.05 + 10000 * 0.625) / 1e6)
})

test('an unknown model has no price', () => {
  assert.equal(priceEntry({ model: 'gpt-x', agent: null, ...MILLION }, prices), null)
})

test('priceModelUsage prices a claude -p modelUsage beside its list cost, with 1-hour writes for the main model', () => {
  const output = {
    modelUsage: {
      'claude-opus-5-5': { inputTokens: 1e6, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 1e6, costUSD: 12 },
      'claude-haiku-5-5': { inputTokens: 0, outputTokens: 1e6, cacheReadInputTokens: 1e6, cacheCreationInputTokens: 1e6, costUSD: 0.6 },
      'mystery-model': { inputTokens: 5, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.01 },
    },
  }
  const r = priceModelUsage(output, prices, { mainModel: 'claude-opus-5-5' })
  close(r.byModel['claude-opus-5-5'].usd, 4 + 8)
  close(r.byModel['claude-haiku-5-5'].usd, 0.5 + 0.01 + 0.125)
  assert.equal(r.byModel['mystery-model'].usd, null)
  assert.deepEqual(r.unpriced, ['mystery-model'])
  close(r.totalUsd, 4 + 8 + 0.5 + 0.01 + 0.125)
  close(r.listUsd, 12.61)
  assert.deepEqual(r.byModel['claude-haiku-5-5'].tokens, { input: 0, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6 })
})

test("Gemini 3.8 Flash has OpenRouter's prices, and agy's model ids price as their families", () => {
  assert.deepEqual(prices.models['gemini-3.8-flash'], {
    ids: ['gemini-3.8-flash'],
    input: 0.75,
    output: 3.75,
    cacheRead: 0.075,
    cacheWrite5m: 0.041667,
    cacheWrite1h: 0.041667,
  })
  assert.equal(prices.sources['gemini-3.8-flash'], 'https://openrouter.ai/api/v1/models/google/gemini-3.8-flash/endpoints')
  assert.equal(ratesFor(prices, 'gemini-3.8-flash-high').family, 'gemini-3.8-flash')
  assert.equal(ratesFor(prices, 'claude-opus-5-5-high').family, 'opus')
  assert.equal(ratesFor(prices, 'claude-sonnet-5-5-medium').family, 'sonnet')
  close(priceEntry({ model: 'gemini-3.8-flash-high', input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 0, agent: 'lane' }, prices), 0.75 + 3.75 + 0.075)
})

test("Gemini 4 Neon has Artificial Analysis's prices of 2026-12-01, and agy's levels of it price as the model", () => {
  assert.deepEqual(prices.models['gemini-4-neon'], {
    ids: ['gemini-4-neon'],
    input: 3,
    output: 15,
    cacheRead: 0.15,
    cacheWrite5m: 3,
    cacheWrite1h: 3,
    checked: '2026-12-01',
  })
  assert.equal(prices.sources['gemini-4-neon'], 'plugins/aether/config/models/aa-pages.json')
  assert.equal(Object.hasOwn(prices.models, 'gemini-4-argon'), false, 'the bare Argon id is no model in use')
  assert.equal(ratesFor(prices, 'gemini-4-neon-high').family, 'gemini-4-neon')
  close(priceEntry({ model: 'gemini-4-neon-high', input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 0, agent: 'lane' }, prices), 3 + 15 + 0.15)
})

// Spec 054 R34 (issue #344): a model the spend report meets has a price, so no entry is left without US$.
// Figures: Artificial Analysis's pages of 2026-12-01 in config/models/aa-pages.json. muse-wonder-full-1.0 takes the
// page of Opus 5.5 high by the owner's decision (scripts/build-models-index.js), so it carries that page's prices.
test('muse-wonder-full-1.0 and gemini-4-argon-high have prices in the shape of their neighbours, and the report prices their usage', () => {
  const FIELDS = Object.keys(prices.models['gemini-4-neon']).filter((key) => key !== 'ids' && key !== 'checked')
  const ENTRIES = {
    'muse-wonder-full-1.0': { ids: ['muse-wonder-full-1.0'], input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 4, cacheWrite1h: 4, checked: '2026-12-01' },
    'gemini-4-argon-high': { ids: ['gemini-4-argon-high'], input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 4, cacheWrite1h: 4, checked: '2026-12-01' },
  }
  for (const [id, entry] of Object.entries(ENTRIES)) {
    assert.deepEqual(prices.models[id], entry)
    for (const field of FIELDS) assert.ok(Number.isFinite(prices.models[id][field]) && prices.models[id][field] >= 0, `${id} ${field}`)
    assert.equal(prices.sources[id], 'plugins/aether/config/models/aa-pages.json')
    assert.equal(ratesFor(prices, `${id}-usage`).family, id)
    close(priceEntry({ model: id, agent: 'a1', input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 0 }, prices), 4 + 20 + 0.2)
  }
  const output = {
    modelUsage: {
      'muse-wonder-full-1.0': { inputTokens: 1e6, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 },
      'gemini-4-argon-high': { inputTokens: 0, outputTokens: 1e6, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 },
    },
  }
  const r = priceModelUsage(output, prices)
  assert.deepEqual(r.unpriced, [])
  close(r.byModel['muse-wonder-full-1.0'].usd, 4)
  close(r.byModel['gemini-4-argon-high'].usd, 20)
})
