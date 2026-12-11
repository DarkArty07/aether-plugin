#!/usr/bin/env node
'use strict'

// Validate the two plugins and the marketplace with `claude plugin validate --strict --json`, and fail on any error or
// warning except the two the plugin accepts on purpose: the warning that claude.ai refuses files in bin/ (Aether runs
// its bins by path) and the missing icon (ICON_MISSING). Nothing here calls a model.
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const TARGETS = ['plugins/aether', 'plugins/aether-ext', '.']
const BIN_WARNING_PREFIX = 'claude.ai refuses a plugin with files in its bin/ folder'

function collectItems(report) {
  const items = []
  const collect = (part) => {
    if (!part) return
    for (const error of part.errors || []) items.push({ ...error, severity: 'error' })
    for (const warning of part.warnings || []) items.push({ ...warning, severity: 'warning' })
  }
  collect(report.manifest)
  for (const content of report.contents || []) collect(content)
  collect(report.directory)
  for (const finding of (report.directory && report.directory.findings) || []) items.push(finding)
  return items
}

const errorMessage = (err) => (typeof err === 'string' ? err : (err && err.message) || JSON.stringify(err))

// The messages of the errors and warnings of one report that are not one of the two accepted warnings,
// plus directory.failure or top-level error/errors when present.
function unexpectedWarnings(report) {
  const problems = collectItems(report)
    .filter((item) => item.severity === 'error' || item.severity === 'warning')
    .filter((item) => !isAcceptedWarning(item))
    .map((item) => item.message)

  if (report.directory && report.directory.failure) problems.push(errorMessage(report.directory.failure))
  if (report.error) problems.push(errorMessage(report.error))
  for (const err of report.errors || []) problems.push(errorMessage(err))
  return problems
}

function isAcceptedWarning(item) {
  if (item.severity !== 'warning') return false
  if (item.code === 'ICON_MISSING') return true
  return item.path === 'bin' && typeof item.message === 'string' && item.message.startsWith(BIN_WARNING_PREFIX)
}

function validateTarget(target, { run } = {}) {
  const result =
    run ||
    spawnSync('claude', ['plugin', 'validate', target, '--strict', '--json'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
  if (result.error) return { target, problems: [`could not run claude: ${result.error.message}`] }
  let report
  try {
    report = JSON.parse(result.stdout)
  } catch {
    return { target, problems: [`no JSON report from claude (exit ${result.status}): ${(result.stderr || result.stdout).trim()}`] }
  }
  const problems = unexpectedWarnings(report)
  if (problems.length === 0 && result.status !== 0 && !collectItems(report).some(isAcceptedWarning)) {
    const detail = result.stderr && result.stderr.trim() ? `: ${result.stderr.trim()}` : ''
    problems.push(`claude exited ${result.status} with no accepted warnings${detail}`)
  }
  return { target, problems }
}

function main() {
  const failed = TARGETS.map((target) => validateTarget(target)).filter((result) => result.problems.length > 0)
  if (failed.length === 0) {
    console.log(`validate: ${TARGETS.join(', ')} pass (accepted: the bin/ warning and ICON_MISSING)`)
    return 0
  }
  for (const { target, problems } of failed) {
    console.error(`validate: ${target} has problems:`)
    for (const problem of problems) console.error(`  - ${problem}`)
  }
  return 1
}

if (require.main === module) process.exitCode = main()

module.exports = { unexpectedWarnings, validateTarget }
