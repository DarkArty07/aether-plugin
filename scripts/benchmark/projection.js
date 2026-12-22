'use strict'

// Counterfactuals never change the measured report or its verdicts. One initial
// task, followed by identical work in each arm except for one net context block.
const { loadPrices, ratesFor } = require('../../plugins/aether/lib/prices')
const { version, hash, hosts, positive, json, selection, selected } = require('./plan')
const { horizons, tokens } = require('./history')
const { readCampaign } = require('./runner')
const { report } = require('./report')

const amount = n => Number.isFinite(n) && n >= 0
const integer = n => Number.isSafeInteger(n) && n >= 0
const epsilon = 1e-10
const mean = values => values.reduce((s, n) => s + n, 0) / values.length
const check = (ok, message) => { if (!ok) throw Error(message) }
const keys = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => allowed.includes(k))

function validateHistory(p) {
  const invalid = 'Invalid long-session profile'
  check(keys(p, ['schema', 'kind', 'sessions', 'requests', 'compactions', 'options', 'windows', 'reference']) &&
    keys(p.options, ['prefix', 'gapMinutes', 'rebuild']) && p.schema === 1 && p.kind === 'aether-long-history' &&
    positive(p.sessions) && positive(p.requests) && p.requests >= p.sessions &&
    integer(p.compactions) && p.options?.prefix === 0.99 && typeof p.options.rebuild === 'boolean' &&
    positive(p.options.gapMinutes) && p.options.gapMinutes <= 1440 && Array.isArray(p.windows) && p.windows.length === horizons.length, invalid)
  if (p.reference !== undefined) {
    const r = p.reference
    check(keys(r, ['sessions', 'missing', 'requests', 'compactions', 'readTokensPerRequest', 'cacheLeadPct', 'cacheTotalPct']) &&
      positive(r.sessions) && integer(r.missing) && r.sessions === r.missing + p.sessions &&
      positive(r.requests) && r.requests >= p.requests && integer(r.compactions) && r.compactions >= p.compactions &&
      amount(r.readTokensPerRequest) && [r.cacheLeadPct, r.cacheTotalPct].every(v => v === null || (amount(v) && v <= 100 + epsilon)), invalid)
  }
  for (const [i, w] of p.windows.entries()) {
    check(keys(w, ['horizon', 'sessions', 'anchors', 'requests', 'work', 'exposure']) &&
      w.horizon === horizons[i] && integer(w.sessions) && w.sessions <= p.sessions && integer(w.anchors) &&
      w.anchors <= p.requests && w.anchors >= w.sessions, invalid)
    if (w.horizon === 'remaining') check(w.sessions === p.sessions && w.anchors === p.requests, invalid)
    else check(w.anchors + w.sessions * w.horizon <= p.requests, invalid)
    if (!w.sessions) { check(w.anchors === 0 && Object.keys(w).length === 3, invalid); continue }
    check(keys(w.work, tokens) && tokens.every(k => amount(w.work[k])) && amount(w.requests) &&
      (w.horizon === 'remaining' ? w.requests <= p.requests : w.requests === w.horizon) && Array.isArray(w.exposure), invalid)
    let weight = 0, count = 0
    for (const triple of w.exposure) {
      check(Array.isArray(triple) && triple.length === 3, invalid)
      const [r, b, z] = triple
      check(integer(r) && integer(b) && (p.options.rebuild || !b) && amount(z) && z > 0 &&
        r + b <= (w.horizon === 'remaining' ? p.requests : w.horizon), invalid)
      weight += z
      count += (r + b) * z
    }
    check(Math.abs(1 - weight) < epsilon && count <= w.requests + epsilon, invalid)
  }
  return p
}

const defaults = {
  coordinationUsd: 0, delegateUsd: 0, retryUsd: 0, extraReadTokens: 0, extraWriteTokens: 0,
  extraOutputTokens: 0, extraWallMs: 0, readTps: null, writeTps: null, decodeTps: null,
}
function conditions(overrides = {}) {
  check(keys(overrides, Object.keys(defaults)), 'Unknown scenario assumption')
  const opts = { ...defaults, ...overrides }
  for (const [k, v] of Object.entries(opts)) {
    const valid = k.endsWith('Tps') ? v === null || (amount(v) && v > 0)
      : k.endsWith('Tokens') ? integer(v) : amount(v)
    check(valid && v <= 1e12, 'Invalid ' + k)
  }
  return opts
}

function calibration(data, host, cases, prices) {
  const eligible = [], excluded = []
  const rows = new Map(data.attempts.map(t => [t.key, t]))
  for (const d of data.details) {
    const [, id, name] = d.pair.split('.')
    if (name !== host || !cases.includes(id)) continue
    const a = rows.get(d.pair + '.native'), b = rows.get(d.pair + '.aether')
    let reason = d.excluded || (d.outcome !== 'both' ? 'no-double-delivery' : null)
    if (!reason && (a.critical || b.critical)) reason = 'critical'
    if (!reason && [a, b].some(t => t.usage.scope !== 'session' || !amount(t.usage.totalUsd))) reason = 'partial-cost'
    if (reason) { excluded.push({ pair: d.pair, reason }); continue }
    eligible.push({ pair: d.pair, model: a.observedModel, nativeUsd: a.usage.totalUsd, aetherUsd: b.usage.totalUsd,
      sources: [a.usage.source ?? null, b.usage.source ?? null],
      deltaUsd: b.usage.totalUsd - a.usage.totalUsd, deltaMs: b.wallMs - a.wallMs, receipts: [a.receipt, b.receipt] })
  }
  const pkg = data.packages?.[host] || {}
  const packages = Object.fromEntries(['cli', 'version', 'digest', 'launcher', 'node'].filter(k => typeof pkg[k] === 'string').map(k => [k, pkg[k]]))
  const base = { host, sourceVersion: data.benchmarkVersion, suite: data.suite, packages,
    controls: data.controls, diagnostic: data.solo, eligible, excluded }
  if (!eligible.length) return { ...base, unavailable: 'no-comparable-pair' }
  if (new Set(eligible.map(x => x.model)).size !== 1) return { ...base, unavailable: 'mixed-models' }
  const model = eligible[0].model
  const rates = ratesFor(prices, model)?.rates
  // An aggregate profile cannot reprice a threshold applied to each prompt.
  if (!rates || rates.longPrompt) return { ...base, model, unavailable: rates ? 'tiered-price' : 'unknown-price' }
  const price = { input: rates.input, output: rates.output, cacheRead: rates.cacheRead,
    cacheWrite: prices.cacheWriteTtl.main === '1h' ? rates.cacheWrite1h : rates.cacheWrite5m }
  check(positive(prices.per) && tokens.every(k => amount(price[k])), 'Invalid token tariffs')
  return { ...base, model, per: prices.per, price, nativeUsd: mean(eligible.map(e => e.nativeUsd)),
    aetherUsd: mean(eligible.map(e => e.aetherUsd)), deltaUsd: mean(eligible.map(e => e.deltaUsd)),
    deltaMs: mean(eligible.map(e => e.deltaMs)) }
}

function readsFor(delta, perRead) {
  if (delta <= 0) return 0
  if (perRead <= 0) return null
  const n = Math.ceil(delta / perRead - epsilon)
  return Number.isSafeInteger(n) ? Math.max(1, n) : null
}

// ms/token is a scenario input, never inferred from wall time or from another
// provider's generation throughput. Only the EXTRA output uses decode speed.
function clock(seed, opts, block, reads, writes) {
  const read = block * reads - opts.extraReadTokens, write = block * writes - opts.extraWriteTokens
  if (!opts.readTps || ((block * writes || opts.extraWriteTokens) && !opts.writeTps) || (opts.extraOutputTokens && !opts.decodeTps)) return null
  const fixed = seed.deltaMs + opts.extraWallMs + 1000 * (opts.extraOutputTokens / (opts.decodeTps || 1) +
    opts.extraWriteTokens / (opts.writeTps || 1) + opts.extraReadTokens / opts.readTps)
  return { savedMs: 1000 * (read / opts.readTps + write / (opts.writeTps || 1) -
    opts.extraOutputTokens / (opts.decodeTps || 1)) - seed.deltaMs - opts.extraWallMs,
    breakEvenReads: readsFor(fixed, 1000 * block / opts.readTps) }
}

function scenario(seed, opts, block, windows) {
  const { price, per } = seed
  const extraUsd = opts.coordinationUsd + opts.delegateUsd + opts.retryUsd +
    (opts.extraReadTokens * price.cacheRead + opts.extraWriteTokens * price.cacheWrite + opts.extraOutputTokens * price.output) / per
  const initial = seed.deltaUsd + extraUsd
  const read = block * price.cacheRead / per
  const rewrite = block * price.cacheWrite / per
  const threshold = delta => readsFor(delta, read)
  const rows = windows.map(w => {
    if (!w.sessions) return { horizon: w.horizon, sessions: 0 }
    const sharedUsd = tokens.reduce((sum, k) => sum + w.work[k] * price[k], 0) / per
    let reads = 0, rewrites = 0, covered = 0
    for (const [r, b, weight] of w.exposure) {
      reads += weight * r
      rewrites += weight * b
      if (r * read + b * rewrite >= initial - epsilon) covered += weight
    }
    const differential = reads * read + rewrites * rewrite
    const nativeUsd = sharedUsd + seed.nativeUsd + Math.max(0, differential)
    const aetherUsd = sharedUsd + seed.aetherUsd + extraUsd + Math.max(0, -differential)
    const savedUsd = differential - initial
    const unit = (reads * price.cacheRead + rewrites * price.cacheWrite) / per
    return { horizon: w.horizon, sessions: w.sessions, anchors: w.anchors, requests: w.requests,
      reads, rewrites, sharedUsd, nativeUsd, aetherUsd, savedUsd, savedPct: nativeUsd ? savedUsd * 100 / nativeUsd : null,
      breakEvenTokens: readsFor(initial, unit), coveredPct: Math.min(100, covered * 100),
      // Required marginal wall-time reduction, independent of any guessed TPS.
      requiredMsPerRead: block > 0 && reads && !rewrites && !opts.extraReadTokens && !opts.extraWriteTokens && !opts.extraOutputTokens
        ? Math.max(0, seed.deltaMs + opts.extraWallMs) / reads : null,
      clock: clock(seed, opts, block, reads, rewrites) }
  })
  return { block, extraUsd, breakEvenReads: threshold(initial),
    withExtra350k: threshold(initial + 350000 * price.cacheRead / per),
    perPairReads: seed.eligible.map(t => threshold(t.deltaUsd + extraUsd)), rows }
}

function project(reports, profiles, { config = {}, prices = loadPrices(), cases = selected, requested } = {}) {
  check(keys(config, ['blocks', 'providers']) && (config.providers === undefined || keys(config.providers, hosts)), 'Invalid projection config')
  const blocks = config.blocks === undefined ? [0, 5000, 20000, 50000] : config.blocks
  check(Array.isArray(blocks) && blocks.length && blocks.length <= 20 && new Set(blocks).size === blocks.length &&
    blocks.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 1000000), 'Invalid net token blocks')
  const chosen = selection(cases, selected)
  const inputs = reports.flatMap(r => Object.keys(r.byHost).filter(h => !requested || requested.includes(h)).map(h => [h, r]))
  check(inputs.length && profiles.length, 'Expected campaign and history inputs')
  check(new Set(inputs.map(([h]) => h)).size === inputs.length, 'Use one campaign per host, without pooling')
  check(!requested || requested.every(h => inputs.some(([name]) => h === name)), 'Missing requested host')
  const seeds = inputs.map(([h, r]) => ({ ...calibration(r, h, chosen, prices), options: conditions(config.providers?.[h]) }))
  const histories = profiles.map(validateHistory).map(p => {
    const { windows, ...info } = p
    return { ...info, hash: hash(p), byHost: Object.fromEntries(seeds.map(s => [s.host, s.unavailable ? []
      : blocks.map(b => scenario(s, s.options, b, windows))])) }
  })
  return { schema: 1, kind: 'counterfactual', benchmarkVersion: version, tariffHash: hash(prices), blocks, seeds, histories }
}

function fromFiles(opts) {
  const { in: dirs = [], reviews = [], history = [] } = opts
  check(!reviews.length || reviews.length === dirs.length, 'Supply one --reviews per --in, in the same order')
  const reports = dirs.map((dir, i) => report(readCampaign(dir), { reviews: reviews[i] ? json(reviews[i]) : {} }))
  return project(reports, history.map(f => json(f)), { config: opts.config ? json(opts.config) : {},
    cases: opts.cases, requested: opts.hosts ? selection(opts.hosts) : undefined })
}

module.exports = { project, fromFiles, validateHistory, scenario, conditions }
