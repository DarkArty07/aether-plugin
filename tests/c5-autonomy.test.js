// #344 no real. El gasto en segundo plano de una sesión se cuenta una vez en su corrida, nunca dos veces ni en otra sesión.
// Evidencia: dos pruebas sobre corridas sintéticas: una llamada de carril y un delegado en segundo plano de la misma sesión cuentan una vez cada uno en usd.spent, y el gasto de otra sesión no se suma. No cubren una corrida sin registros, modelos sin precio ni un run.json con solo asientos; esas partes del issue quedan sin verificar aquí.

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { makeRepo, useDataDir } = require('./helpers.js')
const { T0, MIN, OPUS, AGY_SONNET, writeUsage } = require('./report-fixtures.js')
const { A, B, QUOTE, HOUR, human, planApproval, setupRuns } = require('./run-session-fixture.js')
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

test('#344: a background lane call and a background delegate each count once in usd.spent', (t) => {
  const dataDir = useDataDir(t)
  const { repo, open } = setupRuns(t, { ids: [A], dataDir })
  writeUsage(dataDir, A, [{ agents: {}, entries: [usageEntry(5, OPUS)] }])
  const a = open(A, { usd: 1000 }, T0 - HOUR)
  assert.equal(a.ok, true, a.reason)
  const runId = delegateRun(repo, dataDir, { runId: '20261220-010000-3441', session: null, from: 0, to: 10 })
  laneCall(dataDir, A, runId, 4, 6)
  const now = T0 + 10 * MIN
  const figure = report(repo.dir, runId, { dataDir, tests: false, now }).lanes.totals.run
  assert.ok(figure.nativeUsd > 0, 'the delegate\'s own spend is in the figure')
  assert.ok(figure.lanesUsd > 0, 'the lane call is in the figure')
  assert.equal(cents(figure.totalUsd), cents(figure.nativeUsd + figure.lanesUsd), 'the figure is the delegate and the lane call, once each')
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

// #223 real. Una revocación concurrente confirmada podía perderse al guardar un alta.
// Evidencia: dos procesos sintéticos fuerzan la contención; el rechazo no escribe y el reintento conserva la auditoría.
test('#223: concurrent revoke cannot be lost during a grant', (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A, B] })
  const args = { quote: QUOTE, session: A }
  assert.equal(autonomy.grant(repo.dir, { ...args, class: 'push' }, { configDir }).ok, true)
  const file = path.join(repo.dir, '.aether', 'autonomy', 'grants.json')
  const lock = file + '.lock'
  const rename = fs.renameSync
  let attempted = false
  fs.renameSync = function (from, to) {
    if (to === file && !attempted) {
      attempted = true
      const before = fs.readFileSync(file, 'utf8')
      const script = `const a = require(${JSON.stringify(require.resolve('../plugins/aether/lib/autonomy.js'))});
        try { const r = a.revoke(${JSON.stringify(repo.dir)}, {class:'push',quote:${JSON.stringify(QUOTE)},session:${JSON.stringify(B)},all:true}, {configDir:${JSON.stringify(configDir)}}); console.log(JSON.stringify(r)) } catch (e) { console.log(JSON.stringify({error:e.message})) }`
      const child = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 5000 })
      assert.equal(child.status, 0, child.stderr)
      const result = JSON.parse(child.stdout)
      // #402: the refusal names the lock and its owner, after a short wait.
      assert.ok(result.error.startsWith(`grants registry is locked; retry the operation (lock: ${lock}, held by process ${process.pid};`), result.error)
      assert.equal(fs.readFileSync(file, 'utf8'), before)
      assert.ok(fs.existsSync(lock), 'contender must not remove the owner lock')
    }
    return rename.apply(this, arguments)
  }
  try { assert.equal(autonomy.grant(repo.dir, { ...args, class: 'deploy' }, { configDir }).ok, true) } finally { fs.renameSync = rename }
  assert.ok(attempted)
  assert.equal(autonomy.revoke(repo.dir, { class: 'push', quote: QUOTE, session: B, all: true }, { configDir }).ok, true)
  assert.equal(autonomy.check(repo.dir, 'push', { session: A, configDir }), null)
  const state = autonomy.list(repo.dir, { configDir })
  assert.equal(state.revoked.length, 1)
  assert.equal(state.revoked[0].removed, 1)
  assert.equal(state.grants.length, 1)
})

test('#223: revoke recovers after a writer dies before publishing its grant', (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A, B] })
  const file = path.join(repo.dir, '.aether', 'autonomy', 'grants.json')
  const args = { quote: QUOTE, session: A }
  assert.equal(autonomy.grant(repo.dir, { ...args, class: 'push' }, { configDir }).ok, true)
  const before = fs.readFileSync(file, 'utf8')
  const script = `const fs = require('node:fs');
    const a = require(${JSON.stringify(require.resolve('../plugins/aether/lib/autonomy.js'))});
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === ${JSON.stringify(file)}) process.kill(process.pid, 'SIGKILL');
      return rename(from, to);
    };
    a.grant(${JSON.stringify(repo.dir)}, ${JSON.stringify({ ...args, class: 'deploy' })}, ${JSON.stringify({ configDir })});`
  const child = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 5000 })
  assert.ifError(child.error)
  assert.equal(child.signal, 'SIGKILL', child.stderr)
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  assert.ok(fs.existsSync(file + '.lock'), 'the dead writer left its lock')
  const result = autonomy.revoke(repo.dir, { class: 'push', quote: QUOTE, session: B, all: true }, { configDir })
  assert.equal(result.ok, true)
  assert.equal(result.revocation.removed, 1)
  const state = autonomy.list(repo.dir, { configDir })
  assert.deepEqual(state.grants, [])
  assert.deepEqual(state.revoked, [result.revocation])
  assert.equal(fs.existsSync(file + '.lock'), false)
})

test('#223: a delayed recoverer preserves the live successor lock and the grants registry', (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A, B] })
  assert.equal(autonomy.grant(repo.dir, { class: 'push', quote: QUOTE, session: A }, { configDir }).ok, true)
  const file = path.join(repo.dir, '.aether', 'autonomy', 'grants.json')
  const before = fs.readFileSync(file)
  const lock = file + '.lock'
  const deadPid = 0x7fffffff
  assert.throws(() => process.kill(deadPid, 0), { code: 'ESRCH' })
  const deadMarker = path.join(lock, `${deadPid}-${'a'.repeat(32)}`)
  fs.mkdirSync(lock)
  fs.writeFileSync(deadMarker, '')

  const successorMarker = `${process.pid}-${'b'.repeat(32)}`
  const staging = require('./helpers.js').tempDir(t, path.basename(lock) + '-', path.dirname(lock))
  fs.writeFileSync(path.join(staging, successorMarker), '')
  const markerBefore = fs.readFileSync(path.join(staging, successorMarker))
  const unlink = fs.unlinkSync
  let interleaved = false
  fs.unlinkSync = function (target) {
    if (target === deadMarker && !interleaved) {
      interleaved = true
      // The other recoverer removes the dead owner's lock and publishes its own.
      unlink(deadMarker)
      fs.rmdirSync(lock)
      fs.renameSync(staging, lock)
    }
    return unlink.apply(this, arguments)
  }
  try {
    assert.throws(
      () => autonomy.revoke(repo.dir, { class: 'push', quote: QUOTE, session: B, all: true }, { configDir, lockWaitMs: 50 }),
      { name: 'Error', message: new RegExp(`^grants registry is locked; retry the operation \\(lock: .*grants\\.json\\.lock, held by process ${process.pid};`) },
    )
  } finally {
    fs.unlinkSync = unlink
  }
  assert.ok(interleaved, 'the successor acquired the lock before the delayed unlink')
  assert.deepEqual(fs.readdirSync(lock), [successorMarker])
  assert.deepEqual(fs.readFileSync(path.join(lock, successorMarker)), markerBefore)
  assert.deepEqual(fs.readFileSync(file), before)
})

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

// Reads the brief's «the registry gains no entry on a revoke» as: no grant entry is added, and each revoke appends one
// record to `revoked`, which the assertions below pin.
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
  const revocationLog = () => autonomy.list(repo.dir, { configDir }).revoked.map((r) => `${r.class}:${r.session}:${r.all}:${r.removed}`)
  const before = summary()
  const count = () => autonomy.list(repo.dir, { configDir }).grants.length
  const narrow = autonomy.revoke(repo.dir, { class: 'push', quote: QUOTE, session: A }, { configDir })
  assert.equal(narrow.ok, true, narrow.reason)
  assert.equal(narrow.revocation.removed, 1)
  assert.deepEqual(summary(), before.filter((x) => x !== `push:session:${A}`))
  assert.equal(count(), before.length - 1, 'the revoke adds no grant')
  assert.deepEqual(revocationLog(), [`push:${A}:false:1`], 'one revocation record, with its removed count and all flag')

  const wide = autonomy.revoke(repo.dir, { class: 'push', quote: QUOTE, session: A, all: true }, { configDir })
  assert.equal(wide.ok, true, wide.reason)
  assert.equal(wide.revocation.removed, 2)
  assert.equal(wide.revocation.all, true)
  assert.deepEqual(summary(), [`deploy:session:${A}`, `publish:repo:${B}`].sort(), 'every grant of the class is removed; the others stay')
  assert.deepEqual(revocationLog(), [`push:${A}:false:1`, `push:${A}:true:2`], 'one more revocation record per revoke')
})

// #368 no real. Una apertura rechazada no deja corrida, permiso ni estado de corrida abierta ficticios.
// Evidencia: las dos pruebas de apertura rechazada de abajo (sin archivo de corrida ni permiso, y estado sin corrida; la corrida anterior queda intacta tras un tope). Aparte, un hallazgo real y de falla cerrada: una cita clara tras una idea negada sin puntuación se rechaza; queda como todo test al final.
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
  const now = T0 + MIN
  assert.deepEqual(autonomy.status(repo.dir, { session: A, dataDir, now }), { open: false })
  // start() is the function that refuses the opening; launchRefusal only reads an open run, so after a refusal it has nothing to refuse.
  assert.equal(autonomy.launchRefusal(repo.dir, { session: A, dataDir, now }), null)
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

// Owner's unpunctuated message from #368. Only the independent start request qualifies.
test('#368: a quote after a negated idea with no punctuation is accepted', (t) => {
  const dataDir = useDataDir(t)
  const { repo, configDir } = setupRuns(t, { ids: [A], dataDir })
  // The owner's message of the issue (its earlier words are elided in the issue); the transcript holds only this message.
  const folder = path.join(configDir, 'projects', '-home-owner-project')
  const message = 'es una idea que tengo pero no la voy a hacer aun trabja autnomamente en corregir todos'
  fs.writeFileSync(path.join(folder, `${A}.jsonl`), human(message, '2026-11-16T09:50:00.000Z') + '\n' + planApproval(T0))
  const res = autonomy.start(repo.dir, { quote: 'trabja autnomamente en corregir todos', session: A }, { configDir, dataDir, now: T0 })
  assert.equal(res.ok, true, res.reason)
  assert.equal(autonomy.verifyQuote(A, 'trabja autnomamente en corregir todos', { configDir }).ok, false)
})

test('#368: postponing a different action is distinct from refusing, quoting or limiting an order', t => {
  const dataDir = useDataDir(t)
  const { repo, configDir } = setupRuns(t, { ids: [A], dataDir })
  const transcript = path.join(configDir, 'projects', '-home-owner-project', A + '.jsonl')
  const quote = 'trabaja autónomamente en corregir los errores'
  const request = 'no lo voy a hacer todavía ' + quote
  for (const message of ['no ' + quote, 'no quiero que ' + quote, 'no te digo que ' + request,
    request + ' no lo hagas', request + '?', '«' + request + '»', request + ' si apruebo el plan']) {
    fs.writeFileSync(transcript, human(message, '2026-11-16T09:50:00.000Z') + '\n' + planApproval(T0))
    const denied = autonomy.start(repo.dir, { quote, session: A }, { configDir, dataDir, now: T0 })
    assert.equal(denied.ok, false, message)
    assert.match(denied.reason, /negated clause/)
  }
  fs.writeFileSync(transcript, human(request, '2026-11-16T09:50:00.000Z') + '\n' + planApproval(T0))
  const approved = autonomy.start(repo.dir, { quote, session: A }, { configDir, dataDir, now: T0 })
  assert.equal(approved.ok, true, approved.reason)
})
