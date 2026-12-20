// #362 no real. Normal test completion removes its temporary directory and scratch HOME.
// Evidencia: child processes run a test using tempDir and load the helper, then their paths are absent after exit.
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')

const names = ['CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID', 'AGY_SESSION_ID']
function child(source, extra = {}) {
  const env = { ...process.env, ...extra }
  const result = spawnSync(process.execPath, ['-e', source], { cwd: process.cwd(), env, encoding: 'utf8', timeout: 5000 })
  assert.equal(result.status, 0, result.stderr || String(result.error))
  return result.stdout.trim()
}

test('#362: a test that uses tempDir leaves no directory behind after its run', () => {
  const output = child(`const test = require('node:test'); const { tempDir } = require('./tests/helpers'); test('fixture', t => console.log('DIR=' + tempDir(t)))`)
  const dir = /^DIR=(.+)$/m.exec(output)?.[1]
  assert.ok(dir, output)
  assert.equal(fs.existsSync(dir), false)
})
test('#362: the scratch HOME of the helper is removed at process exit', () => {
  const dir = child(`require('./tests/helpers'); console.log(process.env.HOME)`)
  assert.ok(dir)
  assert.equal(fs.existsSync(dir), false)
})

// #385 real. Inherited session identifiers can change test harness selection and session-dependent behavior.
// Evidencia: children loading the helper with synthetic session IDs must clear them and preserve harness selection.
for (const name of names) {
  test(`#385: a child that loads the helper with ${name} set does not see it`, () => {
    assert.equal(child(`require('./tests/helpers'); console.log(process.env[${JSON.stringify(name)}] || 'absent')`, { [name]: 'synthetic-id' }), 'absent')
  })
}
test('#385: with the three variables set in the parent, the session-dependent lib of the helper behaves as with none', () => {
  const source = `require('./tests/helpers'); console.log(require('./plugins/aether/lib/run').currentHarness())`
  const clean = Object.fromEntries([...names, 'ANTIGRAVITY_CLI_ALIAS', 'GEMINI_CLI'].map(name => [name, undefined]))
  const set = { ...clean, ...Object.fromEntries(names.map(name => [name, 'synthetic-id'])) }
  assert.equal(child(source, set), child(source, clean))
})
