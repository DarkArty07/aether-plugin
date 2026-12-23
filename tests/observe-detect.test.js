'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { tempDir, PLUGIN } = require('./helpers.js')

const d = require(path.join(PLUGIN, 'lib', 'observe-detect.js'))
const observe = require(path.join(PLUGIN, 'lib', 'observe.js'))
const { readObservations } = require(path.join(PLUGIN, 'lib', 'observe-read.js'))
const CFG = { pairFailures: { consecutive: 3 }, blockedByMistake: { repeatBlocks: 2 } }

const launch = (line, task, step, launchKind, time, attempt, session = 's-1') => ({ line, kind: 'launch', time, session, task, step, attempt, launchKind })
const verdict = (line, task, step, label, next, time, session = 's-1') => ({ line, kind: 'verdict', time, session, task, step, verdict: label, next })

test('a rise after a verdict with a rise cause is fine; after a fix or after nothing it is flagged (E2)', () => {
  const entries = [
    launch(1, 't1', 'haiku', 'first', 10, 1), verdict(2, 't1', 'haiku', 'fix', { kind: 'rise', cause: 'repeated', step: 'sonnet' }, 20), launch(3, 't1', 'sonnet', 'rise', 30, 2),
    launch(4, 't2', 'haiku', 'first', 40, 1), verdict(5, 't2', 'haiku', 'fix', { kind: 'fix', cause: 'fix', step: 'haiku' }, 50), launch(6, 't2', 'sonnet', 'rise', 60, 2),
    launch(7, 't3', 'haiku', 'first', 70, 1), launch(8, 't3', 'sonnet', 'rise', 80, 2),
    { line: 9, kind: 'launch', time: 90, session: 's-1', task: 't4', step: null, attempt: 1, launchKind: 'refused' },
  ]
  const found = d.detectRiseWithoutReason(entries)
  assert.deepEqual(found.map((f) => f.id), ['rise-without-reason:t2:2', 'rise-without-reason:t3:2'])
  assert.equal(found[0].kind, 'failure')
  assert.equal(found[0].type, 'rise-without-reason')
  assert.deepEqual(found[0].sessions, ['s-1'])
  assert.equal(found[0].lastTime, 60)
  const text = found[0].evidence.join('\n')
  assert.ok(text.includes('t2') && text.includes('log line 5') && text.includes('log line 6'))
  assert.ok(found[1].evidence.join('\n').includes('no verdict'))
})

const outcome = (task, time, status, model = 'gemini-3.8-flash-medium', harness = 'agy') => ({ kind: 'outcome', id: task, time, session: 's-1', status, harness, model })

test('three failures in a row on different tasks flag the pair; an ok in between or one task repeated does not (E3)', () => {
  const entries = [
    outcome('a', 1, 'failed'), outcome('b', 2, 'timeout'), outcome('c', 3, 'failed'), outcome('d', 4, 'ok'), outcome('e', 5, 'failed'), outcome('f', 6, 'failed'),
    outcome('x', 1, 'ok', 'grok-4.7', 'grok'),
    outcome('y', 1, 'failed', 'muse-spark-1.3', 'muse'), outcome('y', 2, 'failed', 'muse-spark-1.3', 'muse'), outcome('y', 3, 'failed', 'muse-spark-1.3', 'muse'),
  ]
  const found = d.detectPairFailures(entries, CFG)
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'pair-failing:agy/gemini-3.8-flash-medium')
  assert.equal(found[0].numbers.failures, 3)
  assert.deepEqual(found[0].numbers.tasks, ['a', 'b', 'c'])
  assert.deepEqual(found[0].sessions, ['s-1'])
})

test('a refusal for quota neither adds to a streak of failures nor breaks it (a pair out of quota is not failing)', () => {
  const quotas = [outcome('a', 1, 'quota'), outcome('b', 2, 'quota'), outcome('c', 3, 'quota')]
  assert.deepEqual(d.detectPairFailures(quotas, CFG), [])
  const between = [outcome('a', 1, 'failed'), outcome('b', 2, 'quota'), outcome('c', 3, 'failed'), outcome('d', 4, 'failed')]
  const found = d.detectPairFailures(between, CFG)
  assert.equal(found.length, 1)
  assert.deepEqual(found[0].numbers.tasks, ['a', 'c', 'd'])
  assert.equal(d.detectPairFailures([outcome('a', 1, 'failed'), outcome('b', 2, 'failed'), outcome('c', 3, 'quota')], CFG).length, 0)
})

test('dirty checkout refusals neither count as pair failures nor break a failure streak', () => {
  const dirty = Array.from({ length: 10 }, (_, i) => outcome(`dirty-${i}`, i * 2 + 1, 'dirty'))
  const failures = Array.from({ length: 10 }, (_, i) => outcome(`failed-${i}`, i * 2, i % 2 ? 'timeout' : 'failed'))
  assert.deepEqual(d.detectPairFailures(dirty, CFG), [])
  const real = d.detectPairFailures(failures, CFG)
  assert.equal(real[0].numbers.failures, 10)
  const mixed = d.detectPairFailures([...failures.slice(0, 5), ...dirty.slice(0, 5)], CFG)
  assert.equal(mixed.length, 1)
  assert.equal(mixed[0].numbers.failures, 5)
  assert.deepEqual(mixed[0].numbers.tasks, failures.slice(0, 5).map((entry) => entry.id))
  assert.equal(mixed[0].evidence.length, 5)
})

test('a ScheduleWakeup while a delegate task of its session is open breaks the rule (E4)', () => {
  const delegateEntries = [launch(1, 't1', 'haiku', 'first', 100, 1), verdict(2, 't1', 'haiku', 'approved', { kind: 'done' }, 300), launch(3, 't2', 'haiku', 'first', 400, 1)]
  const events = [
    { time: 200, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup' },
    { time: 350, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup' },
    { time: 500, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup' },
    { time: 450, session: 's-2', kind: 'PostToolUse', tool: 'ScheduleWakeup' },
    { time: 450, session: 's-1', kind: 'PostToolUseFailure', tool: 'Bash' },
  ]
  const found = d.detectRuleBroken({ events, delegateEntries })
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'rule-broken:no-wakeup-for-delegate:s-1')
  assert.equal(found[0].kind, 'failure')
  assert.equal(found[0].numbers.count, 2)
  assert.deepEqual(found[0].sessions, ['s-1'])
})

test('a summary wakeup of an open delegate is not a broken rule (R22)', () => {
  const delegateEntries = [launch(1, 't1', 'haiku', 'first', 100, 1)]
  const events = [{ time: 200, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup', summary: true }]
  assert.deepEqual(d.detectRuleBroken({ events, delegateEntries }), [])
})

test('a wakeup with no mark of an open delegate is still a broken rule (R22)', () => {
  const delegateEntries = [launch(1, 't1', 'haiku', 'first', 100, 1)]
  const events = [{ time: 200, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup' }]
  const found = d.detectRuleBroken({ events, delegateEntries })
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'rule-broken:no-wakeup-for-delegate:s-1')
})

test('a summary wakeup and an ordinary one count only the ordinary one (R22)', () => {
  const delegateEntries = [launch(1, 't1', 'haiku', 'first', 100, 1)]
  const events = [
    { time: 200, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup', summary: true },
    { time: 300, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup' },
  ]
  const found = d.detectRuleBroken({ events, delegateEntries })
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'rule-broken:no-wakeup-for-delegate:s-1')
  assert.equal(found[0].numbers.count, 1)
})

test('a rise with cause exhausted leaves the task open; a verdict of exhausted closes it', () => {
  const delegateEntries = [
    launch(1, 't1', 'haiku', 'first', 100, 1, 's-1'),
    verdict(2, 't1', 'haiku', 'fix', { kind: 'rise', cause: 'exhausted', step: 'sonnet' }, 200, 's-1'),
    launch(3, 't1', 'sonnet', 'rise', 300, 2, 's-1'),
    launch(4, 't2', 'haiku', 'first', 100, 1, 's-2'),
    verdict(5, 't2', 'haiku', 'exhausted', { kind: 'exhausted', cause: 'exhausted' }, 200, 's-2'),
  ]
  const events = [
    { time: 350, session: 's-1', kind: 'PostToolUse', tool: 'ScheduleWakeup' },
    { time: 350, session: 's-2', kind: 'PostToolUse', tool: 'ScheduleWakeup' },
  ]
  const found = d.detectRuleBroken({ events, delegateEntries })
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'rule-broken:no-wakeup-for-delegate:s-1')
  assert.equal(found[0].numbers.count, 1)
  assert.deepEqual(found[0].sessions, ['s-1'])
  assert.equal(found.some((f) => f.sessions.includes('s-2')), false)
})

const wake = (time, session = 's-1', extra = {}) => ({ time, session, kind: 'PostToolUse', tool: 'ScheduleWakeup', ...extra })
const end = (line, kind, task, time, attempt, session = 's-1', extra = {}) => ({ line, kind, time, session, task, attempt, ...extra })

test('an attempt that ended is not waited for: an answer, an ended line or a delivered result, with no verdict yet (#404)', () => {
  const delivered = [
    end(2, 'answer', 't1', 150, 1),
    end(2, 'ended', 't1', 150, 1),
    end(2, 'result', 't1', 150, 1, 's-1', { status: 'ok' }),
    end(2, 'result', 't1', 150, 1, 's-1', { status: 'done' }),
    end(2, 'result', 't1', 150, 1, 's-1', { status: 'blocked' }),
  ]
  for (const mark of delivered) {
    const delegateEntries = [launch(1, 't1', 'haiku', 'first', 100, 1), mark]
    assert.deepEqual(d.detectRuleBroken({ events: [wake(200)], delegateEntries }), [], `${mark.kind} ${mark.status ?? ''}`)
    // Before the end, the delegate was running.
    assert.equal(d.detectRuleBroken({ events: [wake(120)], delegateEntries }).length, 1)
  }
})

test('a result that did not deliver is rescued on Claude: the delegate runs until its answer or ended line (#404)', () => {
  for (const status of ['failed', 'quota', 'violation', 'unavailable']) {
    const delegateEntries = [launch(1, 't1', 'haiku', 'first', 100, 1), end(2, 'result', 't1', 150, 1, 's-1', { status }), end(3, 'ended', 't1', 300, 1)]
    assert.equal(d.detectRuleBroken({ events: [wake(200)], delegateEntries }).length, 1, status)
    assert.deepEqual(d.detectRuleBroken({ events: [wake(400)], delegateEntries }), [], status)
  }
})

test('of a blocked task with no verdict and a task with no result, the running one is what a wakeup waits for (#404)', () => {
  const blocked = [launch(1, 't1', 'haiku', 'first', 100, 1), end(2, 'result', 't1', 150, 1, 's-1', { status: 'blocked' })]
  assert.deepEqual(d.detectRuleBroken({ events: [wake(200)], delegateEntries: blocked }), [])
  const running = [...blocked, launch(3, 't2', 'haiku', 'first', 160, 1)]
  const found = d.detectRuleBroken({ events: [wake(200)], delegateEntries: running })
  assert.equal(found.length, 1)
  assert.equal(found[0].numbers.count, 1)
})

test('a refused launch starts nothing, and a relaunch replaces the attempt before it (#404)', () => {
  const refused = [{ line: 1, kind: 'launch', time: 100, session: 's-1', task: 't1', step: null, attempt: 1, launchKind: 'refused' }]
  assert.deepEqual(d.detectRuleBroken({ events: [wake(200)], delegateEntries: refused }), [])
  // Attempt 1 left no end (its agent was stopped); attempt 2 ended: nothing is running.
  const replaced = [launch(1, 't1', 'haiku', 'first', 100, 1), launch(2, 't1', 'haiku', 'unjudged', 120, 2), end(3, 'ended', 't1', 150, 2)]
  assert.deepEqual(d.detectRuleBroken({ events: [wake(200)], delegateEntries: replaced }), [])
  // A late line of attempt 1 does not end attempt 2.
  const late = [launch(1, 't1', 'haiku', 'first', 100, 1), launch(2, 't1', 'haiku', 'unjudged', 120, 2), end(3, 'ended', 't1', 150, 1)]
  assert.equal(d.detectRuleBroken({ events: [wake(200)], delegateEntries: late }).length, 1)
})

test('a delegate does not outlive its session: after a SessionEnd of its own session it is not waited for (#404)', () => {
  const delegateEntries = [launch(1, 't1', 'haiku', 'first', 100, 1)]
  const ended = { time: 150, session: 's-1', kind: 'SessionEnd', reason: 'other' }
  assert.deepEqual(d.detectRuleBroken({ events: [ended, wake(200)], delegateEntries }), [])
  // The end of another session interrupts nothing here, and a wakeup before the end is still one.
  assert.equal(d.detectRuleBroken({ events: [{ ...ended, session: 's-2' }, wake(200)], delegateEntries }).length, 1)
  assert.equal(d.detectRuleBroken({ events: [wake(120), ended], delegateEntries }).length, 1)
  // A task launched after the end (the session was resumed) is running again.
  const resumed = [...delegateEntries, launch(2, 't2', 'haiku', 'first', 160, 1)]
  assert.equal(d.detectRuleBroken({ events: [ended, wake(200)], delegateEntries: resumed }).length, 1)
})

test('the same task id in two sessions: each session reads its own lines, so one never hides or raises the other (#404)', () => {
  // s-2 approves its own t1 while the t1 of s-1 still runs: the wakeup of s-1 is still a broken rule.
  const hidden = [
    launch(1, 't1', 'haiku', 'first', 100, 1, 's-1'),
    launch(2, 't1', 'haiku', 'first', 110, 1, 's-2'),
    { ...verdict(3, 't1', 'haiku', 'approved', { kind: 'done' }, 150, 's-2'), attempt: 1 },
  ]
  assert.deepEqual(d.detectRuleBroken({ events: [wake(200)], delegateEntries: hidden }).map((f) => f.sessions), [['s-1']])
  // s-1 approved its t1; a later fix of the t1 of s-2 says nothing about s-1.
  const raised = [
    launch(1, 't1', 'haiku', 'first', 100, 1, 's-1'),
    { ...verdict(2, 't1', 'haiku', 'approved', { kind: 'done' }, 150, 's-1'), attempt: 1 },
    launch(3, 't1', 'haiku', 'first', 160, 1, 's-2'),
    { ...verdict(4, 't1', 'haiku', 'fix', { kind: 'rise', cause: 'failed', step: 'sonnet' }, 180, 's-2'), attempt: 1 },
  ]
  assert.deepEqual(d.detectRuleBroken({ events: [wake(200)], delegateEntries: raised }), [])
})

test('the reading of a real log and events keeps the fields the rule needs: session, attempt and status (#404)', (t) => {
  const dataDir = tempDir(t)
  const file = path.join(dataDir, 'delegates', 'log.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const lines = [
    { kind: 'launch', time: 100, session: 's-1', task: 't1', step: 'haiku', attempt: 1, launchKind: 'first' },
    { kind: 'result', time: 150, session: 's-1', task: 't1', attempt: 1, ok: false, status: 'blocked', reason: 'ZEBRA' },
    { kind: 'launch', time: 300, session: 's-1', task: 't2', step: 'haiku', attempt: 1, launchKind: 'first' },
  ]
  fs.writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
  observe.appendEvent(dataDir, wake(200))
  observe.appendEvent(dataDir, wake(400))
  const { items } = readObservations({ dataDir, now: 1000, pairs: [], cfg: observe.loadObserveConfig() })
  const broken = items.filter((item) => item.type === 'rule-broken')
  assert.equal(broken.length, 1)
  // Only the wakeup while t2 ran counts; the one after the blocked result of t1 does not.
  assert.deepEqual(broken[0].numbers, { count: 1 })
  assert.deepEqual(broken[0].evidence, ['ScheduleWakeup called at time 400 while a delegate was running'])
  assert.equal(JSON.stringify(broken).includes('ZEBRA'), false)
})

test('later grants and repeated pending commands are local friction, with unknown mode for old records (E5)', () => {
  const fp = d.fingerprintOf('git   push origin main')
  assert.equal(fp, d.fingerprintOf('git push origin main'))
  assert.match(fp, /^[0-9a-f]{12}$/)
  const pending = [
    { time: 1000, session: 's-1', class: 'push', fingerprint: fp },
    { time: 2000, session: 's-1', class: 'delete', fingerprint: d.fingerprintOf('rm -rf build') },
    { time: 3000, session: 's-2', class: 'deploy', fingerprint: 'aaaaaaaaaaaa' },
    { time: 4000, session: 's-2', class: 'deploy', fingerprint: 'aaaaaaaaaaaa' },
  ]
  const grants = [
    { class: 'push', added: new Date(1500).toISOString(), quote: 'SECRET QUOTE' },
    { class: 'delete', added: new Date(1500).toISOString() },
  ]
  const found = d.detectBlockedByMistake({ pending, grants }, CFG)
  assert.deepEqual(found.map((f) => f.id).sort(), [`blocked-by-mistake:deploy:aaaaaaaaaaaa:unknown`, `blocked-by-mistake:push:${fp}:unknown`])
  for (const item of found) {
    assert.equal(item.kind, 'friction')
    assert.equal(item.numbers.mode, 'unknown')
    assert.doesNotMatch(item.evidence.join('\n'), /\bblocked\b/)
  }
  const text = JSON.stringify(found)
  assert.ok(text.includes(fp) && text.includes(new Date(1500).toISOString()))
  assert.equal(text.includes('SECRET QUOTE'), false)
  assert.equal(text.includes('rm -rf'), false)
})

test('repeat thresholds do not combine different guard modes or classes', () => {
  const pending = [
    { time: 1000, class: 'push', mode: 'log', fingerprint: 'aaaaaaaaaaaa' },
    { time: 2000, class: 'push', mode: 'enforce', fingerprint: 'aaaaaaaaaaaa' },
    { time: 3000, class: 'deploy', mode: 'log', fingerprint: 'aaaaaaaaaaaa' },
  ]
  assert.deepEqual(d.detectBlockedByMistake({ pending }, CFG), [])
  const found = d.detectBlockedByMistake({ pending: [...pending, { ...pending[1], time: 4000 }] }, CFG)
  assert.equal(found.length, 1)
  assert.deepEqual(found[0].numbers, { class: 'push', mode: 'enforce', fingerprint: 'aaaaaaaaaaaa', count: 2 })
})

test('every detector returns [] for empty input', () => {
  assert.deepEqual(d.detectRiseWithoutReason([]), [])
  assert.deepEqual(d.detectPairFailures([], CFG), [])
  assert.deepEqual(d.detectRuleBroken({ events: [], delegateEntries: [] }), [])
  assert.deepEqual(d.detectBlockedByMistake({ pending: [], grants: [] }, CFG), [])
})

test('detectors do not use network, process execution or date/clock', () => {
  const source = fs.readFileSync(path.join(PLUGIN, 'lib', 'observe-detect.js'), 'utf8')
  assert.doesNotMatch(source, /node:(http|https|http2|net|tls|dgram|dns|child_process)|child_process|\bfetch\s*\(/)
  assert.doesNotMatch(source, /Date\.now|new\s+Date\(\)/)
})
