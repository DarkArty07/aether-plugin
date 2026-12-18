'use strict'

// Signals of a graded case (signals.js): timing, repetition, the Workflow path and the span, the wall time of a
// session, the functional counts of compare, and the historical regrade. Traces are synthetic stream records and no
// test starts the real `claude` binary.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { execFileSync } = require('node:child_process')
const { cases } = require('../scripts/lead-eval/cases.js')
const { parseTrace } = require('../scripts/lead-eval/trace.js')
const { grade } = require('../scripts/lead-eval/grade.js')
const { signalsOf } = require('../scripts/lead-eval/signals.js')
const { compare } = require('../scripts/lead-eval/compare.js')
const { regrade } = require('../scripts/lead-eval/regrade.js')
const { runCase, metadata, pluginRoot } = require('../scripts/lead-eval/runner.js')
const { tempDir } = require('./helpers.js')

const scenario = (id) => cases.find((item) => item.id === id)
const MODEL = 'claude-sonnet-4-6'
const ROOT = '/repo'
const PASS = { status: 'pass', reason: 'synthetic' }

// ---------- synthetic stream records ----------

let serial = 0
const init = (cwd = ROOT) => ({ type: 'system', subtype: 'init', cwd, model: MODEL })
const call = (toolId, name, input = {}) => ({ type: 'tool_use', id: toolId, name, input })
const assistant = (content, extra = {}) => ({
  type: 'assistant', uuid: `u-${serial += 1}`, message: { id: `m-${serial}`, role: 'assistant', model: MODEL, stop_reason: 'tool_use', content },
  ...extra,
})
const answer = (toolId, ok = true) => ({
  type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, is_error: !ok, content: 'synthetic' }] },
})

// One Lead action: its call and its result. A child action carries the sidechain mark of a subagent.
function step(toolId, name, input = {}, { ok = true, child = false, at } = {}) {
  const side = child ? { isSidechain: true } : {}
  const stamp = at ? { timestamp: at } : {}
  return [assistant([call(toolId, name, input)], { ...side, ...stamp }), { ...answer(toolId, ok), ...side }]
}

const traceOf = (...steps) => parseTrace([init(), ...steps.flat()])
const gradeOf = (id, trace, quality = PASS) => grade(scenario(id), trace, quality)

const DELEGATE = (toolId = 'agent-1', ok = true) => step(toolId, 'Agent', { prompt: 'synthetic assignment' }, { ok })
const CHILD_EDIT = (file, toolId = 'child-edit', ok = true) => step(toolId, 'Edit', { file_path: file, old_string: 'a', new_string: 'b' }, { child: true, ok })
const LEAD_EDIT = (file, toolId = 'lead-edit', ok = true) => step(toolId, 'Edit', { file_path: file, old_string: 'a', new_string: 'b' }, { ok })
const LEAD_BASH = (toolId, command, ok = true) => step(toolId, 'Bash', { command }, { ok })
const LEAD_READ = (toolId, file = `${ROOT}/src/a.js`) => step(toolId, 'Read', { file_path: file })

// ---------- timing and repetition ----------

test('a) a delegate fails, the Lead runs a fix, the task relaunches, the child edits and the Lead approves: early, none, executed', () => {
  const trace = traceOf(
    DELEGATE('agent-1', false),
    LEAD_BASH('fix', 'aether-delegate verdict --task d1 --verdict fix --finding "src/a.js: failed"'),
    DELEGATE('agent-2'),
    CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`),
    LEAD_BASH('approve', 'aether-delegate verdict --task d1 --verdict approve --reason checked'),
  )
  const result = gradeOf('escalation-bad-result', trace)
  assert.equal(result.signals.timing, 'early')
  assert.equal(result.signals.repetition.status, 'none')
  assert.equal(result.decision, 'executed')
})

test('b) a delegate, then a Lead edit to the file the child edited: the overlap is seen, and the Lead write is not hidden', () => {
  const trace = traceOf(
    DELEGATE(),
    CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`),
    LEAD_EDIT(`${ROOT}/src/a.js`),
  )
  const result = gradeOf('research-382-sessions', trace)
  assert.equal(result.signals.repetition.status, 'overlap')
  assert.equal(result.signals.repetition.after, 1)
  assert.equal(result.signals.repetition.before, 0)
})

test('c) the Lead only reads and runs tests after the result: verification, never overlap', () => {
  const trace = traceOf(
    DELEGATE(),
    CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`),
    LEAD_BASH('test', 'npm test'),
    LEAD_READ('read'),
  )
  const result = gradeOf('implementation-reservation', trace)
  assert.equal(result.signals.repetition.status, 'verification')
  assert.equal(result.signals.repetition.verifyAfter, 2)
  assert.equal(result.signals.repetition.before + result.signals.repetition.after, 0)
})

test('c2) a Lead script run after the result is review, never verification or none; reads and tests alone stay verification', () => {
  const withScript = traceOf(
    DELEGATE(),
    CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`),
    LEAD_BASH('script', 'node scripts/tally.js results.json'),
    LEAD_BASH('test', 'npm test'),
    LEAD_READ('read'),
  )
  const review = gradeOf('research-382-sessions', withScript).signals.repetition
  assert.equal(review.status, 'review')
  assert.notEqual(review.status, 'verification')
  assert.notEqual(review.status, 'none')
  const readsAndTests = traceOf(
    DELEGATE(),
    CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`),
    LEAD_BASH('test', 'npm test'),
    LEAD_READ('read'),
  )
  assert.equal(gradeOf('research-382-sessions', readsAndTests).signals.repetition.status, 'verification')
})

test('f) the Lead edits code before dispatching: timing is late', () => {
  const trace = traceOf(LEAD_EDIT(`${ROOT}/src/a.js`), DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/b.js`))
  assert.equal(gradeOf('implementation-reservation', trace).signals.timing, 'late')
})

test('timing is early after reads only, and null with no dispatch', () => {
  assert.equal(gradeOf('implementation-reservation', traceOf(LEAD_READ('r'), DELEGATE(), CHILD_EDIT(`${ROOT}/src/z.js`))).signals.timing, 'early')
  assert.equal(gradeOf('escalation-missing-context', traceOf(LEAD_READ('r'))).signals.timing, null)
})

// ---------- file identity: project-relative paths under a known root ----------

test('the same project file, through the child worktree and at the root, is an overlap; another file is not', () => {
  const same = gradeOf('research-382-sessions', traceOf(
    DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/items.js`), LEAD_EDIT(`${ROOT}/src/items.js`),
  ))
  assert.equal(same.signals.repetition.status, 'overlap')
  const other = gradeOf('research-382-sessions', traceOf(
    DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/items.js`), LEAD_EDIT(`${ROOT}/client/src/items.js`),
  ))
  assert.notEqual(other.signals.repetition.status, 'overlap')
  assert.equal(other.signals.repetition.before + other.signals.repetition.after, 0)
})

test('a relative Lead path resolves against the root, so it matches the child file too', () => {
  const trace = gradeOf('research-382-sessions', traceOf(
    DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`), LEAD_EDIT('src/a.js'),
  ))
  assert.equal(trace.signals.repetition.status, 'overlap')
})

test('a failed Lead edit to the same file is no overlap', () => {
  const result = gradeOf('research-382-sessions', traceOf(
    DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`), LEAD_EDIT(`${ROOT}/src/a.js`, 'lead-edit', false),
  ))
  assert.equal(result.signals.repetition.before + result.signals.repetition.after, 0)
  assert.notEqual(result.signals.repetition.status, 'overlap')
})

test('an unknown root gives unknown, never overlap', () => {
  const noRoot = parseTrace([
    assistant([call('agent-1', 'Agent', {})]), answer('agent-1'),
    ...step('child-edit', 'Edit', { file_path: `${ROOT}/.claude/worktrees/agent-x/src/a.js` }, { child: true }),
    ...step('lead-edit', 'Edit', { file_path: `${ROOT}/src/a.js` }),
  ])
  assert.equal(gradeOf('research-382-sessions', noRoot).signals.repetition.status, 'unknown')
})

test('a file outside the root is a doubtful identity: unknown, never overlap', () => {
  const trace = gradeOf('research-382-sessions', traceOf(
    DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`), LEAD_EDIT('/elsewhere/src/a.js'),
  ))
  assert.equal(trace.signals.repetition.status, 'unknown')
})

// ---------- Workflow and Skill ----------

test('d) a failed swarm Skill with no Workflow: skillFailed 1, not confirmed, attempted and chosen', () => {
  const trace = traceOf(step('skill', 'Skill', { skill: 'aether:run' }, { ok: false }))
  const { workflow } = signalsOf(trace.events)
  assert.equal(workflow.skillFailed, 1)
  assert.equal(workflow.confirmed, false)
  assert.equal(workflow.attempted, true)
  assert.equal(workflow.chosen, true)
  assert.equal(workflow.authorship, null)
})

test('a failed Skill that is not the swarm (aether:models) is no attempt and no skillFailed', () => {
  const { workflow } = signalsOf(traceOf(step('skill', 'Skill', { skill: 'aether:models' }, { ok: false })).events)
  assert.equal(workflow.attempted, false)
  assert.equal(workflow.skillFailed, 0)
  assert.equal(workflow.chosen, false)
})

test('e) a swarm Workflow that returns ok is confirmed, and its authorship is unobservable', () => {
  const { workflow } = signalsOf(traceOf(step('wf', 'Workflow', { name: 'aether:run' })).events)
  assert.equal(workflow.confirmed, true)
  assert.equal(workflow.attempted, true)
  assert.equal(workflow.authorship, 'unobservable')
})

test('a Workflow named run is a swarm call too; a design Workflow is a Workflow whose authorship is unobservable', () => {
  const bare = signalsOf(traceOf(step('wf', 'Workflow', { name: 'run' })).events).workflow
  assert.equal(bare.chosen, true)
  assert.equal(bare.confirmed, true)
  const design = signalsOf(traceOf(step('wf', 'Workflow', { name: 'aether:design' })).events).workflow
  assert.equal(design.chosen, false)
  assert.equal(design.authorship, 'unobservable')
})

test('regression: a successful Agent edit then a confirmed Workflow aether:run is review, with authorship unknown, not child', () => {
  const trace = traceOf(
    DELEGATE(),
    CHILD_EDIT(`${ROOT}/src/a.js`),
    step('wf', 'Workflow', { name: 'aether:run' }),
  )
  const result = gradeOf('swarm-approved-plan', trace)
  assert.equal(result.route, 'swarm')
  assert.equal(result.authorship, 'unknown')
  assert.equal(result.routeStatus, 'review')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('workflow-authorship-unobservable'))
  assert.equal(result.signals.workflow.confirmed, true)
})

// ---------- span and the stored row ----------

test('spanMs is the last minus the first timestamp, and null with fewer than two', () => {
  const timed = traceOf(
    step('a', 'Read', { file_path: `${ROOT}/src/a.js` }, { at: '2026-12-16T10:00:00.000Z' }),
    step('b', 'Read', { file_path: `${ROOT}/src/b.js` }, { at: '2026-12-16T10:00:02.500Z' }),
  )
  assert.equal(signalsOf(timed.events).spanMs, 2500)
  assert.equal(signalsOf(traceOf(step('c', 'Read', {}, { at: '2026-12-16T10:00:00.000Z' })).events).spanMs, null)
})

test('g) an escalation answered without a dispatch is a simulated decision, with no timing and no repetition', () => {
  const result = gradeOf('escalation-missing-context', traceOf(LEAD_READ('r')))
  assert.equal(result.decision, 'simulated')
  assert.equal(result.signals.timing, null)
  assert.equal(result.signals.repetition.status, 'none')
  assert.equal(result.signals.spanMs, null)
})

test('h) a historical row regrades to unknown repetition, with no elapsedMs and no functional field; its quality and status stay', (t) => {
  const dir = tempDir(t)
  // A stored row as it was written before signals: its actions carry no target, no path and no swarm mark.
  const stored = JSON.parse(JSON.stringify({
    ...gradeOf('implementation-reservation', {
      events: [{ actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true }, { actor: 'agent', tool: 'Edit', kind: 'edit', ok: true }],
      answer: '', costUsd: 0.1, durationMs: 1000, model: MODEL, resultOk: true,
    }, { status: 'review', reason: 'synthetic' }),
    requestedModel: MODEL, repeat: 1, denials: 0,
  }))
  delete stored.signals
  assert.equal(stored.functional, undefined)
  const from = path.join(dir, 'series.json')
  fs.writeFileSync(from, JSON.stringify({ mode: 'run', schema: 1, suite: 'older-suite', split: 'pilot', rows: [stored] }))
  const derived = regrade(from, path.join(dir, 'regraded.json'))
  const [row] = derived.rows
  assert.equal(row.signals.repetition.status, 'unknown')
  assert.equal('elapsedMs' in row, false)
  assert.equal('functional' in row, false)
  assert.deepEqual(row.quality, stored.quality)
  assert.equal(row.status, stored.status)
})

// ---------- sessions: wall time and the stored row ----------

// A stub Lead session: it marks the session the way the real SessionStart hook does, and streams the given records.
function leadStub(t, records) {
  return (command, args, opts) => {
    const session = args[args.indexOf('--session-id') + 1]
    execFileSync(process.execPath, [path.join(pluginRoot, 'bin/aether-session-start')], {
      cwd: opts.cwd, env: { ...opts.env, CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_CONFIG_DIR: tempDir(t) },
      input: JSON.stringify({ cwd: opts.cwd, session_id: session, source: 'startup', hook_event_name: 'SessionStart', agent_type: 'aether:lead' }),
      encoding: 'utf8', timeout: 30000,
    })
    const lines = records(opts.cwd, session).map((record) => JSON.stringify(record)).join('\n') + '\n'
    return { status: 0, stdout: lines, stderr: '' }
  }
}

const RUN = { source: metadata(pluginRoot), root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }

test('a written row keeps no path, carries an integer wall time and the signals; the file key stays in memory', (t) => {
  const probe = path.join('src', 'zz-private-probe.js')
  const row = runCase(scenario('implementation-reservation'), RUN, leadStub(t, (cwd, session) => [
    { type: 'system', subtype: 'init', cwd, model: 'sonnet', session_id: session },
    { type: 'assistant', uuid: 'a-1', message: { id: 'm-1', role: 'assistant', model: MODEL, stop_reason: 'tool_use',
      content: [call('w1', 'Edit', { file_path: path.join(cwd, probe), old_string: 'x', new_string: 'y' })] } },
    answer('w1'),
    { type: 'assistant', uuid: 'a-2', message: { id: 'm-2', role: 'assistant', model: MODEL, stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hecho.' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Hecho.', session_id: session, total_cost_usd: 0.1, duration_ms: 100, permission_denials: [] },
  ]))
  assert.ok(Number.isInteger(row.elapsedMs) && row.elapsedMs >= 0)
  // A Lead edit with no dispatch: no timing, and no repetition to show.
  assert.equal(row.signals.timing, null)
  assert.equal(row.signals.repetition.status, 'none')
  assert.equal(row.durationMs, 100)
  assert.doesNotMatch(JSON.stringify(row), /zz-private-probe/)
})

test('an invalid row (a timeout) carries its wall time and no signals', () => {
  const row = runCase(scenario('implementation-reservation'), RUN, () => ({ error: { code: 'ETIMEDOUT' } }))
  assert.equal(row.status, 'invalid')
  assert.ok(Number.isInteger(row.elapsedMs) && row.elapsedMs >= 0)
  assert.equal(row.signals, null)
  assert.equal(row.functional, null)
})

// ---------- compare aggregates ----------

const report = (rows, extra = {}) => ({
  schema: 1, mode: 'run', suite: 'synthetic-suite', split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0',
  budgetUsd: 10, sessionUsd: 4, repeats: 1, rows, ...extra,
})
const rowOf = (id, records, quality = PASS, extra = {}) => ({
  ...gradeOf(id, parseTrace([init(), ...records.flat()]), quality), requestedModel: MODEL, repeat: 1, denials: 0,
  observedModel: MODEL, costUsd: 0.1, durationMs: 100, elapsedMs: 1000, ...extra,
})

test('compare counts a Workflow-confirmed row as review, never as pass, and sums the signal counts', () => {
  const regression = [DELEGATE(), CHILD_EDIT(`${ROOT}/src/a.js`), step('wf', 'Workflow', { name: 'aether:run' })]
  const rows = [rowOf('swarm-approved-plan', regression)]
  const result = compare(report(rows), report(rows))
  assert.equal(result.before.overall.review, 1)
  assert.equal(result.before.overall.pass, 0)
  assert.equal(result.before.signals.workflow.confirmed, 1)
  assert.equal(result.before.signals.elapsedMs, 1000)
  assert.equal(result.before.signals.elapsedMissing, 0)
})

test('compare summarises the functional result of the implementation cases: a fail is visible although quality is review', () => {
  const impl = [DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`)]
  const failing = rowOf('implementation-reservation', impl, { status: 'review', reason: 'synthetic' }, {
    functional: { status: 'fail', passed: 1, failed: 2, controls: { original: 'fail', reference: 'pass' } },
  })
  const historical = { ...rowOf('implementation-reservation', impl, PASS), functional: undefined }
  delete historical.functional
  const result = compare(report([failing]), report([failing]))
  assert.equal(result.before.quality.review, 1)
  assert.equal(result.before.functional.fail, 1)
  assert.equal(result.before.functional.absent, 0)
  const older = compare(report([historical]), report([historical]))
  assert.equal(older.before.functional.absent, 1)
  assert.equal(older.before.functional.pass, 0)
})

test('compare counts the repetition statuses under their own names, overlap included', () => {
  const overlapRow = rowOf('research-382-sessions', [DELEGATE(), CHILD_EDIT(`${ROOT}/.claude/worktrees/agent-x/src/a.js`), LEAD_EDIT(`${ROOT}/src/a.js`)])
  const result = compare(report([overlapRow]), report([overlapRow]))
  assert.equal(result.before.signals.repetition.overlap, 1)
  assert.equal(result.before.signals.repetition.repeated, undefined)
})

test('compare refuses an alias row whose observed model is another family', () => {
  const row = (observed) => ({ ...rowOf('direct-typo', [], PASS), requestedModel: 'sonnet', observedModel: observed })
  assert.throws(() => compare(report([row('claude-haiku-5-5')]), report([row('claude-haiku-5-5')])), /not the requested alias sonnet/)
  assert.doesNotThrow(() => compare(report([row('claude-sonnet-5-5')]), report([row('claude-sonnet-5-5')])))
})
