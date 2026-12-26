'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, runBin } = require('./helpers.js')

// Exercise the 1.0.0 routing scenarios with a reachable external Judge and Reviewer.
// Latest-catalog coverage lives in neon-placement and levels.
process.env.AETHER_PAIRS_CONFIG = require.resolve('./fixtures/pairs-1.0.0.json')
const { LANE_BIN, laneEnv, agyTurns } = require('./lane-fixtures.js')
const lanes = require('../plugins/aether/lib/lanes.js')

const FEATURE = 'specs/001-demo'
const OPTIONS = ['--superdelegation', 'on', '--harnesses', 'agy']
const DAY = 86400000
// Gemini's weekly window resets before the Claude and GPT one, so the Neon pairs of Gemini take the seats.
// With the Gemini window dry no external pair runs, and the round is the native agent (Opus high, 51.8).
const geminiFirst = () => ({
  'Gemini Models': [0.9, 0.9, null, new Date(Date.now() + 2 * DAY).toISOString()],
  'Claude and GPT models': [0.9, 0.9, null, new Date(Date.now() + 3 * DAY).toISOString()],
})
const geminiDry = () => ({
  'Gemini Models': [0.01, 0.01, null, new Date(Date.now() + 2 * DAY).toISOString()],
  'Claude and GPT models': [0.9, 0.9, null, new Date(Date.now() + 3 * DAY).toISOString()],
})
const grantOpusSeats = (cfg) => {
  if (cfg?.harnesses?.agy?.models?.['claude-opus-5-5']?.roles) {
    cfg.harnesses.agy.models['claude-opus-5-5'].roles.push('judge', 'examiner')
  }
}
const JUDGE_ANSWER = { verdict: 'revise', findings: [{ severity: 'major', type: 'missing', title: 'Task 3 is too large', evidence: '`Owns: src/**`', fix: 'split it' }], openQuestions: [] }
const ID = 'judge-20261015-120000-ab12'

function seatRepo(t) {
  const repo = makeRepo(t)
  fs.mkdirSync(path.join(repo.dir, FEATURE), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, FEATURE, 'spec.md'), '# Demo\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'spec')
  return repo
}

// What the mod does before seat-start: it saves the message where the bin looks for it. Returns the digest.
function writeMessage(repo, text, session = 's1') {
  const dir = path.join(repo.dir, '.aether', 'tmp', 'seats', session)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'message.md'), text)
  return lanes.digest(text)
}

// The environment of the mod's bins: it has none of the session's exports, so the flags must carry the option.
const modEnv = (t, mutate = null, quota = geminiFirst()) => ({ ...laneEnv(t, { quota, mutate }), AETHER_SUPERDELEGATION: 'off', AETHER_LANE_HARNESSES: 'codex' })
const lane = (repo, args, env) => runBin(LANE_BIN, args, repo.dir, env)
const start = (repo, env, seat, message, extra = OPTIONS, more = []) =>
  lane(repo, ['seat-start', seat, '--session', 's1', ...more, '--feature', FEATURE, ...extra, '--digest', writeMessage(repo, message)], env)

function waitDone(repo, id, env, seconds = 60) {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    const r = lane(repo, ['seat-wait', id, '--max', '5'], env)
    if (r.json && r.json.error) throw new Error(r.json.error)
    if (r.json && r.json.done) return r.json
  }
  throw new Error(`seat round ${id} did not finish in ${seconds} s`)
}
const until = async (check, seconds = 15) => {
  for (let i = 0; i < seconds * 10 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 100))
  return check()
}

test('an external Judge round starts in the background and its answer comes by seat-wait, with the option given by flags', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t, grantOpusSeats)
  const started = start(repo, env, 'judge', `Review.\nFAKE-AGY: answer ${JSON.stringify(JUDGE_ANSWER)}\n`, OPTIONS, ['--author', 'sonnet'])
  assert.equal(started.status, 0, started.stdout)
  assert.equal(started.json.started, true)
  assert.ok(Number.isInteger(started.json.at) && Math.abs(Date.now() - started.json.at) < 60000, String(started.json.at))
  assert.match(started.json.id, /^judge-\d{8}-\d{6}-[0-9a-f]{4}$/)
  const done = waitDone(repo, started.json.id, env)
  assert.equal(done.exitCode, 0, JSON.stringify(done))
  assert.ok(Number.isInteger(done.at) && Math.abs(Date.now() - done.at) < 60000, String(done.at))
  assert.equal(done.value.id, started.json.id)
  assert.equal(done.value.model, 'gemini-4-neon')
  assert.deepEqual(done.value.result, JUDGE_ANSWER)
  assert.ok(done.value.answer.startsWith('## Verdict\nrevise\n'))
  assert.ok(done.value.answer.includes('- Lane: agy gemini-4-neon-medium'), done.value.answer)
  // The result carries the time the round took, from its start (issue 62).
  assert.ok(Number.isInteger(done.durationMs) && done.durationMs >= 0 && done.durationMs < 60000, String(done.durationMs))
})

test('the other exits of a seat are results of the round: 3 for nothing ran, 4 for a failed round', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t, grantOpusSeats)
  const off = waitDone(repo, start(repo, env, 'judge', 'Review.\n', ['--superdelegation', 'off', '--harnesses', 'agy']).json.id, env)
  assert.equal(off.exitCode, 3)
  assert.equal(off.value.unavailable, 'superdelegation-off')
  assert.equal(off.value.native.agent, 'aether:judge')
  const examiner = waitDone(repo, start(repo, env, 'examiner', 'Exam.\n', ['--superdelegation', 'off', '--harnesses', 'agy'], ['--author', 'opus']).json.id, env)
  assert.deepEqual([examiner.exitCode, examiner.value.unavailable, examiner.value.native.agent], [3, 'superdelegation-off', 'aether:examiner'])
  assert.notEqual(examiner.value.native.model, 'opus', 'an Examiner handed back is not the author model')
  const failed = waitDone(repo, start(repo, env, 'judge', 'Review.\nFAKE-AGY: exit-error boom\n').json.id, env)
  assert.equal(failed.exitCode, 4)
  assert.equal(failed.value.failed, 'failed')
  assert.equal(agyTurns(env).length, 1, 'only the failed round ran agy')
})

test('a message that is missing or whose digest differs starts nothing', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const args = ['seat-start', 'judge', '--session', 's1', '--author', 'sonnet', '--feature', FEATURE, ...OPTIONS]
  assert.deepEqual(lane(repo, [...args, '--digest', '0a1b2c3d:9'], env).json, { unavailable: 'message' })
  writeMessage(repo, 'Review.\n')
  assert.deepEqual(lane(repo, [...args, '--digest', '0a1b2c3d:9'], env).json, { unavailable: 'digest' })
})

test('seat-wait answers { done: false } while a round runs, and seat-stop ends it and removes its worktree', async (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t, grantOpusSeats)
  const started = start(repo, env, 'judge', `Review.\nFAKE-AGY: sleep 30\nFAKE-AGY: answer ${JSON.stringify(JUDGE_ANSWER)}\n`)
  const id = started.json.id
  const worktree = path.join(repo.dir, '.aether', 'work', 'seats', id, 'wt')
  assert.ok(await until(() => fs.existsSync(worktree)), 'the round started its worktree')
  // The runner is told the options by the flags, whatever the environment of the mod holds.
  const pid = fs.readFileSync(path.join(repo.dir, '.aether', 'work', 'seats', id, 'pid'), 'utf8').trim()
  const runnerEnv = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')
  assert.ok(runnerEnv.includes('AETHER_SUPERDELEGATION=on'), 'AETHER_SUPERDELEGATION')
  assert.ok(runnerEnv.includes('AETHER_LANE_HARNESSES=agy'), 'AETHER_LANE_HARNESSES')
  // A Judge that still runs says how long it has, and when the reply was made. It has no changedMs: a Judge
  // writes nothing the workflow could watch (issue 103).
  const running = lane(repo, ['seat-wait', id, '--max', '0'], env).json
  assert.deepEqual(Object.keys(running).sort(), ['at', 'done', 'elapsedMs'])
  assert.equal(running.done, false)
  assert.equal(Object.hasOwn(running, 'changedMs'), false)
  assert.ok(Number.isInteger(running.elapsedMs) && running.elapsedMs >= 0 && running.elapsedMs < 60000, String(running.elapsedMs))
  assert.ok(Number.isInteger(running.at) && Math.abs(Date.now() - running.at) < 60000, String(running.at))
  // seat-stop names the pair the round ran on, for the next try to leave it out.
  assert.deepEqual(lane(repo, ['seat-stop', id], env).json, { stopped: true, pair: 'agy/gemini-4-neon@medium' })
  assert.ok(await until(() => !fs.existsSync(worktree)), 'the worktree is gone')
  const after = lane(repo, ['seat-wait', id, '--max', '5'], env).json
  assert.equal(after.done, true)
  assert.equal(after.exitCode, 1)
  assert.match(after.value.error, /ended without a result/)
  assert.ok(Number.isInteger(after.durationMs))
})

test('a Judge round on the shipped agy table finds no external pair at Opus high when Gemini is dry', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t, null, geminiDry())
  const started = start(repo, env, 'judge', `Review.\nFAKE-AGY: answer ${JSON.stringify(JUDGE_ANSWER)}\n`, OPTIONS, ['--author', 'sonnet'])
  assert.equal(started.status, 0, started.stdout)
  const done = waitDone(repo, started.json.id, env)
  assert.equal(done.exitCode, 3, JSON.stringify(done))
  assert.equal(done.value.unavailable, 'no-external')
  assert.equal(done.value.native.agent, 'aether:judge')
  assert.equal(done.value.native.model, 'opus')
  assert.equal(done.value.native.intelligence, 51.8)
  assert.equal(agyTurns(env).length, 0, 'the Gemini window is dry and Opus has no judge role, so agy never runs')
})

test('a round whose runner is dead is reported, and bad arguments are refused', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const dir = path.join(repo.dir, '.aether', 'work', 'seats', ID)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'call.json'), '{}')
  fs.writeFileSync(path.join(dir, 'pid'), '999999\n')
  const dead = lane(repo, ['seat-wait', ID, '--max', '5'], env).json
  assert.deepEqual([dead.done, dead.exitCode], [true, 1])
  assert.equal(lane(repo, ['seat-wait', 'judge-x'], env).json.error, 'invalid seat round id: judge-x')
  assert.equal(lane(repo, ['seat-wait', 'judge-20261015-120000-ffff'], env).json.error, 'no such seat round: judge-20261015-120000-ffff')
  const refused = (args) => lane(repo, ['seat-start', ...args], env)
  assert.match(refused(['designer', '--session', 's1']).json.error, /usage: aether-lane/)
  assert.match(refused(['judge', '--session', 's1', '--feature', FEATURE, '--superdelegation', 'maybe', '--harnesses', 'agy', '--digest', 'x']).json.error, /--superdelegation must be on or off/)
  assert.match(refused(['judge', '--session', 's1', '--feature', FEATURE, '--harnesses', 'agy', '--digest', 'x']).json.error, /seat-start needs --superdelegation/)
  // The seats and lanes options are gone: a round started with one is refused, not run under a switch nobody gave it.
  assert.match(refused(['judge', '--session', 's1', '--feature', FEATURE, '--seats', 'native', ...OPTIONS, '--digest', 'x']).json.error, /seat-start takes no --seats/)
  assert.match(refused(['judge', '--session', 's1', '--feature', FEATURE, '--lanes', 'on', ...OPTIONS, '--digest', 'x']).json.error, /seat-start takes no --lanes/)
  assert.match(refused(['judge', '--session', 's1', '--feature', FEATURE, ...OPTIONS]).json.error, /--digest/)
  assert.match(lane(repo, [], env).json.error, /seat-start .*seat-wait .*seat-stop/)
})

const [NEON_MEDIUM, NEON_HIGH, NEON_XHIGH] = ['agy/gemini-4-neon@medium', 'agy/gemini-4-neon@high', 'agy/gemini-4-neon@xhigh']
const ALL_NEON_JUDGE = [NEON_MEDIUM, NEON_HIGH, NEON_XHIGH]
const OPUS_PAIR = 'agy/claude-opus-5-5@high'

test('seat-start --exclude leaves that pair out and the next pair of the rule runs the round', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const started = start(repo, env, 'judge', `Review.\nFAKE-AGY: answer ${JSON.stringify(JUDGE_ANSWER)}\n`, [...OPTIONS, '--exclude', NEON_MEDIUM])
  assert.equal(started.status, 0, started.stdout)
  const done = waitDone(repo, started.json.id, env)
  assert.equal(done.exitCode, 0, JSON.stringify(done))
  assert.equal(done.value.model, 'gemini-4-neon')
  assert.ok(done.value.answer.includes('- Lane: agy gemini-4-neon-high'), done.value.answer)
})

test('seat-start with every candidate excluded answers with the native agent, as when no pair can take the round', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const started = start(repo, env, 'judge', 'Review.\n', [...OPTIONS, '--exclude', [...ALL_NEON_JUDGE, OPUS_PAIR].join(',')])
  assert.equal(started.status, 0, started.stdout)
  const done = waitDone(repo, started.json.id, env)
  assert.equal(done.exitCode, 3, JSON.stringify(done))
  assert.equal(done.value.unavailable, 'no-external')
  assert.equal(done.value.native.agent, 'aether:judge')
  assert.equal(done.value.native.model, 'opus')
  assert.equal(done.value.tried.find((entry) => entry.id === NEON_MEDIUM).why, 'excluded')
  assert.equal(done.value.tried.find((entry) => entry.id === OPUS_PAIR).why, 'excluded')
  assert.equal(agyTurns(env).length, 0)
})

test('seat-start refuses a malformed --exclude as a usage error and starts nothing', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const refused = (value) => lane(repo, ['seat-start', 'judge', '--session', 's1', '--feature', FEATURE, ...OPTIONS, '--exclude', value, '--digest', '0a1b2c3d:1'], env)
  for (const value of ['agy/x', 'agy/gemini-4-neon', `${NEON_MEDIUM},nope`]) {
    const r = refused(value)
    assert.equal(r.status, 1, value)
    assert.match(r.json.error, /--exclude must be pair ids like agy\/model@effort/, value)
  }
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'work', 'seats')), false)
})

test('seat-start keeps the author rule when a pair is excluded', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const started = start(repo, env, 'judge', `Review.\nFAKE-AGY: answer ${JSON.stringify(JUDGE_ANSWER)}\n`, [...OPTIONS, '--exclude', ALL_NEON_JUDGE.join(',')], ['--author', 'opus'])
  assert.equal(started.status, 0, started.stdout)
  const done = waitDone(repo, started.json.id, env)
  assert.equal(done.exitCode, 3, JSON.stringify(done))
  assert.equal(done.value.unavailable, 'no-external')
  assert.equal(done.value.native.agent, 'aether:judge')
  assert.equal(done.value.native.model, 'sonnet')
  const exam = { tests: [{ id: 'c1', criterion: 'C1', command: 'node --test .aether-exam/c1.test.js', files: [] }], notes: 'none' }
  const examiner = start(repo, env, 'examiner', `Exam.\nFAKE-AGY: answer ${JSON.stringify(exam)}\n`, [...OPTIONS, '--exclude', ALL_NEON_JUDGE.join(',')], ['--author', 'opus'])
  const examined = waitDone(repo, examiner.json.id, env)
  assert.equal(examined.exitCode, 3, JSON.stringify(examined))
  assert.equal(examined.value.unavailable, 'no-external')
  assert.equal(examined.value.native.agent, 'aether:examiner')
  assert.equal(examined.value.native.model, 'sonnet')
  assert.equal(agyTurns(env).length, 0)
})

test('the Writer of a spec round is forwarded its document', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const spec = path.join(repo.dir, '..', `spec-${path.basename(repo.dir)}.md`)
  fs.writeFileSync(spec, '# Demo\n\n## Requirements\n\n- R1. It works. Serves: C1.\n')
  t.after(() => fs.rmSync(spec, { force: true }))
  const answer = { spec: `${FEATURE}/spec.md`, commit: 'abc', clarify: [], assumptions: [], proposals: [], questions: [] }
  const message = `Write.\nFAKE-AGY: copy ${spec} ${FEATURE}/spec.md\nFAKE-AGY: commit spec\nFAKE-AGY: answer ${JSON.stringify(answer)}\n`
  const started = start(repo, env, 'writer', message, ['--doc', 'spec', '--superdelegation', 'on', '--harnesses', 'agy'])
  assert.equal(started.status, 0, started.stdout)
  const done = waitDone(repo, started.json.id, env)
  assert.equal(done.exitCode, 0, JSON.stringify(done))
  assert.equal(done.value.result.commit, repo.git('rev-parse', 'HEAD'))
})

test('seat-wait reports changedMs null for an unchanged document, a number after a write, and ignores other files (issue 103)', async (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t)
  const spec = `${FEATURE}/spec.md`
  const message = `Write.\nFAKE-AGY: sleep 2\nFAKE-AGY: write README.md NOT-A-DOCUMENT\nFAKE-AGY: sleep 3\nFAKE-AGY: write ${spec} CHANGED-SPEC\nFAKE-AGY: sleep 30\n`
  const started = start(repo, env, 'writer', message, ['--doc', 'spec', '--superdelegation', 'on', '--harnesses', 'agy'])
  assert.equal(started.status, 0, started.stdout + started.stderr)
  const id = started.json.id
  const wt = path.join(repo.dir, '.aether', 'work', 'seats', id, 'wt')
  const baselineFile = path.join(repo.dir, '.aether', 'work', 'seats', id, 'baseline.json')
  assert.ok(await until(() => fs.existsSync(baselineFile)), 'the baseline is written after the checkout')
  const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'))
  assert.equal(baseline.files[spec].size, fs.statSync(path.join(repo.dir, spec)).size)
  const read = () => lane(repo, ['seat-wait', id, '--max', '0'], env).json
  const untouched = read()
  assert.equal(untouched.done, false)
  assert.equal(untouched.changedMs, null, JSON.stringify(untouched))
  assert.ok(await until(() => fs.existsSync(path.join(wt, 'README.md'))), 'the disallowed file was written')
  assert.equal(read().changedMs, null, 'a file the Writer may not write does not count')
  assert.ok(await until(() => {
    const file = path.join(wt, spec)
    return fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('CHANGED-SPEC')
  }), 'the document was written')
  const changed = read()
  assert.equal(typeof changed.changedMs, 'number', JSON.stringify(changed))
  assert.ok(changed.changedMs >= 0 && changed.changedMs < 60000, String(changed.changedMs))
  assert.ok(Number.isInteger(changed.at))
  lane(repo, ['seat-stop', id], env)
})

test('seatCalls.start refuses Lead sessions at time, quota, and cost stops but permits non-Lead sessions', (t) => {
  const { tempDir } = require('./helpers.js')
  const seatCalls = require('../plugins/aether/lib/seat-calls.js')
  const autonomy = require('../plugins/aether/lib/autonomy.js')
  const { markSession } = require('../plugins/aether/lib/session.js')
  const repo = seatRepo(t)
  const env = modEnv(t)
  const configDir = tempDir(t, 'aether-seat-cfg-')
  const projDir = path.join(configDir, 'projects', 'proj-seat')
  fs.mkdirSync(projDir, { recursive: true })
  const t0 = Date.parse('2026-04-12T10:00:00.000Z')
  const { human, planApproval } = require('./run-session-fixture.js')
  const transcript = path.join(projDir, 's1.jsonl')
  fs.writeFileSync(transcript, human('run unattended for 1 hour', new Date(t0 - 1000).toISOString()) + '\n' + planApproval(t0))
  markSession(env.AETHER_DATA_DIR, 's1', 1000, { repo: repo.dir, claude: null })
  const start = (hours) => autonomy.start(repo.dir, { quote: 'run unattended for 1 hour', session: 's1', hours, usd: 5 }, { configDir, dataDir: env.AETHER_DATA_DIR, now: t0 })
  const started = start(1)
  assert.equal(started.ok, true)
  const ask = (session, now) => seatCalls.start(repo.dir, { seat: 'writer', session, feature: FEATURE, doc: 'spec', superdelegation: 'off', harnesses: 'agy', digest: writeMessage(repo, 'write spec', session) }, { env, now })
  const byTime = ask('s1', t0 + 3605000)
  assert.equal(byTime.refused, true)
  assert.equal(byTime.stop, 'time')
  assert.equal(byTime.run, started.run.id)
  assert.match(byTime.reason, /aether-autonomy end --outcome ceiling/)
  const plain = ask('plain-session', t0 + 3605000)
  try { assert.equal(plain.started, true); assert.notEqual(plain.refused, true) } finally { if (plain.id) seatCalls.stop(repo.dir, plain.id) }
  autonomy.recordCrossing(repo.dir, { kind: 'five_hour', percentUsed: 80, resetsAt: new Date(t0 + 14400000).toISOString(), threshold: 80 }, { now: t0 + 1000, dataDir: env.AETHER_DATA_DIR })
  const quota = ask('s1', t0 + 2000)
  assert.equal(quota.refused, true)
  assert.equal(quota.stop, 'quota')
  assert.match(quota.reason, /aether-autonomy end --outcome incomplete/)
  autonomy.end(repo.dir, 'incomplete', { now: t0 + 3000 })
  fs.appendFileSync(transcript, planApproval(t0 + 4000))
  const costRun = autonomy.start(repo.dir, { quote: 'run unattended for 1 hour', session: 's1', hours: 10, usd: 5 }, { configDir, dataDir: env.AETHER_DATA_DIR, now: t0 + 4000 })
  assert.equal(costRun.ok, true)
  autonomy.spend(repo.dir, 5, 'u1', { now: t0 + 5000 })
  const cost = ask('s1', t0 + 6000)
  assert.equal(cost.refused, true)
  assert.equal(cost.stop, 'cost')
  assert.equal(cost.run, costRun.run.id)
  assert.match(cost.reason, /aether-autonomy end --outcome ceiling/)
})

test('seat-start reports the project skills of the checkout (R8)', (t) => {
  const repo = seatRepo(t)
  const skillDir = path.join(repo.dir, '.agents', 'skills', 'direccion-de-arte')
  fs.mkdirSync(skillDir, { recursive: true })
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: direccion-de-arte\ndescription: Paleta y tipografia\n---\n')
  const started = start(repo, modEnv(t), 'judge', 'Review.\n', ['--superdelegation', 'off', '--harnesses', 'agy'])
  assert.equal(started.status, 0, started.stdout)
  assert.equal(started.json.started, true)
  assert.deepEqual(started.json.projectSkills, [{ name: 'direccion-de-arte', description: 'Paleta y tipografia' }])
  if (started.json.id) lane(repo, ['seat-stop', started.json.id], modEnv(t))
})

test('seat-start accepts --mode short for examiner, merges into the stored exam, and refuses --mode elsewhere', (t) => {
  const repo = seatRepo(t)
  const env = modEnv(t, grantOpusSeats)
  const examLib = require('../plugins/aether/lib/exam.js')
  const firstDir = path.join(repo.dir, '.aether', 'tmp', 'first-exam')
  fs.mkdirSync(firstDir, { recursive: true })
  fs.writeFileSync(path.join(firstDir, 'c1.test.js'), 'process.exit(0)\n')
  fs.writeFileSync(path.join(firstDir, 'exam.json'), JSON.stringify({
    tests: [{ id: 'c1', criterion: 'C1', command: 'node .aether/exam/c1.test.js', files: ['c1.test.js'] }],
    notes: 'first',
  }))
  const stored = examLib.store(repo.dir, FEATURE, firstDir, { dataDir: env.AETHER_DATA_DIR })

  const badJudge = start(repo, env, 'judge', 'Review.\n', OPTIONS, ['--mode', 'short'])
  assert.equal(badJudge.status, 1)
  assert.match(badJudge.json.error, /--mode applies to the examiner only/)
  const badValue = start(repo, env, 'examiner', 'Exam.\n', OPTIONS, ['--author', 'sonnet', '--mode', 'quick'])
  assert.equal(badValue.status, 1)
  assert.match(badValue.json.error, /--mode must be full or short/)

  const examAnswer = {
    tests: [{ id: 'c2', criterion: 'C2', command: 'node .aether/exam/c2.test.js', files: ['c2.test.js'] }],
    notes: 'short change',
  }
  const prompt = [
    'Write exam.',
    'FAKE-AGY: write .aether/exam/c2.test.js process.exit(0)\\n',
    `FAKE-AGY: answer ${JSON.stringify(examAnswer)}`,
  ].join('\n') + '\n'
  const started = start(repo, env, 'examiner', prompt, OPTIONS, ['--author', 'sonnet', '--mode', 'short'])
  assert.equal(started.status, 0, started.stdout)
  const done = waitDone(repo, started.json.id, env)
  assert.equal(done.exitCode, 0, JSON.stringify(done))
  const merged = JSON.parse(fs.readFileSync(path.join(stored.dir, 'exam.json'), 'utf8'))
  assert.deepEqual(merged.tests.map((x) => x.id), ['c1', 'c2'])
})
