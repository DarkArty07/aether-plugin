'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir, PLUGIN, SESSION_BIN } = require('./helpers.js')

const observe = require(path.join(PLUGIN, 'lib', 'observe.js'))
const digest = require(path.join(PLUGIN, 'lib', 'observe-digest.js'))
const lanes = require(path.join(PLUGIN, 'lib', 'lanes.js'))
const { loadPrices, priceEntry } = require(path.join(PLUGIN, 'lib', 'prices.js'))
const DAY = 24 * 60 * 60 * 1000

const call = (time, status, task = 't-1') => JSON.stringify({ kind: 'call', time, session: 's', run: 'r-1', task, harness: 'agy', group: 'flash', effort: 'medium', model: 'gemini-3.8-flash-medium', status, durationMs: 10000, usage: { input: 5, output: 1000, thinking: 0, cacheRead: 0, total: 1005 }, prompt: 'ZEBRA' })
const seat = (time) => JSON.stringify({ kind: 'seat', time, session: 's', seat: 'judge', design: 'd1', status: 'native', reason: 'ZEBRA' })

function seed(dir, id, time) {
  observe.appendEvent(dir, { time, session: id, kind: 'PostToolUseFailure', tool: 'Bash' })
  observe.appendEvent(dir, { time: time + 1, session: id, kind: 'PostToolUseFailure', tool: 'Bash' })
  observe.appendEvent(dir, { time: time + 2, session: id, kind: 'PreCompact', trigger: 'auto' })
  fs.mkdirSync(path.join(dir, 'observe', 'faults'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'observe', 'faults', `${id}.json`), JSON.stringify({ session: id, count: 1, faults: [{ time, source: 'register.flush', class: 'write-failed' }] }))
  fs.mkdirSync(path.join(dir, 'lanes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lanes', `${id}.jsonl`), [call(time, 'ok'), call(time + 1, 'failed', 't-2'), seat(time + 2), seat(time + 3)].join('\n') + '\n')
}

function age(dir, id, when) {
  for (const file of [path.join(dir, 'observe', 'faults', `${id}.json`), path.join(dir, 'lanes', `${id}.jsonl`)]) fs.utimesSync(file, new Date(when), new Date(when))
}

test('digestSession writes one entry of counts only (R8)', (t) => {
  const dir = tempDir(t)
  seed(dir, 's-1', 5000)
  const entry = digest.digestSession(dir, 's-1')
  const summary = digest.readSummary(dir)
  assert.deepEqual(summary.sessions['s-1'], entry)
  assert.deepEqual(entry.events, { PostToolUseFailure: 2, PreCompact: 1 })
  assert.deepEqual(entry.toolFailures, { Bash: 2 })
  assert.deepEqual(entry.faults, { 'register.flush': 1 })
  assert.deepEqual(entry.seats, { 'd1/judge': 2 })
  const lane = entry.lanes['agy/flash@medium']
  // The failed call adds no tokens, no duration, no price and no task (R25).
  assert.deepEqual({ calls: lane.calls, ok: lane.ok, quota: lane.quota, account: lane.account, outputTokens: lane.outputTokens, durationMs: lane.durationMs, pricedCalls: lane.pricedCalls, tasks: lane.tasks }, { calls: 2, ok: 1, quota: 0, account: 0, outputTokens: 1000, durationMs: 10000, pricedCalls: 1, tasks: 1 })
  assert.equal(typeof lane.usd, 'number')
  assert.equal(entry.first, 5000)
  assert.equal(entry.last, 5003)
  assert.equal(JSON.stringify(summary).includes('ZEBRA'), false)
  assert.deepEqual(digest.digestSession(dir, 's-1'), entry)
  assert.deepEqual(digest.readSummary(dir).sessions, summary.sessions)
})

test('the prune removes old events, faults and lane logs, and the summary keeps their counts (C5)', (t) => {
  const dir = tempDir(t)
  const now = Date.UTC(2026, 9, 23)
  const old = now - 40 * DAY
  seed(dir, 's-old', old)
  seed(dir, 's-new', now - DAY)
  age(dir, 's-old', old)
  digest.digestAll(dir)
  assert.deepEqual(digest.pruneObserve(dir, { days: 30, now }), { events: 3, faults: 1, dev: 0 })
  lanes.pruneLog(dir, { days: 30, now })
  assert.equal(fs.existsSync(path.join(dir, 'lanes', 's-old.jsonl')), false)
  assert.equal(fs.existsSync(path.join(dir, 'observe', 'faults', 's-old.json')), false)
  assert.deepEqual([...new Set(observe.readEvents(dir).map((e) => e.session))], ['s-new'])
  const summary = digest.readSummary(dir)
  assert.equal(summary.sessions['s-old'].events.PostToolUseFailure, 2)
  assert.equal(summary.sessions['s-old'].lanes['agy/flash@medium'].calls, 2)
  assert.equal(summary.sessions['s-new'].events.PreCompact, 1)
  digest.digestSession(dir, 's-old')
  assert.equal(digest.readSummary(dir).sessions['s-old'].events.PostToolUseFailure, 2)
})

test('aether-session-start digests the sessions before the prune deletes their sources (R8)', (t) => {
  const dir = tempDir(t)
  const old = Date.now() - 40 * DAY
  seed(dir, 's-old', old)
  age(dir, 's-old', old)
  const r = spawnSync('node', [SESSION_BIN], {
    input: JSON.stringify({ agent_type: 'aether:lead', session_id: 's-run', source: 'startup', cwd: dir }),
    encoding: 'utf8',
    cwd: dir,
    env: { ...process.env, AETHER_DATA_DIR: dir },
  })
  assert.equal(r.status, 0)
  assert.equal(fs.existsSync(path.join(dir, 'lanes', 's-old.jsonl')), false)
  assert.equal(digest.readSummary(dir).sessions['s-old'].lanes['agy/flash@medium'].calls, 2)
})

test('a digest with no source leaves the entry, and one with part of the sources keeps the figures of the rest', (t) => {
  const dir = tempDir(t)
  assert.deepEqual(digest.readSummary(dir), { version: 1, sessions: {} })
  seed(dir, 's-1', 5000)
  const entry = digest.digestSession(dir, 's-1')
  fs.rmSync(path.join(dir, 'lanes'), { recursive: true })
  const again = digest.digestSession(dir, 's-1')
  assert.deepEqual(again.lanes, entry.lanes)
  assert.deepEqual(again.events, entry.events)
  assert.equal(again.last, entry.last)
  fs.rmSync(path.join(dir, 'observe', 'events.jsonl'))
  fs.rmSync(path.join(dir, 'observe', 'faults'), { recursive: true })
  assert.deepEqual(digest.digestSession(dir, 's-1'), entry)
  assert.deepEqual(digest.digestAll(dir), [])
  assert.deepEqual(digest.readSummary(dir).sessions['s-1'], entry)
})

test('an unreadable summary reads as empty, and the prune also removes old dev folders', (t) => {
  const dir = tempDir(t)
  fs.mkdirSync(path.join(dir, 'observe', 'dev', 'd-old'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'observe', 'dev', 'd-new'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'observe', 'summary.json'), '{not json')
  assert.deepEqual(digest.readSummary(dir), { version: 1, sessions: {} })
  const now = Date.UTC(2026, 9, 23)
  fs.utimesSync(path.join(dir, 'observe', 'dev', 'd-old'), new Date(now - 40 * DAY), new Date(now - 40 * DAY))
  fs.utimesSync(path.join(dir, 'observe', 'dev', 'd-new'), new Date(now), new Date(now))
  assert.deepEqual(digest.pruneObserve(dir, { days: 30, now }), { events: 0, faults: 0, dev: 1 })
  assert.deepEqual(fs.readdirSync(path.join(dir, 'observe', 'dev')), ['d-new'])
})

test('a lane call is priced as /spend prices it, with the thinking tokens that agy counts (R8)', (t) => {
  const dir = tempDir(t)
  const usage = { input: 5, output: 1000, thinking: 4000, cacheRead: 0, total: 5005 }
  const model = 'gemini-3.8-flash-medium'
  const entry = { kind: 'call', time: 7000, session: 's-think', task: 't-1', harness: 'agy', group: 'flash', effort: 'medium', model, status: 'ok', durationMs: 10000, usage }
  fs.mkdirSync(path.join(dir, 'lanes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lanes', 's-think.jsonl'), `${JSON.stringify(entry)}\n`)
  const expected = priceEntry({ model, ...lanes.laneTokens(usage), agent: 'lane' }, loadPrices())
  const withoutThinking = priceEntry({ model, input: 5, output: 1000, cacheRead: 0, cacheWrite: 0, agent: 'lane' }, loadPrices())
  assert.notEqual(expected, withoutThinking)
  const lane = digest.digestSession(dir, 's-think').lanes['agy/flash@medium']
  assert.equal(lane.usd, expected)
  assert.equal(lane.pricedCalls, 1)
  assert.equal(lane.outputTokens, 1000)
})

// The events of one session on both sides of the 30-day cut: the prune removes the old lines one by one, so the
// summary must keep their counts (the pruned tally) and the next digest must not overwrite them with the rest.
test('a session whose events straddle the prune keeps the counts of the lines pruned (C5)', (t) => {
  const dir = tempDir(t)
  const now = Date.UTC(2026, 9, 23)
  const old = now - 40 * DAY
  const lines = [
    { time: old, session: 's-cut', kind: 'PostToolUseFailure', tool: 'Bash' },
    { time: old + 1, session: 's-cut', kind: 'PostToolUseFailure', tool: 'Edit' },
    { time: old + 2, session: 's-cut', kind: 'PreCompact', trigger: 'auto' },
    { time: now - DAY, session: 's-cut', kind: 'PostToolUseFailure', tool: 'Bash' },
    { time: now - DAY + 1, session: 's-cut', kind: 'SessionEnd' },
  ]
  for (const line of lines) observe.appendEvent(dir, line)
  const all = { events: { PostToolUseFailure: 3, PreCompact: 1, SessionEnd: 1 }, toolFailures: { Bash: 2, Edit: 1 } }
  const counts = () => {
    const entry = digest.readSummary(dir).sessions['s-cut']
    return { events: entry.events, toolFailures: entry.toolFailures }
  }

  digest.digestAll(dir)
  assert.deepEqual(counts(), all)
  for (let round = 0; round < 2; round += 1) {
    assert.equal(digest.pruneObserve(dir, { days: 30, now }).events, round === 0 ? 3 : 0)
    digest.digestSession(dir, 's-cut')
    assert.deepEqual(counts(), all)
  }
  const settled = digest.readSummary(dir)
  digest.digestAll(dir)
  assert.deepEqual(digest.readSummary(dir), settled)
})

// A prune that stops after it wrote the tally and before it rewrote the events file: the old lines are still on
// disk. Their counts must come from the tally only, once, and the next prune removes them without counting again.
test('a prune interrupted before it rewrote the events file counts the old lines once (C5)', (t) => {
  const dir = tempDir(t)
  const now = Date.UTC(2026, 9, 23)
  const old = now - 40 * DAY
  observe.appendEvent(dir, { time: old, session: 's-cut', kind: 'PostToolUseFailure', tool: 'Bash' })
  observe.appendEvent(dir, { time: now - DAY, session: 's-cut', kind: 'PostToolUseFailure', tool: 'Bash' })
  const eventsPath = path.join(dir, 'observe', 'events.jsonl')
  digest.digestAll(dir)
  const beforePrune = fs.readFileSync(eventsPath, 'utf8')
  digest.pruneObserve(dir, { days: 30, now })
  fs.writeFileSync(eventsPath, beforePrune)
  digest.digestSession(dir, 's-cut')
  const entry = digest.readSummary(dir).sessions['s-cut']
  assert.deepEqual(entry.toolFailures, { Bash: 2 })
  assert.deepEqual(entry.events, { PostToolUseFailure: 2 })
  assert.equal(digest.pruneObserve(dir, { days: 30, now }).events, 1)
  assert.deepEqual(digest.readSummary(dir).sessions['s-cut'].toolFailures, { Bash: 2 })
  assert.deepEqual(digest.readSummary(dir).sessions['s-cut'].events, { PostToolUseFailure: 2 })
})

test('digestSession and pruneObserve hold the summary lock while they write the summary (R11)', (t) => {
  const dir = tempDir(t)
  const now = Date.UTC(2026, 9, 23)
  seed(dir, 's-old', now - 40 * DAY)
  seed(dir, 's-new', now - DAY)
  const lock = path.join(dir, 'observe', '.summary.lock')
  const real = fs.renameSync
  const held = []
  t.mock.method(fs, 'renameSync', function (from, to, ...rest) {
    if (String(to) === path.join(dir, 'observe', 'summary.json')) held.push(fs.existsSync(lock))
    return real.call(this, from, to, ...rest)
  })
  digest.digestSession(dir, 's-new')
  digest.digestAll(dir)
  digest.pruneObserve(dir, { days: 30, now })
  t.mock.restoreAll()
  assert.ok(held.length >= 3)
  assert.equal(held.every(Boolean), true, 'the summary is only written under the lock')
  assert.equal(fs.existsSync(lock), false)
})

test('three processes pruning the same directory at once keep every session and count every pruned event once (R11)', async (t) => {
  const dir = tempDir(t)
  const now = Date.UTC(2026, 9, 23)
  const old = now - 40 * DAY
  const ids = ['s-a', 's-b', 's-c']
  for (const id of ids) {
    seed(dir, id, old)
    age(dir, id, old)
  }
  const script = `
    const digest = require(${JSON.stringify(path.join(PLUGIN, 'lib', 'observe-digest.js'))})
    digest.pruneObserve(process.argv[1], { days: 30, now: Number(process.argv[2]) })`
  await Promise.all(ids.map(() => new Promise((resolve, reject) => {
    const child = require('node:child_process').spawn(process.execPath, ['-e', script, dir, String(now)], { stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))))
  })))
  const sessions = digest.readSummary(dir).sessions
  assert.deepEqual(Object.keys(sessions).sort(), ids)
  for (const id of ids) {
    assert.equal(sessions[id].pruned.events.PostToolUseFailure, 2, id)
    assert.equal(sessions[id].pruned.events.PreCompact, 1, id)
  }
})

test('four processes digesting different sessions at once keep every session in the summary (R11)', async (t) => {
  const dir = tempDir(t)
  const script = `
    const observe = require(${JSON.stringify(path.join(PLUGIN, 'lib', 'observe.js'))})
    const digest = require(${JSON.stringify(path.join(PLUGIN, 'lib', 'observe-digest.js'))})
    const [dir, id] = process.argv.slice(1)
    for (let i = 0; i < 30; i++) {
      observe.appendEvent(dir, { time: 1000 + i, session: id, kind: 'PostToolUseFailure', tool: 'Bash' })
      digest.digestSession(dir, id)
    }`
  const ids = ['s-a', 's-b', 's-c', 's-d']
  await Promise.all(ids.map((id) => new Promise((resolve, reject) => {
    const child = require('node:child_process').spawn(process.execPath, ['-e', script, dir, id], { stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))))
  })))
  const sessions = digest.readSummary(dir).sessions
  assert.deepEqual(Object.keys(sessions).sort(), ids)
  for (const id of ids) assert.equal(sessions[id].events.PostToolUseFailure, 30, id)
})

// R24: the owner of a round is its design, else its feature, else its run; two designs never share a bucket.
test('R24: the round lines of two designs fall in two buckets, none in "none"', (t) => {
  const dir = tempDir(t)
  const round = (time, feature, design = null) => JSON.stringify({ kind: 'seat', time, session: 's-r', seat: 'judge', feature, design, status: 'native' })
  fs.mkdirSync(path.join(dir, 'lanes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lanes', 's-r.jsonl'), [round(1, 'alpha'), round(2, 'alpha'), round(3, 'beta'), round(4, null, 'd3'), round(5, 'gamma', 'd3')].join('\n') + '\n')
  assert.deepEqual(digest.digestSession(dir, 's-r').seats, { 'alpha/judge': 2, 'beta/judge': 1, 'd3/judge': 2 })
})

// R25: the pair's usd, tasks, duration and tokens come from the good calls only.
test('R25: failed calls add no usd, no tasks and no duration to the pair', (t) => {
  const dir = tempDir(t)
  const model = 'gemini-3.8-flash-medium'
  const usage = { input: 5, output: 1000, thinking: 0, cacheRead: 0, total: 1005 }
  const good = { kind: 'call', time: 1, session: 's-f', run: 'r-1', task: 't-1', harness: 'agy', group: 'flash', effort: 'medium', model, status: 'ok', durationMs: 10000, usage }
  const failed = { ...good, time: 2, task: 't-2', status: 'failed', durationMs: 900000, usage: { ...usage, output: 90000 } }
  fs.mkdirSync(path.join(dir, 'lanes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lanes', 's-f.jsonl'), [good, failed].map((e) => JSON.stringify(e)).join('\n') + '\n')
  const pair = digest.digestSession(dir, 's-f').lanes['agy/flash@medium']
  const usd = priceEntry({ model, ...lanes.laneTokens(usage), agent: 'lane' }, loadPrices())
  assert.equal(typeof usd, 'number')
  assert.deepEqual(
    { calls: pair.calls, ok: pair.ok, outputTokens: pair.outputTokens, durationMs: pair.durationMs, usd: pair.usd, pricedCalls: pair.pricedCalls, tasks: pair.tasks },
    { calls: 2, ok: 1, outputTokens: 1000, durationMs: 10000, usd, pricedCalls: 1, tasks: 1 },
  )
})

// The quota and account counts, and the tasks, survive a digest whose lane log the prune has taken away (R27, R11).
test('merge and the prune tally keep tasks and the quota and account counts', (t) => {
  const dir = tempDir(t)
  const now = Date.UTC(2026, 9, 23)
  const old = now - 40 * DAY
  const line = (time, status, task) => ({ kind: 'call', time, session: 's-m', run: 'r-1', task, harness: 'agy', group: 'flash', effort: 'medium', model: 'gemini-3.8-flash-medium', status, durationMs: 1000, usage: { output: 10 } })
  fs.mkdirSync(path.join(dir, 'lanes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lanes', 's-m.jsonl'), [line(old, 'ok', 't-1'), line(old + 1, 'quota', 't-2'), line(old + 2, 'account', 't-3')].map((e) => JSON.stringify(e)).join('\n') + '\n')
  fs.utimesSync(path.join(dir, 'lanes', 's-m.jsonl'), new Date(old), new Date(old))
  observe.appendEvent(dir, { time: old, session: 's-m', kind: 'PreCompact', trigger: 'auto' })
  observe.appendEvent(dir, { time: now - DAY, session: 's-m', kind: 'PreCompact', trigger: 'auto' })
  digest.digestAll(dir)
  assert.equal(digest.pruneObserve(dir, { days: 30, now }).events, 1)
  lanes.pruneLog(dir, { days: 30, now })
  digest.digestAll(dir)
  const pair = digest.readSummary(dir).sessions['s-m'].lanes['agy/flash@medium']
  assert.deepEqual({ calls: pair.calls, ok: pair.ok, quota: pair.quota, account: pair.account, tasks: pair.tasks }, { calls: 3, ok: 1, quota: 1, account: 1, tasks: 1 })
  assert.equal(digest.readSummary(dir).sessions['s-m'].events.PreCompact, 2)
})

test('R25: good calls without a task (such as design rounds) add no usd or pricedCalls to the per-task cost', (t) => {
  const dir = tempDir(t)
  const model = 'gemini-3.8-flash-medium'
  const taskUsage = { input: 5, output: 1000, thinking: 0, cacheRead: 0, total: 1005 }
  const seatUsage = { input: 5000, output: 10000, thinking: 0, cacheRead: 0, total: 15000 }
  const taskCall = (time, task) => ({ kind: 'call', time, session: 's-mix', run: 'r-1', task, harness: 'agy', group: 'flash', effort: 'medium', model, status: 'ok', durationMs: 10000, usage: taskUsage })
  const seatCall = (time) => ({ kind: 'call', time, session: 's-mix', run: null, task: null, harness: 'agy', group: 'flash', effort: 'medium', model, status: 'ok', durationMs: 20000, usage: seatUsage })
  fs.mkdirSync(path.join(dir, 'lanes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lanes', 's-mix.jsonl'), [taskCall(1, 't-1'), taskCall(2, 't-2'), seatCall(3), seatCall(4), seatCall(5)].map((e) => JSON.stringify(e)).join('\n') + '\n')
  const pair = digest.digestSession(dir, 's-mix').lanes['agy/flash@medium']
  const taskUsd = priceEntry({ model, ...lanes.laneTokens(taskUsage), agent: 'lane' }, loadPrices())
  assert.equal(typeof taskUsd, 'number')
  assert.deepEqual(
    { calls: pair.calls, ok: pair.ok, outputTokens: pair.outputTokens, durationMs: pair.durationMs, pricedCalls: pair.pricedCalls, tasks: pair.tasks },
    { calls: 5, ok: 5, outputTokens: 32000, durationMs: 80000, pricedCalls: 2, tasks: 2 },
  )
  assert.ok(Math.abs(pair.usd - 2 * taskUsd) < 1e-12)
})
