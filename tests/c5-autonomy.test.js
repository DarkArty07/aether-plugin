'use strict'

// C5 evidence for the autonomy issues #344, #223 and #368 (spec 068, task 12). Each test runs on synthetic
// records in a throwaway repository and an AETHER_DATA_DIR of its own; no real ~/.aether or .aether/ record is read.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, useDataDir } = require('./helpers.js')
const { T0, MIN, OPUS, AGY_SONNET, writeUsage } = require('./report-fixtures.js')
const { A, B, QUOTE, HOUR, setupRuns } = require('./run-session-fixture.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const { report } = require('../plugins/aether/lib/report.js')
const { appendLog } = require('../plugins/aether/lib/lanes.js')
const delegateLog = require('../plugins/aether/lib/delegate-log.js')
const run = require('../plugins/aether/lib/run.js')

const cents = (x) => Math.round(x * 100) / 100
const usageEntry = (minutes, model, kind = 'input') => ({
  t: T0 + minutes * MIN,
  ms: 1000,
  agent: null,
  model,
  effort: null,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  [kind]: 1e6,
})

// A delegate run of one unit: its graph and compile time, and the delegate log's launch and result of one attempt that
// ran from `from` to `to` minutes after T0 in `session`.
function delegateRun(repo, dataDir, { runId, session, from, to, task = 't1' }) {
  const dir = run.runDir(repo.dir, runId)
  const briefPath = path.join(dir, 'briefs', 'task-1.md')
  fs.mkdirSync(path.dirname(briefPath), { recursive: true })
  fs.writeFileSync(briefPath, 'brief\n')
  run.writeJson(path.join(dir, 'graph.json'), {
    runId,
    repoRoot: repo.dir,
    runDir: dir,
    plan: null,
    spec: null,
    waves: [['task-1']],
    tasks: {
      'task-1': { number: 1, title: 'delegate', tier: 'haiku', tierReason: 'delegate', effort: 'medium', area: 'delegate', owns: ['src/**'], dependsOn: [], brief: briefPath },
    },
  })
  const state = { runId, status: 'compiled', plan: null, compiledAt: new Date(T0 + from * MIN).toISOString(), launches: 1 }
  if (session) state.session = session
  run.writeJson(path.join(dir, 'state.json'), state)
  delegateLog.appendEntry(dataDir, { kind: 'launch', time: T0 + (from - 1) * MIN, session, task, attempt: 1, edits: true })
  delegateLog.appendEntry(dataDir, {
    kind: 'result',
    time: T0 + to * MIN,
    session,
    task,
    attempt: 1,
    ok: true,
    status: 'done',
    branch: run.unitBranch(runId, 'task-1'),
    worktree: run.unitWorktree(repo.dir, runId, 'task-1'),
  })
  return runId
}

// One background lane call of `runId`, logged by `session`: it started at `startedAt` and returned at `minutes`.
function laneCall(dataDir, session, runId, startedAt, minutes) {
  appendLog(dataDir, session, {
    kind: 'call',
    time: T0 + minutes * MIN,
    startedAt: T0 + startedAt * MIN,
    harness: 'agy',
    conversation: `c-${runId}`,
    detail: '',
    durationMs: (minutes - startedAt) * MIN,
    run: runId,
    design: null,
    call: 'task-1-1-implement',
    role: 'implementer',
    task: 'task-1',
    model: AGY_SONNET,
    group: 'claude',
    effort: 'high',
    status: 'ok',
    usage: { input: 1e6, output: 0, thinking: 0, cacheRead: 0, total: 1e6 },
  })
}

// #344 no real. Un gasto en segundo plano contado dos veces o en otra sesión inflaría usd.spent y cortaría la corrida.
// Evidencia: the two tests below. A lane call and a delegate of one session inside the run's window are counted once
// in usd.spent, and the same spend of another session is not added. The rest of #344 (a run with no records at all,
// models with no price, run.json holding only the seats) is not covered here.
test('#344: a background lane call and a background delegate each count once in usd.spent', (t) => {
  const dataDir = useDataDir(t)
  const { repo, open } = setupRuns(t, { ids: [A], dataDir })
  writeUsage(dataDir, A, [{ agents: {}, entries: [usageEntry(5, OPUS)] }])
  const a = open(A, { usd: 1000 }, T0 - HOUR)
  const runId = delegateRun(repo, dataDir, { runId: '20261220-010000-3441', session: null, from: 0, to: 10 })
  laneCall(dataDir, A, runId, 4, 6)
  const now = T0 + 10 * MIN
  const figure = report(repo.dir, runId, { dataDir, tests: false, now }).lanes.totals.run
  assert.ok(figure.lanesUsd > 0, 'the lane call is in the run figure')
  assert.equal(a.ok, true)
  const st = autonomy.status(repo.dir, { session: A, dataDir, now })
  assert.deepEqual(st.swarms.runs, [{ run: runId, usd: cents(figure.totalUsd) }])
  assert.equal(st.usd.spent, cents(figure.totalUsd))
})

test('#344: background spend of another session is not added', (t) => {
  const dataDir = useDataDir(t)
  const { repo, open } = setupRuns(t, { ids: [A, B], dataDir })
  writeUsage(dataDir, B, [{ agents: {}, entries: [usageEntry(5, OPUS)] }])
  open(A, { usd: 1000 }, T0 - HOUR)
  open(B, { usd: 1000 }, T0 - HOUR + 1000)
  const runId = delegateRun(repo, dataDir, { runId: '20261220-010000-3442', session: B, from: 0, to: 10 })
  laneCall(dataDir, B, runId, 4, 6)
  const now = T0 + 10 * MIN
  const figure = report(repo.dir, runId, { dataDir, tests: false, now }).lanes.totals.run.totalUsd
  const forA = autonomy.status(repo.dir, { session: A, dataDir, now })
  const forB = autonomy.status(repo.dir, { session: B, dataDir, now })
  assert.deepEqual(forA.swarms.runs, [])
  assert.equal(forA.usd.spent, 0)
  assert.deepEqual(forB.swarms.runs, [{ run: runId, usd: cents(figure) }])
  assert.equal(forB.usd.spent, cents(figure))
})

// #223 no real. Un permiso de sesión que cubre a otra sesión o a otra clase, o una revocación que quita más de lo debido,
// ampliaría los permisos del dueño. Evidencia: the two tests below check the contract of today (grants.json; a repo
// grant covers any session of its repository, a session grant only its own session; revoke without all removes only
// that session's session-scoped grants of the class). The lost write when two sessions write grants.json at once
// (issue body) is not reproduced here: it needs two real processes, so the real provider is still to be shown.
test('#223: a session-scoped grant covers only its session; a repo-scoped grant covers the repository for any session; neither covers another class or another repository', (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A, B] })
  const other = makeRepo(t)
  const grant = (args) => autonomy.grant(repo.dir, { quote: QUOTE, session: A, ...args }, { configDir })
  assert.equal(grant({ class: 'push', scope: 'session' }).ok, true)
  assert.equal(grant({ class: 'deploy', scope: 'repo' }).ok, true)
  const check = (cls, session, dir = repo.dir) => autonomy.check(dir, cls, { session, configDir })

  assert.equal(check('push', A)?.scope, 'session')
  assert.equal(check('push', B), null, 'a session grant does not cover another session')
  assert.equal(check('push', null), null, 'a session grant does not cover a call with no session')
  assert.equal(check('deploy', A)?.scope, 'repo')
  assert.equal(check('deploy', B)?.scope, 'repo', 'a repository grant covers any session of the repository')
  assert.equal(check('delete', A), null, 'a grant does not cover another class')
  assert.equal(check('deploy', B, other.dir), null, 'a grant does not cover another repository')
})

test('#223: revoke without --all removes only the session-scoped grants of that class and session; --all removes every grant of the class; no other class changes', (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A, B] })
  const grantAs = (session, cls, scope) => {
    const res = autonomy.grant(repo.dir, { class: cls, quote: QUOTE, session, scope }, { configDir })
    assert.equal(res.ok, true, res.reason)
  }
  grantAs(A, 'push', 'session')
  grantAs(B, 'push', 'session')
  grantAs(A, 'push', 'repo')
  grantAs(A, 'deploy', 'session')
  grantAs(B, 'publish', 'repo')
  const summary = () => autonomy.list(repo.dir, { configDir }).grants.map((g) => `${g.class}:${g.scope}:${g.session}`).sort()
  const before = summary()
  const count = () => autonomy.list(repo.dir, { configDir }).grants.length
  const narrow = autonomy.revoke(repo.dir, { class: 'push', quote: QUOTE, session: A }, { configDir })
  assert.equal(narrow.ok, true, narrow.reason)
  assert.equal(narrow.revocation.removed, 1)
  assert.deepEqual(summary(), before.filter((x) => x !== `push:session:${A}`))
  assert.equal(count(), before.length - 1, 'the revoke gains no grant entry')

  const wide = autonomy.revoke(repo.dir, { class: 'push', quote: QUOTE, session: A, all: true }, { configDir })
  assert.equal(wide.ok, true, wide.reason)
  assert.equal(wide.revocation.removed, 2)
  assert.equal(wide.revocation.all, true)
  assert.deepEqual(summary(), [`deploy:session:${A}`, `publish:repo:${B}`].sort(), 'every grant of the class is removed; the others stay')
})

// #368 real, fail-closed. Una apertura rechazada no deja corrida ni permiso ficticios; el caso del issue (una cita
// clara tras una idea negada sin puntuación) se rechaza y queda como todo. Evidencia: the two refused-opening tests
// below show no run file, no grant and no open run after a refusal; the todo test at the end reproduces the false refusal.
test('#368: a refused opening writes no run file and no grant, and status reports no run', (t) => {
  const dataDir = useDataDir(t)
  const { repo, configDir } = setupRuns(t, { ids: [A], dataDir })
  const refused = 'una frase que el dueño nunca escribió en esta sesión'
  const res = autonomy.start(repo.dir, { quote: refused, session: A }, { configDir, dataDir, now: T0 })
  assert.equal(res.ok, false)
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'autonomy')), false, 'no autonomy folder was written')
  const grant = autonomy.grant(repo.dir, { class: 'push', quote: refused, session: A }, { configDir })
  assert.equal(grant.ok, false)
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'autonomy', 'grants.json')), false, 'no grant was written')
  assert.deepEqual(autonomy.status(repo.dir, { session: A, dataDir, now: T0 + MIN }), { open: false })
})

test('#368: a refused opening after a ceiling leaves the previous run untouched', (t) => {
  const dataDir = useDataDir(t)
  const { repo, open, raw, configDir } = setupRuns(t, { ids: [A], dataDir })
  const first = open(A, { hours: 1 }, T0)
  const before = raw(first.run.id)
  const LATER = T0 + 2 * HOUR
  assert.equal(autonomy.status(repo.dir, { session: A, dataDir, now: LATER }).stop, 'time')
  assert.throws(() => open(A, {}, LATER), new RegExp(`run ${first.run.id} is already open`))
  assert.equal(raw(first.run.id), before, 'the lapsed run keeps its file byte for byte')

  assert.equal(autonomy.end(repo.dir, 'ceiling', { session: A, dataDir, now: LATER }).id, first.run.id)
  const ended = raw(first.run.id)
  const refusal = autonomy.start(repo.dir, { quote: 'una frase que el dueño nunca escribió', session: A }, { configDir, dataDir, now: LATER + MIN })
  assert.equal(refusal.ok, false)
  assert.equal(raw(first.run.id), ended, 'the ended run is untouched by the refused opening')
  assert.equal(autonomy.status(repo.dir, { session: A, dataDir, now: LATER + MIN }).open, false)
})

// #368 the issue's own symptom, reproduced: a clear permission whose clause follows a negated idea without punctuation is
// refused. Fail-closed, so no run is opened by mistake; the fix is not made under C5 (a todo).
test('#368: a quote after a negated idea with no punctuation is accepted', { todo: 'issue #368: the negated-clause check refuses a clear permission; fail-closed, not a data risk' }, (t) => {
  const dataDir = useDataDir(t)
  const { repo, configDir } = setupRuns(t, { ids: [A], dataDir })
  // Replace the transcript's owner text with the issue's message.
  const folder = path.join(configDir, 'projects', '-home-owner-project')
  const human = (text) => JSON.stringify({ type: 'user', isSidechain: false, origin: { kind: 'human' }, entrypoint: 'sdk-cli', timestamp: '2026-11-16T09:50:00.000Z', message: { role: 'user', content: text } })
  fs.writeFileSync(path.join(folder, `${A}.jsonl`), human('es una idea que tengo pero no la voy a hacer aun trabja autnomamente en corregir todos') + '\n')
  const res = autonomy.start(repo.dir, { quote: 'trabja autnomamente en corregir todos', session: A }, { configDir, dataDir, now: T0 })
  assert.equal(res.ok, true)
})
