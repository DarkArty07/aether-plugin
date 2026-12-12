'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir, PLUGIN } = require('./helpers.js')

const observe = require(path.join(PLUGIN, 'lib', 'observe.js'))
const { readObservations } = require(path.join(PLUGIN, 'lib', 'observe-read.js'))
const lanes = require(path.join(PLUGIN, 'lib', 'lanes.js'))
const { loadPrices, priceEntry } = require(path.join(PLUGIN, 'lib', 'prices.js'))

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
const jsonl = (list) => list.map((e) => JSON.stringify(e)).join('\n') + '\n'
const PAIRS = [{ id: 'agy/gemini-3.8-flash@medium', harness: 'agy', group: 'flash', effort: 'medium', outputTokensPerSecond: null, costPerTaskUsd: null, intelligence: 33 }]
const RANK = { failure: 0, calibration: 1, friction: 2 }

function fixture(t) {
  const dataDir = tempDir(t)
  const repoRoot = tempDir(t)
  write(path.join(dataDir, 'delegates', 'log.jsonl'), jsonl([
    { kind: 'launch', time: 10, session: 's-1', task: 't2', step: 'haiku', attempt: 1, launchKind: 'first' },
    { kind: 'verdict', time: 20, session: 's-1', task: 't2', step: 'haiku', verdict: 'fix', next: { kind: 'fix', cause: 'fix' }, reason: 'ZEBRA reason' },
    { kind: 'launch', time: 30, session: 's-1', task: 't2', step: 'sonnet', attempt: 2, launchKind: 'rise' },
    { kind: 'launch', time: 400, session: 's-1', task: 't9', step: 'haiku', attempt: 1, launchKind: 'first' },
    { kind: 'answer', time: 41, session: 's-1', task: 't9', attempt: 1, text: 'ZEBRA answer' },
  ]))
  observe.appendEvent(dataDir, { time: 500, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup' })
  for (let i = 0; i < 3; i++) observe.appendEvent(dataDir, { time: 600 + i, session: 's-1', kind: 'PostToolUseFailure', tool: 'Bash' })
  observe.appendEvent(dataDir, { time: 700, session: 's-1', kind: 'PreCompact', trigger: 'auto' })
  write(path.join(dataDir, 'observe', 'faults', 's-1.json'), JSON.stringify({ session: 's-1', count: 2, faults: [
    { time: 800, source: 'register.flush', class: 'write-failed' }, { time: 801, source: 'register.flush', class: 'write-failed' }] }))
  write(path.join(repoRoot, '.aether', 'pending.jsonl'), jsonl([{ time: 1000, session: 's-1', class: 'push', command: 'git push origin ZEBRA', cwd: '/x', mode: 'enforce' }]))
  write(path.join(repoRoot, '.aether', 'autonomy', 'grants.json'), JSON.stringify({ grants: [{ class: 'push', scope: 'repo', quote: 'ZEBRA QUOTE', session: 's-1', time: 1, added: new Date(1500).toISOString() }], revoked: [] }))
  // A session whose lane log was pruned: only the durable summary remembers it.
  write(path.join(dataDir, 'observe', 'summary.json'), JSON.stringify({ version: 1, sessions: { 's-old': {
    first: 1, last: 2, events: {}, toolFailures: {}, faults: {}, seats: {},
    lanes: { 'agy/flash@medium': { calls: 8, ok: 2, quota: 0, account: 0, outputTokens: 100, durationMs: 1000, usd: 0, pricedCalls: 0, tasks: 2 } } } } }))
  return { dataDir, repoRoot }
}

test('the reading orders failures, calibrations and friction, each with evidence and a drafted issue (E7, C4)', (t) => {
  const { dataDir, repoRoot } = fixture(t)
  const { items } = readObservations({ dataDir, repoRoot, now: 5000, pairs: PAIRS, cfg: observe.loadObserveConfig() })
  const types = items.map((i) => i.type)
  for (const type of ['rise-without-reason', 'rule-broken', 'blocked-by-mistake', 'fault', 'pair-failing-rate', 'tool-failures', 'compactions']) assert.ok(types.includes(type), type)
  const compare = (a, b) => RANK[a.kind] - RANK[b.kind] || b.evidence.length - a.evidence.length || b.lastTime - a.lastTime || (a.id < b.id ? -1 : 1)
  assert.deepEqual(items.map((i) => i.id), [...items].sort(compare).map((i) => i.id))
  for (const item of items) assert.ok(item.evidence.length > 0, item.id)
  for (const item of items.filter((i) => i.kind === 'failure')) {
    assert.ok(item.issue.title.length > 0 && item.issue.body.includes('## Evidence'), item.id)
    const file = path.join(dataDir, 'observe', 'issues', `${item.id.replace(/[^A-Za-z0-9._-]/g, '-')}.md`)
    assert.ok(fs.readFileSync(file, 'utf8').includes(item.evidence[0]), file)
  }
  assert.equal(items.find((i) => i.type === 'fault').numbers.count, 2)
  assert.equal(items.find((i) => i.type === 'tool-failures').numbers.count, 3)
  assert.ok(Array.isArray(items.find((i) => i.type === 'pair-failing-rate').sessions))
})

test('no file the reading writes carries a command, a quote or an answer (R10, E12)', (t) => {
  const { dataDir, repoRoot } = fixture(t)
  const result = readObservations({ dataDir, repoRoot, now: 5000, pairs: PAIRS, cfg: observe.loadObserveConfig() })
  assert.equal(JSON.stringify(result).includes('ZEBRA'), false)
  for (const entry of fs.readdirSync(path.join(dataDir, 'observe'), { recursive: true })) {
    const file = path.join(dataDir, 'observe', entry)
    if (fs.statSync(file).isFile()) assert.equal(fs.readFileSync(file, 'utf8').includes('ZEBRA'), false, entry)
  }
  assert.ok(fs.existsSync(path.join(dataDir, 'observe', 'read.json')))
})

test('a reading removes the drafts of findings that are gone, and no other file of the folder', (t) => {
  const { dataDir, repoRoot } = fixture(t)
  const options = { dataDir, repoRoot, now: 5000, pairs: PAIRS, cfg: observe.loadObserveConfig() }
  readObservations(options)
  const issues = path.join(dataDir, 'observe', 'issues')
  const current = path.join(issues, 'fault-register.flush.md')
  assert.ok(fs.existsSync(current))
  // A draft of a finding that is gone, a draft the owner kept by hand, and a file of the owner's that is not a draft.
  const stale = path.join(issues, 'fault-register.gone.md')
  write(stale, '# Silent faults in register.gone\n\n## Evidence\n\n- an old count\n')
  write(path.join(issues, 'fault-my-notes.md'), 'my own notes about faults')
  write(path.join(issues, 'notes.md'), 'a file of the owner')
  readObservations(options)
  assert.equal(fs.existsSync(stale), false)
  assert.equal(fs.existsSync(current), true)
  assert.equal(fs.readFileSync(path.join(issues, 'fault-my-notes.md'), 'utf8'), 'my own notes about faults')
  assert.equal(fs.readFileSync(path.join(issues, 'notes.md'), 'utf8'), 'a file of the owner')
})

test('with nothing recorded the reading is an empty list and does not throw', (t) => {
  const { items } = readObservations({ dataDir: tempDir(t), repoRoot: null, now: 1, pairs: [], cfg: observe.loadObserveConfig() })
  assert.deepEqual(items, [])
})

test('the reading source has no network or process module (R12)', () => {
  const source = fs.readFileSync(path.join(PLUGIN, 'lib', 'observe-read.js'), 'utf8')
  assert.doesNotMatch(source, /node:(http|https|http2|net|tls|dgram|dns|child_process)|child_process|\bfetch\s*\(|\bgh\s+(issue|api)/)
})

test('pending log and enforce entries remain local signals with their actual modes', (t) => {
  const dataDir = tempDir(t); const repoRoot = tempDir(t)
  write(path.join(repoRoot, '.aether', 'pending.jsonl'), jsonl(['log', 'enforce'].flatMap((mode) => [1, 2].map((time) => ({ time, mode, class: mode, command: `command ${mode}`, session: 's' })))))
  const items = readObservations({ dataDir, repoRoot, pairs: [] }).items.filter((i) => i.type === 'blocked-by-mistake')
  assert.equal(items.length, 2)
  for (const item of items) {
    assert.equal(item.kind, 'friction')
    assert.equal(item.numbers.mode, item.numbers.class)
    assert.equal(item.issue, undefined)
  }
})

test('notice claims are private, sanitized and consumed only once', (t) => {
  const dataDir = tempDir(t)
  const { saveNotice, takeNotices } = require(path.join(PLUGIN, 'lib', 'observe-notice.js'))
  saveNotice(dataDir, { number: 42, url: 'https://github.com/owner/repo/issues/42', id: 'rise-without-reason:private-task:1' })
  const dir = path.join(dataDir, 'observe', 'notices')
  const file = path.join(dir, fs.readdirSync(dir)[0])
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.equal(fs.readFileSync(file, 'utf8').includes('private-task'), false)
  assert.deepEqual(takeNotices(dataDir), [{ number: 42, url: 'https://github.com/owner/repo/issues/42', reason: 'an unexplained delegate rise' }])
  assert.deepEqual(takeNotices(dataDir), [])
})

// The path from a lane log to a proposal, through the digest (R25, R26, R27): the failed calls add no tokens, duration,
// price or task, and the quota and account calls are not failures of the pair. Only the good calls are judged.
test('the good calls of a lane log reach the proposals, and the failed, quota and account calls do not (R25, R26, R27)', (t) => {
  const dataDir = tempDir(t)
  const model = 'gemini-3.8-flash-medium'
  const usage = { input: 5, output: 1000, thinking: 0, cacheRead: 0, total: 1005 }
  const usd = priceEntry({ model, ...lanes.laneTokens(usage), agent: 'lane' }, loadPrices())
  assert.equal(typeof usd, 'number')
  const call = (i, status, extra = {}) => ({ kind: 'call', time: 100 + i, session: 's-p', run: 'r-1', task: `t-${i}`, harness: 'agy', group: 'flash', effort: 'medium', model, status, durationMs: 100000, usage, ...extra })
  const good = Array.from({ length: 6 }, (_, i) => call(i, 'ok'))
  const failed = Array.from({ length: 4 }, (_, i) => call(10 + i, 'failed', { durationMs: 10000000, usage: { ...usage, output: 90000 } }))
  const quota = Array.from({ length: 2 }, (_, i) => call(20 + i, 'quota'))
  const account = Array.from({ length: 2 }, (_, i) => call(30 + i, 'account'))
  write(path.join(dataDir, 'lanes', 's-p.jsonl'), jsonl([...good, ...failed, ...quota, ...account]))
  // The sheet: 100 tokens per second, and ten times the real cost per task, so both signals must fire.
  const pairs = [{ ...PAIRS[0], outputTokensPerSecond: 100, costPerTaskUsd: usd * 10 }]
  const { items } = readObservations({ dataDir, repoRoot: null, now: 5000, pairs, cfg: observe.loadObserveConfig() })
  assert.equal(items.some((i) => i.type === 'pair-failing-rate'), false, 'quota and account calls are not failures')
  const calibration = items.filter((i) => i.kind === 'calibration')
  assert.deepEqual(calibration.map((i) => i.type).sort(), ['cost-mismatch', 'pair-slow'])
  // Six good calls of 1000 tokens in 100 s each: 6000 tokens in 600 s.
  assert.equal(calibration.find((i) => i.type === 'pair-slow').numbers.observed, 10)
  assert.ok(Math.abs(calibration.find((i) => i.type === 'cost-mismatch').numbers.actual - usd) < 1e-9, 'six good calls, six tasks')
  for (const item of calibration) {
    assert.match(item.proposal, /^Proposal: /)
    assert.deepEqual(item.sessions, ['s-p'])
  }
})

// A summary written before the good-call figures covers failed calls too: it makes no cost and no speed proposal.
test('a summary with no tasks in its lane figures makes no cost or speed proposal (R25)', (t) => {
  const dataDir = tempDir(t)
  const old = { calls: 10, ok: 10, outputTokens: 5000, durationMs: 500000, usd: 50, pricedCalls: 10 }
  write(path.join(dataDir, 'observe', 'summary.json'), JSON.stringify({ version: 1, sessions: { 's-old': { first: 1, last: 2, events: {}, toolFailures: {}, faults: {}, seats: {}, lanes: { 'agy/flash@medium': old } } } }))
  const pairs = [{ ...PAIRS[0], outputTokensPerSecond: 100, costPerTaskUsd: 0.1 }]
  const { items } = readObservations({ dataDir, repoRoot: null, now: 5000, pairs, cfg: observe.loadObserveConfig() })
  assert.deepEqual(items.filter((i) => i.kind === 'calibration'), [])
})

test('a pre-0.50.0 session in the summary does not block cost and speed proposals from newer sessions', (t) => {
  const dataDir = tempDir(t)
  const old = { calls: 10, ok: 10, outputTokens: 5000, durationMs: 500000, usd: 50, pricedCalls: 10 }
  const fresh = { calls: 6, ok: 6, quota: 0, account: 0, outputTokens: 6000, durationMs: 600000, usd: 6, pricedCalls: 6, tasks: 6 }
  write(path.join(dataDir, 'observe', 'summary.json'), JSON.stringify({
    version: 1,
    sessions: {
      's-old': { first: 1, last: 2, events: {}, toolFailures: {}, faults: {}, seats: {}, lanes: { 'agy/flash@medium': old } },
      's-new': { first: 10, last: 20, events: {}, toolFailures: {}, faults: {}, seats: {}, lanes: { 'agy/flash@medium': fresh } },
    },
  }))
  const pairs = [{ ...PAIRS[0], outputTokensPerSecond: 100, costPerTaskUsd: 10 }]
  const { items } = readObservations({ dataDir, repoRoot: null, now: 5000, pairs, cfg: observe.loadObserveConfig() })
  const calibration = items.filter((i) => i.kind === 'calibration')
  assert.deepEqual(calibration.map((i) => i.type).sort(), ['cost-mismatch', 'pair-slow'])
  assert.equal(calibration.find((i) => i.type === 'cost-mismatch').numbers.actual, 1)
  assert.equal(calibration.find((i) => i.type === 'pair-slow').numbers.observed, 10)
  for (const item of calibration) assert.deepEqual(item.sessions, ['s-new'])
})

// Calibration signals read only the last 30 days (R16): a pair that failed 40 days ago is not proposed again, and a
// friction read from the same old session is still shown, since only the calibration is windowed.
test('a calibration proposal from failures 40 days old is not shown; the same failures 10 days old are (R16)', (t) => {
  const NOW = Date.UTC(2026, 11, 11)
  const DAY = 24 * 60 * 60 * 1000
  const failing = { calls: 10, ok: 2, quota: 0, account: 0, outputTokens: 0, durationMs: 0, usd: 0, pricedCalls: 0, tasks: 0 }
  const summaryWith = (last) => JSON.stringify({ version: 1, sessions: { 's-p': {
    first: last - 1000, last, events: {}, toolFailures: { Bash: 3 }, faults: {}, seats: {}, lanes: { 'agy/flash@medium': failing } } } })
  const readAt = (last) => {
    const dataDir = tempDir(t)
    write(path.join(dataDir, 'observe', 'summary.json'), summaryWith(last))
    return readObservations({ dataDir, repoRoot: null, now: NOW, pairs: PAIRS, cfg: observe.loadObserveConfig() }).items
  }
  const old = readAt(NOW - 40 * DAY)
  assert.equal(old.some((i) => i.kind === 'calibration'), false, 'no calibration item from 40-day-old failures')
  assert.equal(old.some((i) => i.type === 'tool-failures'), true, 'a friction from the same old session is unchanged')
  const recent = readAt(NOW - 10 * DAY)
  assert.equal(recent.some((i) => i.type === 'pair-failing-rate'), true, 'the same failures 10 days old are proposed')
})
