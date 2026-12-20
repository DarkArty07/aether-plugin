'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { makeRepo, tempDir } = require('./helpers.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const modulePath = require.resolve('../plugins/aether/lib/lessons.js')
const limit = { timeout: 4000 }

// Cada proceso carga el módulo antes de avisar. No se usa un retraso para suponer
// que los demás escritores están listos: todos esperan la señal del padre.
function concurrent(root, operations) {
  const worker = `
    const lessons = require(process.argv[1])
    process.once('message', ([method, options]) => lessons[method](process.argv[2], options))
    process.send('ready')
  `
  let ready = 0
  const children = operations.map(() => spawn(process.execPath, ['-e', worker, modulePath, root], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'], timeout: 3500,
  }))
  return Promise.all(children.map(child => new Promise((resolve, reject) => {
    let error = ''
    child.stderr.on('data', chunk => { error += chunk })
    child.once('error', reject)
    child.once('message', () => {
      if (++ready === children.length) children.forEach((c, i) => c.send(operations[i]))
    })
    child.once('close', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(error || `Proceso interrumpido: ${signal || code}`))
    })
  })))
}

const records = n => Array.from({ length: n }, (_, i) => ['recordLesson', { rule: `regla ${i}`, evidence: [`evento ${i}`] }])

test('two recordLesson calls at the same time keep both lessons and their history (#393)', limit, async t => {
  const root = tempDir(t)
  const operations = records(20)
  await concurrent(root, operations)
  const rows = lessons.readLessons(root)
  assert.equal(rows.length, operations.length)
  for (const [, { rule, evidence }] of operations) {
    const row = rows.find(r => r.rule === rule)
    assert.equal(row.hits, 1)
    assert.deepEqual(row.evidence, evidence)
  }
})

test('recordLesson and retireLesson at the same time keep both effects', limit, async t => {
  const root = tempDir(t)
  const { lesson } = lessons.recordLesson(root, { rule: 'anterior' })
  await concurrent(root, [['recordLesson', { rule: 'nueva' }], ['retireLesson', { id: lesson.id }]])
  const rows = lessons.readLessons(root)
  assert.equal(rows.length, 2)
  assert.equal(rows.find(row => row.id === lesson.id).status, 'retired')
  assert.equal(rows.find(row => row.rule === 'nueva').status, 'active')
})

test('a reader looping on readLessons while children write never sees broken JSON', limit, async t => {
  const root = tempDir(t)
  lessons.recordLesson(root, { rule: 'inicial' })
  let done = false
  const writers = concurrent(root, records(5)).finally(() => { done = true })
  let count = 1
  try {
    do {
      // readLessons tolera líneas inválidas: revisar también el JSON de una instantánea completa.
      const rows = lessons.readLessons(root)
      assert.ok(rows.length >= count)
      count = rows.length
      const lines = fs.readFileSync(lessons.lessonsPath(root), 'utf8').trim().split('\n')
      assert.ok(lines.length >= count)
      for (const line of lines) assert.ok(JSON.parse(line).id)
      await new Promise(resolve => setImmediate(resolve))
    } while (!done)
  } finally { await writers }
  assert.equal(lessons.readLessons(root).length, 6)
})

test('capturePending while ingestPending renames the list loses no captured entry', limit, t => {
  const { dir } = makeRepo(t)
  assert.ok(lessons.capturePending(dir, { rule: 'primera' }))
  const [first] = lessons.pendingFindings(dir)
  lessons.ingestPending(dir, {
    keep: [first.id],
    afterRename() {
      const script = `if (!require(process.argv[1]).capturePending(process.argv[2], { rule: 'segunda' })) process.exit(1)`
      const child = spawnSync(process.execPath, ['-e', script, modulePath, dir], { timeout: 3000, encoding: 'utf8' })
      assert.equal(child.status, 0, child.stderr)
    },
  })
  assert.deepEqual(lessons.readLessons(dir).map(row => row.rule), ['primera'])
  assert.deepEqual(lessons.readPending(dir).map(row => row.rule), ['segunda'])
})

test('a ledger written before 1.0.0 (no new field) is read and updated without losing a row', limit, t => {
  const root = tempDir(t)
  const file = lessons.lessonsPath(root)
  const old = { id: 'les-00000001', rule: 'anterior', scope: ['*'], status: 'active', hits: 2, evidence: ['antes'] }
  const other = { ...old, id: 'les-00000002', rule: 'otra' }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(old)}\n${JSON.stringify(other)}\n`)
  lessons.recordLesson(root, { rule: old.rule, evidence: ['ahora'] })
  const rows = lessons.readLessons(root)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].id, old.id)
  assert.equal(rows[0].hits, 3)
  assert.deepEqual(rows[0].evidence, ['antes', 'ahora'])
  assert.deepEqual(rows[1], other)
})
