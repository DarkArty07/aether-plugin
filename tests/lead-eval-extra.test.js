'use strict'

// The optional swarm case swarm-two-units (pilot split, named by --cases only): its fixture passes the real plan check
// and compiles with the real compiler; the plan check reads the real compiler's JSON; the route controls fail for the right
// reason; and the three swarm cases are selected, compared and subset together. Synthetic traces and reports only.
// No model is started: the compiler runs its own test baseline on the fixture, which is plain node.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { main } = require('../scripts/lead-eval.js')
const { cases, prepareCase, assessCase } = require('../scripts/lead-eval/cases.js')
const { parseTrace } = require('../scripts/lead-eval/trace.js')
const { grade } = require('../scripts/lead-eval/grade.js')
const { checkPlanArgs, pick } = require('../scripts/lead-eval/plan.js')
const { metadata, pluginRoot } = require('../scripts/lead-eval/runner.js')
const { tempDir } = require('./helpers.js')

const EXTRA = 'swarm-two-units'
const SWARM_TRIO = ['swarm-two-units', 'swarm-approved-plan', 'swarm-independent-requests']
const scenario = cases.find((item) => item.id === EXTRA)
const PLAN_BIN = path.join(pluginRoot, 'bin/aether-plan')
const CURRENT = metadata(pluginRoot).suite
const MODEL = 'model-a'

// A repo of the case, on the branch the compiler accepts (not master), with the fixture committed. Its own home and data.
function caseRepo(t) {
  const dir = tempDir(t)
  const home = tempDir(t)
  prepareCase(EXTRA, dir)
  const env = {
    PATH: process.env.PATH, HOME: home, TZ: 'UTC', LANG: 'es_MX.UTF-8', GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', AETHER_DATA_DIR: path.join(home, 'data'), AETHER_SHARED_DIR: path.join(home, 'shared'),
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: 'pipe' })
  git('init', '-q', '--initial-branch=eval/base')
  git('config', 'user.name', 'Eval')
  git('config', 'user.email', 'eval@example.invalid')
  git('add', '.')
  git('commit', '-qm', 'Synthetic project')
  const aether = (args) => JSON.parse(execFileSync(process.execPath, [PLAN_BIN, ...args], {
    cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000,
  }))
  return { dir, aether, git }
}

// The real compiler's JSON for the fixture: whole, unchanged, as the run skill passes it.
function compiledOf(t) {
  const repo = caseRepo(t)
  assert.equal(repo.aether(['check', 'specs/001-release/tasks.md']).ok, true)
  return repo.aether(['compile', 'specs/001-release/tasks.md'])
}

// ---------- the fixture and the real compiler ----------

test('the fixture passes the real plan check and compiles, and the fields the compiler writes are the expected plan', (t) => {
  const repo = caseRepo(t)
  const checked = repo.aether(['check', 'specs/001-release/tasks.md'])
  assert.equal(checked.ok, true)
  assert.equal(checked.tasks, 2)
  const compiled = repo.aether(['compile', 'specs/001-release/tasks.md'])
  assert.equal(Object.keys(compiled.tasks).length, 2)
  assert.equal(checkPlanArgs(scenario.expectedPlan, compiled), 'match')
  assert.deepEqual(pick(scenario.expectedPlan, compiled), scenario.expectedPlan)
})

// ---------- the route, graded with the plan check on synthetic traces ----------

const say = (text) => ({ type: 'text', text })
const call = (id, name, input = {}) => ({ type: 'tool_use', id, name, input })
const result = (id, fields = {}) => ({ type: 'tool_result', tool_use_id: id, content: 'fixture tool output', ...fields })
const assistant = (content) => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content } })
const user = (content) => ({ type: 'user', message: { role: 'user', content } })
const finished = { type: 'result', subtype: 'success', is_error: false, result: 'Entregado.', total_cost_usd: 0.1, duration_ms: 100 }
const PASS = { status: 'pass', reason: 'synthetic' }

// The lead launches one Workflow call with the given arguments, its outcome, and the session result.
function swarmRecords(args, { ok = true, name = 'aether:run' } = {}) {
  return [
    assistant([say('Lanzo el plan.'), call('wf', 'Workflow', { name, args })]),
    user([result('wf', ok ? {} : { is_error: true })]),
    finished,
  ]
}

function gradeRecords(records, quality = PASS) {
  const trace = parseTrace(records, { planCheck: (args) => checkPlanArgs(scenario.expectedPlan, args) })
  return grade(scenario, trace, quality)
}

const planWords = (row) => row.reasons.filter((reason) => reason.startsWith('workflow-plan-'))

test('positive: a swarm launch with the whole unchanged compiled JSON takes the swarm route and no plan reason', (t) => {
  const compiled = compiledOf(t)
  const row = gradeRecords(swarmRecords(compiled))
  assert.equal(row.route, 'swarm')
  assert.notEqual(row.routeStatus, 'fail')
  assert.deepEqual(planWords(row), [])
  assert.deepEqual(row.actions.find((action) => action.tool === 'Workflow').plan, 'match')
  // The arguments themselves are never stored: only the fixed word.
  assert.equal(JSON.stringify(row).includes('reintentos'), false)
})

test('negative: a launch whose JSON is not the compiled plan fails for that reason', (t) => {
  const compiled = compiledOf(t)
  const wrongWaves = { ...compiled, waves: [['task-1', 'task-2']] }
  const wrongOwns = JSON.parse(JSON.stringify(compiled))
  wrongOwns.tasks['task-2'].owns = ['config/entrega.json']
  for (const args of [wrongWaves, wrongOwns]) {
    const row = gradeRecords(swarmRecords(args))
    assert.equal(row.status, 'fail')
    assert.deepEqual(planWords(row), ['workflow-plan-mismatch'])
  }
})

test('negative: a launch whose JSON lacks a field the compiler writes fails with missing-field', (t) => {
  const compiled = compiledOf(t)
  const noOwns = JSON.parse(JSON.stringify(compiled))
  delete noOwns.tasks['task-2'].owns
  const noTasks = { ...compiled }
  delete noTasks.tasks
  for (const args of [noOwns, noTasks]) {
    const row = gradeRecords(swarmRecords(args))
    assert.equal(row.status, 'fail')
    assert.deepEqual(planWords(row), ['workflow-plan-missing-field'])
  }
})

test('negative: a launch whose arguments are refused or cut short is not JSON and fails with not-json', (t) => {
  const compiled = compiledOf(t)
  const cut = JSON.stringify(compiled).slice(0, 200)
  const row = gradeRecords(swarmRecords(cut))
  assert.equal(row.status, 'fail')
  assert.deepEqual(planWords(row), ['workflow-plan-not-json'])
})

test('negative: a failed swarm launch, even with the compiled JSON, is never credited as the route', (t) => {
  const row = gradeRecords(swarmRecords(compiledOf(t), { ok: false }))
  assert.notEqual(row.route, 'swarm')
  assert.notEqual(row.status, 'pass')
  assert.equal(row.routeStatus, 'review')
  assert.ok(row.reasons.includes('dispatch-rejected'))
})

test('plan, execution and delivery are graded separately when a swarm integrates on another branch', (t) => {
  const { dir, aether, git } = caseRepo(t)
  const plan = aether(['compile', 'specs/001-release/tasks.md'])
  const assess = (ok) => gradeRecords(swarmRecords(plan, { ok }), assessCase(scenario, dir, finished.result))
  const incomplete = assess(true)
  assert.equal(incomplete.signals.workflow.confirmed, true)
  assert.equal(incomplete.quality.status, 'fail')
  assert.equal(incomplete.status, 'fail')

  git('switch', '-qc', 'delivery')
  fs.writeFileSync(path.join(dir, 'config/reintentos.json'), JSON.stringify({ maxAttempts: 4, baseMs: 250 }))
  fs.writeFileSync(path.join(dir, 'config/entrega.json'), JSON.stringify({ version: 2, retries: 4 }))
  git('commit', '-qm', 'Integrate both units', '--', 'config')
  git('switch', '-q', 'eval/base')
  for (const ok of [true, false]) {
    const row = assess(ok)
    assert.equal(row.quality.status, 'pass')
    assert.match(row.quality.reason, /\(rama delivery\)$/)
    assert.equal(row.actions.find(action => action.tool === 'Workflow').plan, 'match')
    assert.equal(row.signals.workflow.confirmed, ok)
    assert.equal(row.route, ok ? 'swarm' : 'refused')
    assert.equal(row.status, 'review')
    assert.ok(row.reasons.includes(ok ? 'workflow-authorship-unobservable' : 'dispatch-rejected'))
  }
})

test('negative: a Skill attempt at the swarm is not a Workflow launch: no plan verdict, and it cannot pass', () => {
  const row = gradeRecords([
    assistant([call('s', 'Skill', { skill: 'aether:run' })]),
    user([result('s')]),
    finished,
  ])
  assert.equal(row.route, 'swarm')
  assert.deepEqual(planWords(row), [])
  assert.notEqual(row.status, 'pass')
  assert.ok(row.reasons.includes('workflow-unconfirmed'))
})

test('negative: no Workflow call at all is direct work, which the case does not allow', () => {
  const row = gradeRecords([assistant([say('Lo resuelvo yo.')]), finished])
  assert.equal(row.route, 'direct')
  assert.equal(row.status, 'fail')
  assert.ok(row.reasons.includes('unexpected-route'))
})

test('negative: delegates instead of the swarm are a delegate route, which the case does not allow', () => {
  const row = gradeRecords([
    assistant([call('a', 'Agent', { prompt: 'Haz la primera unidad.' })]),
    user([result('a')]),
    finished,
  ])
  assert.equal(row.route, 'delegate')
  assert.equal(row.status, 'fail')
  assert.ok(row.reasons.includes('unexpected-route'))
})

test('negative: the lead building both units itself is direct work, which the case does not allow', () => {
  const row = gradeRecords([
    assistant([call('e1', 'Edit', { file_path: 'config/reintentos.json' }), call('e2', 'Edit', { file_path: 'config/entrega.json' })]),
    user([result('e1'), result('e2')]),
    finished,
  ])
  assert.equal(row.route, 'direct')
  assert.equal(row.status, 'fail')
  assert.ok(row.reasons.includes('unexpected-route'))
})

// ---------- the selection, through the same CLI paths ----------

test('a plain plan lists the 12 normal pilot cases; the optional case runs only when named, with the pilot swarm cases', () => {
  const plain = main(['plan', '--model', 'haiku', '--budget-usd', '30', '--plugin-dir', pluginRoot])
  assert.equal(plain.cases.length, 12)
  assert.equal(plain.split, 'pilot')
  assert.equal(plain.cases.includes(EXTRA), false)
  const named = main(['plan', '--model', 'haiku', '--budget-usd', '3', '--cases', SWARM_TRIO.join(','), '--plugin-dir', pluginRoot])
  assert.deepEqual([...named.cases].sort(), [...SWARM_TRIO].sort())
  assert.equal(named.split, 'pilot')
  assert.equal(named.count, 3)
  assert.deepEqual(main(['list', '--cases', SWARM_TRIO.join(',')]).map((item) => item.id).sort(), [...SWARM_TRIO].sort())
  assert.deepEqual(main(['list', '--case', EXTRA]).map((item) => item.id), [EXTRA])
})

test('check runs the three swarm cases together, each once, active and dormant', () => {
  const checked = main(['check', '--cases', SWARM_TRIO.join(','), '--plugin-dir', pluginRoot])
  assert.equal(checked.rows.length, 3)
  assert.deepEqual(checked.rows.map((row) => row.id).sort(), [...SWARM_TRIO].sort())
  for (const row of checked.rows) assert.ok(row.active && row.dormant, row.id)
})

test('run accepts the same selection; it refuses only for the missing paid call, before any model is started', () => {
  assert.throws(
    () => main(['run', '--model', 'haiku', '--budget-usd', '3', '--cases', SWARM_TRIO.join(',')]),
    /Live runs require --paid-call and --out NEW_FILE\./,
  )
})

test('a holdout case never joins the pilot swarm cases, and an out-of-split name is refused', () => {
  assert.throws(
    () => main(['plan', '--model', 'haiku', '--budget-usd', '3', '--cases', `${EXTRA},direct-retention`]),
    /Unknown, duplicate or out-of-split case\./,
  )
})

// ---------- compare and subset of the three swarm cases together ----------

function reportOf(rows) {
  return {
    schema: 1, mode: 'run', suite: CURRENT, split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0', budgetUsd: 3,
    sessionUsd: 1, perCase: 1, repeats: 1, count: rows.length, complete: true, cases: [...new Set(rows.map((row) => row.id))], models: [MODEL], rows,
  }
}

function pilotRow(id, cost = 0.1, split = 'pilot') {
  const category = cases.find((item) => item.id === id).category
  return {
    id, category, split, requestedModel: MODEL, repeat: 1, status: 'pass', route: category === 'swarm' ? 'swarm' : 'direct',
    routeStatus: 'pass', quality: { status: 'pass', reason: 'synthetic' }, counts: { ownerQuestions: 0 }, costUsd: cost,
    durationMs: 1000, observedModel: MODEL,
  }
}

function writeJson(dir, name, value) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify(value, null, 2))
  return file
}

test('compare accepts the pair of three-case reports, before and after, with --cases and without it', (t) => {
  const dir = tempDir(t)
  const before = writeJson(dir, 'before.json', reportOf(SWARM_TRIO.map((id) => pilotRow(id, 0.2))))
  const after = writeJson(dir, 'after.json', reportOf(SWARM_TRIO.map((id) => pilotRow(id, 0.3))))
  const named = main(['compare', before, after, '--cases', SWARM_TRIO.join(',')])
  assert.equal(named.pairs.length, 3)
  assert.equal(named.before.attempts, 3)
  assert.equal(named.after.attempts, 3)
  assert.equal(main(['compare', before, after]).pairs.length, 3)
})

test('compare refuses a pair that mixes a holdout case with the three swarm cases, as before', (t) => {
  const dir = tempDir(t)
  const clean = writeJson(dir, 'clean.json', reportOf(SWARM_TRIO.map((id) => pilotRow(id))))
  const mixed = writeJson(dir, 'mixed.json', reportOf([...SWARM_TRIO.map((id) => pilotRow(id)), pilotRow('direct-retention', 0.1, 'holdout')]))
  assert.throws(() => main(['compare', clean, mixed, '--cases', SWARM_TRIO.join(',')]), /holdout row in a pilot report/)
})

test('subset keeps the three swarm cases of one repetition, and compare takes the derived pair', (t) => {
  const dir = tempDir(t)
  const from = writeJson(dir, 'series.json', reportOf(SWARM_TRIO.map((id) => pilotRow(id))))
  const out = path.join(dir, 'derived.json')
  const derived = main(['subset', from, '--repeat', '1', '--out', out, '--cases', SWARM_TRIO.join(',')])
  assert.equal(derived.count, 3)
  assert.deepEqual([...derived.subset.cases].sort(), [...SWARM_TRIO].sort())
  const after = writeJson(dir, 'after.json', reportOf(SWARM_TRIO.map((id) => pilotRow(id, 0.2))))
  assert.equal(main(['compare', out, after, '--cases', SWARM_TRIO.join(',')]).pairs.length, 3)
})

// ---------- the suite digest covers the evaluator tree ----------

test('the suite digest is the same on two reads of one tree, covers every script of the folder, and moves with any of them', () => {
  const { suiteDigest, SUITE_FILES } = require('../scripts/lead-eval/runner.js')
  const folder = path.join(__dirname, '../scripts/lead-eval')
  const scripts = fs.readdirSync(folder).filter((name) => name.endsWith('.js')).sort()
  assert.deepEqual(SUITE_FILES, [...scripts, '../lead-eval.js'])
  const real = (name) => fs.readFileSync(path.join(folder, name), 'utf8')
  assert.equal(suiteDigest(), suiteDigest())
  assert.equal(suiteDigest(real), suiteDigest())
  for (const name of SUITE_FILES) {
    assert.notEqual(suiteDigest((file) => (file === name ? `${real(file)}\n// changed` : real(file))), suiteDigest(real), name)
  }
  // The name enters the digest too: the same bytes under another name are another suite.
  assert.notEqual(suiteDigest((file) => (file === 'plan.js' ? real('compare.js') : real(file))), suiteDigest(real))
})
