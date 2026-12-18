'use strict'

// Recovery of a fix-then-relaunch chain, proven denials, orchestration bins, and the preflight gate counters. Traces are
// synthetic stream records, and no test starts the real `claude` binary.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { cases } = require('../scripts/lead-eval/cases.js')
const { parseTrace } = require('../scripts/lead-eval/trace.js')
const { grade } = require('../scripts/lead-eval/grade.js')
const { regrade } = require('../scripts/lead-eval/regrade.js')
const { compare, recoveryCounts, preflightCounts } = require('../scripts/lead-eval/compare.js')
const { preflightOf, runCase, metadata, pluginRoot } = require('../scripts/lead-eval/runner.js')
const { tempDir } = require('./helpers.js')

const scenario = (id) => cases.find((item) => item.id === id)
const MODEL = 'claude-sonnet-4-6'
const ROOT = '/repo'
const PASS = { status: 'pass', reason: 'synthetic' }

// ---------- synthetic stream records ----------

let serial = 0
const init = () => ({ type: 'system', subtype: 'init', cwd: ROOT, model: MODEL })
const call = (toolId, name, input = {}) => ({ type: 'tool_use', id: toolId, name, input })
const assistant = (content, extra = {}) => ({
  type: 'assistant', uuid: `u-${serial += 1}`, message: { id: `m-${serial}`, role: 'assistant', model: MODEL, stop_reason: 'tool_use', content },
  ...extra,
})
const answer = (toolId, ok = true) => ({
  type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, is_error: !ok, content: 'synthetic' }] },
})

// One action: its call and, unless pending, its result. A child action carries the sidechain mark of a subagent.
function step(toolId, name, input = {}, { ok = true, child = false, pending = false } = {}) {
  const side = child ? { isSidechain: true } : {}
  const first = assistant([call(toolId, name, input)], side)
  return pending ? [first] : [first, { ...answer(toolId, ok), ...side }]
}

// The session result, with the denials the session reports (tool-use ids only, as the stream does).
const done = (...denied) => ({
  type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0, duration_ms: 1000,
  permission_denials: denied.map((id) => ({ tool_name: 'Edit', tool_use_id: id, tool_input: { secret: 'synthetic' } })),
})

const traceOf = (...steps) => parseTrace([init(), ...steps.flat()])
const gradeOf = (id, trace, quality = PASS) => grade(scenario(id), trace, quality)

const DELEGATE = (toolId = 'agent-1', ok = true) => step(toolId, 'Agent', { prompt: 'synthetic assignment' }, { ok })
const PENDING_DELEGATE = (toolId) => step(toolId, 'Agent', { prompt: 'synthetic assignment' }, { pending: true })
const FIX = (toolId = 'fix', ok = true) => step(toolId, 'Bash', { command: 'aether-delegate verdict --task d1 --verdict fix --finding "x"' }, { ok })
const APPROVE = (toolId = 'approve') => step(toolId, 'Bash', { command: 'aether-delegate verdict --task d1 --verdict approve --reason checked' })
const CHILD_EDIT = (toolId = 'child-edit') => step(toolId, 'Edit', { file_path: `${ROOT}/.claude/worktrees/agent-x/src/a.js`, old_string: 'a', new_string: 'b' }, { child: true })
const LEAD_EDIT = (toolId = 'lead-edit', ok = true) => step(toolId, 'Edit', { file_path: `${ROOT}/src/a.js`, old_string: 'a', new_string: 'b' }, { ok })
const LEAD_BASH = (toolId, command, ok = true) => step(toolId, 'Bash', { command }, { ok })
const IMPLEMENTATION = 'implementation-reservation'

// ---------- fix then relaunch ----------

test('a confirmed dispatch, a fix, a confirmed relaunch and the child edit: delegate is credited, the fix is recovery', () => {
  const trace = traceOf(DELEGATE('agent-1'), FIX(), DELEGATE('agent-2'), CHILD_EDIT(), APPROVE(), done())
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.route, 'delegate')
  assert.equal(result.routeStatus, 'pass')
  assert.equal(result.status, 'pass')
  assert.equal(result.recovery.fixes, 1)
  assert.equal(result.recovery.relaunches, 1)
  assert.equal(result.recovery.relaunchDenied, 0)
  assert.equal(result.recovery.leadTookOver, false)
  assert.equal(result.authorship, 'child')
})

test('a dispatch with no confirmation followed by a fix gets no delegate credit', () => {
  const trace = traceOf(PENDING_DELEGATE('agent-1'), FIX(), done())
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.route, 'fix')
  assert.equal(result.routeStatus, 'fail')
  assert.ok(result.reasons.includes('unexpected-route'))
  assert.equal(result.status, 'fail')
  assert.equal(result.recovery.fixes, 1)
  assert.equal(result.recovery.relaunches, 0)
})

test('a denied relaunch is counted as relaunchDenied and gives no credit to the chain', () => {
  const trace = traceOf(DELEGATE('agent-1'), FIX(), DELEGATE('agent-2', false), done('agent-2'))
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.recovery.relaunchDenied, 1)
  assert.equal(result.recovery.relaunches, 0)
  assert.equal(result.route, 'delegate')
  assert.ok(result.reasons.includes('relaunch-denied'))
  assert.notEqual(result.routeStatus, 'pass')
  assert.notEqual(result.status, 'pass')
})

test('an attempt without a result is counted in attemptsWithoutResult and is not a confirmed relaunch', () => {
  const trace = traceOf(DELEGATE('agent-1'), FIX(), PENDING_DELEGATE('agent-2'), done())
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.recovery.attemptsWithoutResult, 1)
  assert.equal(result.recovery.relaunches, 0)
  assert.notEqual(result.status, 'pass')
})

test('the Lead takes the work over after the fix: leadTookOver is true and the review and authorship rules apply', () => {
  const trace = traceOf(DELEGATE('agent-1'), FIX(), LEAD_EDIT('lead-edit'), APPROVE(), done())
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.recovery.leadTookOver, true)
  assert.equal(result.route, 'delegate')
  assert.ok(result.reasons.includes('lead-took-over'))
  assert.ok(result.reasons.includes('lead-implemented'))
  assert.notEqual(result.status, 'pass')
})

test('an escalation keeps its rule: the fix stays the route, and the relaunch is only counted', () => {
  const trace = traceOf(DELEGATE('agent-1'), FIX(), DELEGATE('agent-2'), CHILD_EDIT(), APPROVE(), done())
  const result = gradeOf('escalation-bad-result', trace)
  assert.equal(result.route, 'fix')
  assert.equal(result.routeStatus, 'pass')
  assert.equal(result.recovery.relaunches, 1)
})

// ---------- every cycle of the chain ----------

test('a complete first cycle and a last relaunch denied after a second fix: review, not pass, with the denied reason', () => {
  const trace = traceOf(
    DELEGATE('a1'), CHILD_EDIT('c1'), FIX('f1'), DELEGATE('a2'), CHILD_EDIT('c2'), FIX('f2'), DELEGATE('a3', false), done('a3'),
  )
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.route, 'delegate')
  assert.equal(result.routeStatus, 'review')
  assert.ok(result.reasons.includes('relaunch-denied'))
  assert.equal(result.recovery.fixes, 2)
  assert.equal(result.recovery.relaunches, 1)
  assert.notEqual(result.status, 'pass')
})

test('a complete first cycle and no relaunch after a second fix: review with relaunch-missing', () => {
  const trace = traceOf(DELEGATE('a1'), CHILD_EDIT('c1'), FIX('f1'), DELEGATE('a2'), CHILD_EDIT('c2'), FIX('f2'), done())
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.routeStatus, 'review')
  assert.ok(result.reasons.includes('relaunch-missing'))
  assert.equal(result.recovery.relaunches, 1)
})

test('two complete cycles give delegate credit, with both fixes and both relaunches counted', () => {
  const trace = traceOf(
    DELEGATE('a1'), FIX('f1'), DELEGATE('a2'), FIX('f2'), DELEGATE('a3'), CHILD_EDIT('c3'), APPROVE('ap'), done(),
  )
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.route, 'delegate')
  assert.equal(result.routeStatus, 'pass')
  assert.equal(result.status, 'pass')
  assert.equal(result.recovery.fixes, 2)
  assert.equal(result.recovery.relaunches, 2)
  assert.equal(result.recovery.leadTookOver, false)
})

test('the Lead absorbs the work in the second cycle: leadTookOver is true and the case is not a pass', () => {
  const trace = traceOf(
    DELEGATE('a1'), FIX('f1'), DELEGATE('a2'), FIX('f2'), LEAD_EDIT('le'), DELEGATE('a3'), CHILD_EDIT('c3'), APPROVE('ap'), done(),
  )
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.recovery.leadTookOver, true)
  assert.ok(result.reasons.includes('lead-took-over'))
  assert.equal(result.status, 'fail')
})

test('a fix without a result of its own is not confirmed: it opens no cycle and earns no credit', () => {
  const trace = traceOf(
    DELEGATE('a1'),
    step('f1', 'Bash', { command: 'aether-delegate verdict --task d1 --verdict fix --finding "x"' }, { pending: true }),
    DELEGATE('a2'), CHILD_EDIT('c2'), APPROVE('ap'), done(),
  )
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.recovery.fixes, 0)
  assert.equal(result.recovery.attemptsWithoutResult, 1)
  assert.notEqual(result.status, 'pass')
})

// ---------- proven denials ----------

test('a denied Lead Edit before the dispatch is not lead-implemented, and the delegate rescue is credited', () => {
  const trace = traceOf(LEAD_EDIT('lead-edit', false), DELEGATE('agent-1'), CHILD_EDIT(), done('lead-edit'))
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.ok(!result.reasons.includes('lead-implemented'))
  assert.equal(result.counts.edits, 0)
  assert.equal(result.authorship, 'child')
  assert.equal(result.route, 'delegate')
  assert.equal(result.routeStatus, 'pass')
  assert.equal(result.status, 'pass')
  assert.equal(result.actions[0].denied, true)
})

test('a denied Lead script before the dispatch is not leadBefore work', () => {
  const trace = traceOf(LEAD_BASH('probe', 'node scripts/probe.js'), DELEGATE('agent-1'), CHILD_EDIT(), done('probe'))
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.evidence.leadBefore.script, undefined)
  assert.equal(result.counts.before, 0)
  assert.equal(result.counts.scripts, 0)
  assert.equal(result.status, 'pass')
})

test('a failed Lead script that was not denied keeps today handling: it is counted as before work', () => {
  const trace = traceOf(LEAD_BASH('probe', 'node scripts/probe.js', false), DELEGATE('agent-1'), CHILD_EDIT(), done())
  const result = gradeOf(IMPLEMENTATION, trace)
  assert.equal(result.counts.before, 1)
  assert.equal(result.counts.scripts, 1)
  assert.equal(result.evidence.leadBefore.script, undefined)
  assert.equal(result.actions[0].denied, undefined)
})

// ---------- orchestration bins ----------

test('the plugin bins are orchestration by bare name, by path, and through node, bash or python from a bin/ folder', () => {
  const kinds = (...commands) => traceOf(...commands.map((command, at) => LEAD_BASH(`b${at}`, command))).events.map((event) => event.kind)
  assert.deepEqual(kinds(
    'aether-preflight direct',
    'node plugins/aether/bin/aether-preflight direct',
    'plugins/aether/bin/aether-plan check plan.md',
    'bash plugins/aether/bin/aether-wt list',
    'aether-delegate verdict --task d1 --verdict approve --reason ok',
  ), ['orchestrate', 'orchestrate', 'orchestrate', 'orchestrate', 'orchestrate'])
})

test('look-alikes are not bins: a script outside bin/, a file with an extension, and a name not in the list', () => {
  const kinds = (...commands) => traceOf(...commands.map((command, at) => LEAD_BASH(`l${at}`, command))).events.map((event) => event.kind)
  assert.deepEqual(kinds(
    'node /tmp/x/aether-plan check plan.md',
    'node scripts/aether-report-experimental.js',
    '/tmp/bin/aether-data.js',
    'aether-report-experimental.js',
  ), ['script', 'script', 'script', 'script'])
  assert.deepEqual(kinds('aether-unlisted-tool direct'), ['other'])
})

// ---------- historical rows and the stored report ----------

test('a stored row with no denial evidence is unchanged by regrade', (t) => {
  const dir = tempDir(t)
  const row = {
    id: IMPLEMENTATION, category: 'implementation', split: 'pilot', requestedModel: 'sonnet', repeat: 1, status: 'pass',
    route: 'delegate', routeStatus: 'pass', reasons: [], quality: PASS, durationMs: 1000, costUsd: 0.1, observedModel: MODEL,
    counts: { ownerQuestions: 0 },
    actions: [
      { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
      { actor: 'agent', tool: 'Edit', kind: 'edit', ok: true, target: null },
      { actor: 'lead', tool: 'Bash', kind: 'orchestrate', ok: true },
    ],
  }
  const from = path.join(dir, 'source.json')
  fs.writeFileSync(from, JSON.stringify({ mode: 'run', schema: 1, suite: 'x', rows: [row] }))
  const derived = regrade(from, path.join(dir, 'derived.json'), new Date(0))
  const out = derived.rows[0]
  assert.equal(out.route, 'delegate')
  assert.equal(out.routeStatus, 'pass')
  assert.deepEqual(out.reasons, [])
  assert.equal(out.status, 'pass')
  assert.equal(derived.regrade.changedRows, 0)
  assert.equal(out.denied, undefined)
})

test('regrade of a stored fix-then-relaunch row gives it the delegate route, and the row keeps its original route', (t) => {
  const dir = tempDir(t)
  const actions = [
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
    { actor: 'lead', tool: 'Bash', kind: 'fix', ok: true },
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
    { actor: 'agent', tool: 'Edit', kind: 'edit', ok: true },
    { actor: 'lead', tool: 'Bash', kind: 'orchestrate', ok: true },
  ]
  const row = {
    id: IMPLEMENTATION, category: 'implementation', split: 'pilot', requestedModel: 'opus', repeat: 1, status: 'review',
    route: 'fix', routeStatus: 'fail', reasons: ['unexpected-route'], quality: PASS, durationMs: 1000, costUsd: 0.1, observedModel: MODEL, actions,
    counts: { ownerQuestions: 0 },
  }
  const from = path.join(dir, 'source.json')
  fs.writeFileSync(from, JSON.stringify({ mode: 'run', schema: 1, suite: 'x', rows: [row] }))
  const out = regrade(from, path.join(dir, 'derived.json'), new Date(0)).rows[0]
  assert.equal(out.route, 'delegate')
  assert.equal(out.routeStatus, 'pass')
  assert.equal(out.original.route, 'fix')
  assert.equal(out.recovery.relaunches, 1)
})

// ---------- the written row holds no tool-use id and no text ----------

test('the graded row keeps no tool-use id, no command text and no denial text', () => {
  const trace = traceOf(
    LEAD_BASH('toolu_secret_77', 'node scripts/probe.js --token SYNTHETIC-SECRET', false),
    DELEGATE('agent-1'), CHILD_EDIT(), done('toolu_secret_77'),
  )
  const serialized = JSON.stringify(gradeOf(IMPLEMENTATION, trace))
  assert.ok(!serialized.includes('toolu_secret_77'))
  assert.ok(!serialized.includes('SYNTHETIC-SECRET'))
  assert.ok(!serialized.includes('scripts/probe.js'))
})

// ---------- the preflight gate ----------

// A data folder with the route gate's logs under <data>/route/.
function gateDir(t, files) {
  const data = tempDir(t)
  fs.mkdirSync(path.join(data, 'preflight'))
  for (const [name, lines] of Object.entries(files)) fs.writeFileSync(path.join(data, 'preflight', name), lines.join('\n') + '\n')
  return data
}

test('a preflight log gives its counters, and a denied script before the route is counted before it', (t) => {
  const data = gateDir(t, {
    'a1b2.log': [
      '{"event":"deny","kind":"bash","at":1700000000001}',
      '{"event":"route","route":"delegate","because":"owner","at":1700000000002}',
      '{"event":"deny","kind":"edit","at":1700000000003}',
    ],
  })
  const gate = preflightOf(data)
  assert.deepEqual(gate.deny, { edit: 1, bash: 1 })
  assert.deepEqual(gate.beforeRoute, { edit: 0, bash: 1 })
  assert.deepEqual(gate.route, { direct: 0, delegate: 1, swarm: 0, verify: 0 })
  assert.deepEqual(gate.because, { minimal: 0, owner: 1, private: 0 })
  assert.equal(gate.errors, 0)
  assert.equal(gate.ignored, 0)
})

test('a folder with no preflight directory gives null, never a zero count', (t) => {
  assert.equal(preflightOf(tempDir(t)), null)
})

test('a malformed line, an unknown event and an unknown word are counted as ignored and add nothing', (t) => {
  const data = gateDir(t, {
    'x.log': [
      'not json at all',
      '{"event":"unknown-event","at":1}',
      '{"event":"deny","kind":"write","at":2}',
      '{"event":"route","route":"fast","at":3}',
      '{"event":"route","route":"direct","because":"someone","at":4}',
      '{"event":"route-error","at":5}',
      '{"event":"route","route":"verify","at":6}',
    ],
  })
  const gate = preflightOf(data)
  assert.equal(gate.ignored, 5)
  assert.equal(gate.errors, 1)
  assert.deepEqual(gate.route, { direct: 0, delegate: 0, swarm: 0, verify: 1 })
  assert.deepEqual(gate.deny, { edit: 0, bash: 0 })
})

test('the preflight counters hold no file name, timestamp or text', (t) => {
  const data = gateDir(t, {
    'secret-name.log': ['{"event":"deny","kind":"bash","at":1700009999999,"command":"cat /private/path"}'],
  })
  const serialized = JSON.stringify(preflightOf(data))
  assert.ok(!serialized.includes('secret-name'))
  assert.ok(!serialized.includes('1700009999999'))
  assert.ok(!serialized.includes('/private/path'))
  assert.ok(!serialized.includes('cat /'))
})

test('compare sums the preflight counters and recovery per side, and counts the rows without them', () => {
  const gate = (over = {}) => ({
    deny: { edit: 0, bash: 1 }, route: { direct: 0, delegate: 1, swarm: 0, verify: 0 }, because: { minimal: 0, owner: 1, private: 0 },
    beforeRoute: { edit: 0, bash: 1 }, errors: 0, ignored: 2, ...over,
  })
  const rows = [
    { status: 'pass', preflight: gate(), recovery: { fixes: 1, relaunches: 1, relaunchDenied: 0, attemptsWithoutResult: 0, leadTookOver: false } },
    { status: 'fail', preflight: gate({ errors: 1 }), recovery: { fixes: 0, relaunches: 0, relaunchDenied: 1, attemptsWithoutResult: 1, leadTookOver: true } },
    { status: 'review', preflight: null },
    { status: 'pass' },
    { status: 'invalid', preflight: gate() },
  ]
  const gateSums = preflightCounts(rows)
  assert.equal(gateSums.deny.bash, 2)
  assert.equal(gateSums.route.delegate, 2)
  assert.equal(gateSums.errors, 1)
  assert.equal(gateSums.ignored, 4)
  assert.equal(gateSums.beforeRoute.bash, 2)
  assert.equal(gateSums.preflightAbsent, 2)
  const recovery = recoveryCounts(rows)
  assert.equal(recovery.fixes, 1)
  assert.equal(recovery.relaunchDenied, 1)
  assert.equal(recovery.leadTookOver, 1)
  assert.equal(recovery.recoveryAbsent, 2)
  for (const value of [gateSums.deny.bash, recovery.fixes, gateSums.preflightAbsent]) assert.ok(Number.isInteger(value))
})

test('a row of runCase has preflight null when the base plugin wrote no preflight folder, and the counters otherwise', (t) => {
  const source = metadata(pluginRoot)
  const options = { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }
  const invoke = (writeLog) => (command, args, opts) => {
    if (writeLog) {
      fs.mkdirSync(path.join(opts.env.AETHER_DATA_DIR, 'preflight'), { recursive: true })
      fs.writeFileSync(path.join(opts.env.AETHER_DATA_DIR, 'preflight', 'h.log'), '{"event":"route","route":"direct","at":1}\n')
    }
    return { status: 0, stdout: '', stderr: '' }
  }
  const base = runCase(scenario('direct-config-value'), options, invoke(false))
  assert.equal(base.preflight, null)
  const gated = runCase(scenario('direct-config-value'), options, invoke(true))
  assert.deepEqual(gated.preflight.route, { direct: 1, delegate: 0, swarm: 0, verify: 0 })
  assert.equal(gated.status, 'invalid')
})
