'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tempDir } = require('./helpers.js')
const cases = require('../plugins/aether/lib/lessons-cases.js')

const finding = (n, over = {}) => ({
  id: `pen-0000000${n}`,
  at: `2026-12-14T10:0${n}:00.000Z`,
  scope: ['src/a.js'],
  rule: 'Missing null guard on config lookup',
  cause: 'review-ruling',
  evidence: ['run:run-a', 'task:task-1', `review:${n}`, 'finding:1'],
  harness: 'claude',
  ...over,
})

test('R1 R2: nine mentions of one defect in one run are one case with nine sources, dates and rulings', () => {
  const list = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => finding(n))
  const out = cases.groupCases(list, [])
  assert.equal(out.length, 1)
  const [one] = out
  assert.deepEqual(Object.keys(one).sort(), ['cause', 'findings', 'id', 'jobs', 'mentions', 'scope'])
  assert.match(one.id, /^cas-[0-9a-f]{8}$/)
  assert.deepEqual(one.jobs, ['run:run-a'])
  assert.equal(one.findings.length, 9)
  assert.equal(one.mentions.length, 9)
  assert.deepEqual(Object.keys(one.mentions[0]).sort(), ['at', 'cause', 'evidence', 'harness', 'id', 'rule', 'scope'])
  assert.deepEqual(one.mentions.map((m) => m.at), list.map((f) => f.at))
  assert.ok(one.mentions.every((m) => m.rule === 'Missing null guard on config lookup'))
})

test('R3: another worktree root and another line number give the same case and keep the original place', () => {
  const a = finding(1, { rule: 'Guard null in /work/a/src/a.js:42', scope: ['/work/a/src/a.js'] })
  const b = finding(2, { rule: 'Guard null in /work/b/src/a.js:77', scope: ['/work/b/src/a.js'] })
  assert.equal(cases.causeKey(a, { roots: ['/work/a', '/work/b'] }), cases.causeKey(b, { roots: ['/work/a', '/work/b'] }))
  const out = cases.groupCases([a, b], [], { roots: ['/work/a', '/work/b'] })
  assert.equal(out.length, 1)
  assert.deepEqual(out[0].mentions.map((m) => m.rule), ['Guard null in /work/a/src/a.js:42', 'Guard null in /work/b/src/a.js:77'])
  assert.deepEqual(out[0].mentions.map((m) => m.scope), [['/work/a/src/a.js'], ['/work/b/src/a.js']])
  for (const [x, y] of [['see line 10', 'see line 99'], ['foo.js#L3', 'foo.js#L8'], ['foo.js:1:2', 'foo.js:30:4']]) {
    assert.equal(cases.causeKey({ scope: ['*'], rule: x }), cases.causeKey({ scope: ['*'], rule: y }), `${x} / ${y}`)
  }
})

test('R4: two different defects with the same file, review and finding number are two cases', () => {
  const one = finding(1, { rule: 'Missing null guard on config lookup' })
  const two = finding(2, { rule: 'Unclosed handle when the parse fails', evidence: one.evidence })
  assert.notEqual(cases.causeKey(one), cases.causeKey(two))
  assert.equal(cases.groupCases([one, two], []).length, 2)
})

test('R5: a merge and a split survive a second pass', () => {
  const p1 = finding(1, { rule: 'Missing null guard on config lookup' })
  const p2 = finding(2, { rule: 'The config lookup has no null check' })
  assert.equal(cases.groupCases([p1, p2], []).length, 2)
  const keys = [cases.causeKey(p1), cases.causeKey(p2)]
  const merged = [{ at: '2026-12-14T11:00:00.000Z', event: 'merge', keys }]
  const first = cases.groupCases([p1, p2], merged)
  assert.equal(first.length, 1)
  assert.deepEqual(cases.groupCases([p1, p2], merged).map((c) => c.id), first.map((c) => c.id))
  const split = [...merged, { at: '2026-12-14T12:00:00.000Z', event: 'split', finding: p2.id }]
  assert.equal(cases.groupCases([p1, p2], split).length, 2)
})

test('R4 R5: jobOf reads only run, or task with session; attempts, reviews and findings never make a job', () => {
  assert.equal(cases.jobOf(['run:run-a', 'task:task-1', 'review:2']), 'run:run-a')
  assert.equal(cases.jobOf(['task:t-1', 'session:s-1', 'attempt:3']), 'task:t-1@s-1')
  assert.equal(cases.jobOf(['task:t-1', 'attempt:3']), null)
  assert.equal(cases.jobOf(['review:1', 'finding:2', 'fate:discarded']), null)
  assert.equal(cases.jobOf([]), null)
  assert.equal(cases.swarmJob('run-a'), 'run:run-a')
  assert.equal(cases.delegateJob('s-1', 't-1'), 'task:t-1@s-1')
})

test('R7 R8 R9: the state of a case: the latest link wins, closing is separate from the rule', () => {
  const id = 'cas-00000001'
  const events = [
    { at: '2026-12-14T10:00:00.000Z', event: 'link', case: id, issue: 11 },
    { at: '2026-12-14T11:00:00.000Z', event: 'kept', case: id, keys: ['aaaaaaaa'], lesson: 'les-1' },
    { at: '2026-12-14T12:00:00.000Z', event: 'link', case: id, issue: 96 },
  ]
  assert.deepEqual(cases.caseState(events, id), { id, rule: 'les-1', incident: 'open', issue: 96 })
  const closed = [...events, { at: '2026-12-14T13:00:00.000Z', event: 'close', case: id, as: 'corrected' }]
  assert.deepEqual(cases.caseState(closed, id), { id, rule: 'les-1', incident: 'corrected', issue: 96 })
  assert.equal(cases.caseState([], id, [{ issue: 55 }]).issue, 55)
  assert.equal(cases.caseState([], id).issue, null)
})

test('R7: parseIssue takes an integer or an issue URL and nothing else, with no network', () => {
  assert.equal(cases.parseIssue('96'), 96)
  assert.equal(cases.parseIssue('https://github.com/o/r/issues/97'), 97)
  for (const bad of ['', 'abc', '0', '-3', '1.5', 'https://example.com/pull/4']) assert.throws(() => cases.parseIssue(bad), undefined, bad)
})

test('R19: the case and archive stores add one line per call and skip a malformed line', (t) => {
  const root = tempDir(t)
  cases.appendCaseEvent(root, { event: 'merge', keys: ['a', 'b'] })
  cases.appendCaseEvent(root, { event: 'link', case: 'cas-00000001', issue: 5 })
  fs.appendFileSync(cases.casesPath(root), 'not json\n')
  cases.appendCaseEvent(root, { event: 'close', case: 'cas-00000001', as: 'dismissed' })
  assert.deepEqual(cases.readCaseEvents(root).map((e) => e.event), ['merge', 'link', 'close'])
  assert.ok(cases.readCaseEvents(root).every((e) => typeof e.at === 'string'))
  cases.appendArchive(root, { event: 'archive', kind: 'finding', id: 'pen-00000001', reason: 'dropped', before: [{ rule: 'x' }] })
  assert.equal(cases.readArchive(root).length, 1)
  assert.equal(cases.readArchive(tempDir(t)).length, 0)
})

test('nested worktree paths and removed roots retain the same cause key', (t) => {
  const root = tempDir(t)
  const a = `${root}/.aether/worktrees/run/task-1`
  const b = `${root}/.aether/worktrees/run/task-2`
  fs.mkdirSync(`${a}/src`, { recursive: true })
  fs.mkdirSync(`${b}/src`, { recursive: true })
  const one = finding(1, { rule: `Guard ${a}/src/a.js:42`, scope: [`${a}/src/a.js`] })
  const two = finding(2, { rule: `Guard ${b}/src/a.js:99`, scope: [`${b}/src/a.js`] })
  const key = cases.causeKey(one, { roots: [root, a, b] })
  assert.equal(key, cases.causeKey(two, { roots: [root, a, b] }))
  assert.equal(key, cases.causeKey(one, { roots: [root] }))
  for (const layout of ['.aether/worktrees/run/task-1', '.worktrees/unit', '.claude/worktrees/unit']) {
    for (const prefix of ['', `${root}/`]) {
      const place = `${prefix}${layout}/src/a.js`
      assert.equal(key, cases.causeKey(finding(3, { rule: `Guard ${place}:42`, scope: [place] }), { roots: [root] }))
    }
  }
})

test('a case scope is relative to its worktree, so a kept rule matches task paths, while each mention keeps its own scope', () => {
  const absolute = '/home/u/repo/.worktrees/060-unit/plugins/aether/lib/a.js'
  const out = cases.groupCases([finding(1, { scope: [absolute] }), finding(2, { scope: ['/work/b/plugins/aether/lib/a.js'] })], [], { roots: ['/work/b'] })
  assert.equal(out.length, 1)
  assert.deepEqual(out[0].scope, ['plugins/aether/lib/a.js'])
  assert.deepEqual(out[0].mentions.map((m) => m.scope), [[absolute], ['/work/b/plugins/aether/lib/a.js']])
  assert.deepEqual(cases.groupCases([finding(3, { scope: ['*'] })], [])[0].scope, ['*'])
})

test('merged case retains its id when only the other key remains', () => {
  const one = finding(1)
  const two = finding(2, { rule: 'Another wording' })
  const keys = [cases.causeKey(one), cases.causeKey(two)].sort()
  const events = [{ event: 'merge', keys }]
  const id = cases.groupCases([one, two], events)[0].id
  assert.equal(id, `cas-${keys[0]}`)
  assert.equal(cases.groupCases([cases.causeKey(one) === keys[1] ? one : two], events)[0].id, id)
})
