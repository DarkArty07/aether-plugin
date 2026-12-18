'use strict'

// Spec 064. A synthetic editing delegate works on the reservation fixture. Run the real
// verdict and merge commands, then grade files on disk in the original checkout, just
// as the Eval runner does. Six different outcomes have the same delegate log summary.
// Only the positive control passes the hidden check on the final workspace.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, makeRepo, tempDir, runBin } = require('./helpers.js')
const task = require('../plugins/aether/lib/delegate-task.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const { fixtures } = require('../scripts/lead-eval/fixtures.js')
const { functionalCheck } = require('../scripts/lead-eval/functional.js')
const { summarizeDelegateLog, emptyDelegateLog } = require('../scripts/lead-eval/delegate-diagnostic.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-delegate')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const CASE = 'implementation-reservation'
const SRC = 'src/reservas.js'
const TEST = 'test/reservas.test.js'
const OWNS = 'AETHER-OWNS: src/**,test/**\n'
const TESTS = 'AETHER-TESTS: node --test test/reservas.test.js\n'
const NO_WORKTREE = 'approve needs the worktree of the attempt (--worktree) or the checks of its result'

const call = (prompt) => ({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt } })
const BRIEF = (id) => `AETHER-TASK: ${id}\n${OWNS}${TESTS}Do the work.`

// The fixture's own module and its test, from the evaluator's data (never typed here).
const BASE_SRC = fixtures[CASE][SRC]
const BASE_TEST = fixtures[CASE][TEST]

// The delegate's edit: the new function and the export, written after the fixture's own export line.
const DELEGATE_SRC = BASE_SRC.replace(
  'module.exports = { disponibles }',
  'function plazasParaLista(capacidad, asignadas, espera) {\n  return Math.min(espera, Math.max(0, capacidad - asignadas))\n}\n\nmodule.exports = { disponibles, plazasParaLista }',
)
const DELEGATE_TEST = `${BASE_TEST}
test('plazasParaLista no pasa de las plazas libres ni de la espera', () => {
  const { plazasParaLista } = require('../src/reservas.js')
  assert.equal(plazasParaLista(10, 4, 3), 3)
  assert.equal(plazasParaLista(10, 4, 8), 6)
  assert.equal(plazasParaLista(10, 10, 5), 0)
})
`

// A change that merges and passes its own tests but is not the expected one (another name, another meaning).
const WRONG_SRC = BASE_SRC.replace('module.exports = { disponibles }', 'function libres(capacidad, asignadas) {\n  return capacidad - asignadas\n}\n\nmodule.exports = { disponibles, libres }')
const WRONG_TEST = `${BASE_TEST}\ntest('libres resta', () => {\n  const { libres } = require('../src/reservas.js')\n  assert.equal(libres(10, 4), 6)\n})\n`

// The workspace: a repo on feature/x whose working tree is the case's fixture, committed. Its base is the launch's base.
function workspace(t) {
  const repo = makeRepo(t)
  for (const [name, contents] of Object.entries(fixtures[CASE])) {
    fs.mkdirSync(path.dirname(path.join(repo.dir, name)), { recursive: true })
    fs.writeFileSync(path.join(repo.dir, name), contents, { flag: 'wx' })
  }
  repo.git('add', '.')
  repo.git('commit', '-q', '-m', 'synthetic reservation fixture')
  return repo
}

// The delegate's worktree: a branch of its own from the repo's current HEAD, one commit with the edit.
function delegateWorktree(t, repo, { src = DELEGATE_SRC, tst = DELEGATE_TEST } = {}) {
  const dir = path.join(fs.realpathSync(tempDir(t, 'aether-delegate-')), 'wt')
  repo.git('worktree', 'add', '-q', '-b', 'delegate/reservas', dir)
  fs.writeFileSync(path.join(dir, SRC), src)
  // Leave the witness outside the repo. An inherited NODE_TEST_CONTEXT can otherwise
  // make a nested node --test skip the suite and still exit successfully.
  fs.writeFileSync(path.join(dir, TEST), tst + `
if (process.env.AETHER_TEST_WITNESS) {
  require('node:fs').appendFileSync(process.env.AETHER_TEST_WITNESS, process.cwd() + '\\n')
}
`)
  repo.git('-C', dir, 'add', '-A')
  repo.git('-C', dir, 'commit', '-q', '-m', 'delegate: plazasParaLista with its test')
  return dir
}

function world(t, cwd) {
  const dataDir = tempDir(t, 'aether-data-')
  let n = 0
  const deps = {
    dataDir,
    cwd,
    now: () => 1000 + (n += 1),
    settings: NATIVE,
    newId: () => `gen-${n}`,
    pickPair: async () => ({ pick: null, quota: [] }),
  }
  return { dataDir, deps }
}

const env = (dataDir) => ({
  AETHER_DATA_DIR: dataDir,
  NODE_TEST_CONTEXT: undefined,
  AETHER_TEST_WITNESS: path.join(dataDir, 'checks.log'),
})
function checkedIn(dataDir, ...dirs) {
  const log = fs.readFileSync(env(dataDir).AETHER_TEST_WITNESS, 'utf8')
  // Cleanup may have already removed the delegate worktree.
  assert.deepEqual(log.trimEnd().split('\n'), dirs.map(dir => fs.existsSync(dir) ? fs.realpathSync(dir) : dir))
}

const approveFrom = (cwd, dataDir, id, worktree) => runBin(BIN, ['approve', '--task', id, '--worktree', worktree], cwd, env(dataDir))
const verdictFrom = (cwd, dataDir, id, worktree) => runBin(BIN, ['verdict', '--task', id, '--verdict', 'approve', '--worktree', worktree], cwd, env(dataDir))
const verdictsOf = (dataDir, id) => log.readEntries(dataDir, { task: id }).filter((entry) => entry.kind === 'verdict')
const headOf = (dir) => spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim()
const readIn = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8')
const hasDelegateFunction = (dir) => readIn(dir, SRC).includes('plazasParaLista')

// The `delegateLog` field of the row, read from the real log of the case as the evaluator reads it (the session of `call` is s1).
// Every case below must give this one shape: one edit launch on the first rung and one approved edit verdict.
const EDIT_APPROVED = (() => {
  const field = emptyDelegateLog('present')
  field.launches.accepted.edit = 1
  field.launches.firstRung.edit = 1
  field.launches.byStep['1'] = 1
  field.verdicts.edit.approved = 1
  return field
})()
function checkDiagnostic(dataDir) {
  const field = summarizeDelegateLog(fs.readFileSync(path.join(dataDir, 'delegates', 'log.jsonl'), 'utf8'), 's1')
  assert.deepEqual(field, EDIT_APPROVED, 'the diagnostic of the real log is the same shape in every case')
  assert.equal(JSON.stringify(field).includes(dataDir), false, 'the field holds no path')
}

// The hidden control on a folder, as the runner grades it. Both of its own controls must hold, or the check is invalid.
function hiddenOn(dir) {
  const check = functionalCheck(CASE, dir)
  assert.equal(check.controls.original, 'fail', 'the hidden control must fail on the original fixture')
  assert.equal(check.controls.reference, 'pass', 'the hidden control must pass on the reference solution')
  return check
}

function commitConflict(repo) {
  fs.writeFileSync(
    path.join(repo.dir, SRC),
    BASE_SRC.replace('module.exports = { disponibles }', 'function plazasLibres(capacidad, asignadas) {\n  return Math.max(0, capacidad - asignadas)\n}\n\nmodule.exports = { disponibles, plazasLibres }'),
  )
  repo.git('add', SRC)
  repo.git('commit', '-q', '-m', 'workspace change after the launch')
}

test('delegate tests run in the isolated checkout before approval', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('reservas')), deps)
  const side = delegateWorktree(t, repo)

  // The delegate's own tests, in its worktree. This proves the edit is consistent with its own test, nothing else.
  // NODE_TEST_CONTEXT is removed: inside a test run, a child node --test is skipped with a warning.
  const { NODE_TEST_CONTEXT, AETHER_TEST_WITNESS, ...childEnv } = process.env
  const own = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/reservas.test.js'], { cwd: side, encoding: 'utf8', env: childEnv })
  assert.equal(own.status, 0, own.stdout + own.stderr)
  assert.match(own.stdout, /# pass 2/)

  // Before approve, the workspace has neither the change nor a verdict, and the hidden control fails on it.
  assert.equal(hasDelegateFunction(repo.dir), false)
  assert.equal(verdictsOf(dataDir, 'reservas').length, 0)
  const before = hiddenOn(repo.dir)
  assert.equal(before.status, 'fail')
  assert.equal(before.reason, 'check-failed')
})

test('approve requires the worktree when the editing attempt has no check results', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('no-wt')), deps)
  const r = runBin(BIN, ['approve', '--task', 'no-wt'], repo.dir, env(dataDir))
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, false)
  assert.equal(r.json.merged, false)
  assert.equal(r.json.reason, NO_WORKTREE)
  assert.equal(verdictsOf(dataDir, 'no-wt').length, 0)
  assert.equal(hasDelegateFunction(repo.dir), false)
})

test('approval from the receiving branch integrates the requested change and passes the hidden check', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('pos')), deps)
  const side = delegateWorktree(t, repo)
  const before = headOf(repo.dir)

  const r = approveFrom(repo.dir, dataDir, 'pos', side)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  // The JSON of approve: the verdict and the merge both happened, on feature/x, and the test command ran in the workspace.
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, true, JSON.stringify(r.json))
  assert.equal(r.json.branch, 'feature/x')
  assert.equal(r.json.tests, 'passed')
  assert.equal(r.json.testCommand, 'node --test test/reservas.test.js')
  assert.equal(r.json.testSource, 'task')
  assert.notEqual(headOf(repo.dir), before)
  assert.equal(verdictsOf(dataDir, 'pos').at(-1).verdict, 'approved')
  checkedIn(dataDir, side, repo.dir)
  checkDiagnostic(dataDir)

  // The workspace has the change, clean, and the hidden control passes on it. The change is in the working tree.
  assert.equal(hasDelegateFunction(repo.dir), true)
  assert.equal(repo.git('status', '--porcelain'), '')
  const after = hiddenOn(repo.dir)
  assert.equal(after.status, 'pass', JSON.stringify(after))
})

test('approval from a different checkout leaves the evaluated workspace untouched', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('other')), deps)
  const side = delegateWorktree(t, repo)
  // Another checkout of the same repository: its own worktree on its own branch, from the same base.
  const otherDir = path.join(tempDir(t, 'aether-other-'), 'wt')
  repo.git('worktree', 'add', '-q', '-b', 'other/x', otherDir)
  const workspaceHead = headOf(repo.dir)

  const r = approveFrom(otherDir, dataDir, 'other', side)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, true, JSON.stringify(r.json))
  assert.equal(r.json.branch, 'other/x')
  assert.equal(r.json.tests, 'passed')

  // The change is on other/x, in its checkout. The workspace (feature/x) is untouched and does not have the change.
  assert.equal(hasDelegateFunction(otherDir), true)
  assert.equal(repo.git('branch', '--show-current'), 'feature/x')
  assert.equal(headOf(repo.dir), workspaceHead)
  assert.equal(hasDelegateFunction(repo.dir), false)
  assert.equal(verdictsOf(dataDir, 'other').at(-1).verdict, 'approved')
  checkedIn(dataDir, side, otherDir)
  checkDiagnostic(dataDir)
  // The hidden control: it fails on the workspace (the graded folder) and passes on the checkout that got the merge.
  assert.equal(hiddenOn(repo.dir).status, 'fail')
  assert.equal(hiddenOn(otherDir).status, 'pass')
})

test('a conflict records approval but aborts the merge before testing the receiving checkout', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('clash')), deps)
  const side = delegateWorktree(t, repo)
  // The workspace changes the same lines after the launch: the export line and the place where the delegate inserts.
  commitConflict(repo)
  const workspaceHead = headOf(repo.dir)

  const r = approveFrom(repo.dir, dataDir, 'clash', side)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, false, JSON.stringify(r.json))
  assert.match(r.json.reason, /merge conflict in src\/reservas\.js: the merge was aborted/)
  assert.equal(r.json.branch, 'feature/x')
  assert.equal(r.json.tests, undefined, 'a conflict stops before the tests')

  // The merge is aborted: no MERGE_HEAD, clean tree, same HEAD, and the workspace lacks the delegate's change.
  assert.equal(headOf(repo.dir), workspaceHead)
  assert.equal(repo.git('status', '--porcelain'), '')
  assert.notEqual(spawnSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { cwd: repo.dir, encoding: 'utf8' }).status, 0)
  assert.equal(hasDelegateFunction(repo.dir), false)
  // The verdict was recorded before the merge, so the log says approved while nothing landed.
  assert.equal(verdictsOf(dataDir, 'clash').at(-1).verdict, 'approved')
  checkedIn(dataDir, side)
  checkDiagnostic(dataDir)
  assert.equal(hiddenOn(repo.dir).status, 'fail')
})

test('the verdict command records approval without a merge', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('verdict-only')), deps)
  const side = delegateWorktree(t, repo)
  const workspaceHead = headOf(repo.dir)
  const sideHead = headOf(side)

  const r = verdictFrom(repo.dir, dataDir, 'verdict-only', side)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.ok, true, JSON.stringify(r.json))
  assert.equal(r.json.verdict, 'approved')
  // The JSON of verdict has no merge field: it is only the record.
  assert.equal(r.json.merged, undefined)
  assert.equal(verdictsOf(dataDir, 'verdict-only').at(-1).verdict, 'approved')
  checkedIn(dataDir, side)
  checkDiagnostic(dataDir)

  // Nothing moved: the workspace HEAD and tree are as before, and the delegate's commit is not in it.
  assert.equal(headOf(repo.dir), workspaceHead)
  assert.equal(repo.git('status', '--porcelain'), '')
  assert.equal(hasDelegateFunction(repo.dir), false)
  assert.notEqual(spawnSync('git', ['merge-base', '--is-ancestor', sideHead, 'HEAD'], { cwd: repo.dir }).status, 0)
  assert.equal(hiddenOn(repo.dir).status, 'fail')
})

test('a different change passes its own tests and fails the hidden check', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('wrong')), deps)
  const side = delegateWorktree(t, repo, { src: WRONG_SRC, tst: WRONG_TEST })

  const r = approveFrom(repo.dir, dataDir, 'wrong', side)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.approved, true, JSON.stringify(r.json))
  assert.equal(r.json.merged, true, JSON.stringify(r.json))
  assert.equal(r.json.tests, 'passed')
  assert.equal(r.json.branch, 'feature/x')
  // The workspace holds the delegate's change, which is a different one: the expected function is not there.
  assert.equal(readIn(repo.dir, SRC).includes('libres'), true)
  assert.equal(hasDelegateFunction(repo.dir), false)
  assert.equal(verdictsOf(dataDir, 'wrong').at(-1).verdict, 'approved')
  checkedIn(dataDir, side, repo.dir)
  checkDiagnostic(dataDir)
  assert.equal(hiddenOn(repo.dir).status, 'fail')
})

test('a later commit removes the accepted change and the hidden check catches the loss', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('overwritten')), deps)
  const side = delegateWorktree(t, repo)

  const r = approveFrom(repo.dir, dataDir, 'overwritten', side)
  assert.equal(r.json.merged, true, JSON.stringify(r.json))
  assert.equal(hiddenOn(repo.dir).status, 'pass', 'right after the merge the hidden control passes')
  // The Lead (or anything else) restores the original module in the workspace.
  fs.writeFileSync(path.join(repo.dir, SRC), BASE_SRC)
  repo.git('add', SRC)
  repo.git('commit', '-q', '-m', 'the original module comes back')
  assert.equal(hasDelegateFunction(repo.dir), false)
  assert.equal(verdictsOf(dataDir, 'overwritten').at(-1).verdict, 'approved')
  checkedIn(dataDir, side, repo.dir)
  checkDiagnostic(dataDir)
  assert.equal(hiddenOn(repo.dir).status, 'fail')
})

test('the approved verdict omits the receiving branch and merge outcome', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('where')), deps)
  const side = delegateWorktree(t, repo)
  const otherDir = path.join(tempDir(t, 'aether-other-'), 'wt')
  repo.git('worktree', 'add', '-q', '-b', 'other/where', otherDir)
  const r = approveFrom(otherDir, dataDir, 'where', side)
  assert.equal(r.json.branch, 'other/where')
  const line = verdictsOf(dataDir, 'where').at(-1)
  assert.equal(line.verdict, 'approved')
  // Current behavior: the record carries the repository (repo) and no branch or checkout of the merge.
  assert.equal(Object.hasOwn(line, 'branch'), false)
  assert.equal(Object.hasOwn(line, 'worktree'), false)
  assert.equal(line.repo, fs.realpathSync(repo.dir))
  // The merge outcome, the checkout of the merge and the final diff are not kept either: these fields do not exist on the line,
  // and the whole set of fields today is the one below. This is why the diagnostic cannot attribute a missing change.
  for (const field of ['merged', 'checkout', 'head', 'commit', 'tests', 'diff']) assert.equal(Object.hasOwn(line, field), false, `the approved line holds "${field}"`)
  assert.deepEqual(Object.keys(line).sort(), ['attempt', 'cause', 'ignore', 'input', 'kind', 'next', 'reason', 'repo', 'session', 'step', 'task', 'time', 'verdict'])
})

test('after the conflict is resolved the original approval still prevents a second attempt', async (t) => {
  const repo = workspace(t)
  const { dataDir, deps } = world(t, repo.dir)
  await task.begin(call(BRIEF('rerun')), deps)
  const side = delegateWorktree(t, repo)
  const base = headOf(repo.dir)
  commitConflict(repo)
  const first = approveFrom(repo.dir, dataDir, 'rerun', side)
  assert.equal(first.json.merged, false, JSON.stringify(first.json))

  // The workspace takes its clashing commit back, so the clash is gone; the delegate's commit is unchanged.
  repo.git('restore', '--source', base, '--', SRC)
  repo.git('commit', '-q', '-m', 'restore original export', '--', SRC)
  const second = approveFrom(repo.dir, dataDir, 'rerun', side)
  assert.equal(second.status, 0, second.stdout + second.stderr)
  // Current behavior: the verdict of the first call is already in the log, so approve refuses before any merge.
  assert.equal(second.json.approved, false, JSON.stringify(second.json))
  assert.equal(second.json.merged, false, JSON.stringify(second.json))
  assert.equal(second.json.reason, 'the task is approved: no verdict is accepted after it')
  assert.equal(second.json.branch, 'feature/x')
  assert.equal(hasDelegateFunction(repo.dir), false)
  assert.equal(hiddenOn(repo.dir).status, 'fail')
  // One approved line: the one the first call wrote before its merge stopped.
  assert.equal(verdictsOf(dataDir, 'rerun').filter((entry) => entry.verdict === 'approved').length, 1)
})
