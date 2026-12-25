'use strict'

// Derived regrade: the grader's current rules applied to a live run report. The source is read once
// and never written; the result goes to a new file. The route fields, evidence, authorship and decision
// are recomputed, from what the row stored: its actions (kinds as first classified, not reclassified),
// its quality (kept as it is), its cost, duration and observed model.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { cases } = require('./cases.js')
const { parityCases } = require('./parity.js')
const { grade, summary } = require('./grade.js')

const digest = (data) => crypto.createHash('sha256').update(data).digest('hex')
const ROUTE_FIELDS = ['route', 'routeStatus', 'reasons', 'status']

// The rules that grade a row, as the file of this derivation records them. The functional checks are graded
// input too, so their files count. readFile(name) reads a file of this folder; tests pass their own to change one.
const GRADER_FILES = ['grade.js', 'cases.js', 'parity.js', 'signals.js', 'functional-checks.js', 'functional.js']
function graderDigest(readFile = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8')) {
  return digest(GRADER_FILES.map((name) => readFile(name)).join('\0'))
}

function regradeRow(row) {
  if (row.status === 'invalid') return row
  const scenario = [...cases, ...parityCases].find((item) => item.id === row.id)
  const quality = row.quality
  if (!scenario || !Array.isArray(row.actions) || !quality || typeof quality.status !== 'string') {
    return { ...row, regrade: 'kept-original' }
  }
  let graded
  try {
    graded = grade(scenario, {
      events: row.actions, resultOk: true, durationMs: row.durationMs, costUsd: row.costUsd, model: row.observedModel,
    }, quality)
  } catch {
    return { ...row, regrade: 'kept-original' }
  }
  const stored = { route: row.route, routeStatus: row.routeStatus, reasons: row.reasons, status: row.status }
  return {
    ...row,
    route: graded.route, routeStatus: graded.routeStatus, reasons: graded.reasons, status: graded.status, decision: graded.decision,
    evidence: graded.evidence, authorship: graded.authorship, signals: graded.signals, recovery: graded.recovery,
    // The first original is kept: regrading a derived file does not replace the stored values.
    original: row.original ?? stored,
  }
}

function regrade(from, out, now = new Date()) {
  const source = path.resolve(from)
  const target = path.resolve(out)
  if (source === target) throw Error('The regraded report must not be the source report.')
  if (fs.existsSync(target)) throw Error('Refusing to overwrite an existing file.')
  const raw = fs.readFileSync(source)
  const report = JSON.parse(raw.toString('utf8'))
  if (!report || report.mode !== 'run' || report.schema !== 1 || !Array.isArray(report.rows)) {
    throw Error('Regrade needs a live run report.')
  }
  const rows = report.rows.map(regradeRow)
  // A row counts as changed when a recomputed field differs from the stored value it replaces.
  const changedRows = rows.filter((row) => row.original && ROUTE_FIELDS.some((field) => !isDeepStrictEqual(row[field], row.original[field]))).length
  const derived = {
    ...report,
    rows,
    summary: summary(rows),
    regrade: { from: source, sha256: digest(raw), sourceSuite: report.suite, grader: graderDigest(), at: now.toISOString(), changedRows },
  }
  const content = Buffer.from(JSON.stringify(derived, null, 2) + '\n')
  fs.writeFileSync(target, content, { flag: 'wx', mode: 0o600 })
  return derived
}

module.exports = { regrade, graderDigest, GRADER_FILES }
