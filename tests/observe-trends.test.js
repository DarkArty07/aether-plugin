'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir, PLUGIN } = require('./helpers.js')
const { markSession } = require('../plugins/aether/lib/session.js')
const { handleHook } = require('../plugins/aether/lib/observe-hook.js')
const { appendEvent, status, forget } = require('../plugins/aether/lib/observe.js')
const { directory, baselineFile, freezeBaseline, saveSession } = require('../plugins/aether/lib/observe-costs.js')
const { trends, trendsCommand } = require('../plugins/aether/lib/observe-trends.js')
const { spendReport } = require('../plugins/aether/lib/spend.js')
const { appendEntry } = require('../plugins/aether/lib/delegate-log.js')

const now = 1740000000000
const DAY = 86400000
const PRIVATE = 'should-never-appear'
const event = (d, id, kind, time, extra = {}) => appendEvent(d, { session: id, kind, time, ...extra })
function request(override = {}) {
  return { model: 'claude-sonnet-5-5', effort: 'xhigh', t: now - 4, input: 0, output: 100, cacheRead: 350000, cacheWrite: 100, agent: null, ...override }
}
function session(dir, id, { stamp = '0.53.1', time = now, entries = [request()], close = true } = {}) {
  markSession(dir, id, time - 100, { plugin: stamp, repo: PRIVATE, bootstrap: 'a'.repeat(64) })
  const folder = path.join(dir, 'usage', id)
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, '0.json'), JSON.stringify({ session: id, part: 0, agents: { a: { description: PRIVATE } }, entries }))
  if (close) event(dir, id, 'SessionEnd', time)
}

test('reference only freezes closed sessions, does not import a still active resumption, never overwrites', t => {
  const dir = tempDir(t)
  session(dir, 'past')
  session(dir, 'in-flight', { close: false })
  session(dir, 'resumed', { entries: [request({ t: now + 1 })] })
  assert.deepEqual(freezeBaseline(dir, now), { closed: 1, skipped: 2, at: now })
  assert.throws(() => freezeBaseline(dir), /already exists/)
  const base = trends(dir).baseline
  assert.equal(base.sessions, 1)
  assert.equal(base.delivery, null)
  assert.equal(base.activity, null)
  assert.equal(trends(dir).releases.length, 0)
  assert.ok(!fs.readFileSync(baselineFile(dir), 'utf8').includes(PRIVATE))
})

test('SessionEnd is passive, excludes subagents and plain sessions, retains only bounded counters and keeps them after pruning', t => {
  const dir = tempDir(t)
  const id = 'organic-private-id'
  const close = (session_id, extra = {}) => handleHook({ session_id, hook_event_name: 'SessionEnd', ...extra },
    { dataDir: dir, now, env: {}, modelWatch: { launch() {} } })
  close('unmarked')
  session(dir, id, { close: false, entries: [
    request({ activity: { turns: 1, shell: 1, edits: 2, questions: 1, answer: PRIVATE } }),
    request({ agent: 'a', model: 'claude-haiku-5-5' }),
  ] })
  close(id, { agent_id: 'child' })
  assert.equal(fs.existsSync(directory(dir)), false)
  close(id)
  close(id)
  const files = fs.readdirSync(directory(dir))
  assert.equal(files.length, 1)
  const text = fs.readFileSync(path.join(directory(dir), files[0]), 'utf8')
  assert.ok(!text.includes(PRIVATE) && !text.includes(id))
  const expected = spendReport({ dataDir: dir, session: id })
  fs.rmSync(path.join(dir, 'usage'), { recursive: true })
  const row = trends(dir).releases[0].observed
  assert.equal(row.sessions, 1)
  assert.equal(row.totalUsd, expected.usd)
  assert.equal(row.agentsUsd, expected.agentsUsd)
  assert.equal(row.requests, 1)
  assert.equal(row.agentRequests, 1)
  assert.equal(row.readTokensPerRequest, 350000)
  assert.equal(row.readUsd, 0.035)
  assert.equal(row.writeUsd, 0.0004)
  assert.equal(row.activity.questions, 1)
  assert.equal(row.activity.edits, 2)
  assert.equal(status(dir).classes.trends.files, 1)
  forget(dir, { yes: true })
  assert.equal(fs.existsSync(directory(dir)), false)
})

test('replacement on resume counts all requests once, then quarantines mixed versions', t => {
  const dir = tempDir(t)
  session(dir, 's')
  saveSession(dir, 's', now)
  session(dir, 's', { time: now + 10, entries: [request(), request({ t: now + 5 })] })
  saveSession(dir, 's', now + 10)
  assert.equal(trends(dir).releases[0].observed.requests, 2)
  session(dir, 's', { time: now + 20, stamp: '0.54.0' })
  saveSession(dir, 's', now + 20)
  assert.equal(trends(dir).excluded.mixed, 1)
  assert.equal(trends(dir).releases.length, 0)
})

test('compare against the corresponding model, effort, price and length only, with the current mix of sessions', t => {
  const dir = tempDir(t)
  const opus = request({ model: 'claude-opus-5-5' })
  session(dir, 'old')
  session(dir, 'old-opus', { entries: [opus] })
  session(dir, 'wrong-effort', { entries: [request({ effort: 'max', output: 90000 })] })
  session(dir, 'short', { entries: [request({ cacheRead: 10 })] })
  freezeBaseline(dir, now)
  const add = (id, entries, time = now + DAY) => {
    session(dir, id, { time, stamp: '0.54.0', entries })
    saveSession(dir, id, time)
  }
  add('new', [request(), request()])
  add('new-opus1', [opus])
  add('new-opus2', [opus])
  add('mixed', [opus, request()])
  const report = trends(dir, { now: now + 2 * DAY, long: true })
  const group = report.releases[0].comparison
  assert.deepEqual([group.before, group.after, group.unmatched], [2, 3, 1])
  assert.equal(group.differencePct.leadUsd, 20)
  assert.equal(group.differencePct.requests, 33.333333)
  const pure = trends(dir, { now: now + 2 * DAY, model: 'sonnet' }).releases[0]
  assert.equal(pure.comparison.differencePct.totalUsd, 100)
  assert.equal(pure.observed.sessions, 1)
  assert.equal(trends(dir, { now: now + 10 * DAY, days: 7 }).releases.length, 0)
  assert.equal(trends(dir, { now: now + 10 * DAY, days: 15 }).releases.length, 1)
  assert.equal(trends(dir, { version: '0.54.1' }).releases.length, 0)
})

test('zero denominators, incomplete pricing and old ids are not reported as savings', t => {
  const dir = tempDir(t)
  session(dir, 'old')
  freezeBaseline(dir, now)
  saveSession(dir, 'old', now)
  session(dir, 'new', { entries: [request({ model: 'not-priced' })] })
  saveSession(dir, 'new', now)
  session(dir, 'unmatched', { entries: [request({ model: 'claude-opus-5-5' })] })
  saveSession(dir, 'unmatched', now)
  const res = trends(dir)
  assert.equal(res.excluded.resumed, 1)
  assert.equal(res.excluded.incomplete, 1)
  assert.equal(res.releases[0].comparison, null)
  assert.equal(res.releases[0].observed.failedChecksPct, null)
  assert.equal(res.releases[0].observed.delivery.failedPct, null)
})

test('actual escalations, verdicts, interrupted tools, attempted compactions and delivery checks remain distinct', t => {
  const dir = tempDir(t)
  session(dir, 's')
  for (const line of [
    { kind: 'launch', attempt: 1, launchKind: 'first' }, { kind: 'verdict', verdict: 'fix' },
    { kind: 'launch', attempt: 2, launchKind: 'rise' }, { kind: 'verdict', verdict: 'approved' },
    { kind: 'launch', attempt: 3, launchKind: 'refused' }, { kind: 'result', checks: { ok: false } },
  ]) appendEntry(dir, { ...line, time: now - 1, task: PRIVATE, session: 's' })
  for (const c of ['failed', 'unmerged', 'passed']) event(dir, 's', 'DelegateDelivery', now - 1, { class: c })
  for (const interrupted of [true, false]) event(dir, 's', 'PostToolUseFailure', now - 1, { interrupted })
  for (const trigger of ['auto', 'manual']) event(dir, 's', 'PreCompact', now - 1, { trigger })
  saveSession(dir, 's', now)
  const m = trends(dir).releases[0].observed
  assert.deepEqual([m.tasks, m.launches, m.retries, m.escalations, m.fixes, m.approved], [1, 2, 1, 1, 1, 1])
  assert.equal(m.failedChecksPct, 100)
  assert.deepEqual([m.toolFailures, m.interruptions, m.compactions], [1, 1, 1])
  assert.deepEqual(m.delivery, { sessions: 1, testsPassed: 1, testsFailed: 1, unmerged: 1, failedPct: 50 })
})

test('cost reporting handles malformed files, rejects bad flags and charges the correct long-prompt tier', t => {
  const dir = tempDir(t)
  session(dir, 'haiku', { entries: [request({ model: 'claude-haiku-5-5' })] })
  saveSession(dir, 'haiku', now)
  fs.writeFileSync(path.join(directory(dir), 'b'.repeat(64) + '.json'), '{broken')
  const cmd = (...args) => spawnSync(process.execPath, [path.join(PLUGIN, 'bin', 'aether-report'), '--trends', ...args],
    { env: { ...process.env, AETHER_DATA_DIR: dir }, encoding: 'utf8' })
  const report = JSON.parse(cmd('--json', '--long').stdout)
  assert.equal(report.excluded.invalid, 1)
  assert.equal(report.releases[0].observed.readUsd, 0.0175)
  assert.match(cmd().stdout, /Sin sesiones comparables/)
  for (const args of [['--days', '0'], ['--model', '--json'], ['--long', '--long'], ['--days'], ['--spend']]) {
    assert.throws(() => trendsCommand(['--trends', ...args], dir), /usage/)
  }
})
