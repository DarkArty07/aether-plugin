'use strict'

// Reconstruct opportunities to reuse a prefix from counters, never from conversation text.
// The frozen cohort is the only source of eligible sessions. A resumed or pruned trace
// must match all four token totals and all the original automatic compaction markers.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { baselineFile } = require('../../plugins/aether/lib/observe-costs')
const { trends } = require('../../plugins/aether/lib/observe-trends')
const { readEvents } = require('../../plugins/aether/lib/observe')
const { readUsageEvents, isSessionId } = require('../../plugins/aether/lib/spend')
const { json, positive } = require('./plan')

const horizons = [10, 50, 100, 250, 500, 1000, 'remaining']
const tokens = ['input', 'output', 'cacheRead', 'cacheWrite']
const size = t => t.input + t.cacheRead + t.cacheWrite
const prefix = 0.99

// Classify the transition INTO this request. A cold prefix is not proof of a
// compaction. Rebuild credit, if explicitly enabled, requires a visible rewrite.
function transition(a, b, compact, options) {
  const prior = size(a.tokens)
  const floor = prior * prefix
  if (compact || !prior || size(b.tokens) < floor) return 'stop'
  if (b.time - a.time < options.gapMinutes * 60000 && b.tokens.cacheRead >= floor) return 'read'
  if (options.rebuild && b.tokens.cacheWrite >= floor) return 'write'
  return 'stop'
}

// Prefix sums keep work linear even for very long sessions. The shared workload
// continues across a reset, but no further benefit is attributed to the old block.
function timeline({ requests, compactions }, options) {
  let marker = 0
  const points = requests.map((r, i) => {
    const last = requests[i - 1]
    let compact = false
    while (marker < compactions.length && compactions[marker] <= r.time) {
      if (i && compactions[marker] > last.time) compact = true
      marker++
    }
    return { ...r.tokens, kind: i ? transition(last, r, compact, options) : 'stop', writes: 0 }
  })
  let end = points.length - 1
  for (let i = end; i >= 0; i--) {
    const t = points[i]
    t.end = end
    if (t.kind === 'stop') end = i - 1
  }
  for (let i = 1; i < points.length; i++) {
    const t = points[i], prev = points[i - 1]
    for (const key of tokens) t[key] += prev[key]
    t.writes = prev.writes + Number(t.kind === 'write')
  }
  return points
}

// Within a session, each eligible position AFTER a request is equally likely.
// Then give every eligible session equal weight. Overlapping windows are not
// independent trials. Keep their weighted histogram, not a per-session record.
function windowStats(all, horizon) {
  const remaining = horizon === 'remaining'
  const eligible = all.filter(s => remaining || s.length > horizon)
  if (!eligible.length) return { horizon, sessions: 0, anchors: 0 }
  const work = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const hist = new Map()
  let anchors = 0, requests = 0
  for (const s of eligible) {
    const n = remaining ? s.length : s.length - horizon
    const w = 1 / (n * eligible.length)
    anchors += n
    for (let i = 0; i < n; i++) {
      const j = remaining ? s.length - 1 : i + horizon
      const last = Math.min(j, s[i].end)
      const writes = s[last].writes - s[i].writes
      const reads = last - i - writes
      requests += (j - i) * w
      for (const k of tokens) work[k] += (s[j][k] - s[i][k]) * w
      const key = reads + '/' + writes
      if (!hist.has(key)) hist.set(key, [reads, writes, 0])
      hist.get(key)[2] += w
    }
  }
  const exposure = [...hist.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  return { horizon, sessions: eligible.length, anchors, requests: remaining ? requests : horizon, work, exposure }
}

function profile(traces, { gapMinutes = 60, rebuild = false } = {}) {
  if (!positive(gapMinutes) || gapMinutes > 1440 || typeof rebuild !== 'boolean') throw Error('Invalid cache assumptions')
  if (!traces.length) throw Error('No intact long-session traces in the frozen baseline')
  const options = { gapMinutes, rebuild, prefix }
  const all = traces.map(t => timeline(t, options))
  return {
    schema: 1, kind: 'aether-long-history', options, sessions: all.length,
    requests: all.reduce((sum, t) => sum + t.length, 0),
    compactions: traces.reduce((sum, t) => sum + t.compactions.length, 0),
    windows: horizons.map(n => windowStats(all, n)),
  }
}

function matches(r, requests, compactions) {
  if (requests.length !== r.requests || !requests.length || compactions.length !== r.compactions) return false
  if (requests.some((e, i) => !Number.isSafeInteger(e.time) || e.time > r.closed || (i && e.time < requests[i - 1].time))) return false
  return tokens.every(k => requests.reduce((n, e) => n + e.tokens[k], 0) === r[k]) &&
    requests.reduce((peak, e) => Math.max(peak, size(e.tokens)), 0) === r.peak
}

function history(dir, options) {
  if (!dir || !fs.existsSync(baselineFile(dir))) throw Error('Expected --data-dir with an existing frozen baseline')
  const baseline = trends(dir, { long: true }).baseline
  const rows = json(baselineFile(dir)).rows.filter(r => r.historical && r.complete && r.mixed === false &&
    r.band === 'long' && /^\d+\.\d+\.\d+$/.test(r.version))
  const reference = new Map(rows.map(r => [r.key, r]))
  if (!rows.length || reference.size !== rows.length || rows.length !== baseline.sessions) throw Error('Inconsistent long-session reference')
  const events = readEvents(dir).filter(e => e.kind === 'PreCompact' && e.trigger === 'auto')
  const traces = []
  const usage = path.join(dir, 'usage')
  for (const entry of fs.readdirSync(usage, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const id = entry.name
    if (!entry.isDirectory() || !isSessionId(id)) continue
    const r = reference.get(createHash('sha256').update(id).digest('hex'))
    if (!r) continue
    const m = readUsageEvents(dir, id, { details: true })
    if (!m.complete || m.vanished) continue
    const requests = m.events.filter(e => e.lead)
    const compactions = events.filter(e => e.session === id && e.time <= r.closed).map(e => e.time).sort((a, b) => a - b)
    if (matches(r, requests, compactions)) traces.push({ requests, compactions })
  }
  const cache = baseline.readUsd + baseline.writeUsd
  return { ...profile(traces, options), reference: {
    sessions: baseline.sessions, requests: baseline.requests, compactions: baseline.compactions,
    missing: baseline.sessions - traces.length, readTokensPerRequest: baseline.readTokensPerRequest,
    cacheLeadPct: baseline.leadUsd ? 100 * cache / baseline.leadUsd : null,
    cacheTotalPct: baseline.totalUsd ? 100 * cache / baseline.totalUsd : null,
  } }
}

module.exports = { history, profile, matches, horizons, tokens }
