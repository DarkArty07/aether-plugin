'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { sleepSync } = require('../plugins/aether/lib/common.js')
const { makeRepo, compile, commitIn } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const { ensure, diffPackage, finalPackage, merge } = require('../plugins/aether/lib/worktrees.js')

test('ensure creates the unit worktree and branch from the integration branch', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const r = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(r.created, true)
  assert.equal(r.branch, `aether/${args.runId}/task-1`)
  assert.equal(r.path, path.join(args.repoRoot, '.aether', 'worktrees', args.runId, 'task-1'))
  assert.equal(repo.git('-C', r.path, 'branch', '--show-current'), r.branch)
  assert.equal(repo.git('rev-parse', r.branch), repo.git('rev-parse', 'feature/x'))
  assert.ok(fs.existsSync(path.join(r.path, '.aether', 'tmp')))
  assert.match(fs.readFileSync(path.join(repo.dir, '.git', 'info', 'exclude'), 'utf8'), /^\/\.aether-tmp\/$/m)
  assert.equal(repo.git('-C', r.path, 'status', '--porcelain'), '')
  assert.deepEqual(ensure(repo.dir, args.runId, 'task-1'), { ...r, created: false })
})

test('ensure recreates a worktree whose directory was deleted by hand', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const first = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, first.path, 'src/t1/kept.txt', 'x\n', 'unit work')
  fs.rmSync(first.path, { recursive: true, force: true })
  const again = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(again.created, true)
  assert.equal(fs.readFileSync(path.join(again.path, 'src', 't1', 'kept.txt'), 'utf8'), 'x\n')
})

test('ensure replaces a leftover directory that is not a worktree', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const leftover = path.join(args.repoRoot, '.aether', 'worktrees', args.runId, 'task-2')
  fs.mkdirSync(leftover, { recursive: true })
  fs.writeFileSync(path.join(leftover, 'junk.txt'), 'x')
  const r = ensure(repo.dir, args.runId, 'task-2')
  assert.equal(r.created, true)
  assert.equal(fs.existsSync(path.join(leftover, 'junk.txt')), false)
  assert.equal(repo.git('-C', leftover, 'branch', '--show-current'), r.branch)
})

test('ensure refuses to delete a directory that has a .git entry git does not list', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const odd = path.join(args.repoRoot, '.aether', 'worktrees', args.runId, 'task-2')
  fs.mkdirSync(odd, { recursive: true })
  fs.writeFileSync(path.join(odd, '.git'), 'gitdir: /nonexistent\n')
  fs.writeFileSync(path.join(odd, 'work.txt'), 'keep me\n')
  assert.throws(() => ensure(repo.dir, args.runId, 'task-2'), /refusing to remove/)
  assert.equal(fs.readFileSync(path.join(odd, 'work.txt'), 'utf8'), 'keep me\n')
})

test('ensure refuses tasks outside the run and invalid ids', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  assert.throws(() => ensure(repo.dir, args.runId, 'task-9'), /task-9 is not in run/)
  assert.throws(() => ensure(repo.dir, args.runId, '../x'), /invalid task id/)
  assert.throws(() => ensure(repo.dir, '20990101-000000-ffff', 'task-1'), /has no graph.json/)
})

test('diffPackage writes the unit diff against its base', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/a.js', 'module.exports = 1\n', 'add a')
  const pkg = diffPackage(repo.dir, args.runId, 'task-1')
  assert.equal(pkg.path, path.join(args.runDir, 'packages', 'task-1.diff'))
  assert.equal(pkg.base, repo.git('rev-parse', 'feature/x'))
  const text = fs.readFileSync(pkg.path, 'utf8')
  assert.match(text, /## Commits\n[0-9a-f]+ add a/)
  assert.match(text, /\+module\.exports = 1/)
})

test('finalPackage writes the integration diff from the base recorded at compile time', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/a.js', 'module.exports = 1\n', 'add a')
  assert.equal(merge(repo.dir, args.runId, 'task-1').merged, true)
  const pkg = finalPackage(repo.dir, args.runId)
  assert.deepEqual(pkg, {
    path: path.join(args.runDir, 'packages', 'final.diff'),
    base: args.integration.base,
    head: repo.git('rev-parse', 'feature/x'),
  })
  const text = fs.readFileSync(pkg.path, 'utf8')
  assert.match(text, /^# Review package: run \S+ \(feature\/x\)\n/)
  assert.match(text, /## Commits\n[0-9a-f]+ Merge aether\/\S+\/task-1\n[0-9a-f]+ add a/)
  assert.match(text, /\+module\.exports = 1/)
})

test('the package flags the added lines that suggest unfinished work, by file and line', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/a.test.js', "test.only('adds', () => {})\n// TODO wire it\nconst x = 1\n", 'add tests')
  const text = fs.readFileSync(diffPackage(repo.dir, args.runId, 'task-1').path, 'utf8')
  assert.equal(
    text.slice(text.indexOf('## Flags'), text.indexOf('## Diff')),
    "## Flags\n- src/t1/a.test.js:1: test.only('adds', () => {})\n- src/t1/a.test.js:2: // TODO wire it\n\n",
  )
  assert.ok(text.indexOf('## Stat') < text.indexOf('## Flags'))
})

test('a unit with no unfinished work has no Flags section', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/a.js', 'module.exports = 1\n', 'add a')
  const text = fs.readFileSync(diffPackage(repo.dir, args.runId, 'task-1').path, 'utf8')
  assert.doesNotMatch(text, /^## Flags$/m)
})

test('a lowercase todo is prose, not a flag, and a stub that raises NotImplemented is flagged', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/a.py', '# lee todo el archivo\ndef f():\n    raise NotImplementedError\n', 'add a')
  const text = fs.readFileSync(diffPackage(repo.dir, args.runId, 'task-1').path, 'utf8')
  assert.equal(text.slice(text.indexOf('## Flags'), text.indexOf('## Diff')), '## Flags\n- src/t1/a.py:3: raise NotImplementedError\n\n')
})

test('the Flags section lists at most 50 lines and cuts each line to 160 characters', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  const lines = [`// TODO ${'x'.repeat(300)}`, ...Array.from({ length: 51 }, (_, i) => `// TODO ${i + 1}`)]
  commitIn(repo, unit.path, 'src/t1/many.js', lines.join('\n') + '\n', 'add many')
  const text = fs.readFileSync(diffPackage(repo.dir, args.runId, 'task-1').path, 'utf8')
  const section = text.slice(text.indexOf('## Flags'), text.indexOf('## Diff')).split('\n')
  const entries = section.filter((line) => line.startsWith('- src/'))
  assert.equal(entries.length, 50)
  assert.equal(entries[0], `- src/t1/many.js:1: // TODO ${'x'.repeat(152)}`)
  assert.equal(entries[1], '- src/t1/many.js:2: // TODO 1')
  assert.ok(section.includes('- ... and 2 more'))
})

test('finalPackage covers the run from its first launch, not only from the last relaunch', (t) => {
  const repo = makeRepo(t)
  const first = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, first.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/a.js', 'module.exports = 1\n', 'add a')
  assert.equal(merge(repo.dir, first.runId, 'task-1').merged, true)
  commitIn(repo, repo.dir, 'src/t2/by-hand.js', 'by hand\n', 'integrated by hand')
  const relaunch = compile(repo, plan([task(1), task(2)]), ['--run', first.runId])
  assert.equal(relaunch.integration.base, repo.git('rev-parse', 'HEAD'))
  const pkg = finalPackage(repo.dir, first.runId)
  assert.equal(pkg.base, first.integration.base)
  const text = fs.readFileSync(pkg.path, 'utf8')
  assert.match(text, new RegExp(`^Base: ${first.integration.base}$`, 'm'))
  assert.match(text, /## Commits\n[0-9a-f]+ integrated by hand\n[0-9a-f]+ Merge aether\/\S+\/task-1\n[0-9a-f]+ add a/)
  assert.match(text, /\+module\.exports = 1/)
})

test('Aether hides only its own folders at the root, not a project folder of the same name', (t) => {
  const repo = makeRepo(t)
  compile(repo, plan([task(1), task(2)]))
  fs.mkdirSync(path.join(repo.dir, 'docs', '.aether'), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, 'docs', '.aether', 'notes.md'), 'x')
  const status = repo.git('status', '--porcelain', '--untracked-files=all')
  assert.match(status, /docs\/\.aether\/notes\.md/)
  assert.doesNotMatch(status, /^\?\? \.aether\//m)
})

test('ensure writes the swarm delivery of a worktree that already exists too (spec 066 R13)', (t) => {
  const repo = makeRepo(t)
  const lesson = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' })]))
  assert.equal(ensure(repo.dir, args.runId, 'task-1').created, true)
  fs.rmSync(delivery.deliveryPath(repo.dir))
  assert.equal(ensure(repo.dir, args.runId, 'task-1').created, false)
  assert.equal(ensure(repo.dir, args.runId, 'task-1').created, false)
  const lines = delivery.readDeliveries(repo.dir).filter((l) => l.lesson === lesson.id)
  assert.equal(lines.length, 1, 'the existing worktree records the delivery, and a retry adds no line (#392)')
  assert.ok(lines.every((l) => l.state === 'delivered' && l.via === 'swarm' && l.job === `run:${args.runId}`))
})

test('ensure advances a reused unit branch to the integration tip', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const first = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, repo.dir, 'other.txt', 'integrated\n', 'integrate other')
  const again = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(again.advanced, true)
  assert.equal(repo.git('-C', first.path, 'merge-base', '--is-ancestor', 'feature/x', 'HEAD'), '')
  assert.ok(fs.existsSync(path.join(first.path, 'other.txt')))
})

test('ensure advances a reused branch only after a failing integration merge rolls back', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, repo.dir, 'verified.txt', 'verified\n', 'integrate verified work')
  const verified = repo.git('rev-parse', 'HEAD')
  const lock = path.join(args.runDir, 'merging')
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, time: Date.now() }))
  commitIn(repo, repo.dir, 'unverified.txt', 'unverified\n', 'integrate unverified work')

  // Roll back when ensure waits for the lock, without sleeping or racing another process.
  const wait = t.mock.method(Atomics, 'wait', () => {
    repo.git('reset', '--hard', verified)
    fs.unlinkSync(lock)
    return 'timed-out'
  })

  assert.equal(ensure(repo.dir, args.runId, 'task-1').advanced, true)
  assert.equal(wait.mock.callCount(), 1)
  assert.equal(repo.git('-C', unit.path, 'rev-parse', 'HEAD'), verified)
  assert.equal(fs.existsSync(path.join(unit.path, 'unverified.txt')), false)
  assert.equal(fs.existsSync(lock), false)
})

test('ensure and merge cannot both recover the same stale lock', async (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/provisional.txt', 'provisional', 'add provisional work')
  const verified = repo.git('rev-parse', 'HEAD')
  const lock = path.join(args.runDir, 'merging')
  const stale = JSON.stringify({ pid: process.pid, time: Date.now() - 31 * 60 * 1000 })
  fs.writeFileSync(lock, stale)
  const signal = path.join(args.runDir, 'contender-ready')
  const release = path.join(args.runDir, 'contender-release')
  const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"
  const graphFile = path.join(args.runDir, 'graph.json')
  const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8'))
  graph.testCommand = `echo testing > ${quote(signal + '.tmp')}; mv ${quote(signal + '.tmp')} ${quote(signal)}; while [ ! -f ${quote(release)} ]; do sleep 0.02; done; exit 3`
  fs.writeFileSync(graphFile, JSON.stringify(graph))

  const script = `
    const fs = require('node:fs')
    const { merge } = require(process.argv[1])
    const [runId, signal] = process.argv.slice(2)
    try {
      merge(process.cwd(), runId, 'task-1', { timeoutMs: 15000 })
    } catch (err) {
      fs.writeFileSync(signal + '.tmp', err.message)
      fs.renameSync(signal + '.tmp', signal)
    }
  `
  const read = fs.readFileSync
  let exited
  let contender
  // Suspend ensure after it observes the stale file until merge tries to acquire it.
  t.mock.method(fs, 'readFileSync', (file, ...options) => {
    const value = read(file, ...options)
    if (file === lock && value === stale && !exited) {
      const child = spawn(process.execPath, ['-e', script, require.resolve('../plugins/aether/lib/worktrees.js'),
        args.runId, signal], { cwd: repo.dir, stdio: 'ignore' })
      exited = new Promise((resolve) => child.once('close', resolve))
      const deadline = Date.now() + 10000
      while (!fs.existsSync(signal) && Date.now() < deadline) {
        sleepSync(20)
      }
      contender = read(signal, 'utf8').trim()
    }
    return value
  })

  try {
    const result = ensure(repo.dir, args.runId, 'task-2')
    assert.match(contender, /merge lock.*retry/i)
    assert.equal(repo.git('-C', result.path, 'rev-parse', 'HEAD'), verified)
    assert.equal(fs.existsSync(path.join(result.path, 'src/t1/provisional.txt')), false)
    assert.equal(fs.existsSync(lock), false)
  } finally {
    fs.writeFileSync(release, '')
    await exited
  }
})

test('ensure creates a new unit when the integration lock is released after several waits', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  const lock = path.join(args.runDir, 'merging')
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, time: Date.now() }))
  const wait = t.mock.method(Atomics, 'wait', () => {
    if (wait.mock.callCount() === 3) fs.unlinkSync(lock)
    return 'timed-out'
  })
  const unit = ensure(repo.dir, args.runId, 'task-1')
  assert.ok(wait.mock.callCount() >= 3)
  assert.equal(unit.created, true)
  assert.equal(repo.git('-C', unit.path, 'rev-parse', 'HEAD'), args.integration.base)
})

test('ensure refuses prolonged contention before creating or salvaging a unit', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  const own = path.join(unit.path, 'src/t1/own.txt')
  fs.mkdirSync(path.dirname(own), { recursive: true })
  fs.writeFileSync(own, 'pending')
  const git = (...argv) => repo.git('-C', unit.path, ...argv)
  git('add', 'src/t1/own.txt')
  fs.writeFileSync(own, 'local')
  const head = git('rev-parse', 'HEAD')
  const lock = path.join(args.runDir, 'merging')
  const holder = JSON.stringify({ pid: process.pid, time: Date.now() })
  fs.writeFileSync(lock, holder)
  const wait = t.mock.method(Atomics, 'wait', () => {
    if (wait.mock.callCount() > 20) throw new Error('ensure waited too long')
    return 'timed-out'
  })

  for (const id of ['task-2', 'task-1']) {
    assert.throws(() => ensure(repo.dir, args.runId, id), /merge lock.*retry/i)
  }
  assert.equal(wait.mock.callCount(), 20)
  assert.equal(fs.readFileSync(lock, 'utf8'), holder)
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(git('show', ':src/t1/own.txt'), 'pending')
  assert.equal(fs.readFileSync(own, 'utf8'), 'local')
  assert.equal(repo.git('branch', '--list', `aether/${args.runId}/task-2`), '')
  assert.equal(fs.existsSync(path.join(path.dirname(unit.path), 'task-2')), false)
})

for (const state of ['new', 'existing', 'recreated']) {
  test(`ensure uses the verified snapshot after releasing the lock for a ${state} unit`, (t) => {
    const repo = makeRepo(t)
    const args = compile(repo, plan([task(1)]))
    const unit = state === 'new' ? null : ensure(repo.dir, args.runId, 'task-1')
    if (state === 'recreated') repo.git('worktree', 'remove', unit.path)
    const lock = path.join(args.runDir, 'merging')
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, time: Date.now() }))
    commitIn(repo, repo.dir, 'verified.txt', 'verified', 'integration succeeds')
    const verified = repo.git('rev-parse', 'HEAD')
    const wait = t.mock.method(Atomics, 'wait', () => {
      fs.unlinkSync(lock)
      return 'timed-out'
    })
    const remove = fs.rmSync
    const target = path.join(args.repoRoot, '.aether', 'worktrees', args.runId, 'task-1')
    t.mock.method(fs, 'rmSync', (file, options) => {
      remove(file, options)
      if (file === lock) {
        assert.equal(fs.existsSync(target), state === 'existing')
        if (state === 'existing') {
          assert.equal(repo.git('-C', target, 'rev-parse', 'HEAD'), args.integration.base)
        }
        commitIn(repo, repo.dir, 'later.txt', 'later', 'move integration after release')
      }
    })

    const result = ensure(repo.dir, args.runId, 'task-1')
    assert.equal(wait.mock.callCount(), 1)
    assert.equal(repo.git('-C', result.path, 'rev-parse', 'HEAD'), verified)
    assert.equal(fs.existsSync(path.join(result.path, 'later.txt')), false)
  })
}

test('ensure reports a conflict, aborts the merge and leaves the branch intact', (t) => {
  const repo = makeRepo(t)
  commitIn(repo, repo.dir, 'clash.txt', 'base\n', 'base')
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'clash.txt', 'unit\n', 'unit')
  const tip = repo.git('-C', unit.path, 'rev-parse', 'HEAD')
  const patch = path.join(args.repoRoot, '.aether', 'runs', args.runId, 'patches', 'task-1.patch')
  fs.mkdirSync(path.dirname(patch), { recursive: true })
  fs.writeFileSync(patch, 'saved patch\n')
  commitIn(repo, repo.dir, 'clash.txt', 'integration\n', 'integration')
  assert.deepEqual(ensure(repo.dir, args.runId, 'task-1').conflict, ['clash.txt'])
  assert.equal(repo.git('-C', unit.path, 'rev-parse', 'HEAD'), tip)
  assert.equal(repo.git('-C', unit.path, 'status', '--porcelain'), '')
  assert.equal(fs.readFileSync(patch, 'utf8'), 'saved patch\n')
})

test('a recreated worktree advances its stored branch', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/own.txt', 'own\n', 'own')
  repo.git('worktree', 'remove', unit.path)
  commitIn(repo, repo.dir, 'other.txt', 'other\n', 'other')
  const result = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(result.advanced, true)
  assert.equal(fs.readFileSync(path.join(result.path, 'src/t1/own.txt'), 'utf8'), 'own\n')
})

test('ensure keeps unit commits when the integration advances without conflict', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/own.txt', 'own\n', 'unit work')
  const tip = repo.git('-C', unit.path, 'rev-parse', 'HEAD')
  commitIn(repo, repo.dir, 'other.txt', 'other\n', 'integration work')
  assert.equal(ensure(repo.dir, args.runId, 'task-1').advanced, true)
  assert.equal(repo.git('-C', unit.path, 'merge-base', '--is-ancestor', tip, 'HEAD'), '')
  assert.equal(fs.readFileSync(path.join(unit.path, 'src/t1/own.txt'), 'utf8'), 'own\n')
})

test('ensure saves only owned work when an unrelated staged edit blocks the advance (#363)', (t) => {
  const repo = makeRepo(t)
  commitIn(repo, repo.dir, 'clash.txt', 'base\n', 'base')
  const args = compile(repo, plan([task(1)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  const git = (...argv) => repo.git('-C', unit.path, ...argv)
  fs.mkdirSync(path.join(unit.path, 'src/t1'), { recursive: true })
  fs.writeFileSync(path.join(unit.path, 'src/t1/own.txt'), 'own\n')
  fs.writeFileSync(path.join(unit.path, 'clash.txt'), 'staged\n')
  git('add', 'clash.txt')
  fs.writeFileSync(path.join(unit.path, 'clash.txt'), 'local\n')
  commitIn(repo, repo.dir, 'clash.txt', 'integration\n', 'integrate other work')

  const result = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(result.salvaged, true)
  assert.deepEqual(result.conflict, ['clash.txt'])
  assert.equal(git('show', 'HEAD:src/t1/own.txt'), 'own')
  assert.equal(git('show', 'HEAD:clash.txt'), 'base')
  assert.equal(git('show', ':clash.txt'), 'staged')
  assert.equal(fs.readFileSync(path.join(unit.path, 'clash.txt'), 'utf8'), 'local\n')
})

test('ensure reports a local change blocking integration without losing it', (t) => {
  const repo = makeRepo(t)
  commitIn(repo, repo.dir, 'clash.txt', 'base\n', 'base')
  const args = compile(repo, plan([task(1)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  const tip = repo.git('-C', unit.path, 'rev-parse', 'HEAD')
  fs.writeFileSync(path.join(unit.path, 'clash.txt'), 'local\n')
  commitIn(repo, repo.dir, 'clash.txt', 'integration\n', 'integration')
  assert.deepEqual(ensure(repo.dir, args.runId, 'task-1').conflict, ['clash.txt'])
  assert.equal(repo.git('-C', unit.path, 'rev-parse', 'HEAD'), tip)
  assert.equal(fs.readFileSync(path.join(unit.path, 'clash.txt'), 'utf8'), 'local\n')
})

test('ensure reports an untracked directory blocking an integration file', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  fs.mkdirSync(path.join(unit.path, 'obstacle'))
  fs.writeFileSync(path.join(unit.path, 'obstacle', 'local.txt'), 'keep\n')
  commitIn(repo, repo.dir, 'obstacle', 'integration\n', 'integration')
  assert.deepEqual(ensure(repo.dir, args.runId, 'task-1').conflict, ['obstacle/local.txt'])
  assert.equal(fs.readFileSync(path.join(unit.path, 'obstacle', 'local.txt'), 'utf8'), 'keep\n')
})

test('ensure advances with a local edit to a file changed only by the unit', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'unit.txt', 'unit\n', 'unit')
  fs.writeFileSync(path.join(unit.path, 'unit.txt'), 'local\n')
  commitIn(repo, repo.dir, 'other.txt', 'integration\n', 'integration')
  assert.equal(ensure(repo.dir, args.runId, 'task-1').advanced, true)
  assert.equal(fs.readFileSync(path.join(unit.path, 'unit.txt'), 'utf8'), 'local\n')
})

test('ensure reports a staged local change that blocks a divergent merge', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/own.txt', 'unit\n', 'unit')
  fs.writeFileSync(path.join(unit.path, 'staged.txt'), 'local\n')
  repo.git('-C', unit.path, 'add', 'staged.txt')
  commitIn(repo, repo.dir, 'other.txt', 'integration\n', 'integration')
  assert.deepEqual(ensure(repo.dir, args.runId, 'task-1').conflict, ['staged.txt'])
  assert.equal(repo.git('-C', unit.path, 'status', '--porcelain'), 'A  staged.txt')
})

test('ensure refuses ambiguous markers before saving staged or local work', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2), task(3)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  const head = repo.git('-C', unit.path, 'rev-parse', 'HEAD')
  const owned = path.join(unit.path, 'src/t1/a.js')
  fs.mkdirSync(path.dirname(owned), { recursive: true })
  fs.writeFileSync(owned, 'staged')
  repo.git('-C', unit.path, 'add', 'src/t1/a.js')
  fs.writeFileSync(owned, 'local')

  const dir = path.join(args.runDir, 'unverified')
  fs.mkdirSync(dir)
  const marker = path.join(dir, 'task-2.json')
  for (const records of [
    ['{'],
    [JSON.stringify({ commit: head })],
    [JSON.stringify({ before: head }), JSON.stringify({ before: head })],
  ]) {
    fs.writeFileSync(marker, records[0])
    if (records[1]) fs.writeFileSync(path.join(dir, 'task-3.json'), records[1])
    assert.throws(() => ensure(repo.dir, args.runId, 'task-1'), /unverified.*retry/i)
    assert.equal(repo.git('-C', unit.path, 'rev-parse', 'HEAD'), head)
    assert.equal(repo.git('-C', unit.path, 'show', ':src/t1/a.js'), 'staged')
    assert.equal(fs.readFileSync(owned, 'utf8'), 'local')
  }
})

test('ensure rejects a foreign second parent even when the merge subject names the unit', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, unit.path, 'src/t1/a.js', 'one\n', 'unit work')
  const before = repo.git('rev-parse', 'HEAD')
  repo.git('switch', '-c', 'foreign')
  commitIn(repo, repo.dir, 'foreign.txt', 'foreign\n', 'foreign work')
  repo.git('switch', 'feature/x')
  repo.git('merge', '--no-ff', '-m', `Merge ${unit.branch}`, 'foreign')
  const commit = repo.git('rev-parse', 'HEAD')
  assert.equal(repo.git('rev-parse', 'HEAD^2'), repo.git('rev-parse', 'foreign'))
  assert.notEqual(repo.git('rev-parse', 'HEAD^2'), repo.git('rev-parse', unit.branch))

  const marker = path.join(args.runDir, 'unverified', 'task-1.json')
  fs.mkdirSync(path.dirname(marker))
  const next = path.join(path.dirname(unit.path), 'task-2')
  for (const record of [{ before, commit: null }, { before, commit }, { commit }]) {
    const raw = JSON.stringify(record)
    fs.writeFileSync(marker, raw)
    assert.throws(() => ensure(repo.dir, args.runId, 'task-2'), /unverified.*retry/i)
    assert.equal(fs.existsSync(next), false)
    assert.equal(repo.git('for-each-ref', '--format=%(refname)', `refs/heads/aether/${args.runId}/task-2`), '')
    assert.equal(repo.git('rev-parse', 'HEAD'), commit)
    assert.equal(fs.readFileSync(marker, 'utf8'), raw)
  }
})

test('ensure rejects a tag that imitates a missing unit branch', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const branch = `aether/${args.runId}/task-1`
  const before = repo.git('rev-parse', 'HEAD')
  repo.git('switch', '-c', 'foreign')
  commitIn(repo, repo.dir, 'foreign.txt', 'foreign\n', 'foreign work')
  repo.git('switch', 'feature/x')
  repo.git('merge', '--no-ff', '-m', `Merge ${branch}`, 'foreign')
  repo.git('tag', `refs/heads/${branch}`, 'foreign')

  const commit = repo.git('rev-parse', 'HEAD')
  const marker = path.join(args.runDir, 'unverified', 'task-1.json')
  fs.mkdirSync(path.dirname(marker))
  fs.writeFileSync(marker, JSON.stringify({ before, commit }))
  assert.throws(() => ensure(repo.dir, args.runId, 'task-2'), /unverified.*retry/i)
  assert.equal(repo.git('for-each-ref', '--format=%(refname)', `refs/heads/aether/${args.runId}/task-2`), '')
})

test('ensure accepts valid markers after the merge unit advances', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2), task(3), task(4)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  const before = repo.git('rev-parse', 'HEAD')
  commitIn(repo, unit.path, 'src/t1/a.js', 'one\n', 'unit work')
  const { merged, commit } = merge(repo.dir, args.runId, 'task-1')
  assert.equal(merged, true)
  // The merged tip is now recorded in the unit ref's reflog.
  commitIn(repo, unit.path, 'src/t1/a.js', 'two\n', 'more unit work')

  const marker = path.join(args.runDir, 'unverified', 'task-1.json')
  fs.mkdirSync(path.dirname(marker))
  const records = [{ commit }, { before, commit: null }, { before, commit }]
  for (const [index, record] of records.entries()) {
    fs.writeFileSync(marker, JSON.stringify(record))
    const created = ensure(repo.dir, args.runId, `task-${index + 2}`)
    assert.equal(created.created, true)
    assert.equal(repo.git('-C', created.path, 'rev-parse', 'HEAD'), before)
  }
})

test('ensure retries when the marker is filled in during the snapshot', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const unit = ensure(repo.dir, args.runId, 'task-1')
  const before = repo.git('rev-parse', 'HEAD')
  commitIn(repo, unit.path, 'src/t1/a.js', 'one\n', 'unit work')
  const result = merge(repo.dir, args.runId, 'task-1')
  assert.equal(result.merged, true)

  const marker = path.join(args.runDir, 'unverified', 'task-1.json')
  fs.mkdirSync(path.dirname(marker))
  fs.writeFileSync(marker, JSON.stringify({ before, commit: null }))
  const lock = path.join(args.runDir, 'merging')
  const holder = JSON.stringify({ pid: process.pid, time: Date.now() })
  fs.writeFileSync(lock, holder)
  const read = fs.readFileSync
  let reads = 0
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    const contents = read(file, ...args)
    if (file === marker && ++reads === 1) {
      fs.writeFileSync(marker, JSON.stringify({ before, commit: result.commit }))
    }
    return contents
  })

  const created = ensure(repo.dir, args.runId, 'task-2')
  assert.equal(reads, 4)
  assert.equal(read(lock, 'utf8'), holder)
  assert.equal(repo.git('-C', created.path, 'rev-parse', 'HEAD'), before)
  assert.equal(repo.git('rev-parse', 'HEAD'), result.commit)
})
