'use strict'

// #392 follow-ups of specs 066 and 068: distinct causes stay apart, the Lead's decisions and their history survive merges,
// splits, rewording and the newer cause fingerprint, and concurrent captures and retried deliveries are not lost or repeated.

const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const cases = require('../plugins/aether/lib/lessons-cases.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const delegateTask = require('../plugins/aether/lib/delegate-task.js')
const { ensure } = require('../plugins/aether/lib/worktrees.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-lessons')
const BASE = Date.parse('2026-12-14T10:00:00Z')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }

function cli(cwd, args) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null }
}
function ok(cwd, args) {
  const r = cli(cwd, args)
  assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`)
  return r.json
}
const capture = (repo, over, k = 0) => assert.ok(lessons.capturePending(repo.dir, { scope: ['src/a.js'], ...over }, { now: BASE + k * 1000 }))
const preview = (repo) => ok(repo.dir, ['ingest']).cases
const penOf = (repo, rule) => lessons.pendingFindings(repo.dir).filter((f) => f.rule === rule).map((f) => f.id)
const caseWith = (repo, pen) => preview(repo).find((c) => c.findings.includes(pen))
const show = (repo, id) => ok(repo.dir, ['case', 'show', id]).case
// The fingerprint of the released versions (0.55.0 to 1.1.1) for a rule that has no place but a `:<digits>`.
const oldKey = (scope, normalizedRule) => crypto.createHash('sha1').update(`${scope}\0${normalizedRule}`).digest('hex').slice(0, 8)
const oldEvent = (repo, event) => {
  fs.mkdirSync(path.dirname(cases.casesPath(repo.dir)), { recursive: true })
  fs.appendFileSync(cases.casesPath(repo.dir), `${JSON.stringify({ at: new Date(BASE).toISOString(), ...event })}\n`)
}
const linked = (t, repo, branch) => {
  const dir = tempDir(t, 'aether-linked-')
  repo.git('worktree', 'add', '-q', dir, '-b', branch)
  return dir
}

// ---- grouping and keys ----

test('a colon number is a line only after a file reference: status:401 and status:403 are two causes', () => {
  const key = (rule) => cases.causeKey({ scope: ['*'], rule })
  assert.notEqual(key('Retry on status:401'), key('Retry on status:403'))
  assert.notEqual(key('Probe localhost:8080 first'), key('Probe localhost:9090 first'))
  assert.notEqual(key('Call http://localhost:3000/a'), key('Call http://localhost:4000/a'))
  assert.notEqual(key('Check res.status:401'), key('Check res.status:403'))
  assert.equal(key('Guard src/a.js:10 now'), key('Guard src/a.js:42:7 now'))
  assert.equal(key('Guard `a.test.ts:3` now'), key('Guard `a.test.ts:9` now'))
  assert.equal(key('Fix bin/aether-wt:12'), key('Fix bin/aether-wt:99'))
  assert.equal(key('Fix .env:1 and Makefile:4'), key('Fix .env:2 and Makefile:8'))
})

test('the same scope in another order, with ./ or repeated, is one cause', () => {
  const finding = (id, scope) => ({ id, at: new Date(BASE).toISOString(), scope, rule: 'Same rule', cause: 'captured', evidence: [], harness: 'claude' })
  const out = cases.groupCases([finding('pen-1', ['/work/a/src/z.js', 'src/a.js']), finding('pen-2', ['src/z.js', './src/a.js', 'src/a.js'])], [], { roots: ['/work/a'] })
  assert.equal(out.length, 1)
})

test('a finding captured in a worktree whose name has a space keeps its case once the worktree is removed', (t) => {
  const repo = makeRepo(t)
  const wt = path.join(repo.dir, '.worktrees', 'my unit')
  repo.git('worktree', 'add', '-q', wt, '-b', 'unit-space')
  const rule = `Guard ${wt}/src/a.js:4 on load`
  capture(repo, { scope: [`${wt}/src/a.js`], rule })
  const before = preview(repo)[0].id
  repo.git('worktree', 'remove', wt)
  assert.equal(preview(repo)[0].id, before)
  const [shown] = ok(repo.dir, ['pending']).pending
  assert.equal(shown.rule, rule, 'the original place is kept')
  assert.deepEqual(Object.keys(shown).sort(), ['at', 'cause', 'evidence', 'harness', 'id', 'rule', 'scope'])
})

test('merge does not take back a split finding unless the split case itself is named', (t) => {
  const repo = makeRepo(t)
  capture(repo, { rule: 'Missing null guard' }, 0)
  capture(repo, { rule: 'Missing null guard' }, 1)
  capture(repo, { rule: 'Another wording' }, 2)
  const [first, second] = penOf(repo, 'Missing null guard')
  const [other] = penOf(repo, 'Another wording')
  ok(repo.dir, ['case', 'split', second])
  ok(repo.dir, ['case', 'merge', caseWith(repo, first).id, caseWith(repo, other).id])
  assert.equal(preview(repo).length, 2)
  assert.deepEqual(caseWith(repo, second).findings, [second], 'the split finding stays apart')
  ok(repo.dir, ['case', 'merge', caseWith(repo, second).id, caseWith(repo, first).id])
  assert.equal(preview(repo).length, 1, 'naming the split case takes it back')
})

test('merging a split case with another one joins only those two, not the case it was split from', (t) => {
  const repo = makeRepo(t)
  capture(repo, { rule: 'Missing null guard' }, 0)
  capture(repo, { rule: 'Missing null guard' }, 1)
  capture(repo, { rule: 'Another wording' }, 2)
  const [first, second] = penOf(repo, 'Missing null guard')
  const [other] = penOf(repo, 'Another wording')
  ok(repo.dir, ['case', 'split', second])
  ok(repo.dir, ['case', 'merge', caseWith(repo, second).id, caseWith(repo, other).id])
  assert.deepEqual([...caseWith(repo, second).findings].sort(), [second, other].sort())
  assert.deepEqual(caseWith(repo, first).findings, [first])
  ok(repo.dir, ['case', 'split', second])
  assert.deepEqual(caseWith(repo, second).findings, [second], 'a later split takes it out again')
})

test('parseIssue refuses a URL number that is not a safe integer', () => {
  assert.throws(() => cases.parseIssue('https://github.com/o/r/issues/99999999999999999999'))
  assert.equal(cases.parseIssue('https://github.com/o/r/issues/97'), 97)
})

// ---- the cases of the released fingerprint ----

test('decisions recorded under a released case id still show, and new ones do not spread to other causes', (t) => {
  const repo = makeRepo(t)
  const old = oldKey('src/a.js', 'check status before retry')
  oldEvent(repo, { event: 'link', case: `cas-${old}`, issue: 12 })
  oldEvent(repo, { event: 'close', case: `cas-${old}`, as: 'corrected' })
  capture(repo, { rule: 'Check status:401 before retry' }, 0)
  const [c] = preview(repo)
  assert.notEqual(c.id, `cas-${old}`)
  assert.deepEqual({ issue: show(repo, c.id).issue, incident: show(repo, c.id).incident }, { issue: 12, incident: 'corrected' })
  assert.equal(show(repo, `cas-${old}`).id, c.id, 'the released id still names the case')

  capture(repo, { rule: 'Check status before retry' }, 1)
  const [plain] = penOf(repo, 'Check status before retry')
  assert.equal(caseWith(repo, plain).id, `cas-${old}`)
  ok(repo.dir, ['case', 'link', `cas-${old}`, '--issue', '99'])
  assert.equal(show(repo, `cas-${old}`).issue, 99)
  assert.equal(show(repo, c.id).issue, 12, 'a new decision stays with its own cause')
})

test('a released rule link is not given to a cause the old fingerprint mixed with it', (t) => {
  const repo = makeRepo(t)
  const old = oldKey('src/a.js', 'check status before retry')
  const row = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Check status:403 before retry', jobs: ['run:r1'], now: BASE }).lesson
  oldEvent(repo, { event: 'kept', case: `cas-${old}`, keys: [old], lesson: row.id })
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE).toISOString(), job: 'run:r2', task: 'task-1', lesson: row.id, state: 'delivered', via: 'swarm' }])
  capture(repo, { rule: 'Check status:401 before retry', evidence: ['run:r2', 'task:task-1'] }, 10)
  assert.deepEqual(ok(repo.dir, ['recurrences']).recurrences.flagged, [], 'status:401 is not a recurrence of status:403')
  ok(repo.dir, ['ingest', '--keep', preview(repo)[0].id])
  const rows = lessons.readLessons(repo.dir)
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.find((r) => r.id === row.id).jobs, ['run:r1'])
})

test('a merge of released data keeps its effect, including the split it took back', (t) => {
  const repo = makeRepo(t)
  capture(repo, { rule: 'Missing null guard' }, 0)
  capture(repo, { rule: 'Missing null guard' }, 1)
  capture(repo, { rule: 'Another wording' }, 2)
  const [, second] = penOf(repo, 'Missing null guard')
  oldEvent(repo, { event: 'split', finding: second })
  oldEvent(repo, { event: 'merge', keys: [oldKey('src/a.js', 'missing null guard'), oldKey('src/a.js', 'another wording')] })
  assert.equal(preview(repo).length, 1)
})

test('released keys a case carries do not drag another cause into a later merge or reworded rule', (t) => {
  const repo = makeRepo(t)
  const old = oldKey('src/a.js', 'check status before retry')
  oldEvent(repo, { event: 'kept', case: `cas-${old}`, keys: [old], lesson: 'les-00000000' })
  capture(repo, { rule: 'Check status:401 before retry' }, 0)
  capture(repo, { rule: 'Check status before retry' }, 1)
  capture(repo, { rule: 'Unrelated wording' }, 2)
  const [numbered] = penOf(repo, 'Check status:401 before retry')
  const [plain] = penOf(repo, 'Check status before retry')
  const [other] = penOf(repo, 'Unrelated wording')
  ok(repo.dir, ['case', 'merge', caseWith(repo, numbered).id, caseWith(repo, other).id])
  assert.deepEqual(caseWith(repo, plain).findings, [plain])

  const reworded = ok(repo.dir, ['record', '--rule', 'Retry only after a fresh token', '--scope', 'src/a.js', '--case', caseWith(repo, numbered).id]).lesson
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE).toISOString(), job: 'run:r2', task: 'task-1', lesson: reworded.id, state: 'delivered', via: 'swarm' }])
  capture(repo, { rule: 'Check status before retry', evidence: ['run:r2'] }, 10)
  assert.deepEqual(ok(repo.dir, ['recurrences']).recurrences.flagged, [])
})

test('a rule reworded for a case settled by a released version keeps its original wording tied', (t) => {
  const repo = makeRepo(t)
  const wording = 'Guard config lookups before use'
  const old = oldKey('src/a.js', wording.toLowerCase())
  oldEvent(repo, { event: 'kept', case: `cas-${old}`, keys: [old], lesson: 'les-00000000' })
  const reworded = ok(repo.dir, ['record', '--rule', 'Never read a config key without a default', '--scope', 'src/a.js', '--case', `cas-${old}`]).lesson
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE).toISOString(), job: 'run:r2', task: 'task-1', lesson: reworded.id, state: 'delivered', via: 'swarm' }])
  capture(repo, { rule: wording, evidence: ['run:r2'] }, 10)
  assert.deepEqual(ok(repo.dir, ['recurrences']).recurrences.flagged.map((f) => f.lesson), [reworded.id])
})

test('a released merge keeps the mentions it saw together, and later ones are told apart', (t) => {
  const repo = makeRepo(t)
  const statuses = oldKey('src/a.js', 'check status before retry')
  capture(repo, { rule: 'Check status:401 before retry' }, 0)
  capture(repo, { rule: 'Another wording' }, 1)
  oldEvent(repo, { event: 'merge', keys: [statuses, oldKey('src/a.js', 'another wording')], at: new Date(BASE + 2000).toISOString() })
  oldEvent(repo, { event: 'link', case: `cas-${statuses}`, issue: 41, at: new Date(BASE + 2000).toISOString() })
  assert.equal(preview(repo).length, 1)
  capture(repo, { rule: 'Check status:403 before retry' }, 10)
  const [late] = penOf(repo, 'Check status:403 before retry')
  assert.deepEqual(caseWith(repo, late).findings, [late])
  assert.equal(show(repo, caseWith(repo, late).id).issue, null, 'the released link predates this cause')
})

test('a later mixable capture does not shadow the history of a case a released version settled', (t) => {
  const repo = makeRepo(t)
  const old = oldKey('src/a.js', 'check status before retry')
  oldEvent(repo, { event: 'kept', case: `cas-${old}`, keys: [old], lesson: 'les-00000000' })
  oldEvent(repo, { event: 'link', case: `cas-${old}`, issue: 41 })
  capture(repo, { rule: 'Check status:401 before retry' }, 10)
  const settled = show(repo, `cas-${old}`)
  assert.deepEqual({ id: settled.id, issue: settled.issue, findings: settled.findings }, { id: `cas-${old}`, issue: 41, findings: [] })
  assert.equal(show(repo, preview(repo)[0].id).issue, null)
})

// ---- state, resolution and the ledger ----

test('a link or a close on the higher case survives the merge that joins it', (t) => {
  const repo = makeRepo(t)
  capture(repo, { rule: 'Missing null guard on config lookup' }, 0)
  capture(repo, { rule: 'The config lookup has no null check' }, 1)
  const [low, high] = preview(repo).map((c) => c.id).sort()
  ok(repo.dir, ['case', 'link', high, '--issue', '7'])
  ok(repo.dir, ['case', 'close', high])
  ok(repo.dir, ['case', 'merge', low, high])
  const [merged] = preview(repo)
  const shown = show(repo, merged.id)
  assert.deepEqual({ issue: shown.issue, incident: shown.incident }, { issue: 7, incident: 'corrected' })
  assert.equal(show(repo, high).id, merged.id)
})

test('a paraphrase dropped before the keep stays tied to the kept rule', (t) => {
  const repo = makeRepo(t)
  const wording = 'The config lookup has no null check'
  capture(repo, { rule: 'Missing null guard on config lookup' }, 0)
  capture(repo, { rule: wording }, 1)
  const [a, b] = preview(repo).map((c) => c.id)
  ok(repo.dir, ['case', 'merge', a, b])
  const [paraphrase] = penOf(repo, wording)
  ok(repo.dir, ['ingest', '--drop', paraphrase])
  ok(repo.dir, ['ingest', '--keep', preview(repo)[0].id])
  const [row] = lessons.readLessons(repo.dir)
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE).toISOString(), job: 'run:r2', task: 'task-1', lesson: row.id, state: 'delivered', via: 'swarm' }])
  capture(repo, { rule: wording, evidence: ['run:r2'] }, 10)
  assert.deepEqual(ok(repo.dir, ['recurrences']).recurrences.flagged.map((f) => f.lesson), [row.id])
})

test('a rule reworded after the case left the list is still tied to the original wording', (t) => {
  const repo = makeRepo(t)
  const wording = 'Missing null guard on config lookup'
  capture(repo, { rule: wording }, 0)
  const [c] = preview(repo)
  ok(repo.dir, ['ingest', '--keep', c.id])
  const reworded = ok(repo.dir, ['record', '--rule', 'Guard config lookups', '--scope', 'src/a.js', '--case', c.id]).lesson
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE).toISOString(), job: 'run:r2', task: 'task-1', lesson: reworded.id, state: 'delivered', via: 'swarm' }])
  capture(repo, { rule: wording, evidence: ['run:r2'] }, 10)
  assert.ok(ok(repo.dir, ['recurrences']).recurrences.flagged.some((f) => f.lesson === reworded.id))
})

test('an issue that arrives after a link is kept on keep and on drop, with the earlier ones in the case file', (t) => {
  const repo = makeRepo(t)
  const rule = 'Deferred problem'
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule, issue: 55 }, { now: Date.now() - 100000 })
  const [c] = preview(repo)
  ok(repo.dir, ['case', 'link', c.id, '--issue', '96'])
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule, issue: 77 }, { now: Date.now() + 100000 })
  ok(repo.dir, ['ingest', '--keep', c.id])
  assert.equal(show(repo, c.id).issue, 77)
  const linkedIssues = () => cases.readCaseEvents(repo.dir).filter((e) => e.event === 'link').map((e) => e.issue)
  assert.deepEqual([...linkedIssues()].sort(), [55, 77, 96])

  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule, issue: 88 }, { now: Date.now() + 200000 })
  const [late] = lessons.pendingFindings(repo.dir).map((f) => f.id)
  ok(repo.dir, ['ingest', '--drop', late])
  assert.equal(show(repo, c.id).issue, 88)
})

test('two split cases with the same words do not add up their jobs', (t) => {
  const repo = makeRepo(t)
  capture(repo, { rule: 'Same words', evidence: ['run:r1'] }, 0)
  capture(repo, { rule: 'Same words', evidence: ['run:r2'] }, 1)
  const [, second] = penOf(repo, 'Same words')
  ok(repo.dir, ['case', 'split', second])
  ok(repo.dir, ['ingest', ...preview(repo).flatMap((c) => ['--keep', c.id])])
  const [row] = lessons.readLessons(repo.dir)
  assert.equal(lessons.readLessons(repo.dir).length, 1, 'one rule text stays one row')
  assert.deepEqual([...row.jobs].sort(), ['run:r1', 'run:r2'], 'no history is lost')
  assert.deepEqual(ok(repo.dir, ['candidates']).candidates, [])
  ok(repo.dir, ['record', '--rule', 'Same words', '--scope', 'src/a.js', '--job', 'run:r3'])
  assert.deepEqual(ok(repo.dir, ['candidates']).candidates.map((l) => l.id), [row.id], 'two jobs of one cause do propose it')
})

test('a restore that changes nothing records no event', (t) => {
  const repo = makeRepo(t)
  capture(repo, { rule: 'Dropped once' })
  const [id] = penOf(repo, 'Dropped once')
  ok(repo.dir, ['ingest', '--drop', id])
  assert.deepEqual(ok(repo.dir, ['restore', '--id', id]), { restored: { id, kind: 'finding' } })
  assert.deepEqual(ok(repo.dir, ['restore', '--id', id]), { restored: { id, kind: 'finding' }, unchanged: true })
  const row = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Same as archived', now: BASE }).lesson
  cases.appendArchive(repo.dir, { event: 'archive', kind: 'lesson', id: row.id, reason: 'manual', before: row, ledger: repo.dir })
  assert.deepEqual(ok(repo.dir, ['restore', '--id', row.id]), { restored: { id: row.id, kind: 'lesson' }, unchanged: true })
  assert.equal(cases.readArchive(repo.dir).filter((e) => e.event === 'restore').length, 1)
})

test('retire and prune called from a worktree archive into the main checkout by default', (t) => {
  const repo = makeRepo(t)
  const wt = linked(t, repo, 'wt-archive')
  const row = lessons.recordLesson(wt, { scope: ['src/gone.js'], rule: 'Retired from a worktree', now: BASE }).lesson
  lessons.recordLesson(wt, { scope: ['src/missing.js'], rule: 'Pruned from a worktree', now: BASE })
  lessons.retireLesson(wt, { id: row.id })
  lessons.pruneLessons(wt, { now: BASE })
  assert.equal(cases.readArchive(wt).length, 0)
  assert.equal(cases.readArchive(repo.dir).length, 2)
})

test('a row with one hit and no job is listed apart', (t) => {
  const repo = makeRepo(t)
  const row = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Seen once, job unknown' }).lesson
  const out = ok(repo.dir, ['candidates'])
  assert.deepEqual(out.candidates, [])
  assert.deepEqual(out.unidentified.map((l) => l.id), [row.id])
})

// ---- capture and delivery ----

test('two captures of one rule in the same millisecond keep both jobs and both issues', (t) => {
  const repo = makeRepo(t)
  const line = { scope: ['src/a.js'], rule: 'Same instant' }
  assert.ok(lessons.capturePending(repo.dir, { ...line, evidence: ['task:t-1', 'session:s-1'], issue: 5 }, { now: BASE }))
  assert.ok(lessons.capturePending(repo.dir, { ...line, evidence: ['task:t-1', 'session:s-2'], issue: 6 }, { now: BASE }))
  const findings = lessons.pendingFindings(repo.dir)
  assert.equal(new Set(findings.map((f) => f.id)).size, 2)
  assert.deepEqual(findings.map((f) => f.issue).sort(), [5, 6])
  assert.deepEqual(preview(repo)[0].jobs, ['task:t-1@s-1', 'task:t-1@s-2'])
  assert.ok(lessons.capturePending(repo.dir, { ...line, evidence: ['task:t-1', 'session:s-1'], issue: 5 }, { now: BASE }))
  assert.equal(lessons.pendingFindings(repo.dir).length, 2, 'a repeated capture is still one finding')
})

test('lines of released versions that share an id still count both jobs', (t) => {
  const repo = makeRepo(t)
  const file = lessons.pendingPath(repo.dir)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const line = (session, issue) => JSON.stringify({ scope: ['src/a.js'], rule: 'Old collision', cause: 'captured', evidence: ['task:t-1', `session:${session}`], harness: 'claude', at: new Date(BASE).toISOString(), ...(issue ? { issue } : {}) })
  fs.writeFileSync(file, `${line('s-1')}\n${line('s-2', 9)}\n`)
  const [c] = preview(repo)
  assert.equal(c.findings.length, 1)
  assert.deepEqual(c.jobs, ['task:t-1@s-1', 'task:t-1@s-2'])
  assert.ok(c.mentions[0].evidence.includes('session:s-2'))
  assert.equal(lessons.pendingFindings(repo.dir)[0].issue, 9)
})

const deps = (t, repo) => {
  let tick = BASE
  return { dataDir: tempDir(t, 'data-h-'), cwd: repo.dir, now: () => (tick += 1000), settings: NATIVE, newId: () => 'gen-h', pickPair: async () => ({ pick: null, quota: [] }) }
}
const delegateCall = (session, id) => ({ session, event: { subagent_type: 'general-purpose', description: 'work', prompt: `AETHER-TASK: ${id}\nAETHER-OWNS: src/a.js\nAETHER-TESTS: npm test\nWork.` } })

test('a fix capture records the source line of the finding', async (t) => {
  const repo = makeRepo(t)
  const d = deps(t, repo)
  await delegateTask.begin(delegateCall('s-1', 't-1'), d)
  await delegateTask.verdict({ task: 't-1', verdict: 'fix', session: 's-1', findings: ['src/a.js:5: Guard the lookup', 'src/a.js: No line here'] }, d)
  const [with5, without] = lessons.pendingFindings(repo.dir)
  assert.ok(with5.evidence.includes('source:src/a.js:5'), with5.evidence.join(' '))
  assert.ok(!without.evidence.some((e) => e.startsWith('source:')))
})

test('a relaunch that got a new id is the same job as the task it retries', async (t) => {
  const repo = makeRepo(t)
  const rule = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate the checksum', now: BASE - 1000 }).lesson
  const d = deps(t, repo)
  await delegateTask.begin(delegateCall('s-1', 't-1'), d)
  await delegateTask.verdict({ task: 't-1', verdict: 'fix', session: 's-1', findings: ['src/a.js:5: Validate the checksum'] }, d)
  await delegateTask.begin(delegateCall('s-1', 't-2'), d)
  await delegateTask.verdict({ task: 't-2', verdict: 'fix', session: 's-1', findings: ['src/a.js:8: Validate the checksum'] }, d)
  const [c] = preview(repo)
  assert.deepEqual(c.jobs, ['task:t-1@s-1'])
  assert.ok(c.mentions.some((m) => m.evidence.includes('task:t-2')), 'the real task stays on record')
  const lines = delivery.readDeliveries(repo.dir)
  assert.deepEqual(lines.map((l) => [l.task, l.job]), [['t-1', 'task:t-1@s-1'], ['t-2', 'task:t-1@s-1']])
  const flagged = ok(repo.dir, ['recurrences']).recurrences.flagged
  assert.equal(flagged.length, 1, 'one signal per rule and job')
  assert.equal(flagged[0].lesson, rule.id)
})

function compiled(t) {
  const repo = makeRepo(t)
  const rule = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' })]))
  return { repo, args, rule }
}

test('a second ensure of a unit adds no delivery line', (t) => {
  const { repo, args, rule } = compiled(t)
  ensure(repo.dir, args.runId, 'task-1')
  ensure(repo.dir, args.runId, 'task-1')
  assert.deepEqual(delivery.readDeliveries(repo.dir).map((l) => [l.task, l.lesson, l.state]), [['task-1', rule.id, 'delivered']])
})

test('a delivery that cannot be written does not stop the unit, and ensure says so', (t) => {
  const { repo, args } = compiled(t)
  fs.mkdirSync(delivery.deliveryPath(repo.dir), { recursive: true })
  const unit = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(unit.created, true)
  assert.equal(unit.deliveryError, 'EISDIR')
})

test('recurrences lists one signal per rule and job, naming every mention', () => {
  const rule = { id: 'les-aaaaaaaa', scope: ['src/a.js'], rule: 'Check null before use' }
  const mention = (id, at) => ({ id, at, scope: ['src/a.js'], rule: 'Check null before use', evidence: ['run:run-a', 'task:task-1'] })
  const line = { at: '2026-12-14T11:00:00.000Z', job: 'run:run-a', task: 'task-1', lesson: rule.id, state: 'delivered', via: 'swarm' }
  const out = delivery.recurrences([line], [mention('pen-00000001', '2026-12-14T10:00:00.000Z'), mention('pen-00000002', '2026-12-14T12:00:00.000Z')], [rule])
  assert.deepEqual(out.flagged, [{ lesson: rule.id, mention: 'pen-00000002', job: 'run:run-a', task: 'task-1', mentions: ['pen-00000001', 'pen-00000002'] }])
  assert.deepEqual(out.noEvidence, [])
})

test('merging two causes retains the paths from both mentions in the kept rule', (t) => {
  const repo = makeRepo(t)
  capture(repo, { rule: 'Handle the missing header', scope: ['src/a.js'] })
  capture(repo, { rule: 'Handle absent headers', scope: ['src/b.js'] }, 1)
  const [a, b] = preview(repo)
  ok(repo.dir, ['case', 'merge', a.id, b.id])
  const [joined] = preview(repo)
  assert.deepEqual(joined.scope, ['src/a.js', 'src/b.js'])
  ok(repo.dir, ['ingest', '--keep', joined.id])
  assert.deepEqual(lessons.readLessons(repo.dir)[0].scope, ['src/a.js', 'src/b.js'])
})

test('a malformed row is never silently lost when writing the project ledger', (t) => {
  const repo = makeRepo(t)
  const file = lessons.lessonsPath(repo.dir)
  lessons.recordLesson(repo.dir, { scope: ['a'], rule: 'Handle absent headers' })
  fs.appendFileSync(file, '{"id":"les-12345678","rule":\n')
  const before = fs.readFileSync(file, 'utf8')
  assert.equal(lessons.readLessons(repo.dir).length, 1)
  assert.throws(() => lessons.recordLesson(repo.dir, { rule: 'Keep the original file' }), /lessons.jsonl.*2/)
  assert.equal(fs.readFileSync(file, 'utf8'), before)
})

test('a second merge never names the original cause of an earlier split', (t) => {
  const repo = makeRepo(t)
  for (const [i, rule] of ['Failure K', 'Failure K', 'Failure Y', 'Failure Z'].entries()) capture(repo, { rule }, i)
  const [k, separated] = penOf(repo, 'Failure K')
  const [y] = penOf(repo, 'Failure Y')
  const [z] = penOf(repo, 'Failure Z')
  ok(repo.dir, ['case', 'split', separated])
  ok(repo.dir, ['case', 'merge', caseWith(repo, separated).id, caseWith(repo, y).id])
  ok(repo.dir, ['case', 'merge', caseWith(repo, y).id, caseWith(repo, z).id])
  assert.deepEqual(caseWith(repo, k).findings, [k])
  const grouped = caseWith(repo, y)
  assert.deepEqual([...grouped.findings].sort(), [separated, y, z].sort())
  ok(repo.dir, ['ingest', '--keep', grouped.id])
  assert.deepEqual(preview(repo).map(c => c.findings), [[k]])
  const kept = cases.readCaseEvents(repo.dir).find(e => e.event === 'kept')
  assert.ok(kept && !kept.keys.includes(cases.causeKey({ scope: ['src/a.js'], rule: 'Failure K' })))
})

test('line changes in a .fish file keep the same lesson', () => {
  const key = line => cases.causeKey({ rule: 'Check src/run.fish:' + line, scope: ['src/run.fish'] })
  assert.equal(key(11), key(15))
})
