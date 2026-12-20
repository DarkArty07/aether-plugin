'use strict'

// Spec 068 task 7 (#392, #393): restoring an archived lesson never mixes the history of two working copies that share one
// archive in the main checkout, keeps the row it replaces recoverable, reads the archive entries of older data as before, and
// keeps two concurrent restores of the same copy.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo } = require('./helpers.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const lessonCases = require('../plugins/aether/lib/lessons-cases.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-lessons')
const BASE = Date.parse('2026-12-14T10:00:00Z')
const SCOPE = ['src/a.js']
const ID = 'les-7a7a7a7a'

const copy = (t, repo, branch) => {
  const dir = tempDir(t, 'aether-linked-')
  repo.git('worktree', 'add', '-q', dir, '-b', branch)
  return dir
}
const rowOf = (dir, id) => lessons.readLessons(dir).find((r) => r.id === id)
const clone = (value) => JSON.parse(JSON.stringify(value))

test('restoring id X in copy A does not use the history of copy B (#392)', (t) => {
  const repo = makeRepo(t)
  const copyA = repo.dir
  const copyB = copy(t, repo, 'feat/copy-b')
  lessons.recordLesson(copyA, { id: ID, scope: SCOPE, rule: 'Rule as copy A words it', now: BASE })
  lessons.recordLesson(copyB, { id: ID, scope: SCOPE, rule: 'Rule as copy B words it', now: BASE })
  const rowA = clone(rowOf(copyA, ID))
  lessons.retireLesson(copyA, { id: ID, reason: 'covered', now: BASE + 1000, archiveRoot: repo.dir })
  lessons.retireLesson(copyB, { id: ID, reason: 'covered', now: BASE + 2000, archiveRoot: repo.dir })

  const back = lessons.restoreArchived(repo.dir, copyA, ID)

  assert.deepEqual(back, { restored: { id: ID, kind: 'lesson' } })
  assert.deepEqual(rowOf(copyA, ID), rowA, 'copy A gets its own row back, not copy B')
  assert.equal(rowOf(copyB, ID).status, 'retired', 'copy B keeps its retired row untouched')
})

test('the current row it replaces is archived and restorable', (t) => {
  const repo = makeRepo(t)
  lessons.recordLesson(repo.dir, { id: ID, scope: SCOPE, rule: 'Rule before the retire', now: BASE })
  const original = clone(rowOf(repo.dir, ID))
  lessons.retireLesson(repo.dir, { id: ID, reason: 'covered', now: BASE + 1000, archiveRoot: repo.dir })
  lessons.recordLesson(repo.dir, { id: ID, scope: SCOPE, rule: 'Rule before the retire', evidence: ['run:run-b'], now: BASE + 2000 })
  const replaced = clone(rowOf(repo.dir, ID))
  assert.equal(replaced.status, 'active', 'the re-record reactivated the row, so it differs from the archived one')

  lessons.restoreArchived(repo.dir, repo.dir, ID)

  assert.deepEqual(rowOf(repo.dir, ID), original)
  const overwritten = lessonCases.readArchive(repo.dir).filter((a) => a.event === 'archive' && a.reason === 'restored-over')
  assert.equal(overwritten.length, 1)
  assert.deepEqual(overwritten[0].before, replaced)
  assert.equal(overwritten[0].ledger, repo.dir)

  lessons.restoreArchived(repo.dir, repo.dir, ID)
  assert.deepEqual(rowOf(repo.dir, ID), replaced, 'the replaced version comes back from its archive entry')
})

test('archive entries without ledger (older data) are restored as before', (t) => {
  const repo = makeRepo(t)
  const legacy = (rule, at) => ({
    id: ID,
    status: 'active',
    scope: SCOPE,
    rule,
    cause: 'manual',
    evidence: [],
    hits: 1,
    harness: 'claude',
    createdAt: new Date(at).toISOString(),
    updatedAt: new Date(at).toISOString(),
    lastHitAt: new Date(at).toISOString(),
    promotedTo: null,
    retiredReason: null,
  })
  lessonCases.appendArchive(repo.dir, { event: 'archive', kind: 'lesson', id: ID, reason: 'manual', before: legacy('Older legacy rule', BASE) })
  lessonCases.appendArchive(repo.dir, { event: 'archive', kind: 'lesson', id: ID, reason: 'manual', before: legacy('Newer legacy rule', BASE + 1000) })

  lessons.restoreArchived(repo.dir, repo.dir, ID)

  assert.deepEqual(rowOf(repo.dir, ID), legacy('Newer legacy rule', BASE + 1000), 'the last entry without ledger is the one restored')
})

test('an entry of another copy is not used even when it is the only one for the id', (t) => {
  const repo = makeRepo(t)
  const copyA = copy(t, repo, 'feat/copy-a')
  const copyB = repo.dir
  lessons.recordLesson(copyB, { id: 'x', scope: SCOPE, rule: 'Only copy B holds this rule', now: BASE })
  lessons.retireLesson(copyB, { id: 'x', reason: 'covered', now: BASE + 1000, archiveRoot: repo.dir })

  assert.throws(() => lessons.restoreArchived(repo.dir, copyA, 'x'), /no archive entry for id: x/)
  assert.equal(rowOf(copyA, 'x'), undefined, 'copy A gets no row from copy B')
})

test('two concurrent restores of different ids in the same copy keep both', async (t) => {
  const repo = makeRepo(t)
  const ids = ['les-aaaaaaa1', 'les-bbbbbbb2']
  const originals = {}
  ids.forEach((id, k) => {
    lessons.recordLesson(repo.dir, { id, scope: SCOPE, rule: `Concurrent rule ${k}`, now: BASE })
    originals[id] = clone(rowOf(repo.dir, id))
    lessons.retireLesson(repo.dir, { id, reason: 'covered', now: BASE + 1000, archiveRoot: repo.dir })
  })
  const restoreFromCli = (id) =>
    new Promise((resolve, reject) => {
      const p = spawn(process.execPath, [BIN, 'restore', '--id', id], { cwd: repo.dir, timeout: 10000 })
      let stderr = ''
      p.stderr.on('data', (chunk) => (stderr += chunk))
      p.on('error', reject)
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`restore ${id} exited ${code}: ${stderr}`))))
    })

  await Promise.all(ids.map(restoreFromCli))

  for (const id of ids) assert.deepEqual(rowOf(repo.dir, id), originals[id], `${id} is back, and the other restore kept it`)
  assert.equal(lessons.readLessons(repo.dir).filter((r) => r.status === 'active').length, 2)
})
