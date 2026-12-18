'use strict'

// Local, versioned observations. A resumed session replaces its own totals. No free text, tool arguments,
// task names, paths, prompt ids or agent descriptions go into the durable store.
// Family: observe.

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { withLock, writeAtomic } = require('./common.js')
const { loadPrices, ratesFor, requestRates } = require('./prices.js')
const { readMark } = require('./session.js')
const { isLaunch, readAllEntries } = require('./delegate-log.js')
const { readEvents } = require('./observe.js')
const { readUsageEvents, readSummary, spendReport, isSessionId } = require('./spend.js')

const hash = text => createHash('sha256').update(text).digest('hex')
const directory = dir => path.join(dir, 'observe', 'trends')
const baselineFile = dir => path.join(directory(dir), 'baseline.json')
const version = s => typeof s === 'string' && /^\d+\.\d+\.\d+$/.test(s) ? s : 'unknown'
const count = (rows, predicate) => rows.filter(predicate).length
const activities = ['turns', 'reads', 'edits', 'shell', 'questions', 'agentTools', 'workflows']

function quality(events, log) {
  const launches = log.filter(isLaunch)
  const verdicts = log.filter(e => e.kind === 'verdict')
  const checked = log.filter(e => e.kind === 'result' && typeof e.checks?.ok === 'boolean')
  const delivery = outcome => count(events, e => e.kind === 'DelegateDelivery' && e.class === outcome)
  return {
    launches: launches.length,
    tasks: new Set(launches.map(e => e.task)).size,
    retries: count(launches, e => e.attempt > 1),
    escalations: count(launches, e => e.launchKind === 'rise'),
    refusals: count(log, e => e.kind === 'approve-refused'),
    verdicts: verdicts.length,
    approved: count(verdicts, e => e.verdict === 'approved'),
    fixes: count(verdicts, e => e.verdict === 'fix'),
    infeasible: count(verdicts, e => e.verdict === 'infeasible'),
    checks: checked.length,
    failedChecks: count(checked, e => !e.checks.ok),
    testsPassed: delivery('passed'),
    testsFailed: delivery('failed'),
    unmerged: delivery('unmerged'),
    compactions: count(events, e => e.kind === 'PreCompact' && e.trigger === 'auto'),
    interruptions: count(events, e => e.kind === 'PostToolUseFailure' && e.interrupted),
    toolFailures: count(events, e => e.kind === 'PostToolUseFailure' && !e.interrupted),
    stopFailures: count(events, e => e.kind === 'StopFailure'),
  }
}

function leadMetrics(lead, prices) {
  const models = new Set()
  const efforts = new Set()
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, readUsd: 0, writeUsd: 0, peak: 0 }
  const activity = Object.fromEntries(activities.map(k => [k, 0]))
  let coverage = 0
  for (const e of lead) {
    models.add(ratesFor(prices, e.model)?.family || 'unknown')
    efforts.add(['low', 'medium', 'high', 'xhigh', 'max'].includes(e.effort) ? e.effort : 'unknown')
    const t = e.tokens
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) totals[k] += t[k]
    totals.peak = Math.max(totals.peak, t.input + t.cacheRead + t.cacheWrite)
    const rates = requestRates({ model: e.model, ...t }, prices)
    if (rates) {
      totals.readUsd += t.cacheRead * rates.cacheRead / prices.per
      totals.writeUsd += t.cacheWrite * (prices.cacheWriteTtl.main === '1h' ? rates.cacheWrite1h : rates.cacheWrite5m) / prices.per
    }
    if (e.activity && [0, 1].includes(e.activity.turns)) {
      coverage++
      for (const k of activities) if (Number.isSafeInteger(e.activity[k]) && e.activity[k] > 0) activity[k] += e.activity[k]
    }
  }
  const band = totals.peak >= 350000 ? 'long' : totals.peak >= 100000 ? 'medium' : 'short'
  return {
    model: [...models].sort().join('+'), effort: [...efforts].sort().join('+'), band,
    ...totals, requests: lead.length, activity: coverage === lead.length ? activity : null,
  }
}

// Use the same total as --spend, including other harnesses exactly once. Incomplete rows are reported
// separately. A session with archived requests has already lost part of its per-request detail.
function snapshot(dataDir, id, now, { prices = loadPrices(), events = readEvents(dataDir), log = null, historical = false } = {}) {
  const mark = readMark(dataDir, id)
  if (!mark || mark.session !== id) return null
  const meter = readUsageEvents(dataDir, id, { prices, details: true })
  const lead = meter.events.filter(e => e.lead)
  if (!lead.length || !meter.complete || meter.vanished) return null
  const sessionEvents = events.filter(e => e.session === id)
  const closed = sessionEvents.filter(e => e.kind === 'SessionEnd' && e.time <= now).at(-1)?.time
  if (!closed || meter.events.some(e => e.time > closed)) return null
  const spend = spendReport({ dataDir, session: id, prices })
  if (Date.parse(spend.lastRequest) > closed) return null
  const stats = leadMetrics(lead, prices)
  const q = quality(sessionEvents, log === null ? readAllEntries(dataDir, { session: id }) : log.filter(e => e.session === id))
  const complete = spend.recorded && spend.complete && !spend.unpriced.length && !spend.tokenless.length &&
    !readSummary(dataDir, id).summary?.through.usage && spend.byRole.main?.requests === stats.requests
  return {
    schema: 1, key: hash(id), version: version(mark.plugin), closed, historical, complete,
    mixed: mark.mixedRelease === true, tariff: hash(JSON.stringify(prices)).slice(0, 16),
    ...stats, agentRequests: meter.events.length - lead.length,
    leadUsd: spend.leadUsd, agentsUsd: spend.agentsUsd, externalUsd: spend.harness.usd,
    externalCalls: spend.harness.calls, totalUsd: spend.usd, ...q,
  }
}

function saveSession(dataDir, id, now) {
  if (!isSessionId(id)) return false
  const file = path.join(directory(dataDir), hash(id) + '.json')
  const row = snapshot(dataDir, id, now)
  if (!row) return false
  fs.mkdirSync(directory(dataDir), { mode: 0o700, recursive: true })
  return withLock(file, () => {
    if (fs.existsSync(file)) {
      const previous = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (previous.closed > row.closed || (previous.closed === row.closed && previous.requests > row.requests)) return false
      if (previous.mixed || previous.version !== row.version) row.mixed = true
    }
    writeAtomic(file, JSON.stringify(row) + '\n')
    return true
  })
}

// A one-time, explicit import of closed sessions from this installation. Leave the old reference
// intact even on concurrent capture, and never infer a zero for an absent or open session.
function freezeBaseline(dataDir, now = Date.now()) {
  const file = baselineFile(dataDir)
  if (fs.existsSync(file)) throw new Error('A baseline already exists')
  const events = readEvents(dataDir)
  const log = readAllEntries(dataDir)
  const prices = loadPrices()
  const rows = []
  let skipped = 0
  for (const entry of fs.readdirSync(path.join(dataDir, 'usage'), { withFileTypes: true })) {
    if (!entry.isDirectory() || !isSessionId(entry.name)) continue
    const row = snapshot(dataDir, entry.name, now, { prices, events, log, historical: true })
    if (row) rows.push(row)
    else skipped++
  }
  if (!rows.some(row => row.complete && !row.mixed && row.version !== 'unknown')) throw new Error('No comparable closed sessions')
  fs.mkdirSync(directory(dataDir), { mode: 0o700, recursive: true })
  return withLock(file, () => {
    if (fs.existsSync(file)) throw new Error('A baseline already exists')
    writeAtomic(file, JSON.stringify({ schema: 1, at: now, skipped, rows }) + '\n')
    return { closed: rows.length, skipped, at: now }
  })
}

module.exports = { directory, baselineFile, saveSession, freezeBaseline }
