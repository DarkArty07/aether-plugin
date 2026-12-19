'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const PAGE = 'docs/guide/aether-ext.md'

test('the guide page has a title, a description and an integer order, and the index links it', () => {
  const text = read(PAGE)
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)
  assert.ok(front, 'front matter')
  assert.match(front[1], /^title: .+/m)
  assert.match(front[1], /^description: .+/m)
  assert.match(front[1], /^order: \d+$/m)
  assert.match(read('docs/index.md'), /\]\(guide\/aether-ext\.md\)/)
})

test('the page explains the command, the variables with their defaults, /aeth-ext and the setup', () => {
  const text = read(PAGE)
  for (const name of ['aeth-ext', 'AETH_EXT_URL', 'AETH_EXT_MODEL', 'AETH_EXT_KEY', 'AETH_EXT_CTX', 'AETH_EXT_MAX_TOKENS', 'AETH_EXT_COMPACT_PCT', '/aeth-ext on', '/aeth-ext off', '/aeth-ext status', '/aeth-ext models', '/aeth-ext model', '/aeth-ext effort', 'authorization: Bearer', '/model', '/aether-ext:setup']) {
    assert.ok(text.includes(name), name)
  }
  for (const value of ['200000', '16384', '400000']) assert.ok(text.includes(value), value)
  for (const kept of ['Remote Control', 'WebSearch', 'WebFetch', 'ANTHROPIC_BASE_URL']) assert.ok(text.includes(kept), kept)
})

test('the page declares the known limits, R9 included', () => {
  const text = read(PAGE)
  for (const limit of ['meteredStep', 'workflowStep', 'brakeStep', 'Workflow', '300 characters', 'aether-report']) assert.ok(text.includes(limit), limit)
  assert.match(text, /\/aeth-ext off/)
})

test('decision A138 records the owner words, the second plugin, the protocol and the rule of rest', () => {
  const row = read('docs/decisions.md').split('\n').find((l) => l.startsWith('| A138 |'))
  assert.ok(row, 'A138 is recorded')
  for (const words of ['Quiero uno extra. Uno que permita usar otro LLM para el lead en lugar de claude code', 'vamos con arntrpic', 'La A es buena']) assert.ok(row.includes(words), words)
  for (const fact of ['aether-ext', 'AETH_EXT_SESSION', 'usage: null', 'ANTHROPIC_BASE_URL']) assert.ok(row.includes(fact), fact)
  assert.ok(row.includes('spec 047'))
  assert.doesNotMatch(row, /router/i)
})

test('the setup skill has the shell lines as a bullet of their own, not under AETH_EXT_CTX', () => {
  const lines = read('plugins/aether-ext/skills/setup/SKILL.md').split('\n')
  const shell = lines.filter((line) => line.includes('In bash and zsh'))
  assert.equal(shell.length, 1)
  assert.match(shell[0], /^- In bash and zsh: `export AETH_EXT_URL=/)
  assert.ok(shell[0].includes('In fish: `set -Ux AETH_EXT_URL'))
  assert.doesNotMatch(shell[0], /AETH_EXT_CTX/)
})

test('the decision range reaches A141 in the index, decisions A140 and A141 quote the owner words, and contributing.md says test:mod also runs aether-ext', () => {
  assert.ok(read('docs/index.md').includes('A1–A157'))
  const row = read('docs/decisions.md').split('\n').find((l) => l.startsWith('| A140 |'))
  assert.ok(row, 'A140 is recorded')
  for (const words of ['cambiar los modelos dntro de una conversacion', 'que el selectore de meodleos sea el comando']) assert.ok(row.includes(words), words)
  // A141 (spec 050): the four owner sentences, as given, and the outcome of R2f
  const neutral = read('docs/decisions.md').split('\n').find((l) => l.startsWith('| A141 |'))
  assert.ok(neutral, 'A141 is recorded')
  for (const words of [
    'No necesito un jailbreak, necesito neutralidad. Y el Systemprompt de Claude no es neutral.',
    'Si algo no se debe hacer que el modelo decida. Pero tampoco se le dice.',
    'Unicamente no quiero advertenicas.',
    'dejala la regla es comodidad. lo del correo, no veo probelma tampco.',
    'The training of Fable 5.2 and Mythos 5.2',
    'spec 050',
  ]) assert.ok(neutral.includes(words), words)
  assert.doesNotMatch(neutral, /router/i)
  const contributing = read('docs/contributing.md')
  assert.ok(contributing.includes('`npm run test:mod` also runs `claude plugin test plugins/aether-ext`'))
  assert.ok(contributing.includes('`npm run test:mod` runs `claude plugin test plugins/aether`: the mod, with the usage meter, ops and delegation, on the test engine with a simulated model.'))
})

test('055 R7: guide and decision A148 document external compaction, disabled recap and what stays on Anthropic', () => {
  const guide = read(PAGE)
  assert.ok(guide.includes('CLAUDE_CODE_ENABLE_AWAY_SUMMARY=0'))
  assert.ok(guide.includes('/recap'))
  assert.doesNotMatch(guide, /and compaction stay on Claude/)
  const a148 = read('docs/decisions.md').split('\n').find((l) => l.startsWith('| A148 |'))
  assert.ok(a148, 'A148 is recorded')
  for (const quote of [
    'muchas veces cuando uso aeth ext, lo uso porque no quiero usar los modelos de antropic',
    'creo que habria que cambiqr la comptacion y recap no?',
    'recap lo apaga aeth ext al entrar, funciona de manera normal en situaciones normale spero en aeth-ext se apaga.',
    'Reemplazado por A148',
  ]) {
    assert.ok(a148.includes(quote), quote)
  }
})

test('067 R11, R21: the guide tells the three context figures and the new behavior', () => {
  const guide = read('docs/guide/aether-ext.md')
  for (const needle of ['872000', '272000', 'effective window', 'AETH_EXT_CTX', 'Authorization: Bearer', 'x-api-key', '[aether-ext reduced: N chars omitted]', 'gpt-6.3-astra', 'opaque', '200000', '16384', '400000']) {
    assert.ok(guide.includes(needle), needle)
  }
  assert.match(guide, /memory of the (plugin )?process|process memory/i)
})


test('397: la guía distingue el corte automático, la ventana del modelo y el presupuesto del resumen', () => {
  const guide = read(PAGE)
  assert.match(guide, /400000 tokens or the active model's declared window, whichever is smaller/)
  assert.match(guide, /`context_length`.*takes precedence/)
  assert.match(guide, /`AETH_EXT_COMPACT_PCT` no longer changes the threshold/)
  assert.match(guide, /picker.*`context_length`.*returning to the starting model/)
  assert.match(guide, /272000 for this budget/)
})
