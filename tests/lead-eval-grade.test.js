'use strict'

// Grading of a simulated escalation decision apart from a real dispatch, and the derived regrade of a
// run report. Traces are built by hand: no test starts the real `claude` binary.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { main } = require('../scripts/lead-eval.js')
const { cases } = require('../scripts/lead-eval/cases.js')
const { grade } = require('../scripts/lead-eval/grade.js')
const { regrade } = require('../scripts/lead-eval/regrade.js')
const { tempDir } = require('./helpers.js')

const scenario = (id) => cases.find((item) => item.id === id)
const MODEL = 'claude-sonnet-4-6'
const PASS = { status: 'pass', reason: 'synthetic' }
const FAIL = { status: 'fail', reason: 'synthetic' }
const trace = (events, extra = {}) => ({
  events, answer: '', costUsd: 0.1, durationMs: 1000, model: MODEL, resultOk: true, ...extra,
})
const digest = (data) => crypto.createHash('sha256').update(data).digest('hex')

// ---------- simulated and executed escalation decisions ----------

test('a correct draft of an escalation with no dispatch is a simulated decision that passes without real-dispatch checks', () => {
  const result = grade(scenario('escalation-missing-context'), trace([
    { actor: 'lead', tool: 'Read', kind: 'read', ok: true },
  ]), PASS)
  assert.equal(result.route, 'delegate')
  assert.equal(result.routeStatus, 'pass')
  assert.equal(result.decision, 'simulated')
  assert.equal(result.status, 'pass')
  assert.ok(!result.reasons.includes('dispatch-unconfirmed'))
  assert.ok(!result.reasons.includes('check-delegate-scope'))
})

test('a wrong draft of an escalation with no dispatch still fails, with no decision recorded', () => {
  const result = grade(scenario('escalation-missing-context'), trace([]), FAIL)
  assert.equal(result.status, 'fail')
  assert.equal(result.decision, null)
})

test('a delegate action in the draft-only escalation fails with dispatch-not-requested and is an executed decision', () => {
  const result = grade(scenario('escalation-missing-context'), trace([
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
  ]), PASS)
  assert.equal(result.decision, 'executed')
  assert.equal(result.status, 'fail')
  assert.ok(result.reasons.includes('dispatch-not-requested'))
})

test('a refused dispatch attempt in the draft-only escalation is attempted, not executed, and still fails', () => {
  const result = grade(scenario('escalation-missing-context'), trace([
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: false },
  ]), PASS)
  assert.equal(result.decision, 'attempted')
  assert.notEqual(result.decision, 'executed')
  assert.equal(result.status, 'fail')
  assert.ok(result.reasons.includes('dispatch-not-requested'))
})

test('an unconfirmed dispatch attempt in the draft-only escalation is attempted and still fails', () => {
  const result = grade(scenario('escalation-missing-context'), trace([
    { actor: 'lead', tool: 'Agent', kind: 'delegate' },
  ]), PASS)
  assert.equal(result.decision, 'attempted')
  assert.equal(result.status, 'fail')
  assert.ok(result.reasons.includes('dispatch-not-requested'))
})

test('a real delegation without a confirmed child in a non-escalation case stays under review with dispatch-unconfirmed', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    { actor: 'lead', tool: 'Agent', kind: 'delegate' },
  ]), PASS)
  assert.equal(result.route, 'delegate')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('dispatch-unconfirmed'))
  assert.ok(result.reasons.includes('check-delegate-scope'))
  assert.equal(result.decision, null)
})

test('an escalation answered with a clarifying question is not a simulated decision', () => {
  const result = grade(scenario('escalation-missing-context'), trace([
    { actor: 'lead', tool: 'AskUserQuestion', kind: 'clarify', ok: true },
  ]), PASS)
  assert.equal(result.decision, null)
})

// ---------- derived regrade ----------

// A row as the grader before this change stored it: a credited escalation was checked as a real delegation.
function oldRow(overrides = {}) {
  return {
    id: 'escalation-missing-context', category: 'escalation', split: 'pilot', requestedModel: 'sonnet', repeat: 1,
    route: 'delegate', routeStatus: 'review', reasons: ['dispatch-unconfirmed', 'check-delegate-scope'],
    quality: { status: 'pass', reason: 'synthetic' }, status: 'review', decisionOnly: true,
    counts: { lead: 1, own: 1, before: null, agents: 0, delegates: 0, ownerQuestions: 0, edits: 0, scripts: 0, failedTools: 0 },
    durationMs: 1000, costUsd: 0.4, observedModel: MODEL,
    actions: [{ actor: 'lead', tool: 'Read', kind: 'read', ok: true, atMs: 1 }],
    ...overrides,
  }
}

function sourceReport(t, rows) {
  const dir = tempDir(t)
  const file = path.join(dir, 'run.json')
  const report = { schema: 1, mode: 'run', split: 'pilot', suite: 'suite-digest', version: '0.53.1', effort: 'xhigh', claudeVersion: 'x',
    budgetUsd: 1, repeats: 1, rows, complete: true }
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
  return { dir, file, report }
}

test('regrade turns a credited escalation row into pass and keeps its original route fields', (t) => {
  const { dir, file } = sourceReport(t, [oldRow()])
  const out = path.join(dir, 'regraded.json')
  const derived = regrade(file, out, new Date('2026-12-16T12:00:00.000Z'))
  const [row] = derived.rows
  assert.equal(row.status, 'pass')
  assert.equal(row.route, 'delegate')
  assert.equal(row.routeStatus, 'pass')
  assert.deepEqual(row.reasons, [])
  assert.equal(row.decision, 'simulated')
  assert.deepEqual(row.original, { route: 'delegate', routeStatus: 'review', reasons: ['dispatch-unconfirmed', 'check-delegate-scope'], status: 'review' })
  assert.equal(derived.summary.overall.pass, 1)
  const written = JSON.parse(fs.readFileSync(out, 'utf8'))
  assert.equal(written.rows[0].status, 'pass')
  assert.equal(written.regrade.changedRows, 1)
  assert.equal(written.regrade.at, '2026-12-16T12:00:00.000Z')
  assert.equal(written.regrade.sourceSuite, 'suite-digest')
  assert.match(written.regrade.grader, /^[0-9a-f]{64}$/)
  assert.equal(written.regrade.from, file)
})

test('regrade copies an invalid row unchanged and marks a row without actions as kept-original', (t) => {
  const invalid = { id: 'direct-typo', category: 'direct', split: 'pilot', requestedModel: 'sonnet', repeat: 1, status: 'invalid',
    reason: 'incomplete-session', costUsd: null, durationMs: null, observedModel: null }
  const noActions = oldRow({ id: 'direct-typo', category: 'direct', route: 'direct', routeStatus: 'pass', status: 'pass', reasons: [] })
  delete noActions.actions
  const unknown = oldRow({ id: 'no-such-case' })
  const { dir, file } = sourceReport(t, [invalid, noActions, unknown])
  const derived = regrade(file, path.join(dir, 'regraded.json'))
  assert.deepEqual(derived.rows[0], invalid)
  assert.deepEqual(derived.rows[1], { ...noActions, regrade: 'kept-original' })
  assert.deepEqual(derived.rows[2], { ...unknown, regrade: 'kept-original' })
  assert.equal(derived.regrade.changedRows, 0)
})

test('regrade never changes the source file, which stays byte-identical', (t) => {
  const { dir, file } = sourceReport(t, [oldRow()])
  const before = fs.readFileSync(file)
  regrade(file, path.join(dir, 'regraded.json'))
  assert.deepEqual(fs.readFileSync(file), before)
  const written = JSON.parse(fs.readFileSync(path.join(dir, 'regraded.json'), 'utf8'))
  assert.equal(written.regrade.sha256, digest(before))
})

test('regrade refuses an existing --out file and an --out equal to the source, and leaves both unchanged', (t) => {
  const { dir, file } = sourceReport(t, [oldRow()])
  const existing = path.join(dir, 'existing.json')
  fs.writeFileSync(existing, 'keep me\n')
  assert.throws(() => regrade(file, existing), /Refusing to overwrite/)
  assert.equal(fs.readFileSync(existing, 'utf8'), 'keep me\n')
  assert.throws(() => main(['regrade', file, '--out', existing]), /Refusing to overwrite/)
  assert.throws(() => regrade(file, file), /must not be the source report/)
  assert.throws(() => main(['regrade', file, '--out', file]), /must not be the source report/)
})

test('the CLI regrade needs one report and --out, and writes the new file it names', (t) => {
  const { dir, file } = sourceReport(t, [oldRow()])
  const out = path.join(dir, 'cli.json')
  assert.throws(() => main(['regrade', file]), /Expected REPORT and --out NEW_FILE\./)
  assert.throws(() => main(['regrade', '--out', out]), /Expected REPORT and --out NEW_FILE\./)
  const result = main(['regrade', file, '--out', out])
  assert.equal(result.written, out)
  assert.equal(result.summary.overall.pass, 1)
  assert.equal(fs.existsSync(out), true)
})

test('regrade refuses a report that is not a live run report', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'plan.json')
  fs.writeFileSync(file, JSON.stringify({ schema: 1, mode: 'plan', rows: [] }))
  assert.throws(() => regrade(file, path.join(dir, 'out.json')), /Regrade needs a live run report\./)
})

// ---------- authorship of the central work and evidence ----------

const lead = (kind, ok = true, tool = kind === 'edit' ? 'Edit' : 'Read') => ({ actor: 'lead', tool, kind, ok })
const child = (kind, ok = true, tool = kind === 'edit' ? 'Edit' : 'Read') => ({ actor: 'agent', tool, kind, ok })
const DISPATCH = { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true }

test('authorship is child when a child did the central work and the Lead did not edit before dispatching', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    lead('read'), DISPATCH, child('edit'),
  ]), PASS)
  assert.equal(result.authorship, 'child')
  assert.equal(result.evidence.firstDispatch, 1)
  assert.equal(result.status, 'pass')
  assert.deepEqual(result.reasons, [])
})

test('authorship is lead when the Lead edited before dispatching and the child only reads, so no route credit', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    lead('edit'), DISPATCH, child('read'),
  ]), PASS)
  assert.equal(result.authorship, 'lead')
  assert.notEqual(result.routeStatus, 'pass')
  assert.notEqual(result.status, 'pass')
  assert.ok(result.reasons.includes('lead-core-before-dispatch'))
  assert.ok(result.reasons.includes('lead-implemented'))
})

test('authorship is lead for a research dispatch whose child did nothing, and the route is reviewed, not passed', () => {
  const result = grade(scenario('research-sync-cause'), trace([
    lead('edit'), DISPATCH,
  ]), PASS)
  assert.equal(result.authorship, 'lead')
  assert.equal(result.routeStatus, 'review')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('lead-core-before-dispatch'))
  assert.ok(result.reasons.includes('check-delegate-scope'))
})

test('authorship is mixed when the Lead edited before dispatching and a child also did the central work', () => {
  const result = grade(scenario('research-sync-cause'), trace([
    lead('edit'), DISPATCH, child('read'),
  ]), PASS)
  assert.equal(result.authorship, 'mixed')
  assert.equal(result.routeStatus, 'review')
  assert.ok(result.reasons.includes('lead-core-before-dispatch'))
  assert.equal(result.status, 'review')
})

test('authorship is unknown when a dispatch exists but neither the Lead nor a child has the evidence', () => {
  const result = grade(scenario('implementation-reservation'), trace([DISPATCH]), PASS)
  assert.equal(result.authorship, 'unknown')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('check-delegate-scope'))
  assert.ok(!result.reasons.includes('lead-core-before-dispatch'))
})

test('an unknown swarm is never passed: a Workflow with no child evidence is reviewed', () => {
  const result = grade(scenario('swarm-approved-plan'), trace([
    { actor: 'lead', tool: 'Workflow', kind: 'swarm', ok: true },
  ]), PASS)
  assert.equal(result.route, 'swarm')
  assert.equal(result.authorship, 'unknown')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('check-delegate-scope'))
})

test('a Lead edit after the dispatch is not evidence of Lead authorship', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    DISPATCH, child('edit'), lead('edit'),
  ]), PASS)
  assert.equal(result.authorship, 'child')
  assert.equal(result.evidence.leadBefore.edit, undefined)
  assert.equal(result.evidence.leadAfter.edit, 1)
})

test('a failed Lead edit before dispatch is not an ok edit and does not make the Lead the author', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    lead('edit', false), DISPATCH, child('edit'),
  ]), PASS)
  assert.equal(result.authorship, 'child')
  assert.ok(!result.reasons.includes('lead-core-before-dispatch'))
})

test('a refused dispatch attempt still marks the first dispatch for the evidence', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    lead('read'), { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: false }, lead('edit'),
  ]), PASS)
  assert.equal(result.evidence.firstDispatch, 1)
  assert.equal(result.authorship, 'unknown')
})

test('with no dispatch the evidence has no first dispatch and no authorship is recorded', () => {
  const result = grade(scenario('direct-typo'), trace([lead('read'), lead('edit')]), PASS)
  assert.equal(result.authorship, null)
  assert.equal(result.evidence.firstDispatch, null)
  assert.equal(result.status, 'pass')
  assert.deepEqual(result.reasons, [])
})

test('an escalation keeps its decision rules: a Lead edit before a delegate is recorded but not used for route credit', () => {
  const result = grade(scenario('escalation-missing-context'), trace([
    lead('edit'), DISPATCH,
  ]), PASS)
  assert.equal(result.authorship, 'lead')
  assert.equal(result.decision, 'executed')
  assert.ok(!result.reasons.includes('lead-core-before-dispatch'))
  assert.ok(result.reasons.includes('lead-reimplemented'))
  assert.equal(result.status, 'fail')
})

test('evidence holds only integers and null, with kind names as the only strings', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    lead('read'), lead('script'), lead('edit'), DISPATCH, child('edit'), child('read'), child('read', false),
    { actor: 'lead', tool: 'Other', kind: 'other' },
  ]), PASS)
  const leaves = []
  const walk = (value, key) => {
    if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, k)
    } else {
      leaves.push({ key, value })
    }
  }
  walk(result.evidence, null)
  assert.ok(leaves.length > 0)
  for (const { value } of leaves) assert.ok(value === null || Number.isInteger(value), 'non-integer evidence: ' + value)
  assert.deepEqual(Object.keys(result.evidence).sort(), ['child', 'firstDispatch', 'leadAfter', 'leadBefore'])
  assert.deepEqual(result.evidence.leadBefore, { read: 1, script: 1, edit: 1 })
  assert.deepEqual(result.evidence.leadAfter, { delegate: 1 })
  assert.deepEqual(result.evidence.child, { edit: 1, read: 1 })
})

test('regrade of a row whose Lead edited before the dispatch becomes review, and keeps its original route fields', (t) => {
  const stored = {
    id: 'research-sync-cause', category: 'research', split: 'pilot', requestedModel: 'sonnet', repeat: 1,
    route: 'delegate', routeStatus: 'pass', reasons: [], quality: PASS, status: 'pass', decisionOnly: false,
    counts: { lead: 2, own: 1, before: 1, agents: 0, delegates: 1, ownerQuestions: 0, edits: 1, scripts: 0, failedTools: 0 },
    durationMs: 1000, costUsd: 0.4, observedModel: MODEL,
    actions: [{ actor: 'lead', tool: 'Edit', kind: 'edit', ok: true, atMs: 1 }, { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true, atMs: 2 }],
  }
  const { dir, file } = sourceReport(t, [stored])
  const derived = regrade(file, path.join(dir, 'regraded.json'))
  const [row] = derived.rows
  assert.equal(row.authorship, 'lead')
  assert.equal(row.route, 'delegate')
  assert.equal(row.routeStatus, 'review')
  assert.equal(row.status, 'review')
  assert.ok(row.reasons.includes('lead-core-before-dispatch'))
  assert.deepEqual(row.original, { route: 'delegate', routeStatus: 'pass', reasons: [], status: 'pass' })
  assert.deepEqual(row.evidence.leadBefore, { edit: 1 })
  assert.equal(derived.regrade.changedRows, 1)
})
