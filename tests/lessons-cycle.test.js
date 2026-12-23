'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const delegateTask = require('../plugins/aether/lib/delegate-task.js')
const { ensure } = require('../plugins/aether/lib/worktrees.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-lessons')
const BASE = Date.parse('2026-12-14T10:00:00Z')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }

function cli(cwd, args, env = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null }
}
const linked = (t, repo, branch) => {
  const dir = tempDir(t, 'aether-linked-')
  repo.git('worktree', 'add', '-q', dir, '-b', branch)
  return dir
}
const nine = (repo, evidence = ['run:run-a', 'task:task-1'], rule = 'Missing null guard on config lookup', scope = ['src/a.js']) => {
  for (let k = 1; k <= 9; k++) lessons.capturePending(repo.dir, { scope, rule, cause: 'review-ruling', evidence: [...evidence, `review:${k}`] }, { now: BASE + k * 60000 })
}

test('C5: the whole cycle: preview, drop, restore, keep, link, close, retire, restore, and the second pass changes nothing', (t) => {
  const repo = makeRepo(t)
  nine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', evidence: ['run:run-a'] }, { now: BASE + 1e7 })
  const first = cli(repo.dir, ['ingest']).json.cases
  assert.equal(first.length, 2)
  assert.deepEqual(cli(repo.dir, ['ingest']).json.cases, first, 'the second pass is identical')
  const small = first.find((c) => c.findings.length === 1)
  const big = first.find((c) => c.findings.length === 9)
  assert.equal(cli(repo.dir, ['ingest', '--drop', small.id]).status, 0)
  assert.equal(cli(repo.dir, ['restore', '--id', small.findings[0]]).status, 0)
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 10)
  assert.equal(cli(repo.dir, ['ingest', '--keep', big.id]).status, 0)
  const row = lessons.readLessons(repo.dir)[0]
  assert.equal(cli(repo.dir, ['case', 'link', big.id, '--issue', '96'], { PATH: tempDir(t, 'nopath-') }).status, 0)
  assert.equal(cli(repo.dir, ['case', 'close', big.id]).status, 0)
  const shown = cli(repo.dir, ['case', 'show', big.id]).json.case
  assert.deepEqual({ rule: shown.rule, incident: shown.incident, issue: shown.issue }, { rule: row.id, incident: 'corrected', issue: 96 })
  const snapshot = JSON.parse(JSON.stringify(row))
  cli(repo.dir, ['retire', '--id', row.id, '--reason', 'stale'])
  cli(repo.dir, ['restore', '--id', row.id])
  assert.deepEqual(lessons.readLessons(repo.dir)[0], snapshot)
  const archive = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-archive.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.ok(archive.some((a) => a.kind === 'finding' && a.reason === 'kept'))
  assert.ok(archive.some((a) => a.event === 'restore'))
})

test('R19: a line another session adds during --keep, --drop and a merge is not lost', (t) => {
  const repo = makeRepo(t)
  nine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error' }, { now: BASE + 1e7 })
  const [x, y] = lessons.pendingFindings(repo.dir).filter((f) => f.scope[0] === 'src/b.js' || f.evidence.includes('review:1'))
  lessons.ingestPending(repo.dir, { keep: [x.id], afterRename: () => lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Late during keep' }) })
  lessons.ingestPending(repo.dir, { drop: [y.id], afterRename: () => lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Late during drop' }) })
  const rules = lessons.readPending(repo.dir).map((e) => e.rule)
  assert.ok(rules.includes('Late during keep'))
  assert.ok(rules.includes('Late during drop'))

  // A merge another session runs while the list is renamed away, over lines added meanwhile, keeps both lines and its effect.
  const late = ['Late wording one', 'Late wording two']
  lessons.ingestPending(repo.dir, {
    drop: [lessons.pendingFindings(repo.dir).find((f) => f.rule === 'Late during keep').id],
    afterRename: () => {
      late.forEach((rule, i) => lessons.capturePending(repo.dir, { scope: ['*'], rule }, { now: BASE + 2e7 + i }))
      const ids = cli(repo.dir, ['ingest']).json.cases.map((c) => c.id)
      assert.equal(ids.length, 2)
      assert.equal(cli(repo.dir, ['case', 'merge', ...ids]).status, 0)
    },
  })
  const merged = cli(repo.dir, ['ingest']).json.cases.find((c) => c.mentions.some((m) => m.rule === late[0]))
  assert.deepEqual(merged.mentions.map((m) => m.rule).sort(), late)
})

test('R19: eight case links written in parallel leave eight whole lines', async (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 8; i++) lessons.capturePending(repo.dir, { scope: [`src/f${i}.js`], rule: `Distinct defect number ${i}` }, { now: BASE + i * 1000 })
  const ids = cli(repo.dir, ['ingest']).json.cases.map((c) => c.id)
  await Promise.all(ids.map((id, i) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [BIN, 'case', 'link', id, '--issue', String(100 + i)], { cwd: repo.dir })
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))))
  })))
  const lines = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-cases.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(lines.length, 8)
  assert.deepEqual(lines.map((l) => l.issue).sort(), [100, 101, 102, 103, 104, 105, 106, 107])
})

test('R19: each worktree keeps its own ledger and a --keep from one does not touch the other', (t) => {
  const repo = makeRepo(t)
  const wt = linked(t, repo, 'other')
  lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Main ledger rule' })
  lessons.recordLesson(wt, { scope: ['src/a.js'], rule: 'Other ledger rule' })
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Settled from the other worktree', evidence: ['run:run-a'] }, { now: BASE })
  const id = cli(wt, ['ingest']).json.cases[0].id
  assert.equal(cli(wt, ['ingest', '--keep', id]).status, 0)
  assert.deepEqual(lessons.readLessons(repo.dir).map((l) => l.rule), ['Main ledger rule'])
  assert.deepEqual(lessons.readLessons(wt).map((l) => l.rule).sort(), ['Other ledger rule', 'Settled from the other worktree'])
})

test('C3 R11: counted from the real captures, two sessions give two jobs, three tasks of one run give one, and only two jobs propose a skill', async (t) => {
  const repo = makeRepo(t)
  // The clock advances on each call: a pending id hashes scope, rule and `at`, so a fixed clock would merge every capture into one finding.
  let tick = 1_700_000_000_000
  const deps = { dataDir: tempDir(t, 'data-cy-'), cwd: repo.dir, now: () => (tick += 1000), settings: NATIVE, newId: () => 'gen-cy', pickPair: async () => ({ pick: null, quota: [] }) }
  const begin = (session) => delegateTask.begin({ session, event: { subagent_type: 'general-purpose', description: 'w', prompt: 'AETHER-TASK: t-1\nAETHER-OWNS: src/a.js\nAETHER-TESTS: npm test\nWork.' } }, deps)
  for (const s of ['s-1', 's-1', 's-2']) {
    await begin(s)
    await delegateTask.verdict({ task: 't-1', verdict: 'fix', session: s, findings: ['src/a.js:5: Missing null guard on config lookup'] }, deps)
  }
  assert.equal(lessons.pendingFindings(repo.dir).length, 3, 'three real captures, each its own finding')
  const [c] = cli(repo.dir, ['ingest']).json.cases
  assert.equal(c.findings.length, 3)
  assert.deepEqual(c.jobs.sort(), ['task:t-1@s-1', 'task:t-1@s-2'])
  cli(repo.dir, ['ingest', '--keep', c.id])
  assert.equal(cli(repo.dir, ['candidates']).json.candidates.length, 1)
  ;['task-a', 'task-b', 'task-c'].forEach((k, i) => lessons.capturePending(repo.dir, { scope: ['src/z.js'], rule: 'Swarm defect', evidence: ['run:run-a', `task:${k}`] }, { now: BASE + i * 1000 }))
  const swarm = cli(repo.dir, ['ingest']).json.cases[0]
  assert.equal(swarm.findings.length, 3, 'three tasks, each its own finding, in one case')
  assert.deepEqual(swarm.jobs, ['run:run-a'])
  cli(repo.dir, ['ingest', '--keep', swarm.id])
  assert.equal(cli(repo.dir, ['candidates']).json.candidates.length, 1, 'one run proposes nothing new')
})

test('C4: a rule delivered to a unit and a problem that comes back after it is flagged; a plan only compiled is not', (t) => {
  const repo = makeRepo(t)
  const rule = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' })]))
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', evidence: [`run:${args.runId}`, 'task:task-1'] }, { now: Date.now() + 60000 })
  assert.equal(cli(repo.dir, ['recurrences']).json.recurrences.flagged.length, 0, 'compiled only: not a delivery')
  ensure(repo.dir, args.runId, 'task-1')
  const r = cli(repo.dir, ['recurrences']).json.recurrences
  assert.deepEqual(r.flagged.map((x) => x.lesson), [rule.id])
})

test('R18: the startup line is one line and counts cases', (t) => {
  const repo = makeRepo(t)
  nine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error' }, { now: BASE + 1e7 })
  const line = lessons.startupNotice(repo.dir, { spanish: false })
  assert.equal(line.split('\n').length, 1)
  assert.match(line, /2 pending ruling\(s\)/)
})
