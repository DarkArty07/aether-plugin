'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, useDataDir } = require('./helpers.js')
const { decideBash, irreversibleClasses } = require('../plugins/aether/lib/guard.js')
const { readPending } = require('../plugins/aether/lib/pending.js')

// A repository with a linked worktree of Aether (<repo>/.aether/worktrees/<runId>/<unit>, on branch task-1) and
// a branch named mine for a worktree the owner opens under .worktrees/. The main checkout stays on feature/x.
function world(t) {
  const repo = makeRepo(t)
  useDataDir(t)
  const enforce = { ...process.env, AETHER_IRREVERSIBLE: 'enforce' }
  repo.git('branch', 'task-1')
  repo.git('branch', 'mine')
  const aether = path.join(repo.dir, '.aether', 'worktrees', 'run1', 'task-1')
  repo.git('worktree', 'add', '-q', aether, 'task-1')
  const bash = (command, cwd) => decideBash({ cwd, session_id: 's1', tool_name: 'Bash', tool_input: { command } }, enforce)
  return { repo, enforce, aether, bash }
}

test('R5: git reset --hard in a worktree of Aether is not delete, also from a folder inside it', (t) => {
  const w = world(t)
  assert.deepEqual(irreversibleClasses('git reset --hard', w.aether), [])
  assert.deepEqual(irreversibleClasses('git reset --hard HEAD~1', w.aether), [])
  const inside = path.join(w.aether, 'src')
  fs.mkdirSync(inside, { recursive: true })
  assert.deepEqual(irreversibleClasses('git reset --hard', inside), [])
})

test('R5: git merge --ff-only in a worktree of Aether is neither delete nor merge-main', (t) => {
  const w = world(t)
  // A copy on main: a merge there moves main and keeps merge-main.
  const onMain = path.join(w.repo.dir, '.aether', 'worktrees', 'run1', 'main-copy')
  w.repo.git('worktree', 'add', '-q', onMain, 'main')
  assert.deepEqual(irreversibleClasses('git merge --ff-only feature/x', onMain), ['merge-main'])
  assert.deepEqual(irreversibleClasses('git merge --ff-only feature/x', w.aether), [])
})

test('R6: the same commands in the main checkout stay delete and merge-main', (t) => {
  const w = world(t)
  assert.deepEqual(irreversibleClasses('git reset --hard', w.repo.dir), ['delete'])
  assert.deepEqual(irreversibleClasses('git switch -q main && git merge --ff-only feature/x', w.repo.dir), ['merge-main'])
})

test('R6: the same commands in a worktree the owner opened under .worktrees/ stay delete and merge-main', (t) => {
  const w = world(t)
  const mine = path.join(w.repo.dir, '.worktrees', 'mine')
  w.repo.git('worktree', 'add', '-q', mine, 'mine')
  assert.deepEqual(irreversibleClasses('git reset --hard', mine), ['delete'])
  const ownerMain = path.join(w.repo.dir, '.worktrees', 'main-owner')
  w.repo.git('worktree', 'add', '-q', ownerMain, 'main')
  assert.deepEqual(irreversibleClasses('git merge --ff-only feature/x', ownerMain), ['merge-main'])
})

test('R6: git -C to another path, run from a worktree of Aether, keeps the class of that path', (t) => {
  const w = world(t)
  assert.deepEqual(irreversibleClasses(`git -C ${w.repo.dir} reset --hard`, w.aether), ['delete'])
  assert.deepEqual(irreversibleClasses(`git -C ${w.aether} reset --hard`, w.repo.dir), [])
})

test('R6: rm -rf, git clean -fd and git branch -D keep their class inside a worktree of Aether', (t) => {
  const w = world(t)
  assert.deepEqual(irreversibleClasses('rm -rf ~', w.aether), ['delete'])
  assert.deepEqual(irreversibleClasses('git clean -fd', w.aether), ['delete'])
  assert.deepEqual(irreversibleClasses('git branch -D old', w.aether), ['delete'])
})

test('a directory under .aether/worktrees/ with no .git file, or with a .git folder, is not a worktree of Aether', (t) => {
  const w = world(t)
  const plain = path.join(w.repo.dir, '.aether', 'worktrees', 'run2', 'task-3')
  fs.mkdirSync(plain, { recursive: true })
  assert.deepEqual(irreversibleClasses('git reset --hard', plain), ['delete'])
  const checkout = path.join(w.repo.dir, '.aether', 'worktrees', 'run2', 'task-4')
  fs.mkdirSync(path.join(checkout, '.git'), { recursive: true })
  assert.deepEqual(irreversibleClasses('git reset --hard', checkout), ['delete'])
})

test('a path with $ or an unresolved directory stays delete', (t) => {
  const w = world(t)
  assert.deepEqual(irreversibleClasses(`git -C ${w.aether}/$X reset --hard`, w.repo.dir), ['delete'])
  assert.deepEqual(irreversibleClasses('git -C $AETHER reset --hard', w.repo.dir), ['delete'])
  assert.deepEqual(irreversibleClasses('git reset --hard', null), ['delete'])
})

test('a symlink under .aether/worktrees/ that points at a worktree the owner opened stays delete', (t) => {
  const w = world(t)
  const mine = path.join(w.repo.dir, '.worktrees', 'mine')
  w.repo.git('worktree', 'add', '-q', mine, 'mine')
  const link = path.join(w.repo.dir, '.aether', 'worktrees', 'run1', 'link-mine')
  fs.symlinkSync(mine, link)
  assert.deepEqual(irreversibleClasses('git reset --hard', link), ['delete'])
  assert.deepEqual(irreversibleClasses(`git -C ${link} reset --hard`, w.repo.dir), ['delete'])
})

test('R5: the cleanup in a worktree of Aether adds nothing to the owner list in enforce mode; the main checkout still does', (t) => {
  const w = world(t)
  assert.equal(w.bash('git reset --hard', w.aether), null)
  assert.equal(w.bash('git -C ' + w.aether + ' reset --hard', w.repo.dir), null)
  assert.deepEqual(readPending(w.repo.dir), [])
  assert.ok(w.bash('git reset --hard', w.repo.dir))
  assert.deepEqual(readPending(w.repo.dir).map((entry) => entry.class), ['delete'])
})

test('R6: git options and variables that point git at the main checkout keep delete, run from a worktree of Aether', (t) => {
  const w = world(t)
  const main = w.repo.dir
  const forms = [
    `git --work-tree=${main} reset --hard`,
    `git --work-tree ${main} reset --hard`,
    `git --git-dir=${main}/.git --work-tree=${main} reset --hard`,
    `git --git-dir ${main}/.git --work-tree ${main} reset --hard`,
    `git --git-dir=${main}/.git reset --hard`,
    `git -c core.worktree=${main} reset --hard`,
    `git -c core.workTree=${main} reset --hard`,
    `GIT_DIR=${main}/.git GIT_WORK_TREE=${main} git reset --hard`,
    `GIT_WORK_TREE=${main} git reset --hard`,
    `env GIT_WORK_TREE=${main} git reset --hard`,
    `env GIT_DIR=${main}/.git git reset --hard`,
    `export GIT_WORK_TREE=${main}; git reset --hard`,
    `GIT_WORK_TREE=${main} bash -c 'git reset --hard'`,
    `pushd ${main} && git reset --hard`,
    `pushd ${main} > /dev/null; git reset --hard`,
  ]
  for (const command of forms) assert.deepEqual(irreversibleClasses(command, w.aether), ['delete'], command)
  assert.deepEqual(irreversibleClasses('git reset --hard', w.aether), [])
  assert.deepEqual(irreversibleClasses('git -c user.name=x reset --hard', w.aether), [])
})

test('R6: wrapper options and builtins that move the directory, and core.worktree set through GIT_CONFIG_*, keep delete from a worktree of Aether', (t) => {
  const w = world(t)
  const main = w.repo.dir
  const forms = [
    `env --chdir=${main} git reset --hard`,
    `env -C${main} git reset --hard`,
    `sudo -D ${main} git reset --hard`,
    `sudo -D${main} git reset --hard`,
    `sudo --chdir=${main} git reset --hard`,
    `builtin cd ${main} && git reset --hard`,
    `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.worktree GIT_CONFIG_VALUE_0=${main} git reset --hard`,
    `GIT_CONFIG_PARAMETERS="'core.worktree=${main}'" git reset --hard`,
    `sudo -D ${main} bash -c 'git reset --hard'`,
    `sudo -u root -D ${main} git reset --hard`,
    `sudo env --chdir=${main} git reset --hard`,
    `nice env -C${main} git reset --hard`,
  ]
  for (const command of forms) assert.deepEqual(irreversibleClasses(command, w.aether), ['delete'], command)
  assert.deepEqual(irreversibleClasses('git reset --hard', w.aether), [])
  assert.deepEqual(irreversibleClasses('git -c user.name=x reset --hard', w.aether), [])
  assert.deepEqual(irreversibleClasses(`builtin cd ${w.aether} && git reset --hard`, main), [])
})

test('R6: the same redirections keep merge-main for a merge --ff-only run from a copy of Aether on main', (t) => {
  const w = world(t)
  const onMain = path.join(w.repo.dir, '.aether', 'worktrees', 'run1', 'main-copy')
  w.repo.git('worktree', 'add', '-q', onMain, 'main')
  for (const command of [
    `git --work-tree=${w.repo.dir} merge --ff-only feature/x`,
    `GIT_WORK_TREE=${w.repo.dir} git merge --ff-only feature/x`,
    `pushd ${w.repo.dir} && git merge --ff-only feature/x`,
  ]) assert.deepEqual(irreversibleClasses(command, onMain), ['merge-main'], command)
  assert.deepEqual(irreversibleClasses('git merge --ff-only feature/x', onMain), ['merge-main'])
})

test('R6: git reset --hard in a copy of Aether on main or master keeps delete', (t) => {
  const w = world(t)
  const onMain = path.join(w.repo.dir, '.aether', 'worktrees', 'run1', 'main-copy')
  w.repo.git('worktree', 'add', '-q', onMain, 'main')
  assert.deepEqual(irreversibleClasses('git reset --hard', onMain), ['delete'])
  assert.deepEqual(irreversibleClasses('git reset --hard HEAD~1', onMain), ['delete'])
  w.repo.git('branch', 'master', 'main')
  const onMaster = path.join(w.repo.dir, '.aether', 'worktrees', 'run1', 'master-copy')
  w.repo.git('worktree', 'add', '-q', onMaster, 'master')
  assert.deepEqual(irreversibleClasses('git reset --hard', onMaster), ['delete'])
})

test('R6: the redirection is recorded in enforce mode, and the pushd of a copy of Aether is too', (t) => {
  const w = world(t)
  assert.ok(w.bash(`git --work-tree=${w.repo.dir} reset --hard`, w.aether))
  assert.ok(w.bash(`pushd ${w.repo.dir} && git reset --hard`, w.aether))
  assert.deepEqual(readPending(w.repo.dir).map((entry) => entry.class), ['delete', 'delete'])
})

test('a .git symlink in a copy is not a linked copy of Aether', (t) => {
  const w = world(t)
  const fake = path.join(w.repo.dir, '.aether', 'worktrees', 'run2', 'task-5')
  fs.mkdirSync(fake, { recursive: true })
  fs.symlinkSync(path.join(w.aether, '.git'), path.join(fake, '.git'))
  assert.deepEqual(irreversibleClasses('git reset --hard', fake), ['delete'])
})

test('R6: a cd that runs in another shell or may not run does not move the reset of the main checkout into a copy of Aether', (t) => {
  const w = world(t)
  const copy = w.aether
  const forms = [
    // A subshell, a substitution, a nested shell, a pipe and a background job each run the cd in a shell of their own.
    `(cd ${copy} && git status); git reset --hard`,
    `(cd ${copy}) && git reset --hard`,
    `x=$(cd ${copy} && git rev-parse HEAD) && git reset --hard $x`,
    `echo "$(cd ${copy} && pwd)"; git reset --hard`,
    `echo \`cd ${copy}\`; git reset --hard`,
    `bash -c 'cd ${copy}'; git reset --hard`,
    `cd ${copy} | true; git reset --hard`,
    `cd ${copy} & git reset --hard`,
    // A cd after another command can be skipped, and one in a condition or in a function may never run.
    `false && cd ${copy}; git reset --hard`,
    `true || cd ${copy} && git reset --hard`,
    `if false; then\ncd ${copy}\nfi; git reset --hard`,
    `function f { cd ${copy}; }; git reset --hard`,
    // A wrapper runs a cd program of its own, and CDPATH may send a cd elsewhere.
    `env cd ${copy} && git reset --hard`,
    `/usr/bin/cd ${copy} && git reset --hard`,
    `CDPATH=/tmp cd ${copy} && git reset --hard`,
  ]
  for (const command of forms) assert.deepEqual(irreversibleClasses(command, w.repo.dir), ['delete'], command)
  // A cd to a file of the copy fails, and the reset after ";" runs where the line started.
  fs.writeFileSync(path.join(copy, 'notes.txt'), 'x\n')
  assert.deepEqual(irreversibleClasses(`cd ${copy}/notes.txt; git reset --hard`, w.repo.dir), ['delete'])
  // A script read in this shell may move it anywhere.
  assert.deepEqual(irreversibleClasses('source ./env.sh && git reset --hard', copy), ['delete'])
  assert.deepEqual(irreversibleClasses('. ./env.sh; git reset --hard', copy), ['delete'])
})

test('R5: a cd that opens a plain line of the shell still leads into a copy of Aether, and -C needs no cd', (t) => {
  const w = world(t)
  const copy = w.aether
  for (const command of [
    `cd ${copy} && git reset --hard`,
    `cd ${copy}; git reset --hard`,
    `cd ${copy}\ngit reset --hard`,
    `builtin cd ${copy} && git reset --hard`,
    `command cd ${copy} && git reset --hard`,
    `cd ${copy} && git fetch -q && git reset --hard origin/task-1 2>&1 || echo failed`,
    `git -C ${copy} reset --hard`,
    `(git -C ${copy} reset --hard)`,
  ]) assert.deepEqual(irreversibleClasses(command, w.repo.dir), [], command)
  assert.deepEqual(irreversibleClasses('git reset --hard', copy), [])
  assert.deepEqual(irreversibleClasses('git reset --hard | tail -1', copy), [])
})

test('R5: git reset --hard and git merge --ff-only in a Claude Code agent worktree on a feature branch are neither delete nor merge-main', (t) => {
  const w = world(t)
  w.repo.git('branch', 'claude-agent')
  const agentWt = path.join(w.repo.dir, '.claude', 'worktrees', 'agent-a1b2c3d4')
  w.repo.git('worktree', 'add', '-q', agentWt, 'claude-agent')
  assert.deepEqual(irreversibleClasses('git reset --hard', agentWt), [])
  assert.deepEqual(irreversibleClasses('git merge --ff-only feature/x', agentWt), [])
  const inside = path.join(agentWt, 'sub')
  fs.mkdirSync(inside, { recursive: true })
  assert.deepEqual(irreversibleClasses('git reset --hard', inside), [])
  assert.equal(w.bash('git reset --hard', agentWt), null)
  assert.equal(w.bash('git merge --ff-only feature/x', agentWt), null)
  assert.deepEqual(readPending(w.repo.dir), [])
})

test('R6: a Claude Code agent worktree on main keeps delete and merge-main', (t) => {
  const w = world(t)
  const onMain = path.join(w.repo.dir, '.claude', 'worktrees', 'agent-deadbeef')
  w.repo.git('worktree', 'add', '-q', onMain, 'main')
  assert.deepEqual(irreversibleClasses('git reset --hard', onMain), ['delete'])
  assert.deepEqual(irreversibleClasses('git merge --ff-only feature/x', onMain), ['merge-main'])
})

test('R6: a directory named agent-<hex> with no .git file, with a .git folder, or outside .claude/worktrees/ is not recognized', (t) => {
  const w = world(t)
  const noGit = path.join(w.repo.dir, '.claude', 'worktrees', 'agent-1234abcd')
  fs.mkdirSync(noGit, { recursive: true })
  assert.deepEqual(irreversibleClasses('git reset --hard', noGit), ['delete'])

  const dirGit = path.join(w.repo.dir, '.claude', 'worktrees', 'agent-5678ef01')
  fs.mkdirSync(path.join(dirGit, '.git'), { recursive: true })
  assert.deepEqual(irreversibleClasses('git reset --hard', dirGit), ['delete'])

  w.repo.git('branch', 'outside-agent')
  const outside = path.join(w.repo.dir, '.worktrees', 'agent-9999aaaa')
  w.repo.git('worktree', 'add', '-q', outside, 'outside-agent')
  assert.deepEqual(irreversibleClasses('git reset --hard', outside), ['delete'])

  w.repo.git('branch', 'non-agent')
  const nonAgent = path.join(w.repo.dir, '.claude', 'worktrees', 'other-name')
  w.repo.git('worktree', 'add', '-q', nonAgent, 'non-agent')
  assert.deepEqual(irreversibleClasses('git reset --hard', nonAgent), ['delete'])
})
