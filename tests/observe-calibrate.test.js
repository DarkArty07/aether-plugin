'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir, PLUGIN } = require('./helpers.js')

const c = require(path.join(PLUGIN, 'lib', 'observe-calibrate.js'))
const digest = require(path.join(PLUGIN, 'lib', 'observe-digest.js'))
const CFG = {
  approval: { minAttempts: 5, lowRate: 0.2 }, pairSpeed: { minCalls: 5, ratio: 0.5 }, pairFailureRate: { minCalls: 5, maxRate: 0.4 },
  designRounds: { maxRounds: 6 }, cost: { minCalls: 3, ratio: 2 },
}
const L = (task, step, launchKind = 'first', attempt = 1) => ({ kind: 'launch', task, step, attempt, launchKind, time: attempt, session: 's-1' })
const V = (task, step, verdict) => ({ kind: 'verdict', task, step, verdict, time: 1, session: 's-1' })

test('approvalByStep counts launches, approvals, fixes and rises per step', () => {
  const entries = [
    L('a', 'haiku'), V('a', 'haiku', 'approved'),
    L('b', 'haiku'), V('b', 'haiku', 'fix'), L('b', 'haiku', 'fix', 2), V('b', 'haiku', 'fix'), L('b', 'sonnet', 'rise', 3), V('b', 'sonnet', 'approved'),
    { kind: 'launch', task: 'c', step: null, launchKind: 'refused' },
  ]
  assert.deepEqual(c.approvalByStep(entries), {
    haiku: { launches: 3, approved: 1, fixes: 1, rises: 0 },
    sonnet: { launches: 1, approved: 1, fixes: 0, rises: 1 },
  })
})

test('a step that almost never approves is flagged with its numbers and a proposal (E6)', () => {
  const six = Array.from({ length: 6 }, (_, i) => L(`t${i}`, 'haiku', 'first', 1))
  const found = c.calibrationSignals({ delegateEntries: six }, CFG)
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'approval-low:haiku')
  assert.equal(found[0].kind, 'calibration')
  assert.deepEqual(found[0].numbers, { step: 'haiku', launches: 6, approved: 0, rate: 0 })
  assert.match(found[0].proposal, /haiku/)
  assert.deepEqual(c.calibrationSignals({ delegateEntries: six.slice(0, 4) }, CFG), [])
})

const PAIR = { id: 'agy/gemini-3.8-flash@medium', harness: 'agy', group: 'flash', effort: 'medium', outputTokensPerSecond: 100, costPerTaskUsd: 0.1, intelligence: 33 }
const KEY = 'agy/flash@medium'

test('a pair far below its sheet speed, or failing too often, is flagged', () => {
  const lanes = { [KEY]: { calls: 10, ok: 5, quota: 0, account: 0, outputTokens: 5000, durationMs: 500000, usd: 0, pricedCalls: 0, tasks: 0 } }
  const found = c.calibrationSignals({ lanes, pairs: [PAIR] }, CFG)
  assert.deepEqual(found.map((f) => f.id).sort(), [`pair-failing-rate:${KEY}`, `pair-slow:${KEY}`])
  const slow = found.find((f) => f.type === 'pair-slow')
  assert.deepEqual(slow.numbers, { observed: 10, ficha: 100, ok: 5 })
  assert.deepEqual(found.find((f) => f.type === 'pair-failing-rate').numbers, { calls: 10, ok: 5, rate: 0.5 })
  const fine = { [KEY]: { calls: 5, ok: 5, quota: 0, account: 0, outputTokens: 5000, durationMs: 50000, usd: 0, pricedCalls: 0, tasks: 0 } }
  assert.deepEqual(c.calibrationSignals({ lanes: fine, pairs: [PAIR] }, CFG), [])
  assert.deepEqual(c.calibrationSignals({ lanes, pairs: [{ ...PAIR, outputTokensPerSecond: null }] }, CFG).map((f) => f.type), ['pair-failing-rate'])
})

// R27: a call that ran out of quota or hit an account refusal is not a failure of the pair.
test('R27: quota and account calls are not failures of the pair in pair-failing-rate', () => {
  const lane = (ok, quota, account) => ({ [KEY]: { calls: 10, ok, quota, account, outputTokens: 0, durationMs: 0, usd: 0, pricedCalls: 0, tasks: 0 } })
  assert.deepEqual(c.calibrationSignals({ lanes: lane(5, 3, 2), pairs: [PAIR] }, CFG), [])
  const found = c.calibrationSignals({ lanes: lane(5, 0, 0), pairs: [PAIR] }, CFG)
  assert.deepEqual(found.map((f) => f.type), ['pair-failing-rate'])
  assert.deepEqual(found[0].numbers, { calls: 10, ok: 5, rate: 0.5 })
  // Three good calls, two quota calls and none refused: five failures in ten calls, half of them.
  assert.deepEqual(c.calibrationSignals({ lanes: lane(3, 2, 0), pairs: [PAIR] }, CFG).map((f) => f.type), ['pair-failing-rate'])
})

test('a design role with more rounds than the limit in one design is flagged (E6)', () => {
  assert.deepEqual(c.calibrationSignals({ seats: { 'd1/judge': 6 } }, CFG), [])
  const found = c.calibrationSignals({ seats: { 'd1/judge': 7 } }, CFG)
  assert.equal(found[0].id, 'design-rounds:d1/judge')
  assert.deepEqual(found[0].numbers, { rounds: 7, design: 'd1', seat: 'judge' })
})

test('R24: design-rounds names the feature with a slash and the seat correctly', (t) => {
  const dir = tempDir(t)
  const round = (time) => JSON.stringify({ kind: 'seat', time, session: 's-r', seat: 'judge', feature: 'specs/054-x', design: null, status: 'native' })
  fs.mkdirSync(path.join(dir, 'lanes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lanes', 's-r.jsonl'), Array.from({ length: 7 }, (_, i) => round(i + 1)).join('\n') + '\n')
  const { seats } = digest.digestSession(dir, 's-r')
  const found = c.calibrationSignals({ seats }, CFG)
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'design-rounds:specs/054-x/judge')
  assert.equal(found[0].title, 'Too many rounds in the judge role of design specs/054-x')
  assert.deepEqual(found[0].numbers, { rounds: 7, design: 'specs/054-x', seat: 'judge' })
})

test('an estimated cost far from the real one is flagged; a null sheet cost is not', () => {
  const lanes = { [KEY]: { calls: 3, ok: 3, quota: 0, account: 0, outputTokens: 300, durationMs: 3000, usd: 3.3, pricedCalls: 3, tasks: 3 } }
  const found = c.calibrationSignals({ lanes, pairs: [PAIR] }, CFG)
  assert.equal(found.length, 1)
  assert.equal(found[0].id, `cost-mismatch:${KEY}`)
  assert.ok(Math.abs(found[0].numbers.actual - 1.1) < 1e-9)
  assert.equal(found[0].numbers.ficha, 0.1)
  assert.equal(found[0].numbers.calls, 3)
  assert.deepEqual(c.calibrationSignals({ lanes, pairs: [{ ...PAIR, costPerTaskUsd: null }] }, CFG), [])
})

// R25: the cost is per task, so the good calls' usd is divided by the tasks they belong to, not by the calls.
test('R25: the cost-mismatch compares per task with per task; a pair with no good call proposes no cost', () => {
  const lane = (usd, tasks) => ({ [KEY]: { calls: 3, ok: 3, quota: 0, account: 0, outputTokens: 300, durationMs: 3000, usd, pricedCalls: 3, tasks } })
  // $0.30 over three calls of one task is $0.30 per task, three times the sheet's $0.10 per task.
  const found = c.calibrationSignals({ lanes: lane(0.3, 1), pairs: [PAIR] }, CFG)
  assert.deepEqual(found.map((f) => f.type), ['cost-mismatch'])
  assert.ok(Math.abs(found[0].numbers.actual - 0.3) < 1e-9)
  assert.deepEqual(c.calibrationSignals({ lanes: lane(0.3, 3), pairs: [PAIR] }, CFG), [])
  // Priced calls with no task (a design round) and no good call at all give no cost to judge.
  assert.deepEqual(c.calibrationSignals({ lanes: lane(0.3, 0), pairs: [PAIR] }, CFG), [])
  const none = { [KEY]: { calls: 3, ok: 0, quota: 0, account: 0, outputTokens: 0, durationMs: 0, usd: 0, pricedCalls: 0, tasks: 0 } }
  assert.deepEqual(c.calibrationSignals({ lanes: none, pairs: [PAIR] }, CFG), [])
})

// A summary written before the good-call figures (no tasks) covers failed calls too: it judges no cost and no speed.
test('a stored summary with no new fields produces no cost and no slowness proposal', () => {
  const old = { calls: 10, ok: 10, outputTokens: 5000, durationMs: 500000, usd: 50, pricedCalls: 10 }
  assert.deepEqual(c.calibrationSignals({ lanes: { [KEY]: old }, pairs: [PAIR] }, CFG), [])
  assert.deepEqual(c.calibrationSignals({ lanes: { [KEY]: { ...old, tasks: null } }, pairs: [PAIR] }, CFG), [])
  assert.deepEqual(c.calibrationSignals({ lanes: { [KEY]: { ...old, tasks: 10 } }, pairs: [PAIR] }, CFG).map((f) => f.type).sort(), ['cost-mismatch', 'pair-slow'])
})

test('producing the signals changes no configuration value (R6)', () => {
  const root = path.join(PLUGIN)
  const files = [...fs.readdirSync(path.join(root, 'config')).filter((n) => n.endsWith('.json')).map((n) => path.join(root, 'config', n)),
    ...fs.readdirSync(path.join(root, 'agents')).map((n) => path.join(root, 'agents', n))]
  const hash = () => files.map((f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')).join()
  const before = hash()
  c.calibrationSignals({ delegateEntries: [L('a', 'haiku')], lanes: { [KEY]: { calls: 5, ok: 0, outputTokens: 1, durationMs: 1000000, usd: 9, pricedCalls: 5 } }, seats: { 'd/j': 9 }, pairs: [PAIR] }, CFG)
  assert.equal(hash(), before)
  assert.deepEqual(c.calibrationSignals({}, CFG), [])
})

test('proposals say that the adjustment is not applied (acceptance)', () => {
  const entries = [
    ...Array.from({ length: 6 }, (_, i) => L(`t${i}`, 'haiku', 'first', 1)),
  ]
  const lanes = {
    'agy/flash@medium': { calls: 10, ok: 5, quota: 0, account: 0, outputTokens: 2500, durationMs: 500000, usd: 5.0, pricedCalls: 5, tasks: 5 },
  }
  const seats = { 'd1/writer': 8 }
  const signals = c.calibrationSignals({ delegateEntries: entries, lanes, seats, pairs: [PAIR] }, CFG)
  assert.equal(signals.length, 5)
  for (const s of signals) {
    assert.match(s.proposal, /Not applied automatically\.$/)
  }
})

test('the five signals are written in English, like the rest of the observation (acceptance)', () => {
  const entries = Array.from({ length: 6 }, (_, i) => L(`t${i}`, 'haiku', 'first', 1))
  const lanes = { [KEY]: { calls: 10, ok: 5, quota: 0, account: 0, outputTokens: 2500, durationMs: 500000, usd: 5.0, pricedCalls: 5, tasks: 5 } }
  const signals = c.calibrationSignals({ delegateEntries: entries, lanes, seats: { 'd1/writer': 8 }, pairs: [PAIR] }, CFG)
  const byType = Object.fromEntries(signals.map((s) => [s.type, s]))
  assert.deepEqual(Object.keys(byType).sort(), ['approval-low', 'cost-mismatch', 'design-rounds', 'pair-failing-rate', 'pair-slow'])
  assert.equal(byType['approval-low'].title, 'Low approval rate at step haiku')
  assert.equal(byType['approval-low'].evidence[0], 'Step "haiku": 0 approvals in 6 launches (rate: 0)')
  assert.equal(byType['pair-slow'].title, `Observed speed of ${KEY} below its sheet`)
  assert.equal(byType['pair-failing-rate'].title, `High failure rate in pair ${KEY}`)
  assert.equal(byType['cost-mismatch'].title, `Cost mismatch in pair ${KEY}`)
  assert.equal(byType['design-rounds'].title, 'Too many rounds in the writer role of design d1')
  for (const s of signals) {
    assert.match(s.proposal, /^Proposal: /)
    assert.doesNotMatch(`${s.title} ${s.evidence.join(' ')} ${s.proposal}`, /Propuesta|Baja|Velocidad|Desfase|Exceso|rondas|aprobaciones|lanzamientos|llamadas|costo|fallos|tasa|por tarea|No se aplica/)
  }
})

test('observe-calibrate.js uses no network or process module (R12)', () => {
  const source = fs.readFileSync(path.join(PLUGIN, 'lib', 'observe-calibrate.js'), 'utf8')
  assert.doesNotMatch(source, /node:(http|https|http2|net|tls|dgram|dns|child_process)|child_process|\bfetch\s*\(/)
})

// The calibration window (R16): only the last CALIBRATION_DAYS days of the delegate log and of the
// durable summary feed the calibration signals. The clock is injected, so the cases are exact.
const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 11)
const iso = (ms) => new Date(ms).toISOString()

test('CALIBRATION_DAYS is 30', () => {
  assert.equal(c.CALIBRATION_DAYS, 30)
})

test('recentEntries keeps a line of 10 days and drops one of 40 days, as a number or an ISO time', () => {
  const entries = [
    { line: 1, time: NOW - 10 * DAY },
    { line: 2, time: NOW - 40 * DAY },
    { line: 3, time: iso(NOW - 10 * DAY) },
    { line: 4, time: iso(NOW - 40 * DAY) },
  ]
  assert.deepEqual(c.recentEntries(entries, NOW, 30).map((e) => e.line), [1, 3])
})

test('recentEntries keeps a line exactly 30 days old', () => {
  const entries = [{ line: 1, time: NOW - 30 * DAY }, { line: 2, time: iso(NOW - 30 * DAY) }, { line: 3, time: NOW - 30 * DAY - 1 }]
  assert.deepEqual(c.recentEntries(entries, NOW, 30).map((e) => e.line), [1, 2])
})

test('recentEntries drops a line with no usable time and does not mutate its input', () => {
  const entries = [{ line: 1 }, { line: 2, time: 'not a date' }, { line: 3, time: NOW }]
  const before = JSON.stringify(entries)
  assert.deepEqual(c.recentEntries(entries, NOW, 30).map((e) => e.line), [3])
  assert.equal(JSON.stringify(entries), before)
})

test('recentSessions keeps the sessions whose last is within 30 days and drops the older ones', () => {
  const sessions = {
    fresh: { first: NOW - 12 * DAY, last: NOW - 10 * DAY, lanes: {} },
    edge: { first: NOW - 31 * DAY, last: NOW - 30 * DAY, lanes: {} },
    old: { first: NOW - 50 * DAY, last: NOW - 40 * DAY, lanes: {} },
  }
  assert.deepEqual(Object.keys(c.recentSessions(sessions, NOW, 30)).sort(), ['edge', 'fresh'])
  assert.equal(c.recentSessions(sessions, NOW, 30).fresh, sessions.fresh)
})
