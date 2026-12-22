'use strict'

// Read the existing local ledgers on demand. A session, task and attempt identify a delegate.
// A lane run identifies all its editing calls, including failed writers and the reviewer.
// Family: delegate.

const { installDirs } = require('./run.js')
const { readAllLogs } = require('./lanes.js')
const { readUsageEvents } = require('./spend.js')
const { laneTokens } = require('./spend-tokens.js')
const { loadPrices, priceEntry } = require('./prices.js')
const { isLaunch } = require('./delegate-log.js')

function meteredCall(entry, prices) {
  const { model, harness, role, effort, status, durationMs } = entry
  const tokens = laneTokens(entry.usage ?? {})
  const measured = Object.values(tokens).some(n => n > 0)
  return {
    model, harness, role: role ?? 'reviewer', effort: effort ?? null, status, durationMs: durationMs ?? null,
    tokens: measured ? tokens : null,
    usd: measured ? priceEntry({ model, ...tokens, agent: 'lane' }, prices) : null,
  }
}

function usageIndex(dataDir, entries, prices) {
  const runs = new Map()
  const sessions = new Set()
  const byAgent = new Map()
  for (const entry of entries) {
    if (entry.kind === 'result' && entry.laneRun) runs.set(entry.laneRun, [])
    if (isLaunch(entry) && entry.route && entry.session) sessions.add(entry.session)
  }
  if (runs.size) for (const entry of readAllLogs(dataDir)) {
    if (entry.kind === 'call' && runs.has(entry.run)) runs.get(entry.run).push(meteredCall(entry, prices))
  }
  for (const id of sessions) {
    for (const dir of installDirs(dataDir)) {
      const meter = readUsageEvents(dir, id, { prices, details: true })
      if (!meter.exists) continue
      for (const { delegate, model, effort, tokens, usd } of meter.events) {
        if (!delegate) continue
        const key = JSON.stringify([id, delegate.task, delegate.attempt])
        if (!byAgent.has(key)) byAgent.set(key, [])
        const known = Object.values(tokens).every(n => Number.isSafeInteger(n) && n >= 0) && Object.values(tokens).some(n => n > 0)
        byAgent.get(key).push({ harness: 'claude', model, effort, tokens: known ? tokens : null, usd: known ? usd : null })
      }
      break // the first install with meter parts owns the session, as in spend.js
    }
  }
  return { runs, byAgent }
}

// Resolve a reopened auto-approval to its last verdict. Never infer success from a launch,
// attribute a different writer's tokens by time, or substitute AA's cost for a missing reading.
function observations(dataDir, tasks) {
  const prices = loadPrices()
  const { runs, byAgent } = usageIndex(dataDir, tasks.flatMap(task => task.list), prices)
  const samples = []
  for (const { id, list } of tasks) {
    const launches = list.filter(isLaunch)
    for (const launch of launches) {
      const { route, session, attempt, time } = launch
      if (!route) continue
      const own = e => e.attempt === attempt
      const result = list.findLast(e => own(e) && e.kind === 'result')
      const ended = list.some(e => own(e) && ['answer', 'ended'].includes(e.kind))
      const verdicts = list.filter(e => own(e) && e.kind === 'verdict')
      const verdict = verdicts.at(-1)
      const approved = verdict?.verdict === 'approved'
      const native = byAgent.get(JSON.stringify([session, id, attempt])) ?? []
      const calls = [
        ...list.filter(e => e.kind === 'outcome' && e.launchAttempt === attempt).map(e => meteredCall(e, prices)),
        ...(runs.get(result?.laneRun) ?? []),
        ...native.map(call => ({ ...call, role: route.role })),
      ]
      const external = !ended && result?.ok === true && result.pair?.id
      const rescued = ended
      const delivered = external || (rescued ? route.fallback : null)
      const measured = calls.length > 0 && calls.every(c => Number.isFinite(c.usd)) &&
        (!external || calls.some(c => c.harness !== 'claude' && c.role === route.role && c.status === 'ok')) &&
        (!rescued || native.length > 0)
      samples.push({
        session, task: id, attempt, time, kind: launch.edits ? 'edit' : 'read', ...route,
        selected: launch.selected, delivered, points: external ? result.points ?? null : rescued ? route.fallbackPoints : null,
        basis: external ? result.basis ?? null : rescued ? 'measured' : null,
        launchKind: launch.launchKind, status: result?.status ?? null, verdict: verdict?.verdict ?? null,
        cause: verdict?.cause ?? null, findings: verdict?.input?.findings?.length ?? 0,
        automatic: verdict?.auto === true, reopened: verdicts.length > 1 && verdicts.some(v => v.auto),
        interventions: verdicts.filter(v => !v.auto).length, correctedOwns: !!verdict?.ownsFix,
        firstTry: verdict ? approved && attempt === 1 : null, elapsedMs: verdict ? Math.max(0, verdict.time - time) : null,
        timeToApprovalMs: approved && launches[0].attempt === 1 ? Math.max(0, verdict.time - launches[0].time) : null,
        calls, listPriceUsd: measured ? calls.reduce((sum, c) => sum + c.usd, 0) : null,
      })
    }
  }
  return { samples, pricing: prices.basis }
}

module.exports = { observations }
