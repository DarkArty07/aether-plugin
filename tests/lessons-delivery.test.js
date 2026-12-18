'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { tempDir } = require('./helpers.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')

const RULE = { id: 'les-aaaaaaaa', scope: ['src/a.js'], rule: 'Check null before use' }
const mention = (over = {}) => ({
  id: 'pen-00000001',
  at: '2026-12-14T12:00:00.000Z',
  scope: ['src/a.js'],
  rule: 'Check null before use',
  cause: 'review-ruling',
  evidence: ['run:run-a', 'task:task-1', 'review:2'],
  harness: 'claude',
  ...over,
})
const line = (over = {}) => ({ at: '2026-12-14T10:00:00.000Z', job: 'run:run-a', task: 'task-1', lesson: RULE.id, state: 'delivered', via: 'swarm', ...over })

test('R13 R16: delivered, omitted and without evidence are three different states', () => {
  const out = delivery.recurrences([line()], [mention()], [RULE])
  assert.equal(out.flagged.length, 1)
  assert.deepEqual(out.flagged[0], { lesson: RULE.id, mention: 'pen-00000001', job: 'run:run-a', task: 'task-1' })
  const omitted = delivery.recurrences([line({ state: 'omitted' })], [mention()], [RULE])
  assert.equal(omitted.omitted.length, 1)
  assert.equal(omitted.flagged.length, 0)
  const none = delivery.recurrences([], [mention()], [RULE])
  assert.equal(none.noEvidence.length, 1)
  assert.equal(none.flagged.length + none.omitted.length, 0)
})

test('R14: an eligible rule or a compiled plan that left no delivery line does not count', () => {
  const out = delivery.recurrences([], [mention(), mention({ id: 'pen-00000002', evidence: ['task:t-9', 'session:s-1'] })], [RULE])
  assert.equal(out.flagged.length, 0)
  assert.equal(out.noEvidence.length, 2)
})

test('R15 S14: a delivery dated after the observation does not flag; one before does', () => {
  const later = delivery.recurrences([line({ at: '2026-12-14T13:00:00.000Z' })], [mention()], [RULE])
  assert.equal(later.flagged.length, 0)
  assert.equal(later.noEvidence.length, 1)
  assert.equal(delivery.recurrences([line({ at: '2026-12-14T11:59:59.000Z' })], [mention()], [RULE]).flagged.length, 1)
})

test('R15: retries do not change the signal: the first delivery of a rule to a job and task is the one that counts', () => {
  const retries = [line({ at: '2026-12-14T11:00:00.000Z' }), line({ at: '2026-12-14T12:30:00.000Z' }), line({ at: '2026-12-14T13:00:00.000Z', state: 'omitted' })]
  assert.equal(delivery.recurrences(retries, [mention()], [RULE]).flagged.length, 1)
  const late = [line({ at: '2026-12-14T12:30:00.000Z' }), line({ at: '2026-12-14T11:00:00.000Z', state: 'omitted' })]
  const out = delivery.recurrences(late, [mention()], [RULE])
  assert.equal(out.flagged.length, 0, 'the earliest line is omitted, so it is not a delivery')
  assert.equal(out.omitted.length, 1)
})

test('R16: another job, another task and an unknown job are not evaluable', () => {
  const other = delivery.recurrences([line({ job: 'run:run-b' })], [mention()], [RULE])
  assert.equal(other.noEvidence.length, 1)
  const sameJobOtherTask = delivery.recurrences([line({ task: 'task-2' })], [mention()], [RULE])
  assert.equal(sameJobOtherTask.noEvidence.length, 1)
  const unknown = delivery.recurrences([line()], [mention({ evidence: ['task:task-1', 'review:1'] })], [RULE])
  assert.equal(unknown.noEvidence.length, 1)
  assert.equal(unknown.noEvidence[0].job, null)
})

test('a mention without task: matches any task of its run', () => {
  const out = delivery.recurrences([line({ task: 'task-3' })], [mention({ evidence: ['run:run-a', 'review:final'] })], [RULE])
  assert.equal(out.flagged.length, 1)
})

test('a rewritten rule is tied to its mentions by a rule event, not only by its own text', () => {
  const reworded = { id: 'les-bbbbbbbb', scope: ['src/a.js'], rule: 'Always guard the config lookup' }
  const m = mention({ rule: 'Missing null guard on config lookup' })
  const key = require('../plugins/aether/lib/lessons-cases.js').causeKey(m)
  const d = [line({ lesson: reworded.id })]
  assert.equal(delivery.recurrences(d, [m], [reworded]).flagged.length, 0)
  const linked = delivery.recurrences(d, [m], [reworded], { links: [{ event: 'rule', case: 'cas-00000001', keys: [key], lesson: reworded.id }] })
  assert.equal(linked.flagged.length, 1)
})

test('R19: recordDelivery adds one line per element and readDeliveries skips a bad line', (t) => {
  const root = tempDir(t)
  delivery.recordDelivery(root, [line(), line({ lesson: 'les-cccccccc', state: 'omitted' })])
  require('node:fs').appendFileSync(delivery.deliveryPath(root), '{bad\n')
  delivery.recordDelivery(root, [line({ task: 'task-2' })])
  assert.equal(delivery.readDeliveries(root).length, 3)
  assert.ok(delivery.readDeliveries(root).every((l) => typeof l.at === 'string'))
})
