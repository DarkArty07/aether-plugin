'use strict'

// The Examiner's exams: kept outside the repository, run on a commit in a disposable worktree, and
// written by an external Examiner through `aether-lane seat examiner`.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, makeRepo, tempDir } = require('./helpers.js')

// Exercise the 1.0.0 routing scenarios with a reachable external Judge and Reviewer.
// Latest-catalog coverage lives in neon-placement and levels.
process.env.AETHER_PAIRS_CONFIG = require.resolve('./fixtures/pairs-1.0.0.json')
const { LANE_BIN, laneEnv, git } = require('./lane-fixtures.js')
const exam = require('../plugins/aether/lib/exam.js')
const seats = require('../plugins/aether/lib/seats.js')

const FEATURE = 'specs/001-demo'
const EXAM_BIN = path.join(PLUGIN, 'bin', 'aether-exam')

function repoWithSpec(t) {
  const repo = makeRepo(t)
  fs.mkdirSync(path.join(repo.dir, FEATURE), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, FEATURE, 'spec.md'), '# Demo\n\n- C1: src/feature.js exists.\n- C2: the README stays.\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'spec')
  return repo
}

// An exam folder: exam.json and the files it names.
function writeExam(dir, tests, files = {}, notes = 'none') {
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
  fs.writeFileSync(path.join(dir, 'exam.json'), JSON.stringify({ tests, notes }))
  return dir
}

const FEATURE_TEST = { id: 'c1-feature', criterion: 'C1', command: 'node .aether/exam/c1.js', files: ['c1.js'] }
const README_TEST = { id: 'c2-readme', criterion: 'C2', command: 'test -f README.md', files: [] }
const C1_SCRIPT = "process.exit(require('node:fs').existsSync('src/feature.js') ? 0 : 1)\n"

test('store keeps an exam outside the repository, in place of an earlier one, and list shows it', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const from = writeExam(path.join(tempDir(t), 'exam'), [FEATURE_TEST, README_TEST], { 'c1.js': C1_SCRIPT })
  const stored = exam.store(repo.dir, FEATURE, from, { dataDir: data })
  assert.equal(stored.tests, 2)
  assert.ok(stored.dir.startsWith(path.join(data, 'exams')), stored.dir)
  assert.ok(!stored.dir.startsWith(repo.dir))
  assert.equal(path.basename(stored.dir), '001-demo')
  assert.equal(fs.readFileSync(path.join(stored.dir, 'c1.js'), 'utf8'), C1_SCRIPT)
  assert.equal(fs.existsSync(from), true, 'without move the source stays')
  assert.deepEqual(exam.list(repo.dir, { dataDir: data }), [{ feature: FEATURE, dir: stored.dir, tests: 2 }])

  const again = writeExam(path.join(tempDir(t), 'exam2'), [README_TEST])
  exam.store(repo.dir, FEATURE, again, { dataDir: data, move: true })
  assert.equal(fs.existsSync(again), false, 'with move the source is removed')
  assert.equal(fs.existsSync(path.join(stored.dir, 'c1.js')), false, 'the earlier exam is replaced')
  assert.equal(exam.list(repo.dir, { dataDir: data })[0].tests, 1)
})

test('store clears the Examiner carry of that feature for every session, and list ignores a carry folder', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const key = exam.repoKey(repo.dir)
  const carry = (session, feature) => path.join(data, 'exam-carry', key, session, feature)
  for (const session of ['s1', 's2']) {
    const dir = carry(session, '001-demo')
    fs.mkdirSync(path.join(dir, '.aether/exam'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.aether/exam', 'c1.js'), 'secret\n')
    fs.writeFileSync(path.join(dir, 'round'), 'digest\n')
  }
  const other = carry('s1', '002-other')
  fs.mkdirSync(other, { recursive: true })
  fs.writeFileSync(path.join(other, 'round'), 'keep\n')
  assert.deepEqual(exam.list(repo.dir, { dataDir: data }), [])
  exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'exam'), [README_TEST]), { dataDir: data })
  assert.equal(fs.existsSync(carry('s1', '001-demo')), false)
  assert.equal(fs.existsSync(carry('s2', '001-demo')), false)
  assert.equal(fs.readFileSync(path.join(other, 'round'), 'utf8'), 'keep\n')
  assert.equal(exam.list(repo.dir, { dataDir: data }).length, 1)
  assert.equal(exam.list(repo.dir, { dataDir: data })[0].feature, FEATURE)
})

test('store refuses an exam it cannot run', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const dir = () => path.join(tempDir(t), 'exam')
  const bad = [
    [
      () => {
        const empty = dir()
        fs.mkdirSync(empty, { recursive: true })
        return empty
      },
      /has no exam\.json/,
    ],
    [() => writeExam(dir(), [{ ...README_TEST, command: 7 }]), /exam\.json: tests\[0\]\.command must be a string$/],
    [() => writeExam(dir(), []), /exam\.json has no tests$/],
    [() => writeExam(dir(), [FEATURE_TEST]), /test c1-feature names c1\.js, which is not in the exam$/],
    [() => writeExam(dir(), [{ ...README_TEST, files: ['../secret'] }]), /names \.\.\/secret, which is not under \.aether\/exam\//],
    [() => writeExam(dir(), [README_TEST, README_TEST]), /test id c2-readme is used twice$/],
    [() => writeExam(dir(), [{ ...README_TEST, id: 'two words' }]), /must be a short name/],
  ]
  for (const [make, pattern] of bad) {
    const from = make()
    assert.throws(() => exam.store(repo.dir, FEATURE, from, { dataDir: data }), pattern, String(pattern))
  }
  assert.throws(() => exam.store(repo.dir, 'docs/x', writeExam(dir(), [README_TEST]), { dataDir: data }), /the feature must be specs\/NNN-<topic>/)
})

test('runExam runs every test on a commit in a disposable worktree, runs a failure again, and leaves the checkout as it was', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const flaky = { id: 'flaky', criterion: 'C2', command: 'node .aether/exam/flaky.js', files: ['flaky.js'] }
  const FLAKY = "const fs = require('node:fs'); const f = '.aether/exam/ran'; if (fs.existsSync(f)) process.exit(0); fs.writeFileSync(f, '1'); console.log('first run fails'); process.exit(1)\n"
  exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'exam'), [FEATURE_TEST, README_TEST, flaky], { 'c1.js': C1_SCRIPT, 'flaky.js': FLAKY }), { dataDir: data })
  const base = repo.git('rev-parse', 'HEAD')

  const before = exam.runExam(repo.dir, FEATURE, { dataDir: data })
  assert.equal(before.ok, false)
  assert.equal(before.commit, base)
  assert.deepEqual(
    before.tests.map((r) => [r.id, r.criterion, r.status]),
    [
      ['c1-feature', 'C1', 'fail'],
      ['c2-readme', 'C2', 'pass'],
      ['flaky', 'C2', 'flaky'],
    ],
  )
  assert.equal(before.tests[0].exitCode, 1)
  assert.match(before.tests[2].output, /first run fails/)
  assert.deepEqual([before.passed, before.failed, before.flaky], [1, 1, 1])

  fs.mkdirSync(path.join(repo.dir, 'src'))
  fs.writeFileSync(path.join(repo.dir, 'src', 'feature.js'), 'module.exports = 1\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'feature')
  const after = exam.runExam(repo.dir, FEATURE, { dataDir: data, ref: 'HEAD' })
  assert.equal(after.tests[0].status, 'pass')
  assert.equal(after.ok, true)
  assert.equal(exam.runExam(repo.dir, FEATURE, { dataDir: data, ref: base }).tests[0].status, 'fail', 'an earlier commit still fails')

  assert.equal(git(repo.dir, 'worktree', 'list').split('\n').length, 1)
  assert.equal(repo.git('status', '--porcelain'), '')
  assert.throws(() => exam.runExam(repo.dir, 'specs/002-none', { dataDir: data }), /no exam is stored for specs\/002-none/)
  assert.throws(() => exam.runExam(repo.dir, FEATURE, { dataDir: data, ref: 'nope' }), /nope is not a commit/)
})

test('a test that outlives its timeout fails, without a second run', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const slow = { id: 'slow', criterion: 'C1', command: 'sleep 5', files: [] }
  exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'exam'), [slow]), { dataDir: data })
  const started = Date.now()
  const result = exam.runExam(repo.dir, FEATURE, { dataDir: data, timeoutSeconds: 1 })
  assert.ok(Date.now() - started < 4000, 'not run twice')
  assert.equal(result.tests[0].status, 'fail')
  assert.equal(result.tests[0].timedOut, true)
})

test('a timed-out exam test leaves no process alive (R9)', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const pidFile = path.join(tempDir(t), 'exam-child.pid')
  const slow = { id: 'slow-tree', criterion: 'C1', command: `sleep 60 & echo $! > '${pidFile}'; wait`, files: [] }
  exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'exam'), [slow]), { dataDir: data })
  const result = exam.runExam(repo.dir, FEATURE, { dataDir: data, timeoutSeconds: 1 })
  assert.equal(result.tests[0].timedOut, true)
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  let alive = true
  for (let i = 0; i < 100 && alive; i++) {
    try {
      process.kill(pid, 0)
      require('../plugins/aether/lib/common.js').sleepSync(20)
    } catch {
      alive = false
    }
  }
  assert.equal(alive, false)
})

function examCli(cwd, args, env) {
  const r = spawnSync(process.execPath, [EXAM_BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop()) }
}

test("aether-exam stores the checkout's .aether/exam/ and removes it, and runs it", (t) => {
  const repo = repoWithSpec(t)
  const env = { AETHER_DATA_DIR: tempDir(t, 'aether-data-') }
  // The Lead asks for the seat first; with superdelegation off the native Examiner takes it, in this checkout.
  const asked = seat(repo.dir, ['examiner', '--session', 's1', '--feature', FEATURE], { ...laneEnv(t), AETHER_SUPERDELEGATION: 'off' }, '')
  assert.equal(asked.status, 3)
  assert.equal(asked.json.unavailable, 'superdelegation-off')
  assert.equal(asked.json.native.agent, 'aether:examiner')
  writeExam(path.join(repo.dir, '.aether/exam'), [README_TEST])
  assert.equal(repo.git('status', '--porcelain'), '', '.aether/exam/ is out of git')
  const stored = examCli(repo.dir, ['store', `${FEATURE}/`], env)
  assert.equal(stored.status, 0, JSON.stringify(stored.json))
  assert.equal(stored.json.tests, 1)
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether/exam')), false)
  const ran = examCli(repo.dir, ['run', FEATURE], env)
  assert.equal(ran.status, 0)
  assert.equal(ran.json.ok, true)
  const bad = examCli(repo.dir, ['run'], env)
  assert.equal(bad.status, 1)
  assert.match(bad.json.error, /^usage: aether-exam/)
})

test('store defaults to the new folder, falling back to the legacy folder', (t) => {
  const repo = repoWithSpec(t)
  const env = { AETHER_DATA_DIR: tempDir(t, 'aether-data-') }
  const legacy = writeExam(path.join(repo.dir, '.aether-exam'), [README_TEST])
  const current = writeExam(path.join(repo.dir, '.aether/exam'), [FEATURE_TEST], { 'c1.js': C1_SCRIPT })
  const first = examCli(repo.dir, ['store', FEATURE], env)
  assert.equal(first.status, 0, JSON.stringify(first.json))
  assert.equal(fs.existsSync(current), false)
  assert.equal(fs.existsSync(legacy), true)
  assert.equal(exam.list(repo.dir, { dataDir: env.AETHER_DATA_DIR })[0].tests, 1)
  const second = examCli(repo.dir, ['store', FEATURE], env)
  assert.equal(second.status, 0, JSON.stringify(second.json))
  assert.equal(fs.existsSync(legacy), false)
})

// ---- Storing again: adds, replaces, and keeps one copy of the exam it replaced (R36, R37) ----

// An exam of n tests, each proving its criterion with a script that exits 0.
function exam8(dir, n) {
  const tests = []
  const files = {}
  for (let i = 1; i <= n; i++) {
    tests.push({ id: `c${i}-test`, criterion: `C${i}`, command: `node .aether/exam/c${i}.js`, files: [`c${i}.js`] })
    files[`c${i}.js`] = 'process.exit(0)\n'
  }
  return writeExam(dir, tests, files)
}

const storedExam = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'exam.json'), 'utf8'))

test('R36: an exam of 8 tests followed by a short design that stores the tests of its change keeps the 8, adding or updating those of the change', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const full = exam.store(repo.dir, FEATURE, exam8(path.join(tempDir(t), 'full'), 8), { dataDir: data })
  const change = writeExam(path.join(tempDir(t), 'change'), [
    { id: 'c3-test', criterion: 'C3', command: 'node .aether/exam/c3.js', files: ['c3.js'] },
    { id: 'c9-test', criterion: 'C9', command: 'node .aether/exam/c9.js', files: ['c9.js'] },
  ], { 'c3.js': 'process.exit(1)\n', 'c9.js': 'process.exit(0)\n' })
  const merged = exam.store(repo.dir, FEATURE, change, { dataDir: data, merge: true })
  assert.equal(merged.tests, 9)
  const kept = storedExam(full.dir)
  assert.deepEqual(kept.tests.map((x) => x.id), [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `c${i}-test`))
  assert.equal(fs.readFileSync(path.join(full.dir, 'c3.js'), 'utf8'), 'process.exit(1)\n', 'the updated test has its new file')
  assert.equal(fs.readFileSync(path.join(full.dir, 'c1.js'), 'utf8'), 'process.exit(0)\n', 'the other tests keep their files')
  assert.equal(fs.readFileSync(path.join(full.dir, 'c9.js'), 'utf8'), 'process.exit(0)\n', 'the added test has its file')
  assert.equal(exam.list(repo.dir, { dataDir: data }).length, 1, 'the copy is not a second feature')
})

test('R36: merge refuses, naming the colliding files, when an incoming file listed by a kept test exists with different content', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const first = exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'first'), [
    { id: 'c1-test', criterion: 'C1', command: 'node .aether/exam/c1.js', files: ['c1.js', 'helpers.js'] },
  ], { 'c1.js': 'process.exit(0)\n', 'helpers.js': 'exports.ok = true\n' }), { dataDir: data })

  const colliding = writeExam(path.join(tempDir(t), 'collide'), [
    { id: 'c2-test', criterion: 'C2', command: 'node .aether/exam/c2.js', files: ['c2.js', 'helpers.js'] },
  ], { 'c2.js': 'process.exit(0)\n', 'helpers.js': 'exports.ok = false\n' })
  assert.throws(
    () => exam.store(repo.dir, FEATURE, colliding, { dataDir: data, merge: true }),
    (err) => err.message.includes('helpers.js')
  )
  assert.equal(storedExam(first.dir).tests.length, 1, 'stored exam is untouched on refused merge')
  assert.equal(fs.readFileSync(path.join(first.dir, 'helpers.js'), 'utf8'), 'exports.ok = true\n')

  const identical = writeExam(path.join(tempDir(t), 'same'), [
    { id: 'c2-test', criterion: 'C2', command: 'node .aether/exam/c2.js', files: ['c2.js', 'helpers.js'] },
  ], { 'c2.js': 'process.exit(0)\n', 'helpers.js': 'exports.ok = true\n' })
  const merged = exam.store(repo.dir, FEATURE, identical, { dataDir: data, merge: true })
  assert.equal(merged.tests, 2, 'identical shared helper merges cleanly')
})

test('R37: store never deletes a stored exam without leaving <feature>.prev/ with the previous one', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const first = exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'a'), [FEATURE_TEST, README_TEST], { 'c1.js': C1_SCRIPT }), { dataDir: data })
  const prev = `${first.dir}.prev`
  assert.equal(fs.existsSync(prev), false, 'the first store has nothing to keep')
  exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'b'), [README_TEST]), { dataDir: data })
  assert.equal(storedExam(prev).tests.length, 2)
  assert.equal(fs.readFileSync(path.join(prev, 'c1.js'), 'utf8'), C1_SCRIPT, 'the copy keeps the files of the exam it replaced')
  assert.equal(storedExam(first.dir).tests.length, 1)
})

test('R37: a second store replaces the copy with the exam it replaced (one copy only)', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const a = exam.store(repo.dir, FEATURE, exam8(path.join(tempDir(t), 'a'), 2), { dataDir: data })
  const prev = `${a.dir}.prev`
  exam.store(repo.dir, FEATURE, writeExam(path.join(tempDir(t), 'b'), [README_TEST]), { dataDir: data })
  assert.deepEqual(storedExam(prev).tests.map((x) => x.id), ['c1-test', 'c2-test'])
  exam.store(repo.dir, FEATURE, exam8(path.join(tempDir(t), 'c'), 3), { dataDir: data })
  assert.deepEqual(storedExam(prev).tests.map((x) => x.id), ['c2-readme'], 'the copy is the exam replaced last')
  assert.equal(fs.existsSync(path.join(prev, 'c1.js')), false, 'the earlier copy is gone')
  assert.equal(exam.list(repo.dir, { dataDir: data }).length, 1)
})

test('R36: store --replace replaces the exam and still leaves the copy', (t) => {
  const repo = repoWithSpec(t)
  const env = { AETHER_DATA_DIR: tempDir(t, 'aether-data-') }
  exam8(path.join(repo.dir, '.aether/exam'), 8)
  assert.equal(examCli(repo.dir, ['store', FEATURE], env).status, 0)
  const replaced = writeExam(path.join(repo.dir, '.aether/exam'), [README_TEST])
  const out = examCli(repo.dir, ['store', FEATURE, '--replace'], env)
  assert.equal(out.status, 0, JSON.stringify(out.json))
  assert.equal(out.json.tests, 1)
  assert.equal(fs.existsSync(replaced), false)
  assert.equal(storedExam(`${out.json.dir}.prev`).tests.length, 8)
  assert.equal(storedExam(out.json.dir).tests.length, 1)
})

test('aether-exam store with an existing exam and no flag adds', (t) => {
  const repo = repoWithSpec(t)
  const env = { AETHER_DATA_DIR: tempDir(t, 'aether-data-') }
  exam8(path.join(repo.dir, '.aether/exam'), 8)
  assert.equal(examCli(repo.dir, ['store', FEATURE], env).json.tests, 8)
  writeExam(path.join(repo.dir, '.aether/exam'), [{ id: 'c9-test', criterion: 'C9', command: 'node .aether/exam/c9.js', files: ['c9.js'] }], { 'c9.js': 'process.exit(0)\n' })
  const added = examCli(repo.dir, ['store', FEATURE], env)
  assert.equal(added.status, 0, JSON.stringify(added.json))
  assert.equal(added.json.tests, 9)
})

test('the full design flow stores with replace (workflow and finishExaminer)', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  exam.store(repo.dir, FEATURE, exam8(path.join(tempDir(t), 'old'), 2), { dataDir: data })
  const whole = { tests: [README_TEST], notes: 'the whole exam' }
  const done = seats.finishExaminer(repo.dir, tempDir(t), FEATURE, whole, data)
  assert.equal(done.ok, true, done.detail)
  assert.equal(storedExam(done.stored).tests.length, 1, 'a full exam replaces the stored one, it does not add to it')
  assert.equal(storedExam(`${done.stored}.prev`).tests.length, 2)
})

// ---- The Examiner seat ----

// Gemini's window resets first, so the Examiner's pair is Gemini 4 Neon at medium (54.9, the cheapest that reaches
// the floor of Opus high, 50.8), the one the shipped table gives the examiner role. With Gemini's window dry the
// shipped table has no external Examiner, and the round is the native agent. A round that must run on Opus grants
// judge and examiner to claude-opus-5-5, and the rule picks agy/claude-opus-5-5@high.
const geminiFirst = () => ({
  'Gemini Models': [0.9, 0.9, null, new Date(Date.now() + 2 * 86400000).toISOString()],
  'Claude and GPT models': [0.9, 0.9, null, new Date(Date.now() + 3 * 86400000).toISOString()],
})
const geminiDry = () => ({
  'Gemini Models': [0.01, 0.01, null, new Date(Date.now() + 2 * 86400000).toISOString()],
  'Claude and GPT models': [0.9, 0.9, null, new Date(Date.now() + 3 * 86400000).toISOString()],
})
const grantOpusSeats = (cfg) => {
  if (cfg?.harnesses?.agy?.models?.['claude-opus-5-5']?.roles) {
    cfg.harnesses.agy.models['claude-opus-5-5'].roles.push('judge', 'examiner')
  }
}

function seat(cwd, args, env, input) {
  const base = { ...process.env }
  for (const name of ['AETHER_SUPERDELEGATION', 'AETHER_LANE_HARNESSES']) delete base[name]
  const r = spawnSync(process.execPath, [LANE_BIN, 'seat', ...args], { cwd, input, encoding: 'utf8', env: { ...base, ...env } })
  return { status: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop()), stderr: r.stderr }
}

test('an external Examiner writes the exam under .aether/exam/, and Aether stores it outside the repository', (t) => {
  const repo = repoWithSpec(t)
  const env = laneEnv(t, { quota: geminiDry(), mutate: grantOpusSeats })
  const answer = { tests: [README_TEST, { ...README_TEST, id: 'c1-file', criterion: 'C1', command: 'node .aether/exam/c1.js', files: ['c1.js'] }], notes: 'C3 needs a GPU.' }
  const input = `Write the exam of ${FEATURE}.\nFAKE-AGY: write .aether/exam/c1.js process.exit(1)\nFAKE-AGY: answer ${JSON.stringify(answer)}\n`
  const r = seat(repo.dir, ['examiner', '--session', 's1', '--author', 'sonnet', '--feature', FEATURE], env, input)
  assert.equal(r.status, 0, JSON.stringify(r.json) + r.stderr)
  assert.equal(r.json.model, 'claude-opus-5-5')
  assert.ok(r.json.stored.startsWith(path.join(env.AETHER_DATA_DIR, 'exams')), r.json.stored)
  assert.ok(r.json.answer.startsWith('## Exam\n- Stored: '), r.json.answer)
  assert.ok(r.json.answer.includes('- Tests: 2 (C2 1, C1 1)\n## Notes\nC3 needs a GPU.\n- Lane: agy claude-opus-5-5-high'))
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.json.stored, 'exam.json'), 'utf8')), answer)
  assert.equal(fs.readFileSync(path.join(r.json.stored, 'c1.js'), 'utf8'), 'process.exit(1)\n')
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether/exam')), false)
  assert.equal(repo.git('status', '--porcelain'), '')

  const ran = exam.runExam(repo.dir, FEATURE, { dataDir: env.AETHER_DATA_DIR })
  assert.deepEqual(ran.tests.map((x) => [x.id, x.status]), [['c2-readme', 'pass'], ['c1-file', 'fail']])
})

test('an Examiner that writes outside .aether/exam/, or names a file it did not write, gives the round back', (t) => {
  const repo = repoWithSpec(t)
  const answer = { tests: [{ ...README_TEST, files: ['missing.js'] }], notes: '' }
  const outside = seat(repo.dir, ['examiner', '--session', 's1', '--feature', FEATURE], laneEnv(t, { quota: geminiDry(), mutate: grantOpusSeats }), `FAKE-AGY: write tests/x.test.js x\nFAKE-AGY: answer ${JSON.stringify({ tests: [README_TEST], notes: '' })}\n`)
  assert.equal(outside.status, 4)
  assert.equal(outside.json.failed, 'violation')
  assert.deepEqual(outside.json.files, ['tests/x.test.js'])
  const missing = seat(repo.dir, ['examiner', '--session', 's1', '--feature', FEATURE], laneEnv(t, { quota: geminiDry(), mutate: grantOpusSeats }), `FAKE-AGY: answer ${JSON.stringify(answer)}\n`)
  assert.equal(missing.status, 4)
  assert.equal(missing.json.detail, 'the exam cannot be stored: test c2-readme names missing.js, which is not in the exam')
  assert.equal(missing.json.native.agent, 'aether:examiner')
  assert.equal(repo.git('status', '--porcelain'), '')
})

test('an Examiner on the shipped agy table finds no external pair at Opus high, so nothing is written or stored', (t) => {
  const repo = repoWithSpec(t)
  const env = laneEnv(t, { quota: geminiDry() })
  const answer = { tests: [README_TEST, { ...README_TEST, id: 'c1-file', criterion: 'C1', command: 'node .aether/exam/c1.js', files: ['c1.js'] }], notes: 'C3 needs a GPU.' }
  const input = `Write the exam of ${FEATURE}.\nFAKE-AGY: write .aether/exam/c1.js process.exit(1)\nFAKE-AGY: answer ${JSON.stringify(answer)}\n`
  const r = seat(repo.dir, ['examiner', '--session', 's1', '--author', 'sonnet', '--feature', FEATURE], env, input)
  assert.equal(r.status, 3, JSON.stringify(r.json) + r.stderr)
  assert.equal(r.json.unavailable, 'no-external')
  assert.equal(r.json.native.agent, 'aether:examiner')
  assert.equal(r.json.native.model, 'opus', 'the author is sonnet, so the native examiner stays opus')
  assert.equal(r.json.native.intelligence, 51.8)
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether/exam')), false)
  assert.equal(repo.git('status', '--porcelain'), '')
  assert.equal(fs.existsSync(path.join(env.AETHER_DATA_DIR, 'exams')), false)
})

for (const folder of ['.aether-exam', '.aether/exam']) {
  test(`runExam supports ${folder} commands in the new copies directory`, (t) => {
    const repo = repoWithSpec(t)
    const data = tempDir(t, 'aether-data-')
    const command = `node --test ${folder}/c1.test.js`
    const script = `const assert = require('node:assert/strict'); assert.match(process.cwd(), /\\.aether\\/worktrees\\/exams\\//); assert.ok(require('node:fs').existsSync('.aether/exam/c1.test.js'))
`
    const from = writeExam(path.join(tempDir(t), 'exam'), [{ id: 'c1', criterion: 'C1', command, files: ['c1.test.js'] }], { 'c1.test.js': script })
    exam.store(repo.dir, FEATURE, from, { dataDir: data })
    // A nested node:test runner must be independent of this runner's IPC context.
    const context = process.env.NODE_TEST_CONTEXT
    delete process.env.NODE_TEST_CONTEXT
    let result
    try {
      result = exam.runExam(repo.dir, FEATURE, { dataDir: data })
    } finally {
      if (context !== undefined) process.env.NODE_TEST_CONTEXT = context
    }
    assert.equal(result.ok, true, JSON.stringify(result.tests))
    assert.equal(result.tests[0].status, 'pass', JSON.stringify(result.tests))
  })
}

test('inventory lists .aether/exam/ test files marked by exam.json without modifying anything', (t) => {
  const dir = path.join(tempDir(t), '.aether', 'exam')
  assert.deepEqual(exam.inventory(dir), [])

  const files = {
    'a.test.js': '// a\n',
    'b.test.js': '// b\n',
    'c.test.js': '// c\n',
  }
  const tests = [
    { id: 't-a', criterion: 'C1', command: 'node --test .aether/exam/a.test.js', files: ['a.test.js'] },
    { id: 't-b', criterion: 'C2', command: 'node --test .aether/exam/b.test.js', files: ['b.test.js'] },
  ]
  writeExam(dir, tests, files)
  const before = Object.fromEntries(
    ['exam.json', 'a.test.js', 'b.test.js', 'c.test.js'].map((name) => [name, fs.readFileSync(path.join(dir, name))])
  )

  assert.deepEqual(exam.inventory(dir), [
    { path: 'a.test.js', inIndex: true },
    { path: 'b.test.js', inIndex: true },
    { path: 'c.test.js', inIndex: false },
  ])
  for (const [name, bytes] of Object.entries(before)) {
    assert.deepEqual(fs.readFileSync(path.join(dir, name)), bytes, `${name} stays byte-for-byte identical`)
  }
})

test('aether-exam recover reports checkout .aether/exam/ marks without modifying it, and checks usage', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const env = { ...process.env, AETHER_DATA_DIR: data }
  const runBin = (args) => spawnSync(process.execPath, [EXAM_BIN, ...args], { cwd: repo.dir, env, encoding: 'utf8' })

  const absent = runBin(['recover', FEATURE])
  assert.equal(absent.status, 0, absent.stderr)
  assert.deepEqual(JSON.parse(absent.stdout), { feature: FEATURE, tests: [] })

  const examDir = path.join(repo.dir, '.aether', 'exam')
  writeExam(
    examDir,
    [
      { id: 't-a', criterion: 'C1', command: 'node --test .aether/exam/a.test.js', files: ['a.test.js'] },
      { id: 't-b', criterion: 'C2', command: 'node --test .aether/exam/b.test.js', files: ['b.test.js'] },
    ],
    { 'a.test.js': '// a\n', 'b.test.js': '// b\n', 'c.test.js': '// c\n' }
  )
  const examJsonBefore = fs.readFileSync(path.join(examDir, 'exam.json'))

  const present = runBin(['recover', FEATURE])
  assert.equal(present.status, 0, present.stderr)
  assert.deepEqual(JSON.parse(present.stdout), {
    feature: FEATURE,
    tests: [
      { path: 'a.test.js', inIndex: true },
      { path: 'b.test.js', inIndex: true },
      { path: 'c.test.js', inIndex: false },
    ],
  })
  assert.deepEqual(fs.readFileSync(path.join(examDir, 'exam.json')), examJsonBefore)
  assert.equal(fs.existsSync(path.join(data, 'exams')), false)

  const extra = runBin(['recover', FEATURE, '--from', '/tmp'])
  assert.equal(extra.status, 1)
  assert.match(JSON.parse(extra.stdout).error, /^usage:/)
})

test('aether-exam ids prints stored test ids and criteria, gives [] when missing, and refuses extra flags', (t) => {
  const repo = repoWithSpec(t)
  const data = tempDir(t, 'aether-data-')
  const env = { ...process.env, AETHER_DATA_DIR: data }
  const runBin = (args) => spawnSync(process.execPath, [EXAM_BIN, ...args], { cwd: repo.dir, env, encoding: 'utf8' })

  const missing = runBin(['ids', FEATURE])
  assert.equal(missing.status, 0, missing.stderr)
  assert.deepEqual(JSON.parse(missing.stdout), { feature: FEATURE, tests: [] })

  const from = writeExam(path.join(tempDir(t), 'exam'), [FEATURE_TEST, README_TEST], { 'c1.js': C1_SCRIPT })
  exam.store(repo.dir, FEATURE, from, { dataDir: data })

  const present = runBin(['ids', FEATURE])
  assert.equal(present.status, 0, present.stderr)
  assert.deepEqual(JSON.parse(present.stdout), {
    feature: FEATURE,
    tests: [
      { id: 'c1-feature', criterion: 'C1', files: ['c1.js'] },
      { id: 'c2-readme', criterion: 'C2' },
    ],
  })

  const stored = exam.resolveExamDir(repo.dir, FEATURE, data)
  fs.writeFileSync(path.join(stored, 'exam.json'), '{}')
  const broken = runBin(['ids', FEATURE])
  assert.equal(broken.status, 1)
  assert.match(JSON.parse(broken.stdout).error, /inventory is invalid/)

  const extra = runBin(['ids', FEATURE, '--from', '/tmp'])
  assert.equal(extra.status, 1)
  assert.match(JSON.parse(extra.stdout).error, /^usage:/)

  const badFeature = runBin(['ids', 'docs/x'])
  assert.equal(badFeature.status, 1)
})
