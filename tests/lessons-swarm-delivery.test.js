'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const { ensure } = require('../plugins/aether/lib/worktrees.js')

function seeded(t) {
  const repo = makeRepo(t)
  const a = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' }), task(2, { owns: 'src/other.js' })]))
  return { repo, args, a }
}

test('R14: compiling a plan writes a manifest but delivers nothing', (t) => {
  const { repo, args, a } = seeded(t)
  const manifest = JSON.parse(fs.readFileSync(path.join(args.runDir, 'lessons', 'task-1.json'), 'utf8'))
  assert.deepEqual(manifest, { task: 'task-1', delivered: [a.id], omitted: [] })
  assert.deepEqual(delivery.readDeliveries(repo.dir), [])
})

test('R13: ensure is where the brief reaches the unit, and there the delivery is written with the run as the job', (t) => {
  const { repo, args, a } = seeded(t)
  const before = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(before.created, true)
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.length, 1)
  assert.deepEqual({ job: lines[0].job, task: lines[0].task, lesson: lines[0].lesson, state: lines[0].state, via: lines[0].via }, { job: `run:${args.runId}`, task: 'task-1', lesson: a.id, state: 'delivered', via: 'swarm' })
  ensure(repo.dir, args.runId, 'task-2')
  assert.equal(delivery.readDeliveries(repo.dir).filter((l) => l.task === 'task-2').length, 0, 'a unit with no matching rule has nothing to deliver')
})

test('R13: a rule the limits left out is written as omitted', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 7; i++) lessons.recordLesson(repo.dir, { scope: ['*'], rule: `Global rule number ${i}`, now: Date.parse('2026-12-01T10:00:00Z') + i * 1000 })
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' })]))
  ensure(repo.dir, args.runId, 'task-1')
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.filter((l) => l.state === 'delivered').length, 5)
  assert.equal(lines.filter((l) => l.state === 'omitted').length, 2)
})

test('R14: a run compiled with no manifest is without evidence, never delivered', (t) => {
  const { repo, args } = seeded(t)
  fs.rmSync(path.join(args.runDir, 'lessons'), { recursive: true, force: true })
  ensure(repo.dir, args.runId, 'task-1')
  assert.deepEqual(delivery.readDeliveries(repo.dir), [])
})

test('R15: three tasks of one run are one job, so a retry of ensure does not make a new job', (t) => {
  const { repo, args } = seeded(t)
  ensure(repo.dir, args.runId, 'task-1')
  ensure(repo.dir, args.runId, 'task-1')
  const jobs = new Set(delivery.readDeliveries(repo.dir).map((l) => l.job))
  assert.deepEqual([...jobs], [`run:${args.runId}`])
})
