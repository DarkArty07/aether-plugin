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

test('the first minute after waking: statusPeek reads only closed gaps, while owner status and launchRefusal record a beat', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  // The machine slept 11 h: no beat came after T0 + 1 h, so awake.json has no gap yet.
  const wake = T0 + 12 * HOUR
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [] })
  // Read-only statusPeek writes nothing and counts only closed gaps.
  const peek = autonomy.statusPeek(s.repo.dir, { session: A, dataDir: s.dataDir, now: wake })
  assert.deepEqual([peek.hours.elapsed, peek.hours.paused], [12, 0])
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: T0 + HOUR, gaps: [] })
  // Owner status records a beat, closing and discounting the gap.
  const st = statusAt(s, A, wake)
  assert.deepEqual([st.hours.elapsed, st.hours.paused], [1, 11])
  assert.equal(st.stop, null)
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: wake, gaps: [[T0 + HOUR, wake]] })
  assert.equal(autonomy.launchRefusal(s.repo.dir, { session: A, dataDir: s.dataDir, now: wake }), null)
})

test('without beats after the last one while awake, hours keep growing and the time ceiling arrives', (t) => {
  const s = setupRuns(t)
  s.open(A, { hours: 2 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const peek = autonomy.statusPeek(s.repo.dir, { session: A, dataDir: s.dataDir, now: T0 + 3 * HOUR })
  assert.deepEqual([peek.hours.elapsed, peek.hours.paused, peek.stop], [3, 0, 'time'])
})

test('after a long gap, owner status and launchRefusal record a beat and discount the gap', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, { hours: 8 }, T0)
  beatsEvery(s, A, T0, T0 + HOUR)
  const wake = T0 + 12 * HOUR
  const st = statusAt(s, A, wake)
  assert.deepEqual([st.hours.elapsed, st.hours.paused, st.stop], [1, 11, null])
  assert.deepEqual(readAwake(s.repo, a.run.id), { last: wake, gaps: [[T0 + HOUR, wake]] })

  const s2 = setupRuns(t)
  const b = s2.open(A, { hours: 8 }, T0)
  beatsEvery(s2, A, T0, T0 + HOUR)
  assert.equal(autonomy.launchRefusal(s2.repo.dir, { session: A, dataDir: s2.dataDir, now: wake }), null)
  assert.deepEqual(readAwake(s2.repo, b.run.id), { last: wake, gaps: [[T0 + HOUR, wake]] })
})

test('status from another session does not record beats', (t) => {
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
