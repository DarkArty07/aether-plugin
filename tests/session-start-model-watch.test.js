'use strict'

// Spec 043 R3 and spec 048 B2: at the start of a Lead session the notes command adds the line of the pending models of the last
// daily reading (lib/model-watch.js). It repeats at every start while a model is pending, on the screen at startup and in the
// context on startup, resume, clear and compact; it is trimmed first when the output is too long. The part commands never touch it.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN, makeRepo, tempDir, runSessionStart } = require('./helpers.js')
const { main, PART_LIMIT } = require('../plugins/aether/lib/session-start.js')
const { dismissModel, readTable } = require('../plugins/aether/lib/model-watch.js')
const { baseOf } = require('../plugins/aether/lib/model-listing.js')

const AETHER = { hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', agent_type: 'aether:lead' }
const NEW_LINE = /new models in grok: grok-new-1/

// A data dir whose last reading holds the given new and retired ids per harness. The ids are not in the shipped table, so they
// are pending; a retired id is only pending while the table lists it, so the retired test takes one of the table's own.
function dataWithResult(t, harnesses) {
  const dir = tempDir(t, 'aether-data-')
  const watch = path.join(dir, 'model-watch')
  fs.mkdirSync(watch, { recursive: true })
  const at = Date.now()
  const entries = {}
  for (const [name, diff] of Object.entries(harnesses)) {
    entries[name] = { status: 'ok', readAt: at, new: diff.new || [], retired: diff.retired || [] }
  }
  fs.writeFileSync(path.join(watch, 'result.json'), `${JSON.stringify({ at, harnesses: entries }, null, 2)}\n`)
  return dir
}

// One model the shipped table lists, with its harness.
function shippedModel() {
  const table = readTable()
  for (const [harness, entry] of Object.entries(table.harnesses || {})) {
    if (entry && Array.isArray(entry.models) && typeof entry.models[0] === 'string') return { harness, id: entry.models[0] }
  }
  return null
}

// Runs the notes command in-process and returns its parsed output.
function startIn(dir, { root = PLUGIN, source = 'startup' } = {}) {
  let output = ''
  const envFile = path.join(dir, 'env.sh')
  main({ input: { ...AETHER, source }, env: { CLAUDE_PLUGIN_ROOT: root, AETHER_DATA_DIR: dir, CLAUDE_ENV_FILE: envFile }, cwd: dir, stdout: { write(s) { output += s } } })
  return { output, out: JSON.parse(output) }
}

test('a new model repeats at every startup, on the screen and in the context', (t) => {
  const dir = dataWithResult(t, { grok: { new: ['grok-new-1'] } })
  for (let i = 0; i < 3; i++) {
    const r = startIn(dir)
    assert.match(r.out.hookSpecificOutput.additionalContext, NEW_LINE, `start ${i + 1} context`)
    assert.match(r.out.systemMessage, NEW_LINE, `start ${i + 1} message`)
    assert.match(r.out.systemMessage, /models-dismiss grok grok-new-1/, `start ${i + 1} ends with the dismiss command`)
  }
})

test('a retired model repeats too, while the table still lists it', (t) => {
  const model = shippedModel()
  assert.ok(model, 'the shipped table lists at least one model')
  const dir = dataWithResult(t, { [model.harness]: { retired: [model.id] } })
  // The efforts of a model are one group: the line names its base model.
  const named = `retired models in ${model.harness}: ${baseOf(model.id)}`
  assert.ok(startIn(dir).out.systemMessage.includes(named), named)
  assert.ok(startIn(dir).out.systemMessage.includes(named), named)
})

test('a dismissed model stops the notice; a run without a reading adds nothing and a broken reading never fails', (t) => {
  const dir = dataWithResult(t, { grok: { new: ['grok-new-1'] } })
  assert.match(startIn(dir).out.systemMessage, NEW_LINE)
  dismissModel(dir, { harness: 'grok', model: 'grok-new-1' })
  const after = startIn(dir)
  assert.doesNotMatch(after.out.hookSpecificOutput.additionalContext, NEW_LINE)
  assert.doesNotMatch(String(after.out.systemMessage || ''), NEW_LINE)

  const empty = startIn(tempDir(t, 'aether-data-'))
  assert.equal(empty.out.hookSpecificOutput.additionalContext, 'Aether mode is active.')
  const broken = tempDir(t, 'aether-data-')
  const watch = path.join(broken, 'model-watch')
  fs.mkdirSync(watch, { recursive: true })
  fs.writeFileSync(path.join(watch, 'result.json'), 'not json{{{')
  assert.equal(startIn(broken).out.hookSpecificOutput.additionalContext, 'Aether mode is active.', 'broken JSON adds no line and does not fail')
})

test('near the output limit the trim drops the notice line before the base context, and the next start with room shows it again', (t) => {
  const dir = dataWithResult(t, { grok: { new: ['grok-new-1'] } })
  assert.match(startIn(dir).out.hookSpecificOutput.additionalContext, NEW_LINE)
  // A long plugin version inflates the greeting 1:1, pushing the payload just over the limit: the only line the trim can drop is
  // the notice line.
  const root = tempDir(t, 'aether-plugin-')
  fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true })
  const plain = startIn(dir, { root })
  // The plain payload already holds the line: with padding that pushes it 20 characters past the limit, the payload without the line fits.
  const padding = PART_LIMIT - plain.output.length + 20
  assert.match(plain.out.hookSpecificOutput.additionalContext, NEW_LINE)
  fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: 'v'.repeat(padding) }))

  const tight = startIn(dir, { root })
  assert.ok(tight.output.length <= PART_LIMIT, `the trimmed payload fits: ${tight.output.length}`)
  assert.doesNotMatch(tight.out.hookSpecificOutput.additionalContext, NEW_LINE, 'the trim drops the notice line first')
  assert.match(tight.out.hookSpecificOutput.additionalContext, /^Aether mode is active\./, 'the base context stays')

  assert.match(startIn(dir).out.hookSpecificOutput.additionalContext, NEW_LINE, 'with room the next start shows it again')
})

test('clear and compact keep the line in the context and show nothing of it to the person, every time', (t) => {
  for (const source of ['clear', 'compact']) {
    const dir = dataWithResult(t, { grok: { new: ['grok-new-1'] } })
    for (let i = 0; i < 2; i++) {
      const r = startIn(dir, { source })
      assert.match(r.out.hookSpecificOutput.additionalContext, NEW_LINE, `${source} ${i + 1} context`)
      assert.doesNotMatch(String(r.out.systemMessage || ''), NEW_LINE, `${source} ${i + 1} shows nothing to the person`)
    }
  }
})

test('resume repeats the line in the context only, every time', (t) => {
  const dir = dataWithResult(t, { grok: { new: ['grok-new-1'] } })
  for (let i = 0; i < 2; i++) {
    const r = startIn(dir, { source: 'resume' })
    assert.match(r.out.hookSpecificOutput.additionalContext, NEW_LINE, `resume ${i + 1} context`)
    assert.equal(r.out.systemMessage, undefined, 'resume shows nothing to the person')
  }
})

test('a part command with a pending model neither shows the line nor changes the reading', (t) => {
  const repo = makeRepo(t)
  const dir = dataWithResult(t, { grok: { new: ['grok-new-1'] } })
  const before = fs.readFileSync(path.join(dir, 'model-watch', 'result.json'), 'utf8')
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: dir }
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG', 'CLAUDE_ENV_FILE', 'CLAUDE_PLUGIN_OPTION_HARNESSES', 'AETHER_SUPERDELEGATION']) delete env[key]
  for (const args of [['--part', '1'], ['--part', '2'], ['--part', '3']]) {
    const r = runSessionStart(repo.dir, env, AETHER, args)
    assert.equal(r.status, 0, r.stderr)
    assert.doesNotMatch(r.stdout, /new models in grok:/, `--part ${args[1]} shows no notice line`)
  }
  assert.equal(fs.readFileSync(path.join(dir, 'model-watch', 'result.json'), 'utf8'), before, 'no part changes the reading')
})
