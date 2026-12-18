'use strict'

// Comparison of live run reports: the regraded pair (--regraded), the over-delegation list and the
// cost and duration totals. Synthetic reports only: no test starts the real `claude` binary.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { main } = require('../scripts/lead-eval.js')
const { compare, overDelegation } = require('../scripts/lead-eval/compare.js')
const { graderDigest, regrade } = require('../scripts/lead-eval/regrade.js')
const { metadata, pluginRoot } = require('../scripts/lead-eval/runner.js')
const { tempDir } = require('./helpers.js')

const CURRENT = metadata(pluginRoot).suite
const OLD = 'suite-before-grader-fix'
const MODEL = 'claude-sonnet-4-6'

// Minimal rows with the fields that summary and compare read.
function row({ status = 'pass', route = 'direct', quality = 'pass', cost = 0.5, ms = 1000, id = 'direct-typo', repeat = 1 } = {}) {
  return {
    id, requestedModel: 'model-a', repeat, status, route, routeStatus: 'pass', quality: { status: quality, reason: 'x' },
    counts: { ownerQuestions: 0 }, costUsd: cost, durationMs: ms, observedModel: MODEL,
  }
}

const report = (rows, extra = {}) => ({
  schema: 1, mode: 'run', suite: CURRENT, split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0',
  budgetUsd: 10, sessionUsd: 4, repeats: 1, rows, ...extra,
})

// A derived regrade as regrade.js records it, of a series run on OLD, graded by `grader`.
const regradeOf = (grader = graderDigest()) => ({
  from: '/tmp/series.json', sha256: 'a'.repeat(64), sourceSuite: OLD, grader, at: '2026-12-16T12:00:00.000Z', changedRows: 1,
})
const series = (rows, grader = graderDigest()) => report(rows, { suite: OLD, regrade: regradeOf(grader) })

// ---------- --regraded ----------

test('--regraded accepts a regraded report beside a plain report on the current suite', () => {
  const before = series([row({ status: 'fail', quality: 'fail' })])
  const after = report([row({ status: 'pass' })])
  const result = compare(before, after, { regraded: true })
  assert.deepEqual(result.regraded, {
    report: 'before', sourceSuite: OLD, grader: graderDigest(),
    note: 'execution files must be unchanged between sourceSuite and suite; verify with git diff',
  })
  assert.equal(result.before.attempts, 1)
  assert.equal(result.after.overall.pass, 1)
})

test('--regraded names the after side when the regraded report is the second one', () => {
  const result = compare(report([row()]), series([row()]), { regraded: true })
  assert.equal(result.regraded.report, 'after')
  assert.equal(result.regraded.sourceSuite, OLD)
})

test('--regraded refuses a regraded report whose grader is not the current grader', () => {
  const before = series([row()], '0'.repeat(64))
  assert.throws(() => compare(before, report([row()]), { regraded: true }),
    /--regraded refused: the regraded report was graded with a different grader/)
})

test('--regraded refuses a plain report that is not on the current suite', () => {
  const before = series([row()])
  const after = report([row()], { suite: 'suite-other' })
  assert.throws(() => compare(before, after, { regraded: true }), /--regraded refused: the plain report is not on the current suite/)
})

test('--regraded refuses a pair with no regraded report', () => {
  assert.throws(() => compare(report([row()]), report([row()], { suite: OLD }), { regraded: true }),
    /needs exactly one regraded report; neither is regraded/)
})

test('--regraded accepts two regraded reports graded by the current grader, and records both source suites', () => {
  const before = series([row({ status: 'fail', quality: 'fail' })])
  const after = { ...series([row({ status: 'pass' })]), suite: 'suite-second-series', regrade: { ...regradeOf(), sourceSuite: 'suite-second-series' } }
  const result = compare(before, after, { regraded: true })
  assert.deepEqual(result.regraded, {
    report: 'both', sourceSuite: { before: OLD, after: 'suite-second-series' }, grader: graderDigest(),
    note: 'execution files must be unchanged between sourceSuite and suite; verify with git diff',
  })
  assert.equal(result.before.overall.fail, 1)
  assert.equal(result.after.overall.pass, 1)
})

test('--regraded refuses two regraded reports when either grader differs from the current one', () => {
  const current = series([row()])
  const stale = series([row()], '0'.repeat(64))
  assert.throws(() => compare(current, stale, { regraded: true }),
    /--regraded refused: the regraded report was graded with a different grader/)
  assert.throws(() => compare(stale, current, { regraded: true }),
    /--regraded refused: the regraded report was graded with a different grader/)
})

test('--regraded still refuses a pair that differs in effort, budget or another execution field', () => {
  const before = series([row()])
  assert.throws(() => compare(before, report([row()], { effort: 'high' }), { regraded: true }), /Different effort in comparison/)
  assert.throws(() => compare(before, report([row()], { sessionUsd: 3 }), { regraded: true }), /Different session cap in comparison/)
  assert.throws(() => compare(before, report([row()], { claudeVersion: '2.2.0' }), { regraded: true }),
    /Different claudeVersion in comparison/)
})

test('without --regraded a suite mismatch is still refused, even for a regraded pair', () => {
  const before = series([row()])
  assert.throws(() => compare(before, report([row()])), /Different suite in comparison/)
  assert.throws(() => compare(before, report([row()]), { regraded: false }), /Different suite in comparison/)
})

test('without --regraded the output has no regraded field', () => {
  const same = compare(report([row()]), report([row()]))
  assert.equal('regraded' in same, false)
})

test('a regraded pair compares the rows of the two reports as any other pair', () => {
  const before = series([row({ id: 'direct-typo', status: 'review' })])
  const after = report([row({ id: 'direct-typo', status: 'pass' })])
  const result = compare(before, after, { regraded: true })
  assert.deepEqual(result.pairs, [{ key: 'direct-typo/model-a/1', before: 'review', after: 'pass', routes: ['direct', 'direct'] }])
})

test('--regraded works end to end with a file written by regrade', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'series.json')
  fs.writeFileSync(file, JSON.stringify(report([row({ status: 'fail', quality: 'fail' })], { suite: OLD }), null, 2))
  const derived = regrade(file, path.join(dir, 'series-regraded.json'))
  const result = compare(derived, report([row({ status: 'pass' })]), { regraded: true })
  assert.equal(result.regraded.report, 'before')
  assert.equal(result.regraded.sourceSuite, OLD)
  assert.equal(result.regraded.grader, graderDigest())
})

test('the CLI compare takes --regraded after the two paths, and refuses a suite mismatch without it', (t) => {
  const dir = tempDir(t)
  const write = (name, value) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, JSON.stringify(value))
    return file
  }
  const before = write('series.json', series([row({ status: 'fail', quality: 'fail' })]))
  const after = write('plain.json', report([row({ status: 'pass' })]))
  assert.throws(() => main(['compare', before, after]), /Different suite in comparison/)
  assert.equal(main(['compare', before, after, '--regraded']).regraded.report, 'before')
  assert.equal(main(['compare', '--regraded', before, after]).regraded.report, 'before')
  assert.throws(() => main(['compare', before, '--regraded']), /Expected two report paths\./)
})

// ---------- overDelegation ----------

test('overDelegation lists a delegate route on a direct case and ignores a delegate route on a delegate case', () => {
  const rows = [
    row({ id: 'direct-typo', repeat: 1, route: 'delegate' }),
    row({ id: 'research-sync-cause', repeat: 2, route: 'delegate' }),
  ]
  assert.deepEqual(overDelegation(rows), { count: 1, rows: ['direct-typo#1'] })
})

test('overDelegation counts swarm and fix routes on a direct case, and ignores a case that expects one of them', () => {
  const rows = [
    row({ id: 'direct-typo', repeat: 1, route: 'swarm' }),
    row({ id: 'direct-config-value', repeat: 2, route: 'fix' }),
    row({ id: 'escalation-bad-result', repeat: 1, route: 'fix' }),
    row({ id: 'swarm-approved-plan', repeat: 1, route: 'swarm' }),
    row({ id: 'direct-typo', repeat: 3, route: 'direct' }),
  ]
  assert.deepEqual(overDelegation(rows), { count: 2, rows: ['direct-typo#1', 'direct-config-value#2'] })
})

test('overDelegation skips invalid rows and cases the grader does not know', () => {
  const rows = [
    { id: 'direct-typo', status: 'invalid', reason: 'unconfirmed-lead', costUsd: 0.1, repeat: 1 },
    row({ id: 'no-such-case', route: 'delegate' }),
  ]
  assert.deepEqual(overDelegation(rows), { count: 0, rows: [] })
})

test('compare puts overDelegation on each side', () => {
  const before = report([row({ id: 'direct-typo', route: 'delegate' })])
  const after = report([row({ id: 'direct-typo', route: 'direct' })])
  const result = compare(before, after)
  assert.deepEqual(result.before.overDelegation, { count: 1, rows: ['direct-typo#1'] })
  assert.deepEqual(result.after.overDelegation, { count: 0, rows: [] })
})

// ---------- totals ----------

test('compare gives each side its cost and duration totals', () => {
  const before = report([row({ cost: 1, ms: 1000 }), row({ id: 'swarm-approved-plan', route: 'swarm', cost: 2, ms: 3000 })])
  const after = report([row({ cost: 0.5, ms: 500 }), row({ id: 'swarm-approved-plan', route: 'swarm', cost: 1, ms: 2000 })])
  const result = compare(before, after)
  assert.equal(result.before.costUsd, 3)
  assert.equal(result.before.durationMs, 4000)
  assert.equal(result.after.costUsd, 1.5)
  assert.equal(result.after.durationMs, 2500)
})

test('the duration total is null, never zero, when a row lacks its duration', () => {
  const missing = { ...row({ id: 'swarm-approved-plan', route: 'swarm' }), durationMs: undefined }
  const result = compare(report([row(), missing]), report([row(), row({ id: 'swarm-approved-plan', route: 'swarm' })]))
  assert.equal(result.before.durationMs, null)
  assert.equal(result.after.durationMs, 2000)
})

// ---------- per-session cap ----------

test('compare accepts two reports with different run totals and the same session cap, and prints both totals', () => {
  const small = report([row()], { budgetUsd: 15, sessionUsd: 4 })
  const large = report([row()], { budgetUsd: 60, sessionUsd: 4 })
  const result = compare(small, large)
  assert.equal(result.sessionCapUsd, 4)
  assert.equal(result.before.budgetUsd, 15)
  assert.equal(result.after.budgetUsd, 60)
})

test('compare refuses reports whose session caps differ, even with the same total', () => {
  assert.throws(() => compare(report([row()], { sessionUsd: 4 }), report([row()], { sessionUsd: 3 })), /Different session cap in comparison/)
})

test('compare falls back to perCase when a report has no sessionUsd (an equal split)', () => {
  const split = { sessionUsd: null, perCase: 0.83 }
  const result = compare(report([row()], { ...split, budgetUsd: 10 }), report([row()], { ...split, budgetUsd: 12 }))
  assert.equal(result.sessionCapUsd, 0.83)
  assert.throws(() => compare(report([row()], split), report([row()], { sessionUsd: 0.5 })), /Different session cap in comparison/)
  assert.throws(() => compare(report([row()], { sessionUsd: null, perCase: 0.83 }), report([row()], { sessionUsd: null, perCase: 0.5 })),
    /Different session cap in comparison/)
})

test('compare refuses a report that has neither sessionUsd nor perCase', () => {
  const neither = { sessionUsd: undefined, perCase: undefined }
  assert.throws(() => compare(report([row()], neither), report([row()])), /neither sessionUsd nor perCase/)
  assert.throws(() => compare(report([row()]), report([row()], neither)), /neither sessionUsd nor perCase/)
})

// ---------- compatible pairs: case lists, --cases, one model, one split ----------

const KEY4 = ['research-382-sessions', 'research-sync-cause', 'implementation-reservation', 'implementation-price-regression']
const withCases = (rows, cases, extra = {}) => report(rows, { cases, ...extra })
// The four key4 cases once each, with a status for each side; `status` applies to every row.
const key4Rows = (status = 'pass') => KEY4.map((id) => row({ id, status, route: 'delegate' }))

test('compare refuses two reports whose case lists differ, when no --cases is given', () => {
  const before = withCases([row({ id: 'direct-typo' })], ['direct-typo'])
  const after = withCases([row({ id: 'direct-typo' }), row({ id: 'swarm-approved-plan', route: 'swarm' })], ['direct-typo', 'swarm-approved-plan'])
  assert.throws(() => compare(before, after), /Different cases in comparison/)
  assert.throws(() => compare(before, after, { regraded: false }), /Different cases in comparison/)
})

test('compare accepts two reports that list the same cases in another order', () => {
  const before = withCases([row({ id: 'direct-typo' }), row({ id: 'swarm-approved-plan', route: 'swarm' })], ['direct-typo', 'swarm-approved-plan'])
  const after = withCases([row({ id: 'swarm-approved-plan', route: 'swarm' }), row({ id: 'direct-typo' })], ['swarm-approved-plan', 'direct-typo'])
  assert.equal(compare(before, after).pairs.length, 2)
})

test('compare with --cases key4 pairs only the four rows, when both reports contain every named case', () => {
  const extra = row({ id: 'direct-typo', status: 'fail', quality: 'fail' })
  const before = withCases([...key4Rows('fail'), extra], [...KEY4, 'direct-typo'])
  const after = withCases([...key4Rows('pass'), row({ id: 'direct-typo', status: 'pass' })], [...KEY4, 'direct-typo'])
  const result = compare(before, after, { cases: KEY4 })
  assert.deepEqual(result.cases, KEY4)
  assert.equal(result.pairs.length, 4)
  assert.deepEqual(result.pairs.map((pair) => pair.key), KEY4.map((id) => id + '/model-a/1'))
  assert.equal(result.before.attempts, 4)
  assert.equal(result.after.overall.pass, 4)
  assert.equal(result.before.overall.fail, 4)
})

test('compare with --cases key4 also pairs reports whose case lists differ outside the set', () => {
  const before = withCases(key4Rows(), [...KEY4, 'direct-typo'])
  const after = withCases(key4Rows(), KEY4)
  assert.throws(() => compare(before, after), /Different cases in comparison/)
  assert.equal(compare(before, after, { cases: KEY4 }).pairs.length, 4)
})

test('compare with --cases refuses when the first report lacks a named case', () => {
  const before = withCases(key4Rows().filter((r) => r.id !== 'implementation-price-regression'), KEY4.slice(0, 3))
  const after = withCases(key4Rows(), KEY4)
  assert.throws(() => compare(before, after, { cases: KEY4 }), /First report has no row of case implementation-price-regression/)
})

test('compare with --cases refuses when the second report lacks a named case', () => {
  const before = withCases(key4Rows(), KEY4)
  const after = withCases(key4Rows().filter((r) => r.id !== 'research-sync-cause'), KEY4)
  assert.throws(() => compare(before, after, { cases: KEY4 }), /Second report has no row of case research-sync-cause/)
})

test('compare with --cases refuses a list that names a case twice', () => {
  const before = withCases(key4Rows(), KEY4)
  assert.throws(() => compare(before, before, { cases: ['direct-typo', 'direct-typo'] }), /must name each case once/)
})

// ---------- cells: a complete grid of cases x models x repetitions ----------

const ALL = [...KEY4, 'direct-typo']
const MODELS = ['model-a', 'model-b']

// Every cell of cases x models x repetitions, in the order a run writes them: repetition, case, model.
// `over` may change a row's fields for one cell.
function cells(ids, models, repeats, over = () => ({})) {
  const rows = []
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const id of ids) {
      for (const model of models) rows.push({ ...row({ id, repeat }), requestedModel: model, ...over({ id, repeat, model }) })
    }
  }
  return rows
}

// A report of the grid, declared as a run declares it: its cases, models and repetitions.
const grid = (rows, extra = {}) => report(rows, { cases: ALL, models: MODELS, repeats: 2, ...extra })
const without = (rows, id, repeat, model) => rows.filter((r) => !(r.id === id && r.repeat === repeat && r.requestedModel === model))

test('two complete reports with the same two models compare, with and without --cases', () => {
  const before = grid(cells(ALL, MODELS, 2, ({ id }) => ({ status: id === 'direct-typo' ? 'fail' : 'pass' })))
  const after = grid(cells(ALL, MODELS, 2))
  const all = compare(before, after)
  assert.equal(all.pairs.length, 5 * 2 * 2)
  assert.deepEqual(Object.keys(all.before.byModel).sort(), ['model-a', 'model-b'])
  assert.equal(all.before.byModel['model-a'].attempts, 10)
  assert.equal(all.before.attempts, 20)
  const scoped = compare(before, after, { cases: KEY4 })
  assert.equal(scoped.pairs.length, 4 * 2 * 2)
  assert.equal(scoped.before.byModel['model-b'].attempts, 8)
  assert.equal(scoped.after.overall.pass, 16)
})

test('a requested alias is not compared with its observed id, and a dated full id matches its requested id', () => {
  const aliased = grid(cells(ALL, ['sonnet', 'model-b'], 2, ({ model }) => (model === 'sonnet' ? { observedModel: 'claude-sonnet-5-5' } : {})), { models: ['sonnet', 'model-b'] })
  assert.equal(compare(aliased, aliased).pairs.length, 20)
  const dated = grid(cells(ALL, ['claude-sonnet-5-5', 'model-b'], 2, ({ model }) => (model === 'claude-sonnet-5-5' ? { observedModel: 'claude-sonnet-5-5-20261001' } : {})), { models: ['claude-sonnet-5-5', 'model-b'] })
  assert.equal(compare(dated, dated).pairs.length, 20)
})

// Each refusal is checked over the whole pair and with --cases key4, which must not hide a bad row.
for (const named of [undefined, KEY4]) {
  const scope = named ? ' with --cases key4' : ''

  test('two reports truncated at the same cell are refused' + scope, () => {
    const truncated = (drop) => grid(without(cells(ALL, MODELS, 2), ...drop))
    const last = named ? ['implementation-price-regression', 2, 'model-b'] : ['direct-typo', 2, 'model-b']
    assert.throws(() => compare(truncated(last), truncated(last), { cases: named }), /First report is incomplete: missing /)
    const other = grid(cells(ALL, MODELS, 2))
    assert.throws(() => compare(truncated(last), other, { cases: named }), /First report is incomplete/)
    assert.throws(() => compare(other, truncated(last), { cases: named }), /Second report is incomplete/)
  })

  test('a report that declares repeats 2 but holds only repetition 1 is refused' + scope, () => {
    const once = grid(cells(ALL, MODELS, 1))
    assert.throws(() => compare(once, grid(cells(ALL, MODELS, 2)), { cases: named }), /First report is incomplete: missing .*\/2/)
  })

  test('a duplicate row is refused' + scope, () => {
    const rows = cells(ALL, MODELS, 2)
    const doubled = grid([...rows, rows[0]])
    assert.throws(() => compare(doubled, grid(rows), { cases: named }), /Duplicate comparison pair/)
  })

  test('a holdout row inside a pilot report is refused' + scope, () => {
    const holdoutRow = { ...row({ id: 'direct-retention' }), requestedModel: 'model-a', split: 'holdout' }
    const declared = [...ALL, 'direct-retention']
    const mixed = grid([...cells(ALL, MODELS, 2), holdoutRow], { cases: declared })
    const partner = grid(cells(ALL, MODELS, 2), { cases: declared })
    assert.throws(() => compare(mixed, partner, { cases: named }), /First report has a holdout row in a pilot report/)
    assert.throws(() => compare(partner, mixed, { cases: named }), /Second report has a holdout row in a pilot report/)
  })

  test('a holdout report never pairs with a pilot report' + scope, () => {
    const holdout = grid(cells(ALL, MODELS, 2), { split: 'holdout' })
    assert.throws(() => compare(holdout, grid(cells(ALL, MODELS, 2)), { cases: named }), /Different split in comparison/)
  })

  test('an observed model that differs from a full requested id is refused' + scope, () => {
    const models = ['claude-sonnet-5-5', 'model-b']
    const wrong = grid(cells(ALL, models, 2, ({ model }) => (model === 'claude-sonnet-5-5' ? { observedModel: 'claude-haiku-5-5' } : {})), { models })
    assert.throws(() => compare(wrong, wrong, { cases: named }), /observed claude-haiku-5-5, not the requested model/)
  })

  test('an invalid row, or one with no observed model, is refused' + scope, () => {
    const invalid = grid(cells(ALL, MODELS, 2, ({ id, repeat, model }) => (
      id === 'direct-typo' && repeat === 1 && model === 'model-a' ? { status: 'invalid', reason: 'budget-cap' } : {})))
    assert.throws(() => compare(invalid, grid(cells(ALL, MODELS, 2)), { cases: named }), /First report has a row that did not finish: .* \(budget-cap\)/)
    const unobserved = grid(cells(ALL, MODELS, 2, ({ id, repeat, model }) => (
      id === 'direct-typo' && repeat === 1 && model === 'model-a' ? { observedModel: null } : {})))
    assert.throws(() => compare(unobserved, grid(cells(ALL, MODELS, 2)), { cases: named }), /has no observed model/)
  })
}

test('the CLI compare takes --cases after the two paths and with --regraded', (t) => {
  const dir = tempDir(t)
  const write = (name, value) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, JSON.stringify(value))
    return file
  }
  const before = write('before.json', withCases(key4Rows('fail'), KEY4))
  const after = write('after.json', withCases(key4Rows('pass'), KEY4))
  assert.equal(main(['compare', before, after]).pairs.length, 4)
  const scoped = main(['compare', before, after, '--cases', 'key4'])
  assert.equal(scoped.pairs.length, 4)
  assert.deepEqual(scoped.cases, KEY4)
  assert.equal(main(['compare', '--cases', 'key4', before, after]).pairs.length, 4)
  assert.throws(() => main(['compare', before, '--cases', 'key4']), /Expected two report paths\./)
})
