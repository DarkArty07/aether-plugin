'use strict'

// The hours of an autonomous run do not count a suspension of the machine (spec 056 task 2, GitHub issue #357).
// Each session's beat (recordBeat) writes the run's mark of life into its awake.json; a gap over AWAKE_GAP_MS
// is a suspension and is discounted like a quota pause. Fixed clock values only: no test waits in real time.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const { A, B, MIN, HOUR, T0, setupRuns } = require('./run-session-fixture.js')

const awakeFile = (repo, id) => path.join(autonomy.runPaths(repo.dir, id).dir, 'awake.json')
const readAwake = (repo, id) => JSON.parse(fs.readFileSync(awakeFile(repo, id), 'utf8'))
const statusAt = (s, session, now) => autonomy.status(s.repo.dir, { session, dataDir: s.dataDir, now })

// One beat for the session each `step` from `from` to `to`, both included.
function beatsEvery(s, session, from, to, step = MIN) {
  for (let now = from; now <= to; now += step) autonomy.recordBeat(s.repo.dir, session, now)
}

const crossing = (at, resetsAt) => ({
  kind: 'five_hour',
  percentUsed: 96,
  resetsAt: new Date(resetsAt).toISOString(),
  threshold: 95,
  notify: { sent: true, reason: null },
})

test('a beat with no open run of the session writes nothing', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  assert.deepEqual(autonomy.recordBeat(s.repo.dir, 'sess-nobody-0', T0), { beat: false })
  assert.equal(fs.existsSync(awakeFile(s.repo, a.run.id)), false)
})

test('the first beat writes last and no gaps', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  assert.deepEqual(autonomy.recordBeat(s.repo.dir, A, T0), { beat: true, run: a.run.id })
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0, gaps: [] })
})

test('a gap over 10 minutes is recorded as the interval between the two beats', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0)
  autonomy.recordBeat(s.repo.dir, A, T0 + 11 * HOUR)
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + 11 * HOUR, gaps: [[T0, T0 + 11 * HOUR]] })
})

test('a gap of 9 minutes is not recorded', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0)
  autonomy.recordBeat(s.repo.dir, A, T0 + 9 * MIN)
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [])
})

test('a suspension of 11 h is not counted: the hours of the run are 1 h, not 12', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  autonomy.recordBeat(s.repo.dir, A, T0 + 12 * HOUR)
  const st = statusAt(s, A, T0 + 12 * HOUR)
  assert.deepEqual([st.hours.elapsed, st.hours.paused], [1, 11])
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + HOUR, T0 + 12 * HOUR]])
})

test('no jump: with a beat every minute for 5 h the whole 5 h count', (t) => {
  const s = setupRuns(t)
  s.open(A, {}, T0)
  beatsEvery(s, A, T0, T0 + 5 * HOUR)
  const st = statusAt(s, A, T0 + 5 * HOUR)
  assert.deepEqual([st.hours.elapsed, st.hours.paused], [5, 0])
})

test('a long real wait with the machine awake counts: 6 h of beats give 6 h', (t) => {
  const s = setupRuns(t)
  s.open(A, {}, T0)
  beatsEvery(s, A, T0, T0 + 6 * HOUR)
  assert.equal(statusAt(s, A, T0 + 6 * HOUR).hours.elapsed, 6)
})

test('a suspension inside a quota pause is counted once', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordCrossing(s.repo.dir, crossing(T0 + HOUR, T0 + 4 * HOUR), { now: T0 + HOUR, dataDir: s.dataDir, session: A })
  // The pause ends at 4 h: the run resumed then, so it no longer counts to now.
  s.patch(a.run.id, (run) => {
    run.quotaPauses[0].resumed = new Date(T0 + 4 * HOUR).toISOString()
  })
  beatsEvery(s, A, T0, T0 + 2 * HOUR)
  beatsEvery(s, A, T0 + 3 * HOUR, T0 + 5 * HOUR)
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + 2 * HOUR, T0 + 3 * HOUR]])
  const st = statusAt(s, A, T0 + 5 * HOUR)
  assert.deepEqual([st.hours.paused, st.hours.elapsed], [3, 2])
})

test('with no awake.json the hours are the ones of the wall clock, as before', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  assert.equal(fs.existsSync(awakeFile(s.repo, a.run.id)), false)
  const st = statusAt(s, A, T0 + 3 * HOUR)
  assert.deepEqual([st.hours.elapsed, st.hours.paused], [3, 0])
})

test('a gap between sessions is discounted: the session that resumes the run records it', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0)
  // The run passes to session B without a continue, as a run left by an earlier session of the run.
  s.patch(a.run.id, (run) => {
    run.session = B
  })
  assert.deepEqual(autonomy.recordBeat(s.repo.dir, B, T0 + 11 * HOUR), { beat: true, run: a.run.id })
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + 11 * HOUR, gaps: [[T0, T0 + 11 * HOUR]] })
})

test('continue records the beat, so the closed time between sessions is not counted even for a minute', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const done = autonomy.continueRun(s.repo.dir, a.run.id, { session: B, now: T0 + 12 * HOUR })
  assert.equal(done.ok, true)
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + 12 * HOUR, gaps: [[T0 + HOUR, T0 + 12 * HOUR]] })
  const st = statusAt(s, B, T0 + 12 * HOUR)
  assert.equal(st.hours.elapsed, 1)
  assert.equal(st.stop, null)
})

test('continue from the same session id writes no beat', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const before = fs.readFileSync(awakeFile(s.repo, a.run.id), 'utf8')
  assert.equal(autonomy.continueRun(s.repo.dir, a.run.id, { session: A, now: T0 + 12 * HOUR }).unchanged, true)
  assert.equal(fs.readFileSync(awakeFile(s.repo, a.run.id), 'utf8'), before)
})

test('the first minute after waking: statusPeek writes nothing, while owner status and launchRefusal arm the grace once without closing a gap', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  // The machine slept 11 h: no beat came after T0 + 1 h, so awake.json has no gap yet.
  const wake = T0 + 12 * HOUR
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [] })
  // Read-only statusPeek writes nothing and counts only closed gaps when no staleSince exists.
  const peek = autonomy.statusPeek(s.repo.dir, { session: A, dataDir: s.dataDir, now: wake })
  assert.deepEqual([peek.hours.elapsed, peek.hours.paused], [12, 0])
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [] })
  // Owner status arms staleSince once and provisionally discounts [last, now] during the grace window.
  const st = statusAt(s, A, wake)
  assert.deepEqual([st.hours.elapsed, st.hours.paused], [1, 11])
  assert.equal(st.stop, null)
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [], staleSince: wake })
  // statusPeek during grace applies the same provisional discount without writing awake.json.
  const peekDuringGrace = autonomy.statusPeek(s.repo.dir, { session: A, dataDir: s.dataDir, now: wake + MIN })
  assert.deepEqual([peekDuringGrace.hours.elapsed, peekDuringGrace.hours.paused], [1, 11.02])
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [], staleSince: wake })
  assert.equal(autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now: wake + MIN }), null)
})

test('without beats after the last one while awake, hours keep growing and the time ceiling arrives', (t) => {
  const s = setupRuns(t)
  s.open(A, { hours: 2 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const peek = autonomy.statusPeek(s.repo.dir, { session: A, dataDir: s.dataDir, now: T0 + 3 * HOUR })
  assert.deepEqual([peek.hours.elapsed, peek.hours.paused, peek.stop], [3, 0, 'time'])
})

test('with beats stopped while awake, repeated launchRefusal calls >10 min apart still hit the time ceiling', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  // Beats stop at T0 + 1h; owner calls launchRefusal every 30 min. Only the first sets staleSince.
  const firstCheck = T0 + 2 * HOUR
  assert.equal(autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now: firstCheck }), null)
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [], staleSince: firstCheck })
  for (let at = firstCheck + 30 * MIN; at < T0 + 8 * HOUR; at += 30 * MIN) {
    assert.equal(autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now: at }), null)
    assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [], staleSince: firstCheck })
  }
  const refused = autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now: T0 + 8 * HOUR })
  assert.equal(refused && refused.stop, 'time')
  assert.equal(autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now: T0 + 12 * HOUR })?.stop, 'time')
})

test('after a long suspension, launchRefusal within grace does not cut the run and a mod beat closes and discounts the gap', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const wake = T0 + 12 * HOUR
  assert.equal(autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now: wake }), null)
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [], staleSince: wake })
  // A mod beat arrives within 2 * AWAKE_BEAT_MS: it closes the gap and removes staleSince.
  const beatAt = wake + autonomy.AWAKE_BEAT_MS
  assert.deepEqual(autonomy.recordBeat(s.repo.dir, A, beatAt), { beat: true, run: a.run.id })
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: beatAt, gaps: [[T0 + HOUR, beatAt]] })
  const st = statusAt(s, A, beatAt)
  assert.deepEqual([st.hours.elapsed, st.hours.paused, st.stop], [1, 11 + autonomy.AWAKE_BEAT_MS / HOUR, null].map((v, i) => (i < 2 ? Math.round(v * 100) / 100 : v)))
})

test('status from another session and statusPeek do not write awake.json', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const wake = T0 + 12 * HOUR
  const foreign = statusAt(s, B, wake)
  assert.equal(foreign.foreign, true)
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [] })
  const byId = autonomy.status(s.repo.dir, { session: B, id: a.run.id, dataDir: s.dataDir, now: wake })
  assert.deepEqual([byId.hours.elapsed, byId.hours.paused], [12, 0])
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [] })
  const peek = autonomy.statusPeek(s.repo.dir, { session: A, dataDir: s.dataDir, now: wake })
  assert.deepEqual([peek.hours.elapsed, peek.hours.paused], [12, 0])
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [] })
})

test('a gap that begins before the run started counts only from its start', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  // One gap wholly before the run, and one that starts 3 h before it and ends 1 h after it started.
  fs.writeFileSync(
    awakeFile(s.repo, a.run.id),
    JSON.stringify({ last: T0 + 2 * HOUR, gaps: [[T0 - 5 * HOUR, T0 - 4 * HOUR], [T0 - 3 * HOUR, T0 + HOUR]] }),
  )
  const st = statusAt(s, A, T0 + 2 * HOUR)
  assert.deepEqual([st.hours.elapsed, st.hours.paused], [1, 1])
})

test('the open interval is not counted while the last beat is within the gap limit', (t) => {
  const s = setupRuns(t)
  s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0)
  const st = statusAt(s, A, T0 + 9 * MIN)
  assert.deepEqual([st.hours.elapsed, st.hours.paused], [0.15, 0])
})

test('13 integrations inside a long gap are worked time, not a suspension (#394)', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  const dir = path.join(s.repo.dir, '.aether', 'runs', 'swarm-synthetic-1', 'units')
  fs.mkdirSync(dir, { recursive: true })
  for (let i = 0; i < 13; i++) {
    const file = path.join(dir, `task-${i}.json`)
    fs.writeFileSync(file, '{}\n')
    const at = new Date(T0 + 30 * MIN + Math.round(175 * MIN * i / 12))
    fs.utimesSync(file, at, at)
  }
  autonomy.recordBeat(s.repo.dir, A, T0 + 3 * HOUR + 30 * MIN, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [])
  assert.equal(statusAt(s, A, T0 + 3 * HOUR + 30 * MIN).hours.paused, 0)
})

function integrations(s, id, times) {
  const dir = path.join(s.repo.dir, '.aether', 'runs', id, 'units')
  fs.mkdirSync(dir, { recursive: true })
  for (const [i, time] of times.entries()) {
    const file = path.join(dir, `task-${i}.json`)
    fs.writeFileSync(file, '{}\n')
    fs.utimesSync(file, new Date(time), new Date(time))
  }
}

test('worked marks preserve a long tail and survive swarm deletion', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'swarm', [T0 + 20 * MIN, T0 + 40 * MIN, T0 + HOUR])
  autonomy.recordBeat(s.repo.dir, A, T0 + 3 * HOUR, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + HOUR, T0 + 3 * HOUR]])
  fs.rmSync(path.join(s.repo.dir, '.aether', 'runs'), { recursive: true })
  assert.equal(statusAt(s, A, T0 + 3 * HOUR).hours.paused, 2)
})

test('work on both sides preserves an eleven hour suspension', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'swarm', [T0 + 10 * MIN, T0 + 40 * MIN, T0 + 11 * HOUR + 40 * MIN, T0 + 12 * HOUR + 10 * MIN])
  autonomy.recordBeat(s.repo.dir, A, T0 + 12 * HOUR + 15 * MIN, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + 40 * MIN, T0 + 11 * HOUR + 40 * MIN]])
  assert.equal(statusAt(s, A, T0 + 12 * HOUR + 15 * MIN).hours.paused, 11)
})

test('delegate graph files do not count as swarm work', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'delegate', [T0 + HOUR])
  fs.writeFileSync(path.join(s.repo.dir, '.aether', 'runs', 'delegate', 'graph.json'), JSON.stringify({ plan: null, tasks: { 'task-1': { area: 'delegate', tierReason: 'delegate' } } }))
  autonomy.recordBeat(s.repo.dir, A, T0 + 2 * HOUR, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0, T0 + 2 * HOUR]])
})

test('beat command closes a gap using its supplied delegate log', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  const dir = path.join(s.dataDir, 'delegates')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'log.jsonl'), [
    { kind: 'launch', session: A, time: T0 + 40 * MIN },
    { kind: 'result', session: A, time: T0 + 100 * MIN },
  ].map(JSON.stringify).join('\n') + '\n')
  const original = Date.now
  Date.now = () => T0 + 105 * MIN
  try {
    const result = require('../plugins/aether/lib/autonomy-command.js').main(['beat', '--session', A], { cwd: s.repo.dir, env: { AETHER_DATA_DIR: s.dataDir } })
    assert.equal(result.code, 0)
    assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [])
  } finally { Date.now = original }
})

test('a later beat preserves a legacy gap', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  fs.writeFileSync(awakeFile(s.repo, a.run.id), JSON.stringify({ last: T0 + 2 * HOUR, gaps: [[T0, T0 + 2 * HOUR]] }))
  autonomy.recordBeat(s.repo.dir, A, T0 + 2 * HOUR + MIN, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0, T0 + 2 * HOUR]])
})

test('foreign swarm work does not shorten a gap', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'foreign', [T0 + HOUR])
  fs.writeFileSync(path.join(s.repo.dir, '.aether', 'runs', 'foreign', 'state.json'), JSON.stringify({ session: B }))
  autonomy.recordBeat(s.repo.dir, A, T0 + 2 * HOUR, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0, T0 + 2 * HOUR]])
})

test('provisional gap is trimmed without rewriting awake state', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  const now = T0 + 3 * HOUR
  const awake = { last: T0, gaps: [], staleSince: now }
  fs.writeFileSync(awakeFile(s.repo, a.run.id), JSON.stringify(awake))
  integrations(s, 'swarm', [T0 + 20 * MIN, T0 + 40 * MIN, T0 + HOUR])
  const peek = autonomy.statusPeek(s.repo.dir, { session: A, dataDir: s.dataDir, now })
  assert.deepEqual([peek.hours.paused, peek.hours.elapsed], [2, 1])
  assert.deepEqual(readAwake(s.repo, a.run.id), awake)
  assert.equal(statusAt(s, A, now).hours.paused, 2)
  assert.deepEqual(readAwake(s.repo, a.run.id), awake)
})

test('dos pausas de cuota y la cola de una suspensión solapadas descuentan cada minuto una vez', t => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  const at = minutes => new Date(T0 + minutes * MIN).toISOString()
  s.patch(a.run.id, run => {
    run.quotaPauses = [
      { started: at(60), resumed: at(100) },
      { started: at(90), resumed: at(120) },
    ]
  })
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'swarm', [T0 + 45 * MIN, T0 + 90 * MIN])
  autonomy.recordBeat(s.repo.dir, A, T0 + 3 * HOUR, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + 90 * MIN, T0 + 3 * HOUR]])
  const st = statusAt(s, A, T0 + 3 * HOUR)
  assert.deepEqual([st.hours.paused, st.hours.elapsed], [2, 1])
})

test('al continuar se usa el registro elegido y la sesión anterior, no señales ajenas o rechazadas', t => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  const dataDir = path.join(s.dataDir, 'separate')
  const dir = path.join(dataDir, 'delegates')
  fs.mkdirSync(dir, { recursive: true })
  const entries = [
    { kind: 'launch', session: A, time: T0 + 30 * MIN },
    { kind: 'result', session: 'unrelated', time: T0 + 75 * MIN },
    { kind: 'launch', session: A, time: T0 + 90 * MIN, launchKind: 'refused' },
    { kind: 'result', session: A, time: T0 + 120 * MIN },
  ]
  fs.writeFileSync(path.join(dir, 'log.jsonl'), entries.map(e => JSON.stringify(e)).join('\n') + '\n')
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir })
  const result = autonomy.continueRun(s.repo.dir, a.run.id, { session: B, dataDir, now: T0 + 125 * MIN })
  assert.equal(result.ok, true)
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + 30 * MIN, T0 + 120 * MIN]])
})

test('an expired wake grace blocks launch and asks for a recheck before closing', (t) => {
  const s = setupRuns(t)
  s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const wake = T0 + 12 * HOUR
  const gate = (now) => autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now })
  assert.equal(gate(wake), null)
  assert.equal(gate(wake + 2 * MIN), null)
  const refused = gate(wake + 2 * MIN + 1)
  assert.equal(refused.stop, 'time')
  assert.match(refused.message, /heartbeat is overdue/)
  assert.doesNotMatch(refused.message, /end --outcome/)
  autonomy.recordBeat(s.repo.dir, A, wake + 3 * MIN)
  assert.equal(gate(wake + 3 * MIN), null)
})
