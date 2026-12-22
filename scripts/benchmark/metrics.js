'use strict'

const { loadPrices, priceEntry } = require('../../plugins/aether/lib/prices')
const { laneTokens } = require('../../plugins/aether/lib/spend-tokens')
const { positive } = require('./plan')
const prices = loadPrices()
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null
const money = n => Number.isFinite(n) && n >= 0 ? n : null
const delta = (a, b) => Number.isFinite(a) && Number.isFinite(b) ? b - a : null
const pct = (a, b) => a > 0 && Number.isFinite(b) ? 100 * (b / a - 1) : null

function median(numbers) {
  const values = numbers.filter(Number.isFinite).sort((a, b) => a - b)
  const n = values.length
  return n ? (values[Math.floor(n / 2)] + values[Math.floor((n - 1) / 2)]) / 2 : null
}

// A session, an API call and decoding have three different clocks. A CLI's
// duration_api_ms includes queueing, prefill and transport. Never use it as decode time.
function usageOf(host, result, model, { children = false, complete = false } = {}) {
  const u = result?.usage || {}
  const input = count(u.input_tokens)
  const output = count(u.output_tokens)
  const cacheRead = count(host === 'codex' ? u.cached_input_tokens :
    host === 'agy' ? u.cache_read_tokens : u.cache_read_input_tokens)
  const cacheWrite = count(u.cache_creation_input_tokens ?? u.cache_write_input_tokens)
  const thinking = count(u.thinking_tokens ?? u.reasoning_output_tokens)
  const total = count(u.total_tokens)
  const apiMs = count(result?.duration_api_ms)
  let knownUsd = money(result?.total_cost_usd)
  let source = knownUsd === null ? null : 'cli'
  // AGY 1.6.2 can report thinking as a subset of output. Reconcile the
  // provider's total before invoking the same normalizer as the spend report.
  let billedOutput = output
  if (host === 'agy') {
    const accounted = input !== null && output !== null && total !== null &&
      ((total === input + output && (thinking === null || thinking <= output)) ||
       (thinking !== null && total === input + output + thinking))
    billedOutput = accounted ? laneTokens({ input, output, thinking, total }).output : null
  }
  if (knownUsd === null && host !== 'claude' && input !== null && billedOutput !== null && cacheRead !== null &&
      (host !== 'codex' || input >= cacheRead + (cacheWrite ?? 0))) {
    knownUsd = money(priceEntry({ model, input: host === 'codex' ? input - cacheRead - (cacheWrite ?? 0) : input,
      output: billedOutput, cacheRead, cacheWrite: cacheWrite ?? 0 }, prices))
    if (knownUsd !== null) source = 'list-estimate'
  }
  const scope = knownUsd === null ? 'unknown' : complete && !children ? 'session' : 'partial'
  return { input, output, billedOutput, thinking, total, cacheRead, cacheWrite, apiMs, knownUsd, source, scope,
    totalUsd: scope === 'session' ? knownUsd : null }
}

// A separate measurement can be attached to a specific, immutable attempt. Accept
// only model-reported decode intervals in the same clock as the session, covering
// every output token once. Parallel work has no additive wall-time correction.
function decode(row, meter) {
  if (!meter) return null
  if (meter.source !== 'provider-decode' || meter.receipt !== row.receipt || !row.receipt ||
      !Array.isArray(meter.calls) || !meter.calls.length || !row.observedModel || row.children !== false ||
      row.usage.thinking > 0) throw Error('Unmatched or partial decode evidence for ' + row.key)
  let end = 0, tokens = 0, ms = 0
  const ids = new Set()
  for (const call of meter.calls) {
    if (!call || !positive(call.tokens) || typeof call.id !== 'string' || !call.id || ids.has(call.id) ||
        call.model !== row.observedModel || !Number.isFinite(call.startMs) || !Number.isFinite(call.endMs) ||
        call.startMs < end || call.endMs <= call.startMs || call.endMs > row.wallMs) {
      throw Error('Invalid or overlapping decode interval for ' + row.key)
    }
    ids.add(call.id)
    ms += call.endMs - call.startMs
    tokens += call.tokens
    end = call.endMs
  }
  if (tokens !== row.usage.output || !Number.isFinite(1000 * tokens / ms)) throw Error('Inconsistent token count for ' + row.key)
  return { ms, tokens, tokensPerSecond: 1000 * tokens / ms }
}

// Reprice only the sequential decode part at the pair's pooled rate. Extra
// generated tokens still cost time. Everything outside decode stays on the clock.
function timing(a, b) {
  const measured = { wallDeltaMs: delta(a.wallMs, b.wallMs), wallDeltaPct: pct(a.wallMs, b.wallMs),
    outputDelta: delta(a.usage.output, b.usage.output), apiDeltaMs: delta(a.usage.apiMs, b.usage.apiMs), adjusted: null }
  if (!a.decode || !b.decode) return measured
  const referenceTps = 1000 * (a.decode.tokens + b.decode.tokens) / (a.decode.ms + b.decode.ms)
  const wall = row => row.wallMs - row.decode.ms + row.decode.tokens * 1000 / referenceTps
  measured.adjusted = { referenceTps, nativeTps: a.decode.tokensPerSecond, aetherTps: b.decode.tokensPerSecond,
    nativeMs: wall(a), aetherMs: wall(b), deltaMs: delta(wall(a), wall(b)), deltaPct: pct(wall(a), wall(b)) }
  return measured
}

function summarize(rows) {
  const passed = rows.filter(r => r.status === 'pass')
  const measured = rows.filter(r => Number.isFinite(r.usage.totalUsd))
  const totalUsd = measured.length && measured.length === rows.length ? rows.reduce((n, r) => n + r.usage.totalUsd, 0) : null
  const recorded = rows.filter(r => Number.isFinite(r.usage.knownUsd))
  const knownUsd = recorded.length ? recorded.reduce((n, r) => n + r.usage.knownUsd, 0) : null
  const asked = rows.filter(r => Number.isInteger(r.questions))
  return {
    attempts: rows.length, delivered: passed.length,
    failures: rows.filter(r => r.status === 'fail').length,
    review: rows.filter(r => r.status === 'review').length, invalid: rows.filter(r => r.status === 'invalid').length,
    critical: rows.filter(r => r.critical).length,
    rapid: { medianDeliveryMs: median(passed.map(r => r.wallMs)), allWallMs: rows.reduce((n, r) => n + r.wallMs, 0),
      lostMs: rows.filter(r => r.status === 'fail').reduce((n, r) => n + r.wallMs, 0) },
    autonomous: { observed: asked.length, questions: asked.length ? asked.reduce((n, r) => n + r.questions, 0) : null,
      denials: rows.filter(r => r.denied).length },
    delegation: { observed: rows.filter(r => r.children === true).length, deviations: rows.filter(r => r.routeStatus === 'fail').length,
      unknown: rows.filter(r => r.routeStatus === 'review' || r.children === null).length },
    affordable: { coverage: measured.length, knownUsd, totalUsd,
      usdPerDelivery: totalUsd === null || !passed.length ? null : totalUsd / passed.length },
    robust: { functionalPassed: rows.filter(r => r.functional === 'pass').length,
      functionalFailed: rows.filter(r => r.functional && r.functional !== 'pass').length,
      empty: rows.filter(r => r.empty).length },
  }
}
module.exports = { median, timing, summarize, decode, usageOf, count }
