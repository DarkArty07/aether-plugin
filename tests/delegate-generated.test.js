'use strict'

// Spec 056 (R15): the delegates apply the generated-file patterns that the feature's tasks.md declares. A file that
// matches a pattern and sits next to an Owns entry is the unit's own, in the run's check (delegate-run.js) and in the
// approve checks (delegate-task.js); a file in another folder stays outside, and a repository without the feature file
// judges as before.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN, makeRepo, tempDir, runBin, commitIn } = require('./helpers.js')
const dr = require('../plugins/aether/lib/delegate-run.js')
const task = require('../plugins/aether/lib/delegate-task.js')
const log = require('../plugins/aether/lib/delegate-log.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-delegate')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const OWNS = 'AETHER-OWNS: res/a.gd\n'
const DECLARED = '## Aether Execution\n\n- Test command: `true`\n- Generated files: `*.uid`\n'

// A repository on a commit. With `declare`, its .specify/feature.json points at a folder whose tasks.md declares the
// generated pattern, and the commit holds both, so every worktree made from it has them too.
function repoWith(t, { declare }) {
  const repo = makeRepo(t)
  if (declare) {
    fs.mkdirSync(path.join(repo.dir, '.specify'))
    fs.writeFileSync(path.join(repo.dir, '.specify', 'feature.json'), JSON.stringify({ feature_directory: 'specs/001-demo' }) + '\n')
    fs.mkdirSync(path.join(repo.dir, 'specs', '001-demo'), { recursive: true })
    fs.writeFileSync(path.join(repo.dir, 'specs', '001-demo', 'tasks.md'), `# Tasks\n\n${DECLARED}`)
    repo.git('add', '.specify', 'specs')
    repo.git('commit', '-q', '-m', 'feature with generated files')
  }
  return repo
}

// The package script of the Lead's checkout passes, as the approve tests use it.
function commitPackage(repo) {
  fs.writeFileSync(path.join(repo.dir, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }) + '\n')
  repo.git('add', 'package.json')
  repo.git('commit', '-q', '-m', 'test script')
}

// A side worktree on its own branch, with one commit per file: the way a Claude delegate's worktree holds its edits.
let sides = 0
function sideWorktree(t, repo, files) {
  const dir = path.join(tempDir(t, 'aether-side-'), 'wt')
  sides += 1
  repo.git('worktree', 'add', '-q', '-b', `side-${sides}`, dir)
  for (const [file, content] of files) commitIn(repo, dir, file, content, 'delegate edit')
  return dir
}

// The deps of `begin`, as the approve tests give them: no lane, and a pair step that is never asked for.
function beginDeps(t, cwd) {
  const dataDir = tempDir(t, 'aether-data-')
  let n = 0
  return {
    dataDir,
    deps: { dataDir, cwd, now: () => 1000 + (n += 1), settings: NATIVE, newId: () => `gen-${n}`, pickPair: async () => ({ pick: null, quota: [] }) },
  }
}

function approve(repo, dataDir, args) {
  return runBin(BIN, ['approve', ...args], repo.dir, { AETHER_DATA_DIR: dataDir })
}

// ---- the run (delegate-run.js) ----

// An editing external file as `begin` writes it, for runTask with a fake delegate command that writes `files` in the
// Lead's checkout and returns it as the attempt's worktree.
function runWith(t, repo, files) {
  const dataDir = tempDir(t, 'aether-data-')
  const base = repo.git('rev-parse', 'HEAD')
  const brief = path.join(dataDir, 'delegates', 'briefs', 't1-1.md')
  fs.mkdirSync(path.dirname(brief), { recursive: true })
  fs.writeFileSync(brief, 'Edit res/a.gd.')
  const file = path.join(dataDir, 'delegates', 'external', 't1.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({
    id: 't1', session: null, cwd: repo.dir, attempt: 1, step: 'haiku', effort: 'high', launchKind: 'first', edits: true,
    owns: ['res/a.gd'], tests: null, brief, findings: null, carry: null, pin: null, base, harness: 'grok',
    rung: { model: 'grok-4.7', effort: 'high', group: 'grok' }, task: { description: 'd', prompt: 'P' }, alternates: [], timeoutMs: 570000,
  }))
  const delegateCommand = async () => {
    for (const [name, content] of files) {
      fs.mkdirSync(path.dirname(path.join(repo.dir, name)), { recursive: true })
      fs.writeFileSync(path.join(repo.dir, name), content)
    }
    return { status: 'done', worktree: repo.dir, base, branch: null, pair: null, tests: null }
  }
  return { dataDir, delegateCommand }
}

const EDITS = [['res/a.gd', 'a\n'], ['res/a.gd.uid', 'uid\n']]

test('the run passes an editing delegate that writes its Owns file and the generated file next to it (spec 056, R15)', async (t) => {
  const repo = repoWith(t, { declare: true })
  const { dataDir, delegateCommand } = runWith(t, repo, EDITS)
  const result = await dr.runTask({ id: 't1', cwd: repo.dir, dataDir }, { delegateCommand })
  assert.equal(result.ok, true, JSON.stringify(result))
  const entry = log.readEntries(dataDir, { task: 't1' }).find((e) => e.kind === 'result')
  assert.equal(entry.checks.ok, true, JSON.stringify(entry.checks))
  assert.deepEqual(entry.checks.outside, [])
})

test('the run refuses a generated file that sits in another folder, and names it as outside (spec 056, R15)', async (t) => {
  const repo = repoWith(t, { declare: true })
  const { dataDir, delegateCommand } = runWith(t, repo, [['res/a.gd', 'a\n'], ['otra/b.gd.uid', 'uid\n']])
  await dr.runTask({ id: 't1', cwd: repo.dir, dataDir }, { delegateCommand })
  const entry = log.readEntries(dataDir, { task: 't1' }).find((e) => e.kind === 'result')
  assert.equal(entry.checks.ok, false)
  assert.deepEqual(entry.checks.outside, ['otra/b.gd.uid'])
})

test('a repository without the feature file judges the generated file as outside, as before (spec 056, R15)', async (t) => {
  const repo = repoWith(t, { declare: false })
  const { dataDir, delegateCommand } = runWith(t, repo, EDITS)
  await dr.runTask({ id: 't1', cwd: repo.dir, dataDir }, { delegateCommand })
  const entry = log.readEntries(dataDir, { task: 't1' }).find((e) => e.kind === 'result')
  assert.equal(entry.checks.ok, false)
  assert.deepEqual(entry.checks.outside, ['res/a.gd.uid'])
})

// ---- the approve (delegate-task.js) ----

test('approve is not refused as outside for the generated file next to the Owns file (spec 056, R15)', async (t) => {
  const repo = repoWith(t, { declare: true })
  commitPackage(repo)
  const { dataDir, deps } = beginDeps(t, repo.dir)
  await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: `AETHER-TASK: t1\n${OWNS}Do the work.` } }, deps)
  const side = sideWorktree(t, repo, EDITS)
  const r = approve(repo, dataDir, ['--task', 't1', '--worktree', side])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.reason, undefined, JSON.stringify(r.json))
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, true, JSON.stringify(r.json))
})

test('approve refuses a generated file in another folder as outside the owns (spec 056, R15)', async (t) => {
  const repo = repoWith(t, { declare: true })
  commitPackage(repo)
  const { dataDir, deps } = beginDeps(t, repo.dir)
  await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: `AETHER-TASK: t1\n${OWNS}Do the work.` } }, deps)
  const side = sideWorktree(t, repo, [['res/a.gd', 'a\n'], ['otra/b.gd.uid', 'uid\n']])
  const r = approve(repo, dataDir, ['--task', 't1', '--worktree', side])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, false)
  assert.equal(r.json.merged, false)
  assert.match(r.json.reason, /files outside owns: otra\/b\.gd\.uid/)
})

test('approve on a repository without the feature file refuses the generated file as outside, as before (spec 056, R15)', async (t) => {
  const repo = repoWith(t, { declare: false })
  commitPackage(repo)
  const { dataDir, deps } = beginDeps(t, repo.dir)
  await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: `AETHER-TASK: t1\n${OWNS}Do the work.` } }, deps)
  const side = sideWorktree(t, repo, EDITS)
  const r = approve(repo, dataDir, ['--task', 't1', '--worktree', side])
  assert.equal(r.json.approved, false)
  assert.match(r.json.reason, /files outside owns: res\/a\.gd\.uid/)
})
