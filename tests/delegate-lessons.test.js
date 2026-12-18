'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { tempDir, makeRepo } = require('./helpers.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const cases = require('../plugins/aether/lib/lessons-cases.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const delegateTask = require('../plugins/aether/lib/delegate-task.js')

const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const clock = () => { let n = 1_700_000_000_000; return () => (n += 1000) }
const deps = (t, repo) => ({ dataDir: tempDir(t, 'data-dl-'), cwd: repo.dir, now: clock(), settings: NATIVE, newId: () => 'gen', pickPair: async () => ({ pick: null, quota: [] }) })
const prompt = (task) => `AETHER-TASK: ${task}\nAETHER-OWNS: src/a.js\nAETHER-TESTS: npm test\nWork.`
const call = (session, text) => ({ ...(session ? { session } : {}), event: { subagent_type: 'general-purpose', description: 'work', prompt: text } })
const begin = (session, task, d) => delegateTask.begin(call(session, prompt(task)), d)
const fix = (task, d, over = {}) => delegateTask.verdict({ task, verdict: 'fix', findings: ['src/a.js:5: Missing null guard on config lookup'], ...over }, d)

test('R13: a delegate gets one delivered line per rule that entered its prompt, and one omitted per rule the limits left out', async (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 7; i++) lessons.recordLesson(repo.dir, { scope: ['*'], rule: `Global rule number ${i}`, now: Date.parse('2026-12-01T10:00:00Z') + i * 1000 })
  const d = deps(t, repo)
  const begun = await begin('s-1', 't-1', d)
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.filter((l) => l.state === 'delivered').length, 5)
  assert.equal(lines.filter((l) => l.state === 'omitted').length, 2)
  assert.ok(lines.every((l) => l.via === 'delegate' && l.job === 'task:t-1@s-1' && l.task === 't-1'))
  const delivered = lines.filter((l) => l.state === 'delivered').map((l) => l.lesson)
  for (const row of lessons.readLessons(repo.dir)) assert.equal(begun.args.prompt.includes(row.rule), delivered.includes(row.id))
})

test('R14: a launch with no rule to carry, a read-only launch and a launch with no session write no delivery', async (t) => {
  const repo = makeRepo(t)
  const d = deps(t, repo)
  await begin('s-1', 't-empty', d)
  assert.deepEqual(delivery.readDeliveries(repo.dir), [], 'an editing task with no rule in the ledger delivers nothing')
  lessons.recordLesson(repo.dir, { scope: ['*'], rule: 'Global rule', now: Date.parse('2026-12-01T10:00:00Z') })
  const readOnly = await delegateTask.begin(call('s-1', 'AETHER-TASK: t-read\nRead the code and answer.'), d)
  assert.ok(!(readOnly.args.prompt ?? '').includes('Global rule'), 'a read-only task gets no rules')
  assert.deepEqual(delivery.readDeliveries(repo.dir), [], 'a read-only task delivers nothing')
  await delegateTask.begin(call(undefined, prompt('t-nosession')), d)
  assert.deepEqual(delivery.readDeliveries(repo.dir), [], 'with no session there is no job to deliver to')
})

test('R15: a retry is a new launch of the same task and session; the first delivery is the one the evaluation takes', async (t) => {
  const repo = makeRepo(t)
  const rule = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate the checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  const d = deps(t, repo)
  await begin('s-1', 't-1', d)
  await fix('t-1', d, { findings: ['src/a.js:5: Validate the checksum'] })
  await begin('s-1', 't-1', d)
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.filter((l) => l.state === 'delivered').length, 2, 'the retry is a second launch with a second delivery')
  const out = delivery.recurrences(lines, lessons.pendingFindings(repo.dir), lessons.readLessons(repo.dir))
  assert.equal(out.flagged.length, 1, 'the observation came after the first delivery, and the retry does not make a second signal')
  assert.equal(out.flagged[0].lesson, rule.id)
  assert.equal(out.flagged[0].job, 'task:t-1@s-1')
  assert.equal(out.omitted.length, 0)
  assert.equal(out.noEvidence.length, 0)
})

test('S13 R11: the fix capture carries the real session: two sessions with one task name are two jobs, two attempts in one session are one', async (t) => {
  const repo = makeRepo(t)
  const d = deps(t, repo)
  await begin('s-1', 't-1', d)
  await fix('t-1', d)
  await begin('s-1', 't-1', d)
  await fix('t-1', d)
  await begin('s-2', 't-1', d)
  await fix('t-1', d, { session: 's-2' })
  const found = lessons.pendingFindings(repo.dir)
  assert.equal(found.length, 3, 'the clock advances, so each capture is its own finding')
  const jobs = found.map((f) => cases.jobOf(f.evidence))
  assert.deepEqual([...new Set(jobs)].sort(), ['task:t-1@s-1', 'task:t-1@s-2'])
  assert.equal(jobs.filter((j) => j === 'task:t-1@s-1').length, 2)
  assert.equal(jobs.filter((j) => j === 'task:t-1@s-2').length, 1)
  assert.ok(found.every((f) => f.evidence.some((e) => /^session:s-[12]$/.test(e))))
})

test('S13: a task launched with no session has an unknown job: the capture adds no session of its own', async (t) => {
  const repo = makeRepo(t)
  const d = deps(t, repo)
  await delegateTask.begin(call(undefined, prompt('t-nosession')), d)
  await fix('t-nosession', d, { findings: ['src/a.js:5: Orphan finding'] })
  const found = lessons.pendingFindings(repo.dir)
  assert.equal(found.length, 1)
  assert.deepEqual(found[0].evidence, ['task:t-nosession', 'attempt:1'])
  assert.equal(cases.jobOf(found[0].evidence), null)
})
