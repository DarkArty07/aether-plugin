'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { LEAD_START, PLUGIN, makeRepo, runBin, runSessionStart, tempDir } = require('./helpers.js')
const memory = require('../plugins/aether/lib/memory.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-memory')

function makeEnv(t) {
  const home = tempDir(t, 'mem-home-')
  const shared = tempDir(t, 'mem-shared-')
  const data = tempDir(t, 'mem-data-')
  const claudeCfg = path.join(home, '.claude')
  return {
    home,
    shared,
    data,
    claudeCfg,
    env: {
      ...process.env,
      HOME: home,
      CLAUDE_CONFIG_DIR: claudeCfg,
      AETHER_SHARED_DIR: shared,
      AETHER_DATA_DIR: data,
    },
  }
}

test('aether-memory validates subcommands and flags cleanly (exit 2 + USAGE)', (t) => {
  const repo = makeRepo(t)
  const fx = makeEnv(t)
  for (const args of [
    [],
    ['unknown'],
    ['path', '--extra'],
    ['init-owner', 'bogus'],
    ['show', '--max-lines'],
    ['show', '--max-lines', '0'],
    ['show', '--max-lines', 'abc'],
    ['link', '--force'],
  ]) {
    const r = runBin(BIN, args, repo.dir, fx.env)
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`)
    assert.ok(r.stderr.includes(memory.USAGE), `stderr=${r.stderr}`)
  }
})

test('init-owner creates OWNER.md idempotently and show truncates by --max-lines', (t) => {
  const repo = makeRepo(t)
  const fx = makeEnv(t)

  const before = runBin(BIN, ['show'], repo.dir, fx.env)
  assert.equal(before.status, 0)
  assert.equal(before.json.owner.exists, false)
  assert.equal(before.json.project.exists, false)

  const init1 = runBin(BIN, ['init-owner'], repo.dir, fx.env)
  assert.equal(init1.status, 0)
  assert.equal(init1.json.created, true)
  assert.ok(fs.existsSync(init1.json.ownerFile))

  fs.writeFileSync(init1.json.ownerFile, '# Custom Owner\nline-2\nline-3\nline-4\n')
  const init2 = runBin(BIN, ['init-owner'], repo.dir, fx.env)
  assert.equal(init2.status, 0)
  assert.equal(init2.json.created, false)
  assert.match(fs.readFileSync(init1.json.ownerFile, 'utf8'), /# Custom Owner/)

  const paths = runBin(BIN, ['path'], repo.dir, fx.env).json
  fs.mkdirSync(paths.projectDir, { recursive: true })
  fs.writeFileSync(paths.projectMemoryFile, 'p1\np2\np3\n')

  const bounded = runBin(BIN, ['show', '--max-lines', '2'], repo.dir, fx.env)
  assert.equal(bounded.status, 0)
  assert.equal(bounded.json.owner.truncated, true)
  assert.equal(bounded.json.owner.shownLines, 2)
  assert.equal(bounded.json.owner.totalLines, 4)
  assert.equal(bounded.json.owner.content, '# Custom Owner\nline-2')
  assert.equal(bounded.json.project.truncated, true)
  assert.equal(bounded.json.project.totalLines, 3)
  assert.equal(bounded.json.project.content, 'p1\np2')
})

test('link migrates nested Claude memory tree + symlinks safely, supports --dry-run, and is idempotent', (t) => {
  const repo = makeRepo(t)
  const fx = makeEnv(t)
  const initial = runBin(BIN, ['path'], repo.dir, fx.env).json

  fs.mkdirSync(path.join(initial.claudeMemoryDir, 'archive'), { recursive: true })
  fs.mkdirSync(path.join(initial.claudeMemoryDir, 'continuity'), { recursive: true })
  fs.writeFileSync(path.join(initial.claudeMemoryDir, 'MEMORY.md'), '# Project Memory\nKeep rules clean.\n')
  fs.writeFileSync(path.join(initial.claudeMemoryDir, 'archive', 'topic.md'), 'archived detail\n')
  fs.writeFileSync(path.join(initial.claudeMemoryDir, 'continuity', 'note.json'), '{"ok":true}\n')
  fs.symlinkSync('MEMORY.md', path.join(initial.claudeMemoryDir, 'alias.md'))

  // Identical file already present in destination counts as identical and does not conflict
  fs.mkdirSync(path.join(initial.projectDir, 'archive'), { recursive: true })
  fs.writeFileSync(path.join(initial.projectDir, 'archive', 'topic.md'), 'archived detail\n')

  const dry = runBin(BIN, ['link', '--dry-run'], repo.dir, fx.env)
  assert.equal(dry.status, 0)
  assert.equal(dry.json.status, 'dry-run')
  assert.equal(dry.json.copied, 3)
  assert.equal(dry.json.identical, 1)
  assert.deepEqual(dry.json.conflicts, [])
  assert.equal(fs.lstatSync(initial.claudeMemoryDir).isSymbolicLink(), false)

  const linked = runBin(BIN, ['link'], repo.dir, fx.env)
  assert.equal(linked.status, 0)
  assert.equal(linked.json.status, 'linked')
  assert.equal(linked.json.copied, 3)
  assert.equal(linked.json.identical, 1)

  const st = fs.lstatSync(initial.claudeMemoryDir)
  assert.equal(st.isSymbolicLink(), true)
  assert.equal(fs.realpathSync(initial.claudeMemoryDir), fs.realpathSync(initial.projectDir))
  assert.equal(fs.readFileSync(path.join(initial.claudeMemoryDir, 'MEMORY.md'), 'utf8'), '# Project Memory\nKeep rules clean.\n')
  assert.equal(fs.readFileSync(path.join(initial.projectDir, 'continuity', 'note.json'), 'utf8'), '{"ok":true}\n')
  assert.equal(fs.readlinkSync(path.join(initial.projectDir, 'alias.md')), 'MEMORY.md')

  const again = runBin(BIN, ['link'], repo.dir, fx.env)
  assert.equal(again.status, 0)
  assert.equal(again.json.status, 'already-linked')
})

test('link creates empty shared dir + symlink when Claude memory does not exist yet, and refuses foreign symlinks', (t) => {
  const repo = makeRepo(t)
  const fx = makeEnv(t)

  const linked = runBin(BIN, ['link'], repo.dir, fx.env)
  assert.equal(linked.status, 0)
  assert.equal(linked.json.status, 'linked')
  assert.equal(linked.json.copied, 0)
  assert.equal(fs.lstatSync(linked.json.claudeMemoryDir).isSymbolicLink(), true)
  assert.equal(fs.existsSync(linked.json.projectDir), true)

  const repo2 = makeRepo(t)
  const info2 = runBin(BIN, ['path'], repo2.dir, fx.env).json
  const foreignTarget = tempDir(t, 'foreign-mem-')
  fs.mkdirSync(path.dirname(info2.claudeMemoryDir), { recursive: true })
  fs.symlinkSync(foreignTarget, info2.claudeMemoryDir, 'dir')

  const foreign = runBin(BIN, ['link'], repo2.dir, fx.env)
  assert.equal(foreign.status, 0)
  assert.equal(foreign.json.status, 'foreign-symlink')
  assert.equal(fs.readlinkSync(info2.claudeMemoryDir), foreignTarget)
})

test('link aborts cleanly with conflict status without touching disk when contents differ', (t) => {
  const repo = makeRepo(t)
  const fx = makeEnv(t)
  const paths = runBin(BIN, ['path'], repo.dir, fx.env).json

  fs.mkdirSync(paths.claudeMemoryDir, { recursive: true })
  fs.mkdirSync(paths.projectDir, { recursive: true })
  fs.writeFileSync(path.join(paths.claudeMemoryDir, 'MEMORY.md'), 'claude version\n')
  fs.writeFileSync(path.join(paths.claudeMemoryDir, 'new-only.md'), 'new file\n')
  fs.writeFileSync(path.join(paths.projectDir, 'MEMORY.md'), 'shared version\n')

  const res = runBin(BIN, ['link'], repo.dir, fx.env)
  assert.equal(res.status, 0)
  assert.equal(res.json.status, 'conflict')
  assert.deepEqual(res.json.conflicts, ['MEMORY.md'])
  assert.equal(fs.lstatSync(paths.claudeMemoryDir).isSymbolicLink(), false)
  assert.equal(fs.readFileSync(path.join(paths.claudeMemoryDir, 'MEMORY.md'), 'utf8'), 'claude version\n')
  assert.equal(fs.readFileSync(path.join(paths.projectDir, 'MEMORY.md'), 'utf8'), 'shared version\n')
  assert.equal(fs.existsSync(path.join(paths.projectDir, 'new-only.md')), false)
})

test('session-start emits startup notice only when unlinked Claude markdown memory exists', (t) => {
  const repo = makeRepo(t)
  const fx = makeEnv(t)
  const paths = memory.memoryPaths({ cwd: repo.dir, env: fx.env })

  // 1. Missing directory -> silent
  const r0 = runSessionStart(repo.dir, fx.env, LEAD_START)
  assert.equal(r0.status, 0)
  assert.doesNotMatch(JSON.parse(r0.stdout).hookSpecificOutput.additionalContext, /aether-memory link/)

  // 2. Legacy continuity dir with no markdown files -> silent
  fs.mkdirSync(path.join(paths.claudeMemoryDir, 'continuity'), { recursive: true })
  fs.writeFileSync(path.join(paths.claudeMemoryDir, 'continuity', 's1.json'), '{}')
  const r1 = runSessionStart(repo.dir, fx.env, LEAD_START)
  assert.equal(r1.status, 0)
  assert.doesNotMatch(JSON.parse(r1.stdout).hookSpecificOutput.additionalContext, /aether-memory link/)

  // 3. Unlinked directory with MEMORY.md -> emits startup notice
  fs.writeFileSync(path.join(paths.claudeMemoryDir, 'MEMORY.md'), '# Memory\n')
  const r2 = runSessionStart(repo.dir, fx.env, LEAD_START)
  assert.equal(r2.status, 0)
  assert.match(JSON.parse(r2.stdout).hookSpecificOutput.additionalContext, /Aether memory:.*aether-memory link/)

  // 4. After linking -> silent again
  const linked = runBin(BIN, ['link'], repo.dir, fx.env)
  assert.equal(linked.json.status, 'linked')
  const r3 = runSessionStart(repo.dir, fx.env, LEAD_START)
  assert.equal(r3.status, 0)
  assert.doesNotMatch(JSON.parse(r3.stdout).hookSpecificOutput.additionalContext, /aether-memory link/)
})
