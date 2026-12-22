'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir } = require('./helpers.js')

test('temporary fixtures go through the cleanup helper (#362)', () => {
  const direct = fs.readdirSync(__dirname).filter(file => file.endsWith('.test.js') &&
    /\bfs\.mkdtemp(?:Sync)?\s*\(/.test(fs.readFileSync(path.join(__dirname, file), 'utf8')))
  assert.deepEqual(direct, [])
})

test('a failed test leaves neither its fixtures nor an isolated home behind (#362)', (t) => {
  const parent = tempDir(t)
  const file = path.join(parent, 'failure.js')
  const scratch = tempDir(t)
  const helper = JSON.stringify(require.resolve('./helpers.js'))
  fs.writeFileSync(file, [
    "const test = require('node:test')",
    "const { tempDir } = require(" + helper + ")",
    "test('simulated failure', (t) => {",
    "  tempDir(t)",
    "  tempDir(test, 'nested-')",
    "  throw new Error('intentional fixture failure')",
    "})",
  ].join('\n'))
  const env = { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch }
  delete env.NODE_TEST_CONTEXT
  const child = spawnSync(process.execPath, [file], { env, encoding: 'utf8' })
  assert.equal(child.status, 1)
  assert.match(child.stdout, /intentional fixture failure/)
  assert.deepEqual(fs.readdirSync(scratch), [])
})
