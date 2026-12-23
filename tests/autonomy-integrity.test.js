'use strict'

// Regressions of the pending items of #402, #344 and #354 in the autonomy, spend and quota-brake code: the registry
// lock, explicit environments, figures that are not exact, handed-over runs, the brake and repeated extensions.
// Every record is synthetic: temporary repositories, data directories and transcripts of their own.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { setupRuns, A, B, QUOTE, OFF_QUOTE, HOUR, MIN, T0, human } = require('./run-session-fixture.js')
const { writeUsage, OPUS } = require('./report-fixtures.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const autonomyCommand = require('../plugins/aether/lib/autonomy-command.js')
const { emptyTally } = require('../plugins/aether/lib/spend.js')
const { loadPrices, priceEntry } = require('../plugins/aether/lib/prices.js')

const LINUX = fs.existsSync('/proc/self/stat')
const RESET = new Date(T0 + 5 * HOUR).toISOString()
const RELATIVE = 'amplío 8 horas'

const leadEntry = (t) => ({ t, ms: 1000, agent: null, model: OPUS, effort: null, input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0 })
const ONE_REQUEST = Math.round(priceEntry(leadEntry(T0), loadPrices()) * 100) / 100

// --- the registry lock (#402) --------------------------------------------------------------------------------

const lockOf = (repo) => path.join(repo.dir, '.aether', 'autonomy', 'grants.json.lock')

function holdLock(repo, marker) {
  const lock = lockOf(repo)
  fs.mkdirSync(lock, { recursive: true })
  fs.writeFileSync(path.join(lock, marker), '')
  return lock
}

const grant = (repo, configDir, extra = {}) => autonomy.grant(repo.dir, { class: 'push', quote: QUOTE, session: A }, { configDir, ...extra })

const startOf = (pid) => fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ')[19]

test('#402: a lock whose pid another process reused is recovered', { skip: !LINUX }, (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A] })
  const lock = holdLock(repo, `${process.pid}-${Number(startOf(process.pid)) + 1}-${'c'.repeat(32)}`)
  assert.equal(grant(repo, configDir, { lockWaitMs: 0 }).ok, true)
  assert.equal(fs.existsSync(lock), false)
})

test('#402: a lock of a live process with its own start time stays, and the refusal names it', { skip: !LINUX }, (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A] })
  const marker = `${process.pid}-${startOf(process.pid)}-${'d'.repeat(32)}`
  const lock = holdLock(repo, marker)
  assert.throws(() => grant(repo, configDir, { lockWaitMs: 40 }), (error) => error.message.includes(`lock: ${lock}, held by process ${process.pid};`))
  assert.deepEqual(fs.readdirSync(lock), [marker])
})

test('#402: a busy lock is waited for and taken when its owner releases it', async (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A] })
  const release = `const fs = require('node:fs'), path = require('node:path'); const lock = process.argv[1]
    const marker = path.join(lock, process.pid + '-' + 'e'.repeat(32))
    fs.mkdirSync(lock, { recursive: true }); fs.writeFileSync(marker, ''); process.stdout.write('held\\n')
    setTimeout(() => { fs.unlinkSync(marker); fs.rmdirSync(lock) }, 200)`
  fs.mkdirSync(path.dirname(lockOf(repo)), { recursive: true })
  const child = spawn(process.execPath, ['-e', release, lockOf(repo)], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill())
  await new Promise((resolve) => child.stdout.once('data', resolve))
  assert.equal(grant(repo, configDir, { lockWaitMs: 10000 }).ok, true)
})

test('#402: a lock that is not a directory is refused at once and named', (t) => {
  const { repo, configDir } = setupRuns(t, { ids: [A] })
  fs.mkdirSync(path.dirname(lockOf(repo)), { recursive: true })
  fs.writeFileSync(lockOf(repo), '')
  assert.throws(() => grant(repo, configDir), (error) => error.message.includes(`lock: ${lockOf(repo)}, held by an unknown owner;`))
})

// --- explicit environments (#402) ------------------------------------------------------------------------------

// A finalized swarm run of the run's session, kept only in the shared directory of another environment.
function otherEnvironment(t, repo) {
  const dataDir = tempDir(t, 'aether-data-env-')
  const sharedDir = tempDir(t, 'aether-shared-env-')
  const at = (minutes) => new Date(T0 + minutes * MIN).toISOString()
  const report = { lanes: { totals: { run: { totalUsd: 3, lanesUsd: 3 } } }, speed: { run: { start: at(1), end: at(5) } } }
  const record = { status: 'finalized', runId: '20261116-100000-abcd', repo: repo.dir, session: A, finalizedAt: at(6), report }
  fs.writeFileSync(path.join(sharedDir, 'runs.jsonl'), `${JSON.stringify(record)}\n`)
  return { env: { ...process.env, AETHER_DATA_DIR: dataDir, AETHER_SHARED_DIR: sharedDir }, runId: record.runId }
}

test('#402: status and the close read the records of the environment they are given, not of process.env', (t) => {
  const { repo, open } = setupRuns(t, { ids: [A] })
  assert.equal(open(A, { usd: 1000 }, T0).ok, true)
  const { env, runId } = otherEnvironment(t, repo)
  writeUsage(env.AETHER_DATA_DIR, A, [{ agents: {}, entries: [leadEntry(T0 - MIN)] }])
  const st = autonomy.status(repo.dir, { session: A, env, now: T0 + 30 * MIN })
  assert.deepEqual(st.swarms.runs, [{ run: runId, usd: 3 }])
  assert.deepEqual(st.usd, { spent: 3, ceiling: 1000 })
  const closed = autonomyCommand.main(['end', '--outcome', 'done', '--session', A], { cwd: repo.dir, env })
  assert.deepEqual(closed.out.ended.spendTotals, { seats: 3, lead: 0 })
})

// --- figures that are not exact (#344, #354) -------------------------------------------------------------------

test('#354: an unreadable usage part or a spend entry with no figure marks the total incomplete and does not stop the close', (t) => {
  const { repo, open, patch, dataDir } = setupRuns(t, { ids: [A] })
  const a = open(A, { usd: 1000 }, T0)
  writeUsage(dataDir, A, [{ agents: {}, entries: [leadEntry(T0 + MIN)] }])
  const exact = autonomy.status(repo.dir, { session: A, dataDir, now: T0 + 10 * MIN })
  assert.deepEqual(exact.usd, { spent: ONE_REQUEST, ceiling: 1000 })

  fs.writeFileSync(path.join(dataDir, 'usage', A, '1.json'), '{"entries": [')
  patch(a.run.id, (run) => run.spend.push({ source: 'seat', usd: 'mucho' }))
  const short = autonomy.status(repo.dir, { session: A, dataDir, now: T0 + 10 * MIN })
  assert.deepEqual(short.usd, { spent: ONE_REQUEST, ceiling: 1000, incomplete: true })

  const ended = autonomy.end(repo.dir, 'done', { session: A, dataDir, now: T0 + 11 * MIN })
  assert.deepEqual(ended.spendTotals, { seats: 0, lead: ONE_REQUEST, incomplete: true })
})

test('#344: requests of the window that a prune archived, or a runs.jsonl that cannot be read, mark the total incomplete', (t) => {
  const { repo, open, dataDir } = setupRuns(t, { ids: [A] })
  assert.equal(open(A, { usd: 1000 }, T0).ok, true)
  const usd = () => autonomy.status(repo.dir, { session: A, dataDir, now: T0 + 10 * MIN }).usd
  const summary = path.join(dataDir, 'spend', `${A}.json`)
  const write = (usage) => {
    fs.mkdirSync(path.dirname(summary), { recursive: true })
    fs.writeFileSync(summary, JSON.stringify({ version: 1, session: A, writtenAt: T0, through: { usage, lanes: null }, tally: emptyTally() }))
  }
  writeUsage(dataDir, A, [{ agents: {}, entries: [leadEntry(T0 - MIN)] }])
  write(T0 - MIN)
  assert.equal(usd().incomplete, undefined, 'requests archived before the run do not touch its figure')
  write(T0 + MIN)
  assert.equal(usd().incomplete, true)
  fs.rmSync(summary)
  fs.mkdirSync(path.join(dataDir, 'runs.jsonl'))
  assert.equal(usd().incomplete, true)
})

// --- resumed runs (#354) ---------------------------------------------------------------------------------------

test('#354: a session that handed the run over counts its Lead up to the handover only', (t) => {
  const { repo, open, read, dataDir } = setupRuns(t, { ids: [A, B] })
  const a = open(A, { usd: 1000 }, T0)
  writeUsage(dataDir, A, [{ agents: {}, entries: [leadEntry(T0 + MIN), leadEntry(T0 + 30 * MIN)] }])
  assert.equal(autonomy.continueRun(repo.dir, a.run.id, { session: B, now: T0 + 10 * MIN, dataDir }).ok, true)
  assert.deepEqual(read(a.run.id).handovers, [{ session: A, at: new Date(T0 + 10 * MIN).toISOString() }])
  writeUsage(dataDir, B, [{ agents: {}, entries: [leadEntry(T0 + 2 * MIN)] }])
  const st = autonomy.status(repo.dir, { session: B, dataDir, now: T0 + HOUR })
  assert.deepEqual(st.usd, { spent: ONE_REQUEST, ceiling: 1000 })
})

// --- the quota brake (#354) ------------------------------------------------------------------------------------

const crossing = (notify) => ({ kind: 'five_hour', percentUsed: 97, resetsAt: RESET, threshold: 95, ...(notify ? { notify } : {}) })

test('#354: turning the brake off ends the open pause, so the work after it counts against the hours', (t) => {
  const { repo, open, read, configDir, dataDir } = setupRuns(t, { ids: [A] })
  const a = open(A, { hours: 10 }, T0)
  autonomy.recordCrossing(repo.dir, crossing(), { now: T0 + HOUR, dataDir })
  assert.equal(autonomy.brakeOff(repo.dir, { quote: OFF_QUOTE, session: A }, { configDir, now: T0 + 2 * HOUR }).ok, true)
  const [pause] = read(a.run.id).quotaPauses
  assert.deepEqual([pause.resumed, pause.resumedBy], [new Date(T0 + 2 * HOUR).toISOString(), 'owner'])
  const { hours } = autonomy.status(repo.dir, { session: A, dataDir, now: T0 + 4 * HOUR })
  assert.deepEqual([hours.paused, hours.elapsed], [1, 3])
})

test('#354: a plain command after the reset ends the pause for the hours but not the check of the window', (t) => {
  const { repo, open, read, dataDir } = setupRuns(t, { ids: [A] })
  const a = open(A, { hours: 10 }, T0)
  autonomy.recordCrossing(repo.dir, crossing(), { now: T0 + HOUR, dataDir })
  const after = T0 + 6 * HOUR
  autonomy.status(repo.dir, { session: A, dataDir, now: after })
  const ended = new Date(after).toISOString()
  assert.deepEqual([read(a.run.id).quotaPauses[0].resumed, read(a.run.id).quotaPauses[0].resumedBy], [ended, 'command'])
  const settings = () => autonomy.brakeSettings(repo.dir, { session: A, now: after, dataDir })
  assert.equal(settings().lastPause.resumed, null)
  assert.equal(autonomy.continueRun(repo.dir, a.run.id, { session: A, now: after + MIN, dataDir }).ok, true)
  assert.equal(settings().lastPause.resumed, ended, 'the owner\'s continue reads as a resume and keeps the time')
})

test('#354: a pause recorded after its window was warned about keeps how the warning fared', (t) => {
  const { repo, open, read, dataDir } = setupRuns(t, { ids: [A] })
  autonomy.recordCrossing(repo.dir, crossing({ sent: true, reason: 'screen' }), { now: T0 - HOUR, dataDir })
  const a = open(A, {}, T0)
  autonomy.recordCrossing(repo.dir, crossing({ sent: true, reason: null }), { now: T0 + MIN, dataDir })
  assert.deepEqual(read(a.run.id).quotaPauses[0].notify, { sent: true, reason: 'screen' })
})

// --- extensions (#354) -----------------------------------------------------------------------------------------

test('#354: more ways of asking for an amount on top read as relative, and a total stays absolute', () => {
  for (const [quote, amount] of [
    ['añade 8 horas', 8], ['incrementa 20 dólares', 20], ['dame otras 8 horas', 8], ['another 8 hours', 8], ['súbele 10 dólares', 10], ['agrégale 5 dólares', 5],
  ]) assert.equal(autonomy.relativeQuote(quote, amount), true, quote)
  for (const [quote, amount] of [['añade hasta 40 h', 40], ['súbelo a 20 dólares', 20], ['el techo es de 40 h', 40], ['otro techo de 40 h', 40]]) {
    assert.equal(autonomy.relativeQuote(quote, amount), false, quote)
  }
})

function widening(t) {
  const setup = setupRuns(t, { ids: [A] })
  fs.appendFileSync(path.join(setup.configDir, 'projects', '-home-owner-project', `${A}.jsonl`), `${human(RELATIVE, '2026-11-16T10:05:00.000Z')}\n`)
  const a = setup.open(A, { hours: 8 }, T0)
  return { ...setup, id: a.run.id }
}

test('#354: a change recorded before `asked` existed is not applied again', (t) => {
  const { repo, configDir, patch, read, id } = widening(t)
  const extend = () => autonomy.extend(repo.dir, { hours: 8, quote: RELATIVE, session: A }, { configDir, now: T0 + MIN })
  assert.equal(extend().to.hours, 16)
  patch(id, (run) => delete run.ceilingChanges[0].asked)
  const again = extend()
  assert.deepEqual([again.unchanged, again.dropped], [true, ['hours']])
  assert.equal(read(id).ceilings.hours, 16)
})

test('#354: extend says on stderr which ceiling it left alone, with the environment it is given', (t) => {
  const { repo, configDir } = widening(t)
  const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir }
  const stderr = []
  const run = () => autonomyCommand.main(['extend', '--hours', '8', '--quote', RELATIVE, '--session', A], { cwd: repo.dir, env, stderr: { write: (text) => stderr.push(text) } })
  assert.equal(run().out.extended.ceilings.hours, 16)
  assert.deepEqual(stderr, [])
  const again = run()
  assert.deepEqual([again.code, again.out.alreadyApplied, again.out.extended.ceilings.hours], [0, true, 16])
  assert.deepEqual(stderr, ["hours not changed: the owner's message of 2026-11-16T10:05:00.000Z already changed it\n"])
})

test('#344: an unmetered background session cannot claim a measured zero', (t) => {
  const { repo, open, dataDir } = setupRuns(t, { ids: [A] })
  open(A, { usd: 1000 }, T0)
  const opts = { session: A, dataDir, now: T0 + 24 * HOUR }
  const st = autonomy.status(repo.dir, opts)
  assert.deepEqual(st.usd, { spent: 0, ceiling: 1000, incomplete: true })
  assert.equal(autonomy.end(repo.dir, 'done', opts).spendTotals.incomplete, true)
})

test('#354: A to B to A excludes calls made by the idle session in each interval', (t) => {
  const { repo, open, dataDir } = setupRuns(t, { ids: [A, B] })
  const a = open(A, { usd: 1000 }, T0)
  const entries = [1, 11, 21].map((m) => leadEntry(T0 + m * MIN))
  for (const session of [A, B]) writeUsage(dataDir, session, [{ agents: {}, entries }])
  for (const [session, minute] of [[B, 10], [A, 20]]) {
    assert.equal(autonomy.continueRun(repo.dir, a.run.id, { session, dataDir, now: T0 + minute * MIN }).ok, true)
  }
  assert.deepEqual(autonomy.status(repo.dir, { session: A, dataDir, now: T0 + HOUR }).usd,
    { spent: 3 * ONE_REQUEST, ceiling: 1000 })
})

test('#344: a different session inferred by a time overlap cannot trip the spend ceiling', (t) => {
  const { repo, open } = setupRuns(t, { ids: [A] })
  open(A, { usd: 5 }, T0)
  const { env } = otherEnvironment(t, repo)
  const file = path.join(env.AETHER_SHARED_DIR, 'runs.jsonl')
  const record = JSON.parse(fs.readFileSync(file, 'utf8'))
  record.launchSession = A
  record.session = B
  record.report.usage = { session: B, inferred: true }
  record.report.lanes.totals.run.totalUsd = 53
  fs.writeFileSync(file, JSON.stringify(record) + '\n')
  writeUsage(env.AETHER_DATA_DIR, A, [{ agents: {}, entries: [leadEntry(T0 - MIN)] }])
  const st = autonomy.status(repo.dir, { session: A, env, now: T0 + 30 * MIN })
  assert.deepEqual(st.usd, { spent: 3, ceiling: 5, incomplete: true })
  assert.equal(st.stop, null)
})

for (const inferred of [false, true]) test('#344: a previous swarm cannot hide the next Lead within its window (inferred=' + inferred + ')', (t) => {
  const { repo, open } = setupRuns(t, { ids: [A, B] })
  const a = open(A, { usd: 1000 }, T0)
  const { env } = otherEnvironment(t, repo)
  const file = path.join(env.AETHER_SHARED_DIR, 'runs.jsonl')
  const record = JSON.parse(fs.readFileSync(file, 'utf8'))
  record.launchSession = A
  record.report.usage = inferred ? { session: B, inferred: true } : { session: A }
  record.report.lanes.totals.run.totalUsd = 3 + (inferred ? 50 : ONE_REQUEST)
  fs.writeFileSync(file, JSON.stringify(record) + '\n')
  if (!inferred) writeUsage(env.AETHER_DATA_DIR, A, [{ agents: {}, entries: [leadEntry(T0 + MIN)] }])
  assert.equal(autonomy.continueRun(repo.dir, a.run.id, { session: B, now: T0 + 2 * MIN, env }).ok, true)
  writeUsage(env.AETHER_DATA_DIR, B, [{ agents: {}, entries: [leadEntry(T0 + 3 * MIN)] }])
  const st = autonomy.status(repo.dir, { session: B, env, now: T0 + 30 * MIN })
  assert.equal(st.usd.spent, 3 + (inferred ? 1 : 2) * ONE_REQUEST)
  assert.equal(Boolean(st.usd.incomplete), inferred)
})

test('#344: returning to a legacy session preserves the earlier prefix exactly once', (t) => {
  const { repo, open, dataDir, patch } = setupRuns(t, { ids: [A, B] })
  const a = open(A, { usd: 1000 }, T0)
  assert.equal(autonomy.continueRun(repo.dir, a.run.id, { session: B, dataDir, now: T0 + 10 * MIN }).ok, true)
  patch(a.run.id, (run) => { delete run.handovers })
  assert.equal(autonomy.continueRun(repo.dir, a.run.id, { session: A, dataDir, now: T0 + 20 * MIN }).ok, true)
  writeUsage(dataDir, A, [{ agents: {}, entries: [leadEntry(T0 + MIN), leadEntry(T0 + 21 * MIN)] }])
  writeUsage(dataDir, B, [{ agents: {}, entries: [leadEntry(T0 + 11 * MIN)] }])
  assert.deepEqual(autonomy.status(repo.dir, { session: A, dataDir, now: T0 + HOUR }).usd,
    { spent: 3 * ONE_REQUEST, ceiling: 1000, incomplete: true })
})
