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

// The messages of the errors and warnings of one report that are not one of the two accepted warnings.
function unexpectedWarnings(report) {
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
    .filter((item) => item.severity === 'error' || item.severity === 'warning')
    .filter((item) => !isAcceptedWarning(item))
    .map((item) => item.message)
}

function isAcceptedWarning(item) {
  if (item.severity !== 'warning') return false
  if (item.code === 'ICON_MISSING') return true
  return item.path === 'bin' && typeof item.message === 'string' && item.message.startsWith(BIN_WARNING_PREFIX)
}

function validateTarget(target) {
  const run = spawnSync('claude', ['plugin', 'validate', target, '--strict', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (run.error) return { target, problems: [`could not run claude: ${run.error.message}`] }
  let report
  try {
    report = JSON.parse(run.stdout)
  } catch {
    return { target, problems: [`no JSON report from claude (exit ${run.status}): ${(run.stderr || run.stdout).trim()}`] }
  }
  return { target, problems: unexpectedWarnings(report) }
}

function main() {
  const failed = TARGETS.map(validateTarget).filter((result) => result.problems.length > 0)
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

module.exports = { unexpectedWarnings }
