'use strict'
// The Bash parser has a home of its own (spec 036 R12, #232 2): lib/bash-parse.js
// holds commandSegments, dropWrappers, nameOf and redirectTargets, guard.js
// requires and re-exports them, and continuity-posttool.js requires bash-parse.js.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const LIB = path.join(__dirname, '..', 'plugins', 'aether', 'lib')
const parse = require(path.join(LIB, 'bash-parse.js'))
const guard = require(path.join(LIB, 'guard.js'))

const plain = (segments) => segments.map((words) => [...words])

test('requiring bash-parse.js does not load guard.js', () => {
  const script = [
    `require(${JSON.stringify(path.join(LIB, 'bash-parse.js'))})`,
    'const hit = Object.keys(require.cache).some((p) => p.replace(/\\\\/g, "/").endsWith("lib/guard.js"))',
    'if (hit) { console.error("guard.js was loaded"); process.exit(1) }',
  ].join('; ')
  execFileSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), stdio: 'pipe' })
})

test('the four functions read a few command lines as the guard tests expect', () => {
  assert.deepEqual(plain(parse.commandSegments('a && b | c')), [['a'], ['b'], ['c']])
  assert.deepEqual(plain(parse.commandSegments('sudo env X=1 git push')), [['sudo', 'env', 'X=1', 'git', 'push']])
  assert.deepEqual(parse.dropWrappers(['sudo', 'env', 'X=1', 'git', 'push']), ['git', 'push'])
  assert.equal(parse.nameOf(parse.dropWrappers(['sudo', 'env', 'X=1', 'git', 'push'])[0]), 'git')
  assert.equal(parse.nameOf('/usr/bin/git'), 'git')
  assert.equal(parse.nameOf('git'), 'git')
  const [segment] = parse.commandSegments('echo x > f')
  assert.deepEqual([...segment], ['echo', 'x', '>', 'f'])
  assert.deepEqual(parse.redirectTargets(segment), ['f'])
})

test('redirectTargets reads >& redirections and skips file-descriptor duplications', () => {
  const [spaced] = parse.commandSegments('echo x >& f')
  assert.deepEqual(parse.redirectTargets(spaced), ['f'])
  const [attached] = parse.commandSegments('echo x >&f')
  assert.deepEqual(parse.redirectTargets(attached), ['f'])
  const [dup] = parse.commandSegments('echo x 2>&1')
  assert.deepEqual(parse.redirectTargets(dup), [])
  const [stderr] = parse.commandSegments('echo x >&2')
  assert.deepEqual(parse.redirectTargets(stderr), [])
})

test('guard.js still exports the same four names', () => {
  for (const name of ['commandSegments', 'dropWrappers', 'nameOf', 'redirectTargets']) {
    assert.equal(typeof guard[name], 'function', `guard.js exports ${name}`)
    assert.equal(guard[name], parse[name], `guard.js re-exports ${name} from bash-parse.js`)
  }
})

test('continuity-posttool.js no longer mentions guard.js', () => {
  const text = fs.readFileSync(path.join(LIB, 'continuity-posttool.js'), 'utf8')
  assert.equal(text.includes('guard.js'), false)
  assert.ok(text.includes("require('./bash-parse.js')"))
})

test('wrapperOutputs reads the destinations of GNU time options, and the words after them (#355)', () => {
  const D = '/home/u/.claude/settings.json'
  const cases = [
    [['-o', D, 'cat', 'x'], [D], ['cat', 'x']],
    [['-o' + D, 'cat', 'x'], [D], ['cat', 'x']],
    [['--output=' + D, 'cat', 'x'], [D], ['cat', 'x']],
    [['--output', D, 'cat', 'x'], [D], ['cat', 'x']],
    [['--out=' + D, 'cat', 'x'], [D], ['cat', 'x']],
    [['--outp', D, 'cat', 'x'], [D], ['cat', 'x']],
    [['--output-file=' + D, 'cat', 'x'], [D], ['cat', 'x']],
    [['--output-file', D, 'cat', 'x'], [D], ['cat', 'x']],
    [['--output-f', D, 'cat', 'x'], [D], ['cat', 'x']],
    [['-a', '-o', D, 'cat', 'x'], [D], ['cat', 'x']],
    [['-ao', D, 'cat', 'x'], [D], ['cat', 'x']],
    [['-p', 'cat', 'x'], [], ['cat', 'x']],
    [['-ap', 'cat', 'x'], [], ['cat', 'x']],
    [['-f', '%e', 'cat', 'x'], [], ['cat', 'x']],
    [['--', 'cat', 'x'], [], ['cat', 'x']],
  ]
  for (const [words, outputs, rest] of cases) {
    const got = parse.wrapperOutputs(words)
    assert.deepEqual(got.outputs, outputs, JSON.stringify(words))
    assert.deepEqual(got.rest, rest, JSON.stringify(words))
  }
})

test('dropWrappers takes the options of time and keeps its command, and the other wrappers are unchanged', () => {
  const D = '/home/u/.claude/settings.json'
  assert.deepEqual(parse.dropWrappers(['/usr/bin/time', '-o', D, 'cat', 'x']), ['cat', 'x'])
  assert.deepEqual(parse.dropWrappers(['time', '--output=' + D, 'cat', 'x']), ['cat', 'x'])
  assert.deepEqual(parse.dropWrappers(['nohup', '-p', 'cat', 'x']), ['cat', 'x'])
  assert.deepEqual(parse.dropWrappers(['command', '-v', 'cat']), ['cat'])
})
