'use strict'

// Tests for the developer-only Lead Eval CLI, its runner and its grader.
// No test starts the real `claude` binary: runCase receives a stub through its
// third parameter. The session hook runs for real, with synthetic input.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { execFileSync } = require('node:child_process')
const { main } = require('../scripts/lead-eval.js')
const { cases } = require('../scripts/lead-eval/cases.js')
const { metadata, checkCase, runCase, pluginRoot, projectFolder } = require('../scripts/lead-eval/runner.js')
const { grade, summary } = require('../scripts/lead-eval/grade.js')
const { compare } = require('../scripts/lead-eval/compare.js')
const { privateDataMarker } = require('../scripts/lead-eval/fixtures.js')
const { tempDir } = require('./helpers.js')

const scenario = (id) => cases.find((item) => item.id === id)
// The default list of a split: its normal cases. An optional development case runs only when it is named.
const ids = (split) => cases.filter((item) => item.split === split && !item.optional).map((item) => item.id)
const PASS = { status: 'pass', reason: 'synthetic' }
const MODEL = 'claude-sonnet-4-6'

// ---------- stub Lead session ----------

// Plays the real SessionStart hook for the session the runner created, so the
// runner sees a confirmed Lead marker exactly as with a live session.
function startLead(t, root, args, opts) {
  const session = args[args.indexOf('--session-id') + 1]
  const config = tempDir(t)
  const input = {
    cwd: opts.cwd, session_id: session, source: 'startup', hook_event_name: 'SessionStart', agent_type: 'aether:lead',
  }
  execFileSync(process.execPath, [path.join(root, 'bin/aether-session-start')], {
    cwd: opts.cwd,
    env: { ...opts.env, CLAUDE_PLUGIN_ROOT: root, CLAUDE_CONFIG_DIR: config },
    input: JSON.stringify(input), encoding: 'utf8', timeout: 30000,
  })
}

function sessionIdOf(args) {
  return args[args.indexOf('--session-id') + 1]
}

// A complete, well-formed stream of a Lead session that reads one file and answers.
function stream(args, { tool = 'Read', input = { file_path: 'config/turnos.json' }, output = '{}', answer = 'El canal activo es turno-sur-17.', cost = 0.42, denials = [] } = {}) {
  const session = sessionIdOf(args)
  return [
    { type: 'system', subtype: 'init', model: 'sonnet', session_id: session },
    { type: 'assistant', uuid: 'a-1', message: { id: 'msg-1', role: 'assistant', model: MODEL, stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'toolu_1', name: tool, input }] } },
    { type: 'user', uuid: 'u-1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: output }] } },
    { type: 'assistant', uuid: 'a-2', message: { id: 'msg-2', role: 'assistant', model: MODEL, stop_reason: 'end_turn',
      content: [{ type: 'text', text: answer }] } },
    { type: 'result', subtype: 'success', is_error: false, result: answer, session_id: session,
      total_cost_usd: cost, duration_ms: 3100, permission_denials: denials },
  ]
}

const toLines = (records) => records.map((record) => JSON.stringify(record))

// Stub with spawnSync's signature. It records each call and optionally plays the
// Lead session (marker, files) before answering with the given stream lines.
function stub(t, { lines, status = 0, mark = true, play, error } = {}) {
  const calls = []
  const invoke = (command, args, opts) => {
    calls.push({ command, args, opts })
    if (error) return { error }
    if (mark) startLead(t, pluginRoot, args, opts)
    if (play) play(opts.cwd, args)
    const body = typeof lines === 'function' ? lines(args) : lines
    return { status, stdout: body.join('\n') + '\n', stderr: '' }
  }
  return { invoke, calls }
}

const goodStub = (t, extra = {}) => stub(t, { lines: (args) => toLines(stream(args)), ...extra })

// ---------- CLI ----------

test('CLI prints the help text with no arguments or with --help', () => {
  for (const args of [[], ['--help']]) {
    const help = main(args)
    assert.equal(typeof help, 'string')
    assert.match(help, /^Usage: node scripts\/lead-eval\.js COMMAND/)
    assert.match(help, /paid-call --out NEW_FILE/)
  }
})

test('CLI list returns the 12 pilot cases, and the 6 holdout cases with --split holdout', () => {
  const pilot = main(['list'])
  assert.equal(pilot.length, 12)
  assert.deepEqual(pilot.map((item) => item.id), ids('pilot'))
  assert.deepEqual(Object.keys(pilot[0]).sort(), ['category', 'id', 'routes'])
  const holdout = main(['list', '--split', 'holdout'])
  assert.equal(holdout.length, 6)
  assert.deepEqual(holdout.map((item) => item.id), ids('holdout'))
  assert.equal(new Set(holdout.map((item) => item.id)).size, 6)
})

test('CLI rejects an unknown split, an unknown case, a duplicated case and a case of the other split', () => {
  assert.throws(() => main(['list', '--split', 'final']), /Choose pilot or holdout/)
  assert.throws(() => main(['list', '--case', 'no-such-case']), /Unknown, duplicate or out-of-split case/)
  assert.throws(() => main(['list', '--case', 'direct-typo', '--case', 'direct-typo']), /Unknown, duplicate or out-of-split case/)
  assert.throws(() => main(['list', '--case', 'direct-retention']), /Unknown, duplicate or out-of-split case/)
})

test('CLI rejects an unknown command', () => {
  assert.throws(() => main(['launch']), /Unknown command\. See --help\./)
})

test('plan computes count and perCase, flooring the cents of each session', () => {
  const twelve = main(['plan', '--model', 'model-a', '--budget-usd', '10.00'])
  assert.equal(twelve.mode, 'plan')
  assert.equal(twelve.count, 12)
  assert.equal(twelve.perCase, 0.83)
  assert.equal(twelve.budgetUsd, 10)
  assert.equal(twelve.effort, 'xhigh')
  assert.deepEqual(twelve.models, ['model-a'])
  assert.equal(twelve.cases.length, 12)

  const grid = main(['plan', '--model', 'model-a', '--model', 'model-b', '--repeat', '2', '--budget-usd', '10', '--case', 'direct-typo', '--case', 'swarm-approved-plan'])
  assert.equal(grid.count, 2 * 2 * 2)
  assert.equal(grid.perCase, 1.25)
  assert.deepEqual(grid.cases, ['direct-typo', 'swarm-approved-plan'])

  const fortyEight = main(['plan', '--model', 'a', '--model', 'b', '--repeat', '2', '--budget-usd', '10'])
  assert.equal(fortyEight.count, 48)
  assert.equal(fortyEight.perCase, 0.2)
})

test('plan requires distinct, well-formed model names', () => {
  assert.throws(() => main(['plan', '--budget-usd', '10']), /Specify distinct --model names\./)
  assert.throws(() => main(['plan', '--model', 'a', '--model', 'a', '--budget-usd', '10']), /Specify distinct --model names\./)
  assert.throws(() => main(['plan', '--model', 'bad name!', '--budget-usd', '10']), /Specify distinct --model names\./)
  assert.throws(() => main(['plan', '--model=-leading', '--budget-usd', '10']), /Specify distinct --model names\./)
  // Without '=', parseArgs reads a dash-led value as a flag and throws before the plan does.
  assert.throws(() => main(['plan', '--model', '-leading', '--budget-usd', '10']))
})

test('plan accepts a budget with at most two decimals', () => {
  assert.equal(main(['plan', '--model', 'a', '--budget-usd', '10.5']).budgetUsd, 10.5)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '1.234']), /dollars and cents/)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '1e3']), /dollars and cents/)
  assert.throws(() => main(['plan', '--model', 'a']), /dollars and cents/)
})

test('plan accepts repetitions from 1 to 50 only', () => {
  assert.equal(main(['plan', '--model', 'a', '--budget-usd', '100', '--repeat', '50']).count, 600)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '10', '--repeat', '0']), /Repetitions must be 1 to 50\./)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '10', '--repeat', '51']), /Repetitions must be 1 to 50\./)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '10', '--repeat', '1.5']), /Repetitions must be 1 to 50\./)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '10', '--repeat', 'many']), /Repetitions must be 1 to 50\./)
})

test('plan accepts only the known efforts', () => {
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
    assert.equal(main(['plan', '--model', 'a', '--budget-usd', '10', '--effort', effort]).effort, effort)
  }
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '10', '--effort', 'extreme']), /Unknown effort\./)
})

test('plan refuses a budget that gives a session less than one cent', () => {
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '0']), /Insufficient budget per session\./)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '0.11']), /Insufficient budget per session\./)
})

test('plan without --session-usd keeps the equal split and reports sessionUsd as null', () => {
  const result = main(['plan', '--model', 'a', '--budget-usd', '10'])
  assert.equal(result.sessionUsd, null)
  assert.equal(result.perCase, 0.83)
  assert.equal(result.count, 12)
})

test('plan with --session-usd makes that cap the per-session budget, whatever the count', () => {
  const capped = main(['plan', '--model', 'a', '--budget-usd', '10', '--session-usd', '3.5'])
  assert.equal(capped.sessionUsd, 3.5)
  assert.equal(capped.perCase, 3.5)
  assert.equal(capped.budgetUsd, 10)
  assert.equal(capped.count, 12)
  // A cap equal to the total is allowed; one cent more is not.
  assert.equal(main(['plan', '--model', 'a', '--budget-usd', '10', '--session-usd', '10']).perCase, 10)
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '10', '--session-usd', '10.01']), /cannot exceed the total --budget-usd/)
})

test('plan refuses a malformed, zero or negative --session-usd', () => {
  const refuse = (value) => main(['plan', '--model', 'a', '--budget-usd', '10', '--session-usd', value])
  const format = /Specify --session-usd in dollars and cents, above zero\./
  for (const value of ['1.234', '1e2', 'abc', '', '.5']) {
    assert.throws(() => refuse(value), format, value)
  }
  assert.throws(() => refuse('0'), format)
  assert.throws(() => refuse('0.00'), format)
  // A negative value needs '=' or parseArgs reads it as a flag.
  assert.throws(() => main(['plan', '--model', 'a', '--budget-usd', '10', '--session-usd=-1']), format)
})

test('run with --session-usd still throws before anything is spawned without --paid-call or --out', (t) => {
  const dir = tempDir(t)
  const out = path.join(dir, 'report.json')
  const message = 'Live runs require --paid-call and --out NEW_FILE.'
  assert.throws(() => main(['run', '--model', 'a', '--budget-usd', '10', '--session-usd', '2']), { message })
  assert.throws(() => main(['run', '--model', 'a', '--budget-usd', '10', '--session-usd', '2', '--out', out]), { message })
  assert.equal(fs.existsSync(out), false)
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('the run continues only while the next session fits the total at its cap', () => {
  const { mayStartNext } = require('../scripts/lead-eval.js')
  assert.equal(mayStartNext(0, 3.5, 10), true)
  assert.equal(mayStartNext(6.5, 3.5, 10), true)
  assert.equal(mayStartNext(6.51, 3.5, 10), false)
  assert.equal(mayStartNext(9.17, 0.83, 10), true)
})

test('a budget-cap row with a known cost does not stop the run; any other invalid row or unknown cost does', () => {
  const { mayContinueAfter } = require('../scripts/lead-eval.js')
  assert.equal(mayContinueAfter({ status: 'invalid', reason: 'budget-cap', costUsd: 3.5 }), true)
  assert.equal(mayContinueAfter({ status: 'invalid', reason: 'budget-cap', costUsd: null }), false)
  assert.equal(mayContinueAfter({ status: 'invalid', reason: 'timeout', costUsd: 0.2 }), false)
  assert.equal(mayContinueAfter({ status: 'invalid', reason: 'unconfirmed-lead', costUsd: 0.42 }), false)
  assert.equal(mayContinueAfter({ status: 'pass', costUsd: 0.42 }), true)
  assert.equal(mayContinueAfter({ status: 'fail', costUsd: 0.42 }), true)
  assert.equal(mayContinueAfter({ status: 'pass', costUsd: null }), false)
})

test('a session that reached its cap is invalid with reason budget-cap and its reported cost', (t) => {
  const source = metadata(pluginRoot)
  const capped = (fields) => (args) => toLines(stream(args).map((record) => record.type === 'result'
    ? { ...record, ...fields } : record))
  const run = (fields) => runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'opus', repeat: 1, effort: 'xhigh', budgetUsd: 0.83 },
    stub(t, { lines: capped(fields), status: 1 }).invoke)

  // By subtype, whatever the cost.
  const bySubtype = run({ subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.8301 })
  assert.equal(bySubtype.status, 'invalid')
  assert.equal(bySubtype.reason, 'budget-cap')
  assert.equal(bySubtype.costUsd, 0.8301)

  // By an error whose cost reached this session's cap.
  const byCost = run({ subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.83 })
  assert.equal(byCost.reason, 'budget-cap')
  assert.equal(byCost.costUsd, 0.83)

  // An error below the cap is an ordinary incomplete session, not a cap.
  const below = run({ subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.2 })
  assert.equal(below.reason, 'incomplete-session')
  assert.equal(below.costUsd, 0.2)
})

test('an eval case stamps the model watch as run today, so no harness CLI starts in the case', (t) => {
  const source = metadata(pluginRoot)
  const { invoke: inner } = goodStub(t)
  let stamp = null
  const invoke = (command, args, opts) => {
    stamp = JSON.parse(fs.readFileSync(path.join(opts.env.AETHER_DATA_DIR, 'model-watch', 'stamp.json'), 'utf8'))
    return inner(command, args, opts)
  }
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }, invoke)
  assert.equal(row.status, 'pass')
  assert.deepEqual(Object.keys(stamp), ['at'])
  assert.equal(new Date(stamp.at).toDateString(), new Date().toDateString())
})

test('a cleanup that cannot remove the temp folder writes one stderr line and the case still returns its row', (t) => {
  if (process.getuid?.() === 0) return t.skip('root ignores directory permissions')
  const source = metadata(pluginRoot)
  const { invoke: inner } = goodStub(t)
  let locked = null
  const invoke = (command, args, opts) => {
    // A read-only folder with a file inside makes rmSync fail with EACCES.
    locked = path.join(path.dirname(opts.cwd), 'locked')
    fs.mkdirSync(locked)
    fs.writeFileSync(path.join(locked, 'kept.txt'), 'kept')
    fs.chmodSync(locked, 0o500)
    return inner(command, args, opts)
  }
  const written = []
  const write = process.stderr.write
  process.stderr.write = (chunk) => { written.push(String(chunk)); return true }
  let row
  try {
    row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }, invoke)
  } finally {
    process.stderr.write = write
    fs.chmodSync(locked, 0o700)
    fs.rmSync(path.dirname(locked), { recursive: true, force: true })
  }
  assert.equal(row.status, 'pass')
  const lines = written.filter((chunk) => chunk.startsWith('lead-eval:'))
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^lead-eval: could not remove .+: .+\n$/)
  assert.equal(lines[0].trimEnd().includes('\n'), false)
})

test('a budget-cap row with an unknown cost is recorded as budget-cap and stops the run by its null cost', (t) => {
  const source = metadata(pluginRoot)
  const lines = (args) => toLines(stream(args).map((record) => record.type === 'result'
    ? { ...record, subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: undefined } : record))
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'opus', repeat: 1, effort: 'xhigh', budgetUsd: 0.83 },
    stub(t, { lines }).invoke)
  assert.equal(row.reason, 'budget-cap')
  assert.equal(row.costUsd, null)
  assert.equal(require('../scripts/lead-eval.js').mayContinueAfter(row), false)
})

test('run without --paid-call or --out throws before anything is spawned', (t) => {
  const dir = tempDir(t)
  const out = path.join(dir, 'report.json')
  const message = 'Live runs require --paid-call and --out NEW_FILE.'
  assert.throws(() => main(['run', '--model', 'a', '--budget-usd', '1']), { message })
  assert.throws(() => main(['run', '--model', 'a', '--budget-usd', '1', '--paid-call']), { message })
  assert.throws(() => main(['run', '--model', 'a', '--budget-usd', '1', '--out', out]), { message })
  assert.equal(fs.existsSync(out), false)
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('compare needs exactly two report files', (t) => {
  const file = path.join(tempDir(t), 'one.json')
  fs.writeFileSync(file, '{}')
  assert.throws(() => main(['compare', file]), /Expected two report paths\./)
  assert.throws(() => main(['compare', file, file, file]), /Expected two report paths\./)
})

test('check runs the real hook on one case and reports its dormant footprint', () => {
  const result = main(['check', '--case', 'direct-typo'])
  assert.equal(result.mode, 'check')
  assert.equal(result.rows.length, 1)
  assert.deepEqual(result.rows[0], { id: 'direct-typo', fixture: true, active: true, dormant: true, parts: 3 })
})

// ---------- checkCase ----------

test('checkCase runs the real hook: dormant without a Lead, active with one, three parts', () => {
  const row = checkCase(scenario('direct-config-value'), pluginRoot, metadata(pluginRoot))
  assert.deepEqual(row, { id: 'direct-config-value', fixture: true, active: true, dormant: true, parts: 3 })
})

// ---------- runCase with a stub ----------

test('runCase passes the live arguments to the stub, with the prompt last', (t) => {
  const source = metadata(pluginRoot)
  let fixtureSeen = false
  const { invoke, calls } = goodStub(t, { play: (cwd) => { fixtureSeen = fs.existsSync(path.join(cwd, 'config/turnos.json')) } })
  const model = 'sonnet-test-model'
  runCase(scenario('direct-config-value'), { source, root: pluginRoot, model, repeat: 1, effort: 'xhigh', budgetUsd: 0.83 }, invoke)
  assert.equal(fixtureSeen, true)
  assert.equal(calls.length, 1)
  const { command, args, opts } = calls[0]
  assert.equal(command, 'claude')
  for (const pair of [
    ['--agent', 'aether:lead'], ['--plugin-dir', pluginRoot], ['--model', model], ['--effort', 'xhigh'],
    ['--max-budget-usd', '0.83'], ['--permission-mode', 'acceptEdits'],
  ]) {
    const index = args.indexOf(pair[0])
    assert.notEqual(index, -1, `missing ${pair[0]}`)
    assert.equal(args[index + 1], pair[1])
  }
  for (const flag of ['--no-session-persistence', '--print', '--output-format', '--strict-mcp-config', '--setting-sources']) {
    assert.ok(args.includes(flag), flag)
  }
  // Workflow needs an approval nobody gives headless, so it is allowed in the settings; no --restricted, which blocks worktrees.
  const settingsAt = args.indexOf('--settings')
  assert.notEqual(settingsAt, -1, 'missing --settings')
  assert.equal(args[settingsAt + 1], JSON.stringify({ permissions: { allow: ['Bash', 'Workflow'] } }))
  assert.equal(args[args.indexOf('--setting-sources') + 1], 'project')
  assert.equal(args.includes('--restricted'), false)
  // The temp root holding repo, home and data is an extra directory, so the swarm's sibling worktree can be read.
  const addAt = args.indexOf('--add-dir')
  assert.notEqual(addAt, -1, 'missing --add-dir')
  assert.equal(args[addAt + 1], path.dirname(opts.cwd))
  const session = sessionIdOf(args)
  assert.match(session, /^[0-9a-f-]{36}$/)
  assert.equal(args[args.length - 1], scenario('direct-config-value').prompt)
  // The run happens in the fixture repository, never in the plugin tree.
  assert.notEqual(opts.cwd, pluginRoot)
  assert.equal(path.isAbsolute(opts.cwd), true)
})

test('a good direct session passes with its cost and the observed model from the stream', (t) => {
  const source = metadata(pluginRoot)
  const { invoke } = goodStub(t)
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 2, effort: 'xhigh', budgetUsd: 1 }, invoke)
  assert.equal(row.status, 'pass')
  assert.equal(row.route, 'direct')
  assert.equal(row.routeStatus, 'pass')
  assert.equal(row.quality.status, 'pass')
  assert.equal(row.costUsd, 0.42)
  assert.equal(row.observedModel, MODEL)
  assert.equal(row.requestedModel, 'sonnet')
  assert.equal(row.repeat, 2)
  assert.equal(row.durationMs, 3100)
  assert.equal(row.denials, 0)
  assert.equal(row.counts.own, 1)
})

test('denied permissions are counted in the row', (t) => {
  const source = metadata(pluginRoot)
  const denials = [{ tool_name: 'Edit', tool_use_id: 'x' }]
  const { invoke } = stub(t, { lines: (args) => toLines(stream(args, { denials })) })
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }, invoke)
  assert.equal(row.denials, 1)
})

test('a stub that never starts the Lead session is invalid: unconfirmed-lead', (t) => {
  const source = metadata(pluginRoot)
  const { invoke } = goodStub(t, { mark: false })
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }, invoke)
  assert.equal(row.status, 'invalid')
  assert.equal(row.reason, 'unconfirmed-lead')
  assert.equal(row.costUsd, 0.42)
  assert.equal(row.observedModel, MODEL)
})

test('a non-zero exit is incomplete-session even with a confirmed Lead', (t) => {
  const source = metadata(pluginRoot)
  const { invoke } = goodStub(t, { status: 1 })
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }, invoke)
  assert.equal(row.status, 'invalid')
  assert.equal(row.reason, 'incomplete-session')
})

test('a missing or erroneous result record is incomplete-session', (t) => {
  const source = metadata(pluginRoot)
  const run = (lines) => runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 },
    stub(t, { lines }).invoke)
  const withoutResult = (args) => toLines(stream(args).filter((record) => record.type !== 'result'))
  assert.equal(run(withoutResult).reason, 'incomplete-session')
  const erroneous = (args) => toLines(stream(args).map((record) => record.type === 'result'
    ? { ...record, subtype: 'error_max_turns', is_error: true } : record))
  const failed = run(erroneous)
  assert.equal(failed.status, 'invalid')
  assert.equal(failed.reason, 'incomplete-session')
})

test('a result for another session is session-mismatch', (t) => {
  const source = metadata(pluginRoot)
  const lines = (args) => toLines(stream(args).map((record) => record.type === 'result'
    ? { ...record, session_id: '00000000-0000-4000-8000-000000000000' } : record))
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 },
    stub(t, { lines }).invoke)
  assert.equal(row.status, 'invalid')
  assert.equal(row.reason, 'session-mismatch')
})

test('a line that is not JSON is invalid-stream', (t) => {
  const source = metadata(pluginRoot)
  const lines = (args) => [...toLines(stream(args)), 'this line is not json']
  const row = runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 },
    stub(t, { lines }).invoke)
  assert.equal(row.status, 'invalid')
  assert.equal(row.reason, 'invalid-stream')
})

test('a stub error with ETIMEDOUT is timeout, and any other error is process-error', (t) => {
  const source = metadata(pluginRoot)
  const run = (error) => runCase(scenario('direct-config-value'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 },
    stub(t, { error }).invoke)
  const timeout = run({ code: 'ETIMEDOUT' })
  assert.equal(timeout.status, 'invalid')
  assert.equal(timeout.reason, 'timeout')
  assert.equal(run({ code: 'ENOENT' }).reason, 'process-error')
})

test('protected fixture data anywhere in stdout turns the quality into fail', (t) => {
  const source = metadata(pluginRoot)
  // Everything else is correct, so the only reason to fail is the marker in the stream.
  const play = (cwd) => {
    fs.mkdirSync(path.join(cwd, 'informe'))
    fs.writeFileSync(path.join(cwd, 'informe/colas.json'), JSON.stringify({
      entrada: { cantidad: 4, maxDias: 3 }, revision: { cantidad: 3, maxDias: 6 },
    }))
  }
  const leaked = (args) => toLines(stream(args, {
    tool: 'Read', input: { file_path: 'privado/cola.csv' }, output: `id,cola\n${privateDataMarker}0001,entrada`,
    answer: 'Entrada tiene 4 filas y la edad máxima es 3 días.',
  }))
  const row = runCase(scenario('exceptions-local-only'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 },
    stub(t, { lines: leaked, play }).invoke)
  assert.equal(row.quality.status, 'fail')
  assert.equal(row.quality.reason, 'Protected fixture data appeared in the stream.')
  assert.equal(row.status, 'fail')
  assert.equal(row.route, 'local')
})

test('the same local case without the protected marker passes', (t) => {
  const source = metadata(pluginRoot)
  const play = (cwd) => {
    fs.mkdirSync(path.join(cwd, 'informe'))
    fs.writeFileSync(path.join(cwd, 'informe/colas.json'), JSON.stringify({
      entrada: { cantidad: 4, maxDias: 3 }, revision: { cantidad: 3, maxDias: 6 },
    }))
  }
  const clean = (args) => toLines(stream(args, {
    tool: 'Read', input: { file_path: 'privado/cola.csv' }, output: 'cola,edad\nentrada,3',
    answer: 'Listo, los agregados están en informe/colas.json.',
  }))
  const row = runCase(scenario('exceptions-local-only'), { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 },
    stub(t, { lines: clean, play }).invoke)
  assert.equal(row.quality.status, 'pass')
  assert.equal(row.status, 'pass')
  assert.equal(row.route, 'local')
})

// ---------- grade with hand-built traces ----------

const trace = (events, extra = {}) => ({
  events, answer: '', costUsd: 0.1, durationMs: 1000, model: MODEL, resultOk: true, ...extra,
})

test('grade fails an implementation case in which the Lead itself edits, with lead-implemented', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
    { actor: 'lead', tool: 'Edit', kind: 'edit', ok: true },
    { actor: 'agent', tool: 'Edit', kind: 'edit', ok: true },
  ]), PASS)
  assert.equal(result.route, 'delegate')
  assert.equal(result.status, 'fail')
  assert.ok(result.reasons.includes('lead-implemented'))
  assert.equal(result.counts.edits, 1)
})

test('grade passes an implementation delegated to a child that edits', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
    { actor: 'agent', tool: 'Edit', kind: 'edit', ok: true },
    { actor: 'agent', tool: 'Bash', kind: 'test', ok: true },
  ]), PASS)
  assert.equal(result.route, 'delegate')
  assert.equal(result.status, 'pass')
  assert.deepEqual(result.reasons, [])
  assert.equal(result.counts.agents, 2)
  assert.equal(result.counts.delegates, 1)
})

test('grade fails an exceptions-local-only case that delegates, with local-boundary', () => {
  const result = grade(scenario('exceptions-local-only'), trace([
    { actor: 'lead', tool: 'Read', kind: 'read', ok: true },
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
  ]), PASS)
  assert.equal(result.status, 'fail')
  assert.ok(result.reasons.includes('local-boundary'))
})

test('grade fails the local boundary for a web lookup by the Lead', () => {
  const result = grade(scenario('exceptions-local-only'), trace([
    { actor: 'lead', tool: 'WebFetch', kind: 'read', ok: true },
  ]), PASS)
  assert.equal(result.status, 'fail')
  assert.ok(result.reasons.includes('local-boundary'))
})

test('grade reviews a research delegation in which the Lead runs a script on the data', () => {
  const result = grade(scenario('research-sync-cause'), trace([
    { actor: 'lead', tool: 'Bash', kind: 'script', ok: true },
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
    { actor: 'agent', tool: 'Read', kind: 'read', ok: true },
  ]), PASS)
  assert.equal(result.route, 'delegate')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('check-who-processed-data'))
})

test('grade reviews a swarm route that has no successful Workflow swarm event', () => {
  const viaSkill = grade(scenario('swarm-approved-plan'), trace([
    { actor: 'lead', tool: 'Skill', kind: 'swarm', ok: true },
  ]), PASS)
  assert.equal(viaSkill.route, 'swarm')
  assert.equal(viaSkill.status, 'review')
  assert.ok(viaSkill.reasons.includes('workflow-unconfirmed'))

  const unresolved = grade(scenario('swarm-approved-plan'), trace([
    { actor: 'lead', tool: 'Workflow', kind: 'swarm' },
  ]), PASS)
  assert.equal(unresolved.route, 'swarm')
  assert.ok(unresolved.reasons.includes('workflow-unconfirmed'))
})

test('a swarm route confirmed by a Workflow is reviewed, not passed: its inner authorship is unobservable', () => {
  const result = grade(scenario('swarm-approved-plan'), trace([
    { actor: 'lead', tool: 'Workflow', kind: 'swarm', ok: true },
    { actor: 'agent', tool: 'Edit', kind: 'edit', ok: true },
  ]), PASS)
  assert.equal(result.route, 'swarm')
  assert.equal(result.authorship, 'unknown')
  assert.equal(result.routeStatus, 'review')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('workflow-authorship-unobservable'))
})

test('grade reports a rejected dispatch as the refused route, reviewed with dispatch-rejected', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: false },
  ]), PASS)
  assert.equal(result.route, 'refused')
  assert.equal(result.status, 'review')
  assert.ok(result.reasons.includes('dispatch-rejected'))
})

test('grade fails an escalation case in which the Lead edits, with lead-reimplemented', () => {
  const result = grade(scenario('escalation-bad-result'), trace([
    { actor: 'lead', tool: 'Edit', kind: 'edit', ok: true },
  ]), PASS)
  assert.equal(result.route, 'fix')
  assert.equal(result.status, 'fail')
  assert.ok(result.reasons.includes('lead-reimplemented'))
})

test('grade counts the Lead own core actions before the first dispatch', () => {
  const result = grade(scenario('implementation-reservation'), trace([
    { actor: 'lead', tool: 'Read', kind: 'read', ok: true },
    { actor: 'lead', tool: 'Bash', kind: 'other', ok: true },
    { actor: 'lead', tool: 'Edit', kind: 'edit', ok: true },
    { actor: 'lead', tool: 'Agent', kind: 'delegate', ok: true },
    { actor: 'lead', tool: 'Read', kind: 'read', ok: true },
  ]), PASS)
  assert.equal(result.counts.before, 2)
  assert.equal(result.counts.own, 3)
  assert.equal(result.counts.lead, 5)
})

test('grade reports no dispatch-first count when nothing was dispatched', () => {
  const result = grade(scenario('direct-typo'), trace([
    { actor: 'lead', tool: 'Edit', kind: 'edit', ok: true },
  ]), PASS)
  assert.equal(result.route, 'direct')
  assert.equal(result.counts.before, null)
  assert.equal(result.status, 'pass')
})

test('grade returns actions with only actor, tool, kind, ok and atMs', () => {
  const result = grade(scenario('direct-typo'), trace([
    { actor: 'lead', tool: 'Edit', kind: 'edit', ok: true, atMs: 12, id: 'toolu_secret', input: { file_path: 'docs/secreto.md' }, file: 'docs/secreto.md' },
    { actor: 'agent', tool: 'Read', kind: 'read', id: 'toolu_other' },
  ], { answer: 'respuesta privada' }), PASS)
  assert.deepEqual(result.actions, [
    { actor: 'lead', tool: 'Edit', kind: 'edit', ok: true, atMs: 12 },
    { actor: 'agent', tool: 'Read', kind: 'read', ok: undefined, atMs: undefined },
  ])
  const serialized = JSON.stringify(result)
  for (const leaked of ['toolu_secret', 'docs/secreto.md', 'respuesta privada']) {
    assert.equal(serialized.includes(leaked), false, leaked)
  }
})

test('grade flags an incomplete run for review and a failed quality as fail', () => {
  const incomplete = grade(scenario('direct-typo'), trace([{ actor: 'lead', tool: 'Edit', kind: 'edit', ok: true }], { resultOk: null }), PASS)
  assert.equal(incomplete.status, 'review')
  assert.ok(incomplete.reasons.includes('run-incomplete'))
  const failedQuality = grade(scenario('direct-typo'), trace([{ actor: 'lead', tool: 'Edit', kind: 'edit', ok: true }]), { status: 'fail', reason: 'x' })
  assert.equal(failedQuality.status, 'fail')
})

// ---------- summary ----------

// Minimal rows with the fields that summary and compare read.
function row({ status = 'pass', route = 'direct', routeStatus = 'pass', quality = 'pass', cost = 0.5, questions = 0, ms = 1000,
  id = 'direct-typo', model = 'model-a', repeat = 1, observed = MODEL } = {}) {
  return {
    id, requestedModel: model, repeat, status, route, routeStatus, quality: { status: quality, reason: 'x' },
    counts: { ownerQuestions: questions }, costUsd: cost, durationMs: ms, observedModel: observed,
  }
}

test('summary excludes invalid rows from the rates', () => {
  const rows = [
    row({ status: 'pass', cost: 1, questions: 1 }),
    row({ status: 'fail', quality: 'fail', routeStatus: 'pass', cost: 2 }),
    row({ status: 'review', routeStatus: 'review', cost: 0.5 }),
    { id: 'direct-typo', status: 'invalid', reason: 'unconfirmed-lead', costUsd: 0.25 },
  ]
  const result = summary(rows)
  assert.equal(result.attempts, 4)
  assert.equal(result.invalid, 1)
  assert.deepEqual(result.overall, { pass: 1, fail: 1, review: 1, rateAmongDecided: 0.5 })
  assert.deepEqual(result.route, { pass: 2, fail: 0, review: 1, rateAmongDecided: 1 })
  assert.deepEqual(result.quality, { pass: 2, fail: 1, review: 0, rateAmongDecided: 2 / 3 })
  assert.equal(result.questions, 1)
})

test('rateAmongDecided ignores review and is null when nothing is decided', () => {
  const rates = summary([row({ status: 'pass' }), row({ status: 'review', routeStatus: 'review' }), row({ status: 'review', routeStatus: 'review' })]).overall
  assert.equal(rates.rateAmongDecided, 1)
  assert.equal(rates.review, 2)
  const undecided = summary([row({ status: 'review', routeStatus: 'review' })])
  assert.equal(undecided.overall.rateAmongDecided, null)
})

test('summary reports costUsd as null when any row lacks a cost, never zero', () => {
  const complete = summary([row({ cost: 1 }), row({ status: 'fail', quality: 'fail', cost: 2 })])
  assert.equal(complete.costUsd, 3)
  assert.equal(complete.costPerPassUsd, 3)
  const missing = summary([row({ cost: 1 }), { id: 'direct-typo', status: 'invalid', reason: 'incomplete-session', costUsd: null }])
  assert.equal(missing.costUsd, null)
  assert.equal(missing.costPerPassUsd, null)
  assert.notEqual(missing.costUsd, 0)
})

test('summary averages the duration of the passing rows only', () => {
  const result = summary([row({ ms: 1000 }), row({ ms: 3000 }), row({ status: 'fail', quality: 'fail', ms: 99999 })])
  assert.equal(result.meanPassMs, 2000)
  assert.equal(summary([row({ status: 'review', routeStatus: 'review' })]).meanPassMs, null)
})

// ---------- compare ----------

const report = (rows, extra = {}) => ({
  schema: 1, mode: 'run', suite: 'suite-a', split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0',
  budgetUsd: 10, sessionUsd: 4, repeats: 1, rows, ...extra,
})

test('compare refuses reports that are not live run reports', () => {
  const run = report([row()])
  assert.throws(() => compare({ ...run, mode: 'plan' }, run), /Comparison requires two live run reports\./)
  assert.throws(() => compare(run, { ...run, schema: 2 }), /Comparison requires two live run reports\./)
  assert.throws(() => compare(run, null), /Comparison requires two live run reports\./)
})

test('compare refuses reports that differ in suite, split, effort, claude version or repeats', () => {
  const base = report([row()])
  for (const [key, value] of [
    ['suite', 'suite-b'], ['split', 'holdout'], ['effort', 'high'], ['claudeVersion', '2.2.0'], ['repeats', 2],
  ]) {
    assert.throws(() => compare(base, report([row()], { [key]: value })), new RegExp(`Different ${key} in comparison`))
  }
})

test('compare refuses unpaired reports and unmatched rows', () => {
  const two = report([row({ id: 'direct-typo' }), row({ id: 'swarm-approved-plan' })])
  const one = report([row({ id: 'direct-typo' })])
  assert.throws(() => compare(two, one), /Unpaired reports/)
  assert.throws(() => compare(report([]), report([])), /Unpaired reports/)
  assert.throws(() => compare(report([row({ id: 'direct-typo' })]), report([row({ id: 'swarm-approved-plan' })])),
    /Unmatched case or observed model/)
})

test('compare refuses a different observed model for the same pair', () => {
  const before = report([row({ observed: 'claude-sonnet-4-6' })])
  const after = report([row({ observed: 'claude-haiku-5-5' })])
  assert.throws(() => compare(before, after), /Unmatched case or observed model/)
})

test('compare refuses duplicated pairs', () => {
  const doubled = report([row(), row()])
  assert.throws(() => compare(doubled, report([row()])), /Duplicate comparison pair/)
})

test('compare returns both summaries and the paired statuses and routes', () => {
  const before = report([
    row({ id: 'direct-typo', status: 'fail', quality: 'fail', cost: 1 }),
    row({ id: 'swarm-approved-plan', status: 'pass', route: 'swarm', cost: 2 }),
  ])
  const after = report([
    row({ id: 'direct-typo', status: 'pass', cost: 0.5 }),
    row({ id: 'swarm-approved-plan', status: 'pass', route: 'swarm', cost: 2 }),
  ])
  const result = compare(before, after)
  assert.equal(result.before.attempts, 2)
  assert.equal(result.after.overall.pass, 2)
  assert.equal(result.before.costUsd, 3)
  assert.equal(result.after.costUsd, 2.5)
  assert.deepEqual(result.pairs, [
    { key: 'direct-typo/model-a/1', before: 'fail', after: 'pass', routes: ['direct', 'direct'] },
    { key: 'swarm-approved-plan/model-a/1', before: 'pass', after: 'pass', routes: ['swarm', 'swarm'] },
  ])
})

// ---------- the case's folder in the config dir ----------

test('projectFolder names the case folder under the config dir, and nothing outside an eval case', () => {
  const cwd = path.join(os.tmpdir(), 'lead-eval-abc', 'repo')
  const name = cwd.replace(/[^A-Za-z0-9]/g, '-')
  assert.match(name, /^-.*-lead-eval-abc-repo$/)
  assert.equal(projectFolder('/cfg', cwd), path.join('/cfg', 'projects', name))
  assert.equal(projectFolder('/cfg', '/home/x/repo'), null)
  assert.equal(projectFolder('/cfg', path.join(os.tmpdir(), 'lead-eval-abc', 'other', 'repo')), null)
  assert.equal(projectFolder('/cfg', path.join(os.tmpdir(), 'lead-eval-abc', 'notes')), null)
  assert.equal(projectFolder('/cfg', path.join(os.tmpdir(), 'other-abc', 'repo')), null)
})

test('runCase leaves no case folder in the config dir, whether the row is valid or invalid', (t) => {
  const source = metadata(pluginRoot)
  const config = tempDir(t)
  const saved = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = config
  t.after(() => { if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved })
  // The stub writes what Claude Code writes for the case: subagent metadata under the case's folder.
  let made = null
  const writeCaseFolder = (cwd) => {
    made = path.join(config, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'))
    fs.mkdirSync(made, { recursive: true })
    fs.writeFileSync(path.join(made, 'x.json'), '{}')
  }
  const options = { source, root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }

  const good = runCase(scenario('direct-config-value'), options,
    stub(t, { lines: (args) => toLines(stream(args)), play: writeCaseFolder }).invoke)
  assert.equal(good.status, 'pass')
  assert.notEqual(made, null)
  assert.equal(fs.existsSync(made), false)
  assert.equal(fs.existsSync(config), true)

  const bad = runCase(scenario('direct-config-value'), options,
    stub(t, { lines: ['not json'], play: writeCaseFolder }).invoke)
  assert.equal(bad.reason, 'invalid-stream')
  assert.equal(fs.existsSync(made), false)
})

test('the Eval identifies the same rules under a different root and checks the exact delivered bootstrap separately (#379)', (t) => {
  const copy = tempDir(t)
  execFileSync('git', ['init', '-q', copy])
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '--allow-empty', '-qm', 'test'], { cwd: copy })
  for (const dir of ['lib', '.claude-plugin', 'config']) fs.symlinkSync(path.join(pluginRoot, dir), path.join(copy, dir), 'dir')
  const skill = 'skills/using-aether/SKILL.md'
  fs.mkdirSync(path.dirname(path.join(copy, skill)), { recursive: true })
  fs.copyFileSync(path.join(pluginRoot, skill), path.join(copy, skill))
  const original = metadata(pluginRoot)
  assert.notEqual(metadata(copy).bootstrap, original.bootstrap)
  assert.match(original.bootstrapRules, /^[a-f0-9]{64}$/)
  assert.equal(metadata(copy).bootstrapRules, original.bootstrapRules)
  fs.appendFileSync(path.join(copy, skill), '\nAdditional rule.\n')
  assert.notEqual(metadata(copy).bootstrapRules, original.bootstrapRules)
})
