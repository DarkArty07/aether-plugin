'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN } = require('./helpers.js')

const read = (name) => fs.readFileSync(path.join(PLUGIN, 'hooks', name), 'utf8')
const SOURCES = {
  'register.js': ['register.marker-check', 'register.flush', 'register.lane-payload', 'register.delegate-context', 'register.meter-step', 'register.brake-settings-start',
    'register.brake-settings-recheck', 'register.brake-step', 'register.on-session-start', 'register.on-agent-offer', 'register.on-tool-call', 'register.on-agent-spawn', 'register.on-tool-describe', 'register.ops-run', 'register.workflow-check'],
  'delegate.mjs': ['delegate.step', 'delegate.answer', 'delegate.begin', 'delegate.bind'],
}
// register.js has one more catch than the audit of plan 014: the spawn's own try around next(e), which records the refusal
// of the engine's spawn with the kind of its error (spawn-failed), so that the failure is not taken for the mod's.
// The two catches of readDataDir moved to fault-trace.mjs with that function, which recordFault now calls itself.
// Three more came with the Agent description (issue 145): the marker check that does not keep its answer, the invalidation
// of the description when the Lead's SessionStart arrives, and the hook's own failure handler.
// Four lines guard the two fire-and-forget quota prompts (issue 124): each absorbs both synchronous
// throws and promise rejections when the session ends, so neither can interrupt the step or its wake-up.
// Two more came with the Workflow check (issue 187): its own try, and the fire-and-forget prompt that tells the Lead.
// One more came with the resume re-check (spec 054, final review finding 26): a failed brake-settings call at resumeAt
// is recorded as register.brake-settings-recheck and the resume goes on.
// The Bash hook for #421 shares register.on-tool-call with the Agent hook.
// Its fallback forwards the command without recording any of its arguments.
// runAnswering (#354) passes a held stop through and rethrows the original
// stream error. It absorbs no error and never records an incomplete answer.
// tests/delegate-mod.test.js checks the chunk, the same error and no write.
const CATCH_LINES = { 'register.js': 35, 'delegate.mjs': 6, 'quota-brake.mjs': 1 }

test('every real catch of the audit names its source (R1)', () => {
  for (const [file, sources] of Object.entries(SOURCES)) {
    const text = read(file)
    for (const source of sources) assert.ok(text.includes(`'${source}'`), `${file} records ${source}`)
  }
})

test('the sources of fault-trace.mjs are exactly the 19 audited ones', async () => {
  const { pathToFileURL } = require('node:url')
  const { FAULT_SOURCES } = await import(pathToFileURL(path.join(PLUGIN, 'hooks', 'fault-trace.mjs')).href)
  assert.deepEqual([...FAULT_SOURCES].sort(), Object.values(SOURCES).flat().sort())
})

test('the number of catch lines is the audited one: a new catch needs a new audit (R1)', () => {
  for (const [file, count] of Object.entries(CATCH_LINES)) {
    assert.equal(read(file).split('\n').filter((line) => /\bcatch\b/.test(line)).length, count, file)
  }
})

test('the record of a spawn-failed fault carries the system code of the error and no message text (R8)', async () => {
  const { pathToFileURL } = require('node:url')
  const { recordFault, errorKind } = await import(pathToFileURL(path.join(PLUGIN, 'hooks', 'fault-trace.mjs')).href)
  const writes = []
  const $ = {
    fs: { write: async (file, text) => { writes.push(JSON.parse(text)) } },
    clock: { now: async () => 5 },
    env: { get: async () => undefined },
    plugin: { root: '/cache/aether', name: 'aether' },
  }
  const refused = Object.assign(new Error('spawn /home/u/secret-worktree ENOENT'), { code: 'ENOENT' })
  await recordFault($, { id: 's-1', dataDir: '/d' }, 'register.ops-run', 'spawn-failed', errorKind(refused))
  assert.deepEqual(writes[0].faults, [{ time: 5, source: 'register.ops-run', class: 'spawn-failed', kind: 'ENOENT' }])
  assert.equal(JSON.stringify(writes[0]).includes('secret-worktree'), false)
})
