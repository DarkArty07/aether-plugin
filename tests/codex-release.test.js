'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

test('the manifest, the launcher pin, the README and the changelog all say 1.1.0, and 0.54.1 keeps its entry (R25 of spec 022, with release 1.1.0)', () => {
  assert.equal(JSON.parse(read('plugins/aether/.claude-plugin/plugin.json')).version, '1.1.0')
  assert.ok(read('tests/launcher.test.js').includes("'1.1.0'"))
  const readme = read('README.md')
  assert.equal(readme.split('\n').filter((line) => /^Version \d/.test(line)).length, 1)
  assert.ok(readme.includes('Version 1.1.0 ('))
  const lines = read('docs/changelog.md').split('\n')
  const first = lines.findIndex((line) => /^Version \d+\.\d+\.\d+: /.test(line))
  const firstVersion = lines[first]
  assert.ok(firstVersion.startsWith('Version 1.1.0: ') && /spec 069/.test(firstVersion) && read('docs/changelog.md').includes('Version 0.55.0: spec 066'), firstVersion)
  const previousEntry = lines[lines.findIndex((line, i) => i > first && /^Version \d+\.\d+\.\d+: /.test(line))]
  assert.ok(previousEntry.startsWith('Version 1.0.0: ') && /spec 068/.test(previousEntry) && lines.some(line => line.startsWith('Version 0.56.0: spec 060')), previousEntry)
  assert.ok(lines.some((line) => line.startsWith('Version 0.54.1: ') && /Codex/.test(line)))
  const previous = lines.findIndex((line) => line.startsWith('Version 0.40.0: '))
  const following = lines.findIndex((line, i) => i > previous && /^Version \d+\.\d+\.\d+: /.test(line))
  assert.ok(/stuckWaitSeconds/.test(lines.slice(previous, following).join('\n')), 'the entry of 0.40.0 says how long a stuck unit waits')
})

test('the decisions record A100 with the owner\'s words and what was decided about Codex (R25)', () => {
  const row = read('docs/decisions.md').split('\n').find((line) => line.startsWith('| A100 |'))
  assert.ok(row, 'A100 is a row of the table')
  for (const phrase of ['Codex', '2026-10-29', 'spec 022', 'GPT-6.1 Sol', 'GPT-6 Astra', 'account/rateLimits/read', 'codex exec', 'fallback']) assert.ok(row.includes(phrase), phrase)
})

test('the guides say that Codex is a work harness, and the roadmap says what is now (R25)', () => {
  const roadmap = read('docs/roadmap.md').split('\n')
  const now = roadmap.find((line) => line.startsWith('**Now:**'))
  assert.match(now, /version 1\.1\.0/)
  assert.doesNotMatch(now, /0\.56\.0/)
  assert.ok(roadmap.some((line) => /^Version 0\.56\.0 introduced /.test(line)))
  assert.ok(/codex/i.test(read('docs/reference/components.md')))
})
