'use strict'

// Spec 048 B1 and B3: a pending model leaves the notice when the table gains it or when `aether-observe models-dismiss` drops
// it. The dismissal is an id with its effort or the base model, which covers every effort. Every table here is a fixture.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir, PLUGIN } = require('./helpers.js')

const { dismissModel, readDismissed, pendingModels, noticeLine, readResult } = require(path.join(PLUGIN, 'lib', 'model-watch.js'))

const BIN = path.join(PLUGIN, 'bin', 'aether-observe')
const EN = { LC_ALL: 'en_US.UTF-8', LC_MESSAGES: 'en_US.UTF-8', LANG: 'en_US.UTF-8' }
const TABLE = { harnesses: { agy: { models: ['zzz-base-1'] } } }

// A reading whose agy listing holds the given ids, with the new ones compared against TABLE.
function readingOf(listed) {
  return { at: 1, harnesses: { agy: { status: 'ok', new: listed.filter((id) => id !== 'zzz-base-1'), retired: [], listed } } }
}

function bin(args, dir, env = {}) {
  const r = spawnSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...EN, AETHER_DATA_DIR: dir, ...env } })
  let json = null
  try {
    json = JSON.parse(r.stdout.trim())
  } catch {}
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json }
}

test('dismissing the base model covers every effort of it; an effort dismisses only that effort', (t) => {
  const dir = tempDir(t)
  const reading = readingOf(['zzz-base-1', 'zzz-neon-low', 'zzz-neon-high', 'zzz-neon-xhigh'])
  const shown = (dismissed) => pendingModels(reading, { table: TABLE, dismissed }).map((p) => p.id)

  assert.deepEqual(shown(readDismissed(dir)), ['zzz-neon-low', 'zzz-neon-high', 'zzz-neon-xhigh'])
  dismissModel(dir, { harness: 'agy', model: 'zzz-neon-high', reason: 'only high' })
  assert.deepEqual(shown(readDismissed(dir)), ['zzz-neon-low', 'zzz-neon-xhigh'])
  dismissModel(dir, { harness: 'agy', model: 'zzz-neon' })
  assert.deepEqual(shown(readDismissed(dir)), [])
  assert.equal(noticeLine(reading, { table: TABLE, dismissed: readDismissed(dir) }), null)
})

test('a dismissal names one harness only, and dismissing again keeps the newest entry', (t) => {
  const dir = tempDir(t)
  dismissModel(dir, { harness: 'agy', model: 'zzz-neon', reason: 'first' })
  dismissModel(dir, { harness: 'grok', model: 'zzz-neon' })
  dismissModel(dir, { harness: 'agy', model: 'zzz-neon', reason: 'second' })
  const list = readDismissed(dir)
  assert.equal(list.length, 2)
  assert.deepEqual(list.map((e) => [e.harness, e.model, e.reason]).sort(), [['agy', 'zzz-neon', 'second'], ['grok', 'zzz-neon', '']])
  assert.ok(list.every((e) => typeof e.time === 'string' && !Number.isNaN(Date.parse(e.time))))
})

test('a pending model leaves the notice once the table gains it, and a retired one once the table drops it', () => {
  const added = readingOf(['zzz-base-1', 'zzz-neon-low'])
  assert.match(noticeLine(added, { table: TABLE }), /new models in agy: zzz-neon \(low\)/)
  const gained = { harnesses: { agy: { models: ['zzz-base-1', 'zzz-neon-low'] } } }
  assert.equal(noticeLine(added, { table: gained }), null)

  const retired = { at: 1, harnesses: { agy: { status: 'ok', new: [], retired: [], listed: [] } } }
  assert.match(noticeLine(retired, { table: TABLE }), /retired models in agy: zzz-base-1/)
  const dropped = { harnesses: { agy: { models: [], superseded: { 'zzz-base-1': { by: 'zzz-neon' } } } } }
  assert.equal(noticeLine(retired, { table: dropped }), null)
})

test('models-dismiss appends the entry atomically and says what it dismissed; --list prints the entries', (t) => {
  const dir = tempDir(t)
  const dismissed = bin(['models-dismiss', 'agy', 'zzz-neon-high', '--reason', 'no plan for it'], dir)
  assert.equal(dismissed.status, 0, dismissed.stderr)
  assert.equal(dismissed.stdout.trim(), 'Dismissed: agy zzz-neon-high. The notice no longer names it and it opens no issue.')
  const file = path.join(dir, 'model-watch', 'dismissed.json')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(saved.length, 1)
  assert.deepEqual([saved[0].harness, saved[0].model, saved[0].reason], ['agy', 'zzz-neon-high', 'no plan for it'])
  assert.ok(!fs.readdirSync(path.join(dir, 'model-watch')).some((name) => name.endsWith('.tmp')), 'no temporary file is left')

  const listed = bin(['models-dismiss', '--list'], dir)
  assert.equal(listed.status, 0)
  assert.match(listed.stdout, /^agy zzz-neon-high \S+ no plan for it\n$/)

  const empty = bin(['models-dismiss', '--list'], tempDir(t))
  assert.equal(empty.stdout.trim(), 'No dismissed models.')
})

test('models-dismiss in Spanish follows the welcome line, and a usage error names the verb', (t) => {
  const dir = tempDir(t)
  const es = bin(['models-dismiss', 'agy', 'zzz-neon'], dir, { LC_ALL: 'es_ES.UTF-8', LC_MESSAGES: '', LANG: '' })
  assert.equal(es.status, 0)
  assert.match(es.stdout, /^Descartado: agy zzz-neon\./)

  for (const args of [['models-dismiss', 'agy'], ['models-dismiss', 'agy', 'zzz-neon', '--reason']]) {
    const bad = bin(args, dir)
    assert.equal(bad.status, 1, args.join(' '))
    assert.match(bad.json.error, /^usage: aether-observe models-dismiss/)
  }
  assert.equal(bin(['models-dismiss', 'agy', 'bad id!'], dir).status, 1)
  assert.match(bin(['nope'], dir).json.error, /models-dismiss$/)
})

test('a dismissal written by the bin is what the next notice reads, and a broken file dismisses nothing', (t) => {
  const dir = tempDir(t)
  assert.equal(bin(['models-dismiss', 'agy', 'zzz-neon'], dir).status, 0)
  const reading = readingOf(['zzz-base-1', 'zzz-neon-low'])
  assert.equal(noticeLine(reading, { table: TABLE, dismissed: readDismissed(dir) }), null)
  fs.writeFileSync(path.join(dir, 'model-watch', 'dismissed.json'), 'not json{{{')
  assert.deepEqual(readDismissed(dir), [])
  assert.match(noticeLine(reading, { table: TABLE, dismissed: readDismissed(dir) }), /zzz-neon/)
  assert.equal(readResult(tempDir(t)), null)
})
