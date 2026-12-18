'use strict'

// The delegate-log diagnostic of each eval row (h4): counts only, read from the synthetic session's own log.
// Synthetic logs only: no test starts the real `claude` binary, and the marker strings prove that no text of a log
// reaches the field.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { execFileSync } = require('node:child_process')
const { cases } = require('../scripts/lead-eval/cases.js')
const { summarizeDelegateLog, emptyDelegateLog } = require('../scripts/lead-eval/delegate-diagnostic.js')
const { compare } = require('../scripts/lead-eval/compare.js')
const { regrade } = require('../scripts/lead-eval/regrade.js')
const { subset } = require('../scripts/lead-eval/subset.js')
const { metadata, pluginRoot, runCase, delegateLogOf } = require('../scripts/lead-eval/runner.js')
const { tempDir } = require('./helpers.js')

const scenario = (id) => cases.find((item) => item.id === id)
const MODEL = 'claude-sonnet-4-6'
const SESSION = 'syn-session-7f3a'
const OTHER = 'syn-session-other-9c1d'
const NOW = new Date('2026-12-16T10:00:00.000Z')

// Markers that must never reach the field: task ids, reasons and the other session's id.
const MARKERS = ['MARK-TASK-ALPHA', 'MARK-TASK-BETA', 'MARK-TASK-GAMMA', 'MARK-TASK-DELTA', 'MARK-DESCRIPTION', 'MARK-REASON', 'MARK-OWNS', OTHER]

const line = (entry) => JSON.stringify(entry)
const launch = (fields) => ({ kind: 'launch', time: 1, session: SESSION, task: 'MARK-TASK-ALPHA', attempt: 1, step: 'haiku-high', launchKind: 'first', edits: true, owns: ['MARK-OWNS'], tests: 'npm test', description: 'MARK-DESCRIPTION', ...fields })
const verdict = (fields) => ({ kind: 'verdict', time: 2, session: SESSION, task: 'MARK-TASK-ALPHA', attempt: 1, step: 'haiku-high', verdict: 'approved', reason: 'MARK-REASON', ...fields })

// The mixed log of test 1: seven accepted launches, one refused, six verdicts (two of them 'exhausted': one on an edit
// task, one on a read-only task) and one ignored result line.
const MIXED = [
  launch({ task: 'MARK-TASK-ALPHA', attempt: 1, step: 'haiku-high', launchKind: 'first', edits: true }),
  verdict({ task: 'MARK-TASK-ALPHA', attempt: 1, verdict: 'fix' }),
  launch({ task: 'MARK-TASK-ALPHA', attempt: 2, step: 'haiku-xhigh', launchKind: 'rise', edits: true }),
  verdict({ task: 'MARK-TASK-ALPHA', attempt: 2, verdict: 'approved' }),
  launch({ task: 'MARK-TASK-BETA', attempt: 1, step: 'haiku-high', launchKind: 'first', edits: false }),
  verdict({ task: 'MARK-TASK-BETA', attempt: 1, verdict: 'approved', auto: true }),
  launch({ task: 'MARK-TASK-GAMMA', attempt: 1, step: 'sonnet-high', launchKind: 'first', edits: true }),
  verdict({ task: 'MARK-TASK-GAMMA', attempt: 1, verdict: 'infeasible' }),
  launch({ task: 'MARK-TASK-DELTA', attempt: 1, step: null, launchKind: 'refused', edits: true }),
  launch({ task: 'MARK-TASK-EPSILON', attempt: 1, step: 'opus-high', launchKind: 'rise', edits: true }),
  verdict({ task: 'MARK-TASK-EPSILON', attempt: 1, verdict: 'exhausted' }),
  launch({ task: 'MARK-TASK-ZETA', attempt: 1, step: 'haiku-high', launchKind: 'first', edits: false }),
  verdict({ task: 'MARK-TASK-ZETA', attempt: 1, verdict: 'exhausted' }),
  { kind: 'result', time: 3, session: SESSION, task: 'MARK-TASK-ALPHA', attempt: 1, ok: true, status: 'done' },
].map(line).join('\n') + '\n'

const MIXED_COUNTS = {
  source: 'present',
  launches: {
    accepted: { edit: 4, read: 2 },
    refused: 1,
    firstRung: { edit: 1, read: 2 },
    higherRung: { edit: 3, read: 0 },
    byStep: { 1: 3, 2: 1, 3: 1, 4: 1, 5: 0 },
  },
  verdicts: { edit: { approved: 1, fix: 1, infeasible: 1, exhausted: 1 }, unmatched: 2 },
  ignored: 1,
}

// The counts of the field with its byStep keys as a plain object, for deepEqual.
const plain = (field) => JSON.parse(JSON.stringify(field))

// ---------- the counts ----------

test('a mixed log gives the exact field: accepted, refused, rungs, verdicts on edit tasks and unmatched', () => {
  assert.deepEqual(plain(summarizeDelegateLog(MIXED, SESSION)), MIXED_COUNTS)
})

test('a verdict on the right task but another attempt, or of another session, is never an edit verdict', () => {
  const text = [
    launch({ attempt: 1, edits: true }),
    verdict({ attempt: 3, verdict: 'approved' }),
    verdict({ attempt: 1, verdict: 'approved', session: OTHER }),
  ].map(line).join('\n') + '\n'
  const field = summarizeDelegateLog(text, SESSION)
  assert.deepEqual(field.verdicts, { edit: { approved: 0, fix: 0, infeasible: 0, exhausted: 0 }, unmatched: 1 })
  assert.equal(field.ignored, 1)
  assert.equal(field.launches.accepted.edit, 1)
})

test('a verdict on a read-only task counts only as unmatched, never as an edit verdict', () => {
  const text = [launch({ edits: false }), verdict({ verdict: 'fix' })].map(line).join('\n') + '\n'
  const field = summarizeDelegateLog(text, SESSION)
  assert.deepEqual(field.verdicts, { edit: { approved: 0, fix: 0, infeasible: 0, exhausted: 0 }, unmatched: 1 })
  assert.deepEqual(field.launches.accepted, { edit: 0, read: 1 })
})

test('lines of another session only raise ignored: the counts equal those of the log without them', () => {
  const others = [
    launch({ session: OTHER, edits: true }),
    verdict({ session: OTHER, verdict: 'fix' }),
    launch({ session: OTHER, step: 'opus-high', launchKind: 'rise' }),
  ].map(line).join('\n') + '\n'
  const with_ = summarizeDelegateLog(MIXED + others, SESSION)
  const without = summarizeDelegateLog(MIXED, SESSION)
  assert.deepEqual({ ...with_, ignored: 0 }, { ...without, ignored: 0 })
  assert.equal(with_.ignored, without.ignored + 3)
})

// ---------- absence and completeness ----------

test('a missing file (null) and an empty file are absent, with every count at zero', () => {
  const zero = emptyDelegateLog('absent')
  assert.deepEqual(summarizeDelegateLog(null, SESSION), zero)
  assert.deepEqual(summarizeDelegateLog('', SESSION), zero)
  assert.deepEqual(summarizeDelegateLog('\n\n', SESSION), zero)
  assert.equal(zero.source, 'absent')
  assert.equal(zero.launches.accepted.edit + zero.launches.accepted.read + zero.launches.refused, 0)
  assert.equal(zero.ignored, 0)
})

test('an unreadable line, a launch without its attempt or step, and a verdict without its task are incomplete, and the readable lines still count', () => {
  const text = [
    launch({ edits: true }),
    '{"kind":"launch", "session"',
    launch({ attempt: undefined, edits: true }),
    launch({ step: undefined, edits: true }),
    verdict({ task: undefined, verdict: 'approved' }),
    verdict({ verdict: 'fix' }),
  ].map((item) => (typeof item === 'string' ? item : line(item))).join('\n') + '\n'
  const field = summarizeDelegateLog(text, SESSION)
  assert.equal(field.source, 'incomplete')
  // The readable launch counts; the launch without a step is accepted but on no rung; the verdict is counted.
  assert.deepEqual(field.launches.accepted, { edit: 2, read: 0 })
  assert.deepEqual(field.launches.firstRung, { edit: 1, read: 0 })
  assert.deepEqual(field.verdicts.edit, { approved: 0, fix: 1, infeasible: 0, exhausted: 0 })
})

test('a refused launch alone, with step null, stays present', () => {
  const text = line(launch({ step: null, launchKind: 'refused', edits: true })) + '\n'
  const field = summarizeDelegateLog(text, SESSION)
  assert.equal(field.source, 'present')
  assert.equal(field.launches.refused, 1)
  assert.deepEqual(field.launches.accepted, { edit: 0, read: 0 })
})

test('a file that holds only lines of another session is present, with ignored counted and no launches', () => {
  const field = summarizeDelegateLog(line(launch({ session: OTHER })) + '\n', SESSION)
  assert.equal(field.source, 'present')
  assert.equal(field.ignored, 1)
  assert.deepEqual(field.launches.accepted, { edit: 0, read: 0 })
})

test('the rungs are the ladder steps by position: a step that is no rung of the ladder is accepted and makes the log incomplete', () => {
  const text = line(launch({ step: 'no-such-rung', edits: false })) + '\n'
  const field = summarizeDelegateLog(text, SESSION)
  assert.equal(field.source, 'incomplete')
  assert.deepEqual(field.launches.accepted, { edit: 0, read: 1 })
  assert.deepEqual(field.launches.byStep, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 })
})

// ---------- privacy ----------

test('the field holds no task id, session id, description, reason, owns, test or path of the log', () => {
  const text = MIXED + line(launch({ session: OTHER, task: 'MARK-TASK-OTHER' })) + '\n'
  const serialized = JSON.stringify(summarizeDelegateLog(text, SESSION))
  for (const marker of MARKERS) assert.ok(!serialized.includes(marker), `leaked ${marker}`)
  assert.ok(!serialized.includes(SESSION))
  assert.ok(!serialized.includes('npm test'))
  assert.ok(!serialized.includes('MARK-TASK-OTHER'))
})

// ---------- the runner ----------

// Plays the real SessionStart hook for the session the runner created, so the runner sees a confirmed Lead marker.
function startLead(t, opts, session) {
  execFileSync(process.execPath, [path.join(pluginRoot, 'bin/aether-session-start')], {
    cwd: opts.cwd,
    env: { ...opts.env, CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_CONFIG_DIR: tempDir(t) },
    input: JSON.stringify({ cwd: opts.cwd, session_id: session, source: 'startup', hook_event_name: 'SessionStart', agent_type: 'aether:lead' }),
    encoding: 'utf8', timeout: 30000,
  })
}

// A complete, well-formed stream of a Lead session that reads one file and answers, as the runner's stubs do.
function stream(session) {
  return [
    { type: 'system', subtype: 'init', model: 'sonnet', session_id: session },
    { type: 'assistant', uuid: 'a-1', message: { id: 'msg-1', role: 'assistant', model: MODEL, stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'config/turnos.json' } }] } },
    { type: 'user', uuid: 'u-1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{}' }] } },
    { type: 'assistant', uuid: 'a-2', message: { id: 'msg-2', role: 'assistant', model: MODEL, stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'El canal activo es turno-sur-17.' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'El canal activo es turno-sur-17.', session_id: session,
      total_cost_usd: 0.42, duration_ms: 3100, permission_denials: [] },
  ]
}

// A stub of the claude call: it marks the session, writes the given delegate log into the case's data folder (or
// nothing when `log` is null), and answers with a complete stream, or with `error` when one is given.
function stubWith(t, { log = null, error = null } = {}) {
  return (command, args, opts) => {
    const session = args[args.indexOf('--session-id') + 1]
    startLead(t, opts, session)
    if (log !== null) {
      fs.mkdirSync(path.join(opts.env.AETHER_DATA_DIR, 'delegates'), { recursive: true })
      fs.writeFileSync(path.join(opts.env.AETHER_DATA_DIR, 'delegates', 'log.jsonl'), log(session))
    }
    if (error) return { error }
    return { status: 0, stdout: stream(session).map((record) => JSON.stringify(record)).join('\n') + '\n', stderr: '' }
  }
}

const RUN = { source: metadata(pluginRoot), root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }
const CASE = scenario('direct-config-value')

// The same log in the case folder, with the session the runner gave the stub.
const logFor = (session) => line(launch({ session, edits: true })) + '\n' + line(verdict({ session, verdict: 'approved' })) + '\n'

test('a row of runCase carries delegateLog from the case folder\'s log, read as counts', (t) => {
  const row = runCase(CASE, RUN, stubWith(t, { log: logFor }))
  assert.equal(row.status, 'pass')
  assert.equal(row.delegateLog.source, 'present')
  assert.deepEqual(row.delegateLog.launches.accepted, { edit: 1, read: 0 })
  assert.deepEqual(row.delegateLog.verdicts.edit, { approved: 1, fix: 0, infeasible: 0, exhausted: 0 })
  assert.doesNotMatch(JSON.stringify(row), /MARK-/)
})

test('a row of runCase without a delegate log is absent, never an error', (t) => {
  const row = runCase(CASE, RUN, stubWith(t))
  assert.deepEqual(row.delegateLog, emptyDelegateLog('absent'))
  assert.equal(row.status, 'pass')
})

test('an invalid row (a timeout) carries delegateLog too', (t) => {
  const row = runCase(CASE, RUN, stubWith(t, { log: logFor, error: { code: 'ETIMEDOUT' } }))
  assert.equal(row.status, 'invalid')
  assert.equal(row.reason, 'timeout')
  assert.equal(row.delegateLog.source, 'present')
  assert.deepEqual(row.delegateLog.launches.accepted, { edit: 1, read: 0 })
})

test('the field changes nothing else: verdicts, status, quality, route and signals are identical with and without the log', (t) => {
  const strip = (row) => {
    const { elapsedMs, delegateLog, ...rest } = row
    return rest
  }
  const without = runCase(CASE, RUN, stubWith(t))
  const withLog = runCase(CASE, RUN, stubWith(t, { log: logFor }))
  assert.equal(withLog.delegateLog.source, 'present')
  assert.deepEqual(strip(withLog), strip(without))
})

test('the reader keeps a log that cannot be read as incomplete, never as a zero', (t) => {
  const dir = tempDir(t)
  fs.mkdirSync(path.join(dir, 'delegates', 'log.jsonl'), { recursive: true })
  assert.deepEqual(delegateLogOf(dir, SESSION), emptyDelegateLog('incomplete'))
  assert.deepEqual(delegateLogOf(tempDir(t), SESSION), emptyDelegateLog('absent'))
})

// ---------- compare, subset and regrade on rows with and without the field ----------

// Two rows of runCase, one with the field and one of an older report without it, in a report of the current suite.
function reportRows(t) {
  const withField = runCase(CASE, RUN, stubWith(t, { log: logFor }))
  const { delegateLog, ...oldRow } = withField
  assert.equal('delegateLog' in oldRow, false)
  return { withField, oldRow }
}

const reportOf = (rows) => ({
  schema: 1, mode: 'run', suite: metadata(pluginRoot).suite, split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0',
  budgetUsd: 4, sessionUsd: 1, perCase: 1, repeats: 1, count: rows.length, complete: true, rows,
  cases: ['direct-config-value'], models: ['sonnet'],
})

test('compare reads rows with the field and rows without it, and its verdicts do not change', (t) => {
  const { withField, oldRow } = reportRows(t)
  const withFieldOnBefore = compare(reportOf([withField]), reportOf([oldRow]))
  const oldOnBefore = compare(reportOf([oldRow]), reportOf([oldRow]))
  assert.deepEqual(withFieldOnBefore.before, oldOnBefore.before)
  assert.deepEqual(withFieldOnBefore.after, oldOnBefore.after)
  assert.equal(withFieldOnBefore.before.overall.pass, 1)
})

test('subset and regrade keep the field of a row that has it and add none to an old row', (t) => {
  const dir = tempDir(t)
  const { withField, oldRow } = reportRows(t)
  const from = path.join(dir, 'series.json')
  fs.writeFileSync(from, JSON.stringify(reportOf([withField, { ...oldRow, repeat: 1 }])))
  const derived = subset(from, path.join(dir, 'pilot.json'), 1, NOW)
  assert.deepEqual(derived.rows[0].delegateLog, withField.delegateLog)
  assert.equal('delegateLog' in derived.rows[1], false)
  const regraded = regrade(from, path.join(dir, 'regraded.json'), NOW)
  assert.deepEqual(regraded.rows[0].delegateLog, withField.delegateLog)
  assert.equal('delegateLog' in regraded.rows[1], false)
})
