'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { laneEnv } = require('../plugins/aether/lib/lane-process.js')
const { makeRepo, tempDir } = require('./helpers.js')

test('a Codex lane can run local git fixtures with a neutral harness, while network protocols stay closed (#396)', t => {
  const { dir } = makeRepo(t)
  const fixture = tempDir(t)
  const settings = laneEnv(process.env, 'run/task-1-1-implement')
  assert.equal(settings.GIT_CONFIG_KEY_0, 'protocol.allow')
  assert.equal(settings.GIT_CONFIG_VALUE_0, 'never')
  const script = [
    "const assert = require('node:assert/strict')",
    "const run = (...args) => require('node:child_process').execFileSync('git', args, {encoding:'utf8'}).trim()",
    "require(process.argv[1])",
    "assert.equal(process.env.CODEX_SESSION_ID, undefined)",
    "assert.equal(process.env.ANTIGRAVITY_CLI_ALIAS, undefined)",
    "assert.equal(process.env.GEMINI_CLI, undefined)",
    "assert.equal(process.env.AETHER_HARNESS, undefined)",
    "assert.equal(run('config', '--get', 'protocol.allow'), 'never')",
    "run('clone', '--quiet', process.argv[2], process.argv[3])",
  ].join('\n')
  const result = spawnSync(process.execPath, ['-e', script, require.resolve('./helpers.js'), dir, path.join(fixture, 'copy')], {
    cwd: fixture,
    env: { ...settings, CODEX_SESSION_ID: 'session', AETHER_HARNESS: 'codex', ANTIGRAVITY_CLI_ALIAS: 'agy', GEMINI_CLI: '1' },
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
})
