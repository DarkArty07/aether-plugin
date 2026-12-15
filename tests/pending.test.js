'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir } = require('./helpers.js')
const { pendingFile, appendPending, readPending, removePending } = require('../plugins/aether/lib/pending.js')

test('the pending list is .aether/pending.jsonl under the main checkout', (t) => {
  const root = tempDir(t)
  assert.equal(pendingFile(root), path.join(root, '.aether', 'pending.jsonl'))
})

test('appendPending creates the directory and writes one JSON line per entry, read back in order', (t) => {
  const root = tempDir(t)
  assert.equal(appendPending(root, { n: 1 }), true)
  assert.equal(appendPending(root, { n: 2, text: 'x' }), true)
  assert.equal(fs.readFileSync(pendingFile(root), 'utf8'), '{"n":1}\n{"n":2,"text":"x"}\n')
  assert.deepEqual(readPending(root), [{ n: 1 }, { n: 2, text: 'x' }])
})

test('readPending skips a malformed line and keeps the others', (t) => {
  const root = tempDir(t)
  fs.mkdirSync(path.dirname(pendingFile(root)), { recursive: true })
  fs.writeFileSync(pendingFile(root), ['{"n":1}', 'not json', '', '[1,2]', 'null', '{"n":2', '{"n":3}'].join('\n') + '\n')
  assert.deepEqual(readPending(root), [{ n: 1 }, { n: 3 }])
})

test('readPending is [] when the file is missing', (t) => {
  assert.deepEqual(readPending(tempDir(t)), [])
})

test('appendPending returns false when it cannot write, and never throws', (t) => {
  const root = tempDir(t)
  fs.writeFileSync(path.join(root, '.aether'), 'a file, so the directory cannot be made')
  assert.equal(appendPending(root, { n: 1 }), false)
})

test('pending: removePending atomically removes matching entries and keeps others', (t) => {
  const root = tempDir(t)
  appendPending(root, { class: 'skill-install', source: 'a/b', command: 'npx skills add a/b --skill s1' })
  appendPending(root, { class: 'push', command: 'git push' })
  const removed = removePending(root, (e) => e.class === 'skill-install')
  assert.equal(removed, 1)
  const left = readPending(root)
  assert.equal(left.length, 1)
  assert.equal(left[0].class, 'push')
  // No leftover temp files in .aether/
  const files = fs.readdirSync(path.join(root, '.aether'))
  assert.deepEqual(files, ['pending.jsonl'])
})

test('removePending returns 0 when file is missing or nothing matches', (t) => {
  const root = tempDir(t)
  assert.equal(removePending(root, () => true), 0)
  appendPending(root, { class: 'push', command: 'git push' })
  assert.equal(removePending(root, (e) => e.class === 'delete'), 0)
  assert.equal(readPending(root).length, 1)
})
