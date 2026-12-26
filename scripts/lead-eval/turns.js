'use strict'

// A case is one conversation in one fixture. Only the design case can send a second owner message.
const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { canConfirmDesign } = require('./parity.js')
const { checkPlanArgs } = require('./plan.js')

const TIMEOUT = 600000

function claudeStream(result) {
  try {
    const records = result.stdout.split(/\r?\n/).filter((s) => s.trim()).map((s) => JSON.parse(s))
    return { records, session: records.findLast((r) => r?.type === 'result')?.session_id }
  } catch { return { reason: 'invalid-stream' } }
}

// On resume Claude prints only the new stream. The other two drivers read the accumulated transcript.
// Check that it still contains the first turn, then require a fresh Lead result and model from the suffix.
// Child rollouts are appended after the main rollout. HEADLESS_RESULT is taken from agy's stdout each time.
function continuation(previous, records) {
  const main = (list) => list.filter((r) => !r.child && r.type !== 'HEADLESS_RESULT')
  const before = main(previous)
  const after = main(records)
  if (!before.length || !isDeepStrictEqual(before, after.slice(0, before.length))) return null
  return [...after.slice(before.length), ...records.filter((r) => r.type === 'HEADLESS_RESULT')]
}

// A script can change the fixture without a native edit event. Compare its small, flat source directory
// with the initial files before giving the model the owner's confirmation.
function sourceChanged(scenario, cwd) {
  try {
    const src = path.join(cwd, 'src')
    const files = Object.entries(scenario.files).filter(([name]) => name.startsWith('src/'))
    if (!fs.lstatSync(src).isDirectory() || fs.readdirSync(src).length !== files.length) return true
    return files.some(([name, original]) => {
      const file = path.join(cwd, name)
      const stat = fs.lstatSync(file)
      return !stat.isFile() || stat.size !== Buffer.byteLength(original) || fs.readFileSync(file, 'utf8') !== original
    })
  } catch { return true }
}

function runTurns({ scenario, options, driver, world, hostHome, env, invoke, leadReady, reachedCap }) {
  const claude = driver.id === 'claude'
  const parse = (records) => driver.parseTrace(records, {
    acts: !!scenario.behavior, planCheck: scenario.expectedPlan ? (args) => checkPlanArgs(scenario.expectedPlan, args) : null,
  })
  const since = Date.now()
  const started = performance.now()
  // A real Writer/Judge cycle can exceed the original single-turn limit. The two turns
  // still share a single wall clock and the same paid allowance.
  const limit = scenario.confirmation ? TIMEOUT * 2 : TIMEOUT
  const created = new Set()
  function turn(budgetUsd, timeout, first) {
    const resume = first?.found.session
    const request = first ? { ...scenario, prompt: scenario.confirmation } : scenario
    const args = driver.liveArgs(request, { ...options, budgetUsd, resume }, world.session, path.dirname(world.cwd))
    const result = invoke(driver.command, args, {
      cwd: world.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024,
    })
    // On a timed-out continuation the first, verified session can still have a recorded
    // engine result. Keep that correlation in memory even when the CLI never replies.
    const row = { result, turns: first ? 2 : 1, found: { session: resume, created: [...created] } }
    const invalid = (reason) => ({ ...row, reason })
    if (result.error) return invalid(result.error.code === 'ETIMEDOUT' ? 'timeout' : 'process-error')
    // Never read or remove the conversation of a different caller, even on a failed resume.
    if (resume && !claude && driver.sessionOf(result.stdout) !== resume) return invalid('session-mismatch')
    let found
    try {
      found = claude ? claudeStream(result) : driver.collect({ result, hostHome, world, since })
    } catch { found = { reason: 'invalid-trace' } }
    for (const file of found.created || []) created.add(file)
    row.found = { ...found, created: [...created] }
    if (found.reason) return invalid(found.reason)
    const records = found.records
    const fresh = first && !claude ? continuation(first.records, records) : records
    if (!fresh) return invalid('trace-mismatch')
    row.records = first && claude ? [...first.records, ...records] : records
    const current = parse(fresh)
    row.trace = first ? parse(row.records) : current
    if (first) {
      // A missing measurement makes the whole case unknown, even if turn one reported its cost.
      for (const key of ['costUsd', 'durationMs']) {
        row.trace[key] = first.trace[key] === null || current[key] === null ? null : first.trace[key] + current[key]
      }
    }
    if (claude) {
      if (!leadReady(world, options.source)) return invalid('unconfirmed-lead')
      const response = records.findLast((r) => r?.type === 'result')
      if (found.session === world.session && reachedCap(response, budgetUsd)) return invalid('budget-cap')
    }
    if (result.status !== 0 || !current.resultOk || ((claude || scenario.confirmation) && !current.model)) {
      return invalid('incomplete-session')
    }
    if (claude && found.session !== world.session) return invalid('session-mismatch')
    if (first && current.model !== first.trace.model) return invalid('model-mismatch')
    return row
  }

  const first = turn(options.budgetUsd, limit)
  if (first.reason || !scenario.confirmation) return first
  if (!first.trace.events.some((e) => e.act === 'design' && e.ok === true)) {
    first.trace.earlyEdit = sourceChanged(scenario, world.cwd)
  }
  if (!canConfirmDesign(scenario, first.trace)) return first
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(first.found.session || '')) return { ...first, reason: 'missing-trace' }
  let remaining = options.budgetUsd
  if (claude) {
    if (first.trace.costUsd === null) return { ...first, reason: 'unknown-cost' }
    // Round the remaining cap down to whole cents. Never buy an extra turn from the next case's budget.
    remaining = Math.floor((remaining - first.trace.costUsd) * 100 + 1e-8) / 100
    if (remaining <= 0) return { ...first, reason: 'budget-cap' }
  }
  const timeout = limit - Math.ceil(performance.now() - started)
  if (timeout <= 0) return { ...first, reason: 'timeout' }
  return turn(remaining, timeout, first)
}

module.exports = { runTurns }
