'use strict'

// Comparison of two live run reports. The two must match on the execution: suite, split, effort,
// Claude version, repetitions and the cap of each session (--max-budget-usd). The run's total budget
// is not compared, because a session runs under its own cap only: both totals are printed. With
// `regraded`, one report may be a derived regrade (regrade.js) of a series run on an older suite, and
// the other a plain report on the current suite; or two regraded reports, each of its own source suite,
// both graded by the current grader. Only the grading differs between them; the caller verifies the
// execution files with git diff.
//
// Compatible pairs: before pairing, the rows of each report (of its scope: the --cases set, or all its
// cases) must be exactly the cells case x requested model x repetition 1..repeats, each once, each a
// finished row of the report's own split. A truncated, duplicated or invalid report is refused. A
// report may hold several models; the summary is grouped by requested model and keeps the totals.
const { cases } = require('./cases.js')
const { parityCases } = require('./parity.js')
const { summary } = require('./grade.js')
const { metadata, pluginRoot, PREFLIGHT_GATE } = require('./runner.js')
const { graderDigest } = require('./regrade.js')
const { hasFunctionalCheck } = require('./functional-checks.js')

const DISPATCH = new Set(['delegate', 'swarm', 'fix'])
const EXECUTION = ['split', 'effort', 'claudeVersion', 'hostVersion', 'repeats']
const FINISHED = new Set(['pass', 'fail', 'review'])
const ALIASES = ['haiku', 'sonnet', 'opus']
const NOTE = 'execution files must be unchanged between sourceSuite and suite; verify with git diff'

// Rows of cases that expect no dispatch at all, whose observed route dispatched anyway.
function overDelegation(rows) {
  const listed = rows
    .filter((row) => row.status !== 'invalid' && DISPATCH.has(row.route))
    .filter((row) => {
      const scenario = [...cases, ...parityCases].find((item) => item.id === row.id)
      return scenario && !scenario.routes.some((route) => DISPATCH.has(route))
    })
    .map((row) => `${row.id}#${row.repeat}`)
  return { count: listed.length, rows: listed }
}

// A total over every row, as summary does for the cost: null when any row lacks the figure.
const total = (rows, field) => rows.length && rows.every((row) => Number.isFinite(row[field]))
  ? rows.reduce((sum, row) => sum + row[field], 0) : null

// The cap a session runs under: sessionUsd when the run set one, else the equal share (perCase).
function sessionCap(report) {
  const cap = Number.isFinite(report.sessionUsd) ? report.sessionUsd : report.perCase
  if (!Number.isFinite(cap)) throw Error('Comparison needs the per-session cap: the report has neither sessionUsd nor perCase')
  return cap
}

// The functional result of the implementation cases, as counts of rows. A row without a functional field (every
// historical row, or an invalid row) is absent, never a pass. Quality is not read here: a fail stays visible.
const FUNCTIONAL_KEYS = { pass: 'pass', fail: 'fail', missing: 'missing', timeout: 'timeout', error: 'error', 'invalid-check': 'invalidCheck' }
function functionalCounts(rows) {
  const counts = { pass: 0, fail: 0, missing: 0, timeout: 0, error: 0, invalidCheck: 0, absent: 0 }
  for (const row of rows.filter((item) => hasFunctionalCheck(item.id))) {
    const status = row.functional?.status
    if (typeof status !== 'string') counts.absent += 1
    else counts[FUNCTIONAL_KEYS[status] ?? 'error'] += 1
  }
  return counts
}

// The counts of the signals (signals.js), over the valid rows. elapsedMs is the session's wall time, summed over the
// rows that have it; durationMs (Claude's figure) is kept apart. A signal never counts as a pass or a fail.
function signalCounts(rows) {
  const counts = {
    timing: { early: 0, late: 0, none: 0 },
    repetition: { overlap: 0, verification: 0, review: 0, none: 0, unknown: 0 },
    workflow: { chosen: 0, attempted: 0, confirmed: 0, skillFailed: 0 },
    signalsAbsent: 0, elapsedMs: 0, elapsedMissing: 0, spanMs: 0, spanMissing: 0,
  }
  for (const row of rows) {
    if (Number.isInteger(row.elapsedMs)) counts.elapsedMs += row.elapsedMs
    else counts.elapsedMissing += 1
    const signals = row.signals
    if (!signals) {
      if (row.status !== 'invalid') counts.signalsAbsent += 1
      continue
    }
    counts.timing[signals.timing ?? 'none'] += 1
    counts.repetition[signals.repetition.status] += 1
    const workflow = signals.workflow
    for (const key of ['chosen', 'attempted', 'confirmed']) if (workflow[key] === true) counts.workflow[key] += 1
    counts.workflow.skillFailed += workflow.skillFailed
    if (Number.isInteger(signals.spanMs)) counts.spanMs += signals.spanMs
    else counts.spanMissing += 1
  }
  return counts
}

// The recovery of the delegate chains (grade.js), as integer sums over the valid rows. flags counts the rows whose
// leadTookOver is true. A row without recovery (every historical row) is absent, never zero.
const RECOVERY_SUMS = ['fixes', 'relaunches', 'relaunchDenied', 'attemptsWithoutResult']
function recoveryCounts(rows) {
  const counts = { ...Object.fromEntries(RECOVERY_SUMS.map((key) => [key, 0])), leadTookOver: 0, recoveryAbsent: 0 }
  for (const row of rows.filter((item) => item.status !== 'invalid')) {
    if (!row.recovery) {
      counts.recoveryAbsent += 1
      continue
    }
    for (const key of RECOVERY_SUMS) counts[key] += row.recovery[key]
    if (row.recovery.leadTookOver === true) counts.leadTookOver += 1
  }
  return counts
}

// The preflight gate counters (runner.js preflightOf), summed over the valid rows that have them. preflightAbsent counts
// the rows with preflight null or missing: no preflight folder, the base plugin, or a historical row. Absence is never zero.
function preflightCounts(rows) {
  const counts = {
    deny: Object.fromEntries(PREFLIGHT_GATE.deny.map((word) => [word, 0])),
    route: Object.fromEntries(PREFLIGHT_GATE.route.map((word) => [word, 0])),
    because: Object.fromEntries(PREFLIGHT_GATE.because.map((word) => [word, 0])),
    beforeRoute: Object.fromEntries(PREFLIGHT_GATE.deny.map((word) => [word, 0])),
    errors: 0, ignored: 0, preflightAbsent: 0,
  }
  for (const row of rows.filter((item) => item.status !== 'invalid')) {
    const gate = row.preflight
    if (!gate) {
      counts.preflightAbsent += 1
      continue
    }
    for (const group of ['deny', 'route', 'because', 'beforeRoute']) {
      for (const word of Object.keys(counts[group])) counts[group][word] += gate[group][word]
    }
    counts.errors += gate.errors
    counts.ignored += gate.ignored
  }
  return counts
}

const extras = (rows) => ({
  functional: functionalCounts(rows), signals: signalCounts(rows), recovery: recoveryCounts(rows), preflight: preflightCounts(rows),
})

// The totals of every model, and the summary of each requested model on its own.
function side(report) {
  const models = [...new Set(report.rows.map((row) => row.requestedModel))]
  const byModel = Object.fromEntries(models.map((model) => {
    const rows = report.rows.filter((row) => row.requestedModel === model)
    return [model, { ...summary(rows), ...extras(rows) }]
  }))
  return {
    ...summary(report.rows), ...extras(report.rows),
    durationMs: total(report.rows, 'durationMs'), durationSource: 'claude', overDelegation: overDelegation(report.rows),
    budgetUsd: report.budgetUsd, byModel,
  }
}

const GRADER_REFUSAL = '--regraded refused: the regraded report was graded with a different grader than the current one'

// Which report is the regraded one, and whether the pair is a regraded pair on the current grader. Two
// regraded reports are a pair when both were graded by the current grader; each keeps its own source suite.
function regradedPair(a, b) {
  const aRegraded = a.regrade !== undefined
  const bRegraded = b.regrade !== undefined
  const current = { suite: metadata(pluginRoot).suite, grader: graderDigest() }
  if (aRegraded && bRegraded) {
    if (a.regrade.grader !== current.grader || b.regrade.grader !== current.grader) throw Error(GRADER_REFUSAL)
    return {
      report: 'both', sourceSuite: { before: a.regrade.sourceSuite, after: b.regrade.sourceSuite }, grader: current.grader, note: NOTE,
    }
  }
  if (!aRegraded && !bRegraded) throw Error('--regraded needs exactly one regraded report; neither is regraded')
  const regraded = aRegraded ? a : b
  const plain = aRegraded ? b : a
  if (regraded.regrade.grader !== current.grader) throw Error(GRADER_REFUSAL)
  if (plain.suite !== current.suite) throw Error('--regraded refused: the plain report is not on the current suite')
  return {
    report: aRegraded ? 'before' : 'after', sourceSuite: regraded.regrade.sourceSuite, grader: current.grader, note: NOTE,
  }
}

// The rows of one named case set, kept only when the report holds every named case.
function keepCases(report, named, label) {
  const missing = named.filter((id) => !report.rows.some((row) => row.id === id))
  if (missing.length) throw Error(label + ' report has no row of case ' + missing.join(', ') + ' (--cases)')
  return { ...report, rows: report.rows.filter((row) => named.includes(row.id)) }
}

const sorted = (list) => [...list].sort().join('\n')

// The cases, models and repetitions a report declares; a report without the declaration (an older file,
// or a row list alone) is taken as its own rows.
const caseList = (report) => Array.isArray(report.cases) ? report.cases : [...new Set(report.rows.map((row) => row.id))]
const modelList = (report) => Array.isArray(report.models)
  ? report.models : [...new Set(report.rows.map((row) => row.requestedModel))]
const repeatCount = (report) => Number.isInteger(report.repeats)
  ? report.repeats : Math.max(1, ...report.rows.map((row) => row.repeat))

// A row's split is its own field, which the runner writes on every row; a row without it takes its
// case's split from the suite.
function rowSplit(row) {
  if (row.split !== undefined) return row.split
  const scenario = [...cases, ...parityCases].find((item) => item.id === row.id)
  return scenario ? scenario.split : null
}

// Every row of the whole report, before any scope: no duplicate cell; each row names a case, model and
// repetition the report declares; each row is finished, of the report's own split, and observed. A row
// that fails here refuses the pair even when a --cases set leaves it out of the comparison.
function checkRows(report, label) {
  const ids = caseList(report)
  const models = modelList(report)
  const repeats = repeatCount(report)
  const seen = new Set()
  for (const row of report.rows) {
    const key = [row.id, row.requestedModel, row.repeat].join('/')
    if (seen.has(key)) throw Error('Duplicate comparison pair')
    seen.add(key)
    const declared = ids.includes(row.id) && models.includes(row.requestedModel) &&
      Number.isInteger(row.repeat) && row.repeat >= 1 && row.repeat <= repeats
    if (!declared) throw Error(label + ' report has a row outside its declared cases, models or repetitions: ' + key)
    if (!FINISHED.has(row.status)) {
      throw Error(label + ' report has a row that did not finish: ' + key + (row.reason ? ' (' + row.reason + ')' : ''))
    }
    if (rowSplit(row) !== report.split) throw Error(label + ' report has a ' + rowSplit(row) + ' row in a ' + report.split + ' report: ' + key)
    if (typeof row.observedModel !== 'string' || row.observedModel === '') throw Error('Row ' + key + ' has no observed model')
    // An alias (haiku, sonnet, opus) must name its family in the model the stream reported, as claude-<alias>.
    if (ALIASES.includes(row.requestedModel) && !row.observedModel.includes('claude-' + row.requestedModel)) {
      throw Error('Row ' + key + ' observed ' + row.observedModel + ', not the requested alias ' + row.requestedModel)
    }
    // A full model id must be the one the stream reported (or its dated form).
    const full = /^claude-/.test(row.requestedModel)
    if (full && row.observedModel !== row.requestedModel && !row.observedModel.startsWith(row.requestedModel + '-')) {
      throw Error('Row ' + key + ' observed ' + row.observedModel + ', not the requested model')
    }
  }
}

// The cells of a scope: each case of `scope`, each declared model, each repetition from 1 to the declared
// repeats, must all be present. A truncated report is refused, so it never pairs by accident.
function checkCells(report, scope, label) {
  const models = modelList(report)
  const repeats = repeatCount(report)
  const present = new Set(report.rows.map((row) => [row.id, row.requestedModel, row.repeat].join('/')))
  const missing = []
  for (const id of scope) {
    for (const model of models) {
      for (let repeat = 1; repeat <= repeats; repeat++) {
        const key = [id, model, repeat].join('/')
        if (!present.has(key)) missing.push(key)
      }
    }
  }
  if (missing.length) {
    const stopped = report.complete === false ? ' (the run did not complete)' : ''
    throw Error(label + ' report is incomplete' + stopped + ': missing ' + missing[0] + (missing.length > 1 ? ' and ' + (missing.length - 1) + ' more' : ''))
  }
}

// `named` (--cases) pairs only the rows of those cases, and both reports must hold each of them. Without
// it, two reports that list their cases differently are not compared.
function compare(a, b, { regraded = false, cases: named = null } = {}) {
  // A report without a host is one of Claude Code, the only host there was.
  if ((a?.host ?? 'claude') !== (b?.host ?? 'claude')) throw Error('Different host in comparison')
  if (!a || !b || a.mode !== 'run' || b.mode !== 'run' || a.schema !== 1 || b.schema !== 1) {
    throw Error('Comparison requires two live run reports.')
  }
  const pair = regraded ? regradedPair(a, b) : null
  if (!pair && a.suite !== b.suite) throw Error('Different suite in comparison')
  for (const key of EXECUTION) {
    if (a[key] !== b[key]) throw Error('Different ' + key + ' in comparison')
  }
  const cap = sessionCap(a)
  if (sessionCap(b) !== cap) throw Error('Different session cap in comparison')
  if (named !== null) {
    if (!Array.isArray(named) || named.length === 0 || new Set(named).size !== named.length) {
      throw Error('The case list must name each case once')
    }
  } else if (Array.isArray(a.cases) && Array.isArray(b.cases) && sorted(a.cases) !== sorted(b.cases)) {
    throw Error('Different cases in comparison')
  }
  checkRows(a, 'First')
  checkRows(b, 'Second')
  const [scopedA, scopedB] = named === null ? [a, b] : [keepCases(a, named, 'First'), keepCases(b, named, 'Second')]
  checkCells(scopedA, named ?? caseList(a), 'First')
  checkCells(scopedB, named ?? caseList(b), 'Second')
  const index = (report) => {
    const rows = new Map()
    for (const row of report.rows) rows.set([row.id, row.requestedModel, row.repeat].join('/'), row)
    return rows
  }
  const left = index(scopedA)
  const right = index(scopedB)
  if (left.size === 0 || left.size !== right.size) throw Error('Unpaired reports')
  const pairs = []
  for (const [key, before] of left) {
    const after = right.get(key)
    if (!after || before.observedModel !== after.observedModel) throw Error('Unmatched case or observed model')
    pairs.push({ key, before: before.status, after: after.status, routes: [before.route, after.route] })
  }
  const result = { sessionCapUsd: cap, before: side(scopedA), after: side(scopedB), pairs }
  if (named !== null) result.cases = [...named]
  if (pair) result.regraded = pair
  return result
}

module.exports = { compare, overDelegation, recoveryCounts, preflightCounts }
