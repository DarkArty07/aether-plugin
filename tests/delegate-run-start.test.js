'use strict'

// Spec 056, R9: every run of a delegate attempt leaves its own `run-start` line in the delegate log, and the readers of
// the log give the same result with those lines as without them.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir, makeRepo } = require('./helpers.js')
const dr = require('../plugins/aether/lib/delegate-run.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const store = require('../plugins/aether/lib/continuity-store.js')
const { notice } = require('../plugins/aether/lib/continuity-notice.js')
const { repeatedFindings } = require('../plugins/aether/lib/skill-repeat.js')
const { baseline } = require('../plugins/aether/lib/observe-baseline.js')
const { loadPrices } = require('../plugins/aether/lib/prices.js')

const PAIR = { id: 'grok/grok-4.7@high', harness: 'grok', model: 'grok-4.7', effort: 'high' }
const OK_TESTS = { command: 'npm test', exitCode: 0, passed: true, timedOut: false, outputTail: '' }

// An external file as `begin` writes it (see tests/delegate-run.test.js), over a repository whose worktree holds the work.
function world(t) {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  const base = repo.git('rev-parse', 'HEAD')
  fs.mkdirSync(path.join(repo.dir, 'src'))
  fs.writeFileSync(path.join(repo.dir, 'src', 'new.js'), 'hello\n')
  const brief = path.join(dataDir, 'delegates', 'briefs', 't1-1.md')
  fs.mkdirSync(path.dirname(brief), { recursive: true })
  fs.writeFileSync(brief, 'Write src/new.js.')
  const file = path.join(dataDir, 'delegates', 'external', 't1.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ id: 't1', session: 's1', cwd: repo.dir, attempt: 1, step: 'haiku', effort: 'high', launchKind: 'first', edits: true, owns: ['src/**'], tests: 'npm test', brief, findings: null, carry: null, pin: null, base, harness: 'grok', rung: { model: 'grok-4.7', effort: 'high', group: 'grok' }, task: { description: 'd', prompt: 'P' }, alternates: [], timeoutMs: 570000 }))
  const done = { status: 'done', id: 'run1', run: 'run1', branch: 'aether/run1/task-1', worktree: repo.dir, head: 'abc', base, pair: PAIR, summary: 'wrote it', tests: OK_TESTS, review: { status: 'done', pair: PAIR, verdict: 'ready', findings: [], summary: 'fine' }, merge: 'aether-wt merge run1 task-1' }
  return { repo, dataDir, done }
}

const runStarts = (dataDir) => log.readEntries(dataDir, { task: 't1' }).filter((entry) => entry.kind === 'run-start')

test('two runs of one task leave two run-start lines, each with its task, attempt, session and a run id of its own (spec 056, R9)', async (t) => {
  const { repo, dataDir, done } = world(t)
  let clock = 1000
  const now = () => (clock += 1000)
  const delegateCommand = async () => done
  await dr.runTask({ id: 't1', cwd: repo.dir, dataDir, now }, { delegateCommand })
  await dr.runTask({ id: 't1', cwd: repo.dir, dataDir, now }, { delegateCommand })
  const starts = runStarts(dataDir)
  assert.equal(starts.length, 2)
  for (const start of starts) {
    assert.deepEqual([start.task, start.attempt, start.session], ['t1', 1, 's1'])
    assert.equal(typeof start.time, 'number')
    assert.equal(start.run, `${process.pid}-${start.time}`)
  }
  assert.notEqual(starts[0].run, starts[1].run)
})

test('run-start is written before the runner starts and before the result of its run', async (t) => {
  const { repo, dataDir, done } = world(t)
  let seenByRunner = null
  const delegateCommand = async () => {
    seenByRunner = log.readEntries(dataDir, { task: 't1' }).map((entry) => entry.kind)
    return done
  }
  await dr.runTask({ id: 't1', cwd: repo.dir, dataDir, now: () => 5000 }, { delegateCommand })
  assert.deepEqual(seenByRunner, ['run-start'])
  assert.deepEqual(log.readEntries(dataDir, { task: 't1' }).map((entry) => entry.kind), ['run-start', 'result'])
})

// The fixtures of the readers below: a previous session of this folder with one delegate still without a result, a
// finding that two tasks share, and an approved task with its outcome (the shape observe-baseline reads).
const SESSION = 'prev-session'
const NOW = Date.parse('2026-12-12T12:00:00Z')
const EN = { LANG: 'en_US.UTF-8' }

function fakeProc(root, procs) {
  for (const [pid, { comm, ppid, start }] of Object.entries(procs)) {
    const dir = path.join(root, pid)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'comm'), `${comm}\n`)
    fs.writeFileSync(path.join(dir, 'stat'), [pid, `(${comm})`, 'S', ppid, ...Array(17).fill('0'), start, '0'].join(' ') + '\n')
  }
}

const finding = { file: 'src/a.js', line: 3, what: 'the empty case is missing' }
const readerEntries = [
  { kind: 'launch', time: 1, session: SESSION, task: 'a', step: 'haiku-high', attempt: 1, launchKind: 'first', edits: false },
  { kind: 'outcome', id: 'a', time: 2, session: SESSION, status: 'ok', harness: 'agy', model: 'gemini-3.8-flash', attempt: 1, usage: { input: 1000, output: 0, thinking: 0, cacheRead: 0 } },
  { kind: 'verdict', time: 3, session: SESSION, task: 'a', step: 'haiku-high', attempt: 1, verdict: 'approved', next: { kind: 'done' } },
  { kind: 'result', time: 4, session: SESSION, task: 'a', attempt: 1, ok: true, status: 'ok' },
  { kind: 'launch', time: 5, session: SESSION, task: 'b', step: 'haiku-high', attempt: 1, launchKind: 'first', edits: false },
  { kind: 'verdict', time: 6, session: SESSION, task: 'b', step: 'haiku-high', attempt: 1, verdict: 'fix', next: { kind: 'rise', cause: 'failed', step: 'sonnet-high' }, input: { kind: 'fix', findings: [finding], reason: null, fromScratch: false } },
  { kind: 'launch', time: 7, session: SESSION, task: 'd', step: 'haiku-high', attempt: 1, launchKind: 'first', edits: false },
  { kind: 'verdict', time: 8, session: SESSION, task: 'd', step: 'haiku-high', attempt: 1, verdict: 'fix', next: { kind: 'rise', cause: 'failed', step: 'sonnet-high' }, input: { kind: 'fix', findings: [finding], reason: null, fromScratch: false } },
]

// The same entries in two data directories: one as they are, one with a run-start line after each launch.
function twoLogs(t) {
  const plain = tempDir(t, 'aether-data-')
  const marked = tempDir(t, 'aether-data-')
  for (const entry of readerEntries) {
    log.appendEntry(plain, entry)
    log.appendEntry(marked, entry)
    if (entry.kind === 'launch') log.appendEntry(marked, { kind: 'run-start', time: entry.time, session: entry.session, task: entry.task, attempt: entry.attempt, run: `${process.pid}-${entry.time}` })
  }
  return { plain, marked }
}

test('continuity-notice, skill-repeat and observe-baseline read a log with run-start lines with the same result (spec 056, R9)', (t) => {
  const { plain, marked } = twoLogs(t)
  assert.equal(log.readEntries(marked).filter((entry) => entry.kind === 'run-start').length, 3)
  const repo = makeRepo(t)
  const base = repo.git('rev-parse', 'HEAD')
  const dir = path.join(tempDir(t, 'aether-mem-'), 'continuity')
  const proc = tempDir(t, 'aether-proc-')
  fakeProc(proc, { 1: { comm: 'init', ppid: 0, start: 1 } })
  store.writeNote(dir, { session: SESSION, branch: 'feature/x', commit: base, updatedAt: NOW - 3600000, lastMessage: 'I am about to run the migration', process: { pid: 100, start: 555 }, closed: null, cut: null })
  const readers = (dataDir) => ({
    notice: notice({ cwd: repo.dir, session: 'now-session', source: 'startup', dataDir, dir, env: EN, now: NOW, procRoot: proc }).lines,
    repeated: repeatedFindings(dataDir, { session: SESSION, task: 'd' }),
    baseline: baseline({ from: dataDir, to: tempDir(t, 'aether-out-'), prices: loadPrices() }),
  })
  const withoutRunStarts = readers(plain)
  // The readers really read these entries: the pending delegates show in the notice, and the shared finding repeats.
  assert.ok(withoutRunStarts.notice.some((line) => line.includes('b, d') || line.includes('d, b')), withoutRunStarts.notice.join('\n'))
  assert.equal(withoutRunStarts.repeated.length, 1)
  assert.deepEqual(readers(marked), withoutRunStarts)
})
