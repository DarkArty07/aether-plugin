'use strict'

// What a delegate attempt leaves in its .aether/tmp/ is kept before its worktree is removed (spec 056, R8).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir, makeRepo } = require('./helpers.js')
const fx = require('./lane-fixtures.js')
const common = require('../plugins/aether/lib/common.js')
const dr = require('../plugins/aether/lib/delegate-run.js')
const delegateChain = require('../plugins/aether/lib/delegate-chain.js')
const delegateCalls = require('../plugins/aether/lib/delegate-calls.js')
const delegate = require('../plugins/aether/lib/lane-delegate.js')
const log = require('../plugins/aether/lib/delegate-log.js')

const DONE = JSON.stringify({ status: 'DONE', summary: 'Wrote the file.', head: '', tests: 'ok', concerns: '', question: '' })

function writeTmp(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
}

test('keepAttemptResults copies the nested files of .aether/tmp/ to the destination', (t) => {
  const worktree = tempDir(t, 'kept-wt-')
  writeTmp(path.join(worktree, '.aether', 'tmp'), { 'a.txt': 'alpha\n', 'sub/b.txt': 'beta\n' })
  const dest = path.join(tempDir(t, 'kept-dest-'), 'kept')
  assert.equal(common.keepAttemptResults(worktree, dest), dest)
  assert.equal(fs.readFileSync(path.join(dest, 'a.txt'), 'utf8'), 'alpha\n')
  assert.equal(fs.readFileSync(path.join(dest, 'sub', 'b.txt'), 'utf8'), 'beta\n')
})

test('keepAttemptResults returns null with no folder, with an empty folder, and when the destination cannot be written', (t) => {
  const worktree = tempDir(t, 'kept-none-')
  const dest = path.join(tempDir(t, 'kept-none-dest-'), 'kept')
  assert.equal(common.keepAttemptResults(worktree, dest), null, 'no .aether/tmp/ at all')
  fs.mkdirSync(path.join(worktree, '.aether', 'tmp'), { recursive: true })
  assert.equal(common.keepAttemptResults(worktree, dest), null, 'an empty .aether/tmp/')
  assert.equal(fs.existsSync(dest), false, 'nothing is created for an empty folder')
  writeTmp(path.join(worktree, '.aether', 'tmp'), { 'a.txt': 'alpha\n' })
  const blocker = path.join(tempDir(t, 'kept-blocked-'), 'file')
  fs.writeFileSync(blocker, 'not a folder\n')
  assert.equal(common.keepAttemptResults(worktree, path.join(blocker, 'kept')), null, 'a destination under a file cannot be written')
})

// The fake agy reads its log, state and quota from the environment, as the delegate tests set them.
function useFakeAgy(t, env) {
  const keys = ['AETHER_FAKE_AGY_LOG', 'AETHER_FAKE_AGY_STATE', 'AETHER_FAKE_AGY_QUOTA_FILE']
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) process.env[key] = env[key]
  t.after(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })
}

// A read-only attempt whose agy call leaves .aether/tmp/out.json: the chain runs the real runDelegate on the fake agy.
function readOnlyWorld(t, { writes }) {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-kept-data-')
  const env = fx.laneEnv(t)
  const config = JSON.parse(fs.readFileSync(env.AETHER_LANES_CONFIG, 'utf8'))
  const key = log.fileKey('s1', 't1')
  const brief = path.join(dataDir, 'delegates', 'briefs', `${key}-1.md`)
  fs.mkdirSync(path.dirname(brief), { recursive: true })
  const lines = ['Audit the retry wrapper.']
  if (writes) lines.push('FAKE-AGY: write .aether/tmp/out.json kept')
  lines.push(`FAKE-AGY: answer {"answer": "found 3 callers"}`)
  fs.writeFileSync(brief, lines.join('\n'))
  const file = path.join(dataDir, 'delegates', 'external', `${key}.json`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ id: 't1', session: 's1', cwd: repo.dir, attempt: 1, step: 'haiku', effort: 'high', launchKind: 'first', edits: false, owns: [], tests: null, brief, findings: null, carry: null, pin: null, harness: 'agy', rung: { model: 'gemini-4-hydrogen', effort: 'medium', group: 'hydrogen' }, task: { description: 'audit', prompt: lines.join('\n') }, alternates: [], timeoutMs: 570000 }))
  const runChain = (args) => delegateChain.runChain(args, { runDelegate: (options) => delegateCalls.runDelegate({ ...options, config }) })
  const keptDir = path.join(dataDir, 'delegates', 'kept', `${key}-1`)
  return { repo, dataDir, env, config, keptDir, runChain }
}

function resultLines(dataDir) {
  return fs.readFileSync(path.join(dataDir, 'delegates', 'log.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.kind === 'result')
}

test('a read-only attempt keeps its .aether/tmp/ after cleanUp, and its result line names the folder', async (t) => {
  const w = readOnlyWorld(t, { writes: true })
  useFakeAgy(t, w.env)
  const result = await dr.runTask({ id: 't1', session: 's1', cwd: w.repo.dir, dataDir: w.dataDir }, { runChain: w.runChain })
  assert.equal(result.status, 'ok', result.reason)
  assert.equal(fs.existsSync(path.join(w.repo.dir, '.aether', 'work', 'delegates', log.fileKey('s1', 't1'), 'wt')), false, 'the worktree is gone')
  assert.equal(fs.readFileSync(path.join(w.keptDir, 'out.json'), 'utf8'), 'kept\n')
  const last = resultLines(w.dataDir).at(-1)
  assert.equal(last.kept, w.keptDir)
})

test('an editing attempt keeps the .aether/tmp/ of the unit worktree that salvagePatch removes', async (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-kept-edit-')
  const env = fx.laneEnv(t)
  const brief = path.join(repo.dir, 'brief.md')
  fs.writeFileSync(brief, ['Write src/new.js saying hello and commit it.', 'FAKE-AGY: write .aether/tmp/out.json kept', 'FAKE-AGY: exit-error model broke', 'FAKE-AGY: exit-code 1'].join('\n'))
  const keptDir = path.join(dataDir, 'delegates', 'kept', 'edit-1')
  const result = await delegate.delegateCommand(repo.dir, { brief, model: 'haiku', effort: 'high', owns: 'src/**', tests: 'node -e "process.exit(0)"', session: 's1' }, { env, keptDir })
  assert.notEqual(result.status, 'done')
  assert.equal(fs.readFileSync(path.join(keptDir, 'out.json'), 'utf8'), 'kept\n')
  assert.equal(repo.git('worktree', 'list').split('\n').length, 1, 'the unit worktree is gone')
})

test('an attempt that left nothing has no kept field', async (t) => {
  const w = readOnlyWorld(t, { writes: false })
  useFakeAgy(t, w.env)
  const result = await dr.runTask({ id: 't1', session: 's1', cwd: w.repo.dir, dataDir: w.dataDir }, { runChain: w.runChain })
  assert.equal(result.status, 'ok', result.reason)
  assert.equal(fs.existsSync(w.keptDir), false)
  assert.equal(Object.hasOwn(resultLines(w.dataDir).at(-1), 'kept'), false)
})

test('a kept folder that cannot be read leaves the attempt with its outcome and no kept field', async (t) => {
  const w = readOnlyWorld(t, { writes: true })
  useFakeAgy(t, w.env)
  fs.mkdirSync(path.dirname(w.keptDir), { recursive: true })
  fs.writeFileSync(w.keptDir, 'a file where the folder goes\n')
  const result = await dr.runTask({ id: 't1', session: 's1', cwd: w.repo.dir, dataDir: w.dataDir }, { runChain: w.runChain })
  assert.equal(result.status, 'ok', result.reason)
  assert.equal(Object.hasOwn(resultLines(w.dataDir).at(-1), 'kept'), false)
})

test('a read-only external file keyed without --session keeps .aether/tmp/ under the session-and-task key', async (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-kept-nosess-')
  const env = fx.laneEnv(t)
  const config = JSON.parse(fs.readFileSync(env.AETHER_LANES_CONFIG, 'utf8'))
  const brief = path.join(dataDir, 'delegates', 'briefs', 't1-1.md')
  fs.mkdirSync(path.dirname(brief), { recursive: true })
  const lines = ['Audit the retry wrapper.', 'FAKE-AGY: write .aether/tmp/out.json kept', 'FAKE-AGY: answer {"answer": "found 3 callers"}']
  fs.writeFileSync(brief, lines.join('\n'))
  const file = path.join(dataDir, 'delegates', 'external', 't1.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ id: 't1', session: 's1', cwd: repo.dir, attempt: 1, step: 'haiku', effort: 'high', launchKind: 'first', edits: false, owns: [], tests: null, brief, findings: null, carry: null, pin: null, harness: 'agy', rung: { model: 'gemini-4-hydrogen', effort: 'medium', group: 'hydrogen' }, task: { description: 'audit', prompt: lines.join('\n') }, alternates: [], timeoutMs: 570000 }))
  const runChain = (args) => delegateChain.runChain(args, { runDelegate: (options) => delegateCalls.runDelegate({ ...options, config }) })
  useFakeAgy(t, env)
  const result = await dr.runTask({ id: 't1', session: null, cwd: repo.dir, dataDir }, { runChain })
  assert.equal(result.status, 'ok', result.reason)
  const expectedKept = path.join(dataDir, 'delegates', 'kept', `${log.fileKey('s1', 't1')}-1`)
  assert.equal(fs.readFileSync(path.join(expectedKept, 'out.json'), 'utf8'), 'kept\n')
  assert.equal(resultLines(dataDir).at(-1).kept, expectedKept)
})
