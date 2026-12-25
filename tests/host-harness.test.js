'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { fakeCli, helpFile } = require('./hosts/harness.js')
const { quotaRefusal } = require('../plugins/aether/lib/quota-refusal.js')

// Runs `name` as the code under test would: by name, with the harness's environment and nothing else.
const call = (fake, name, args, options = {}) => spawnSync(name, args, { encoding: 'utf8', env: fake.env(), ...options })

test('the captured help names its version and holds only what the command printed', () => {
  for (const name of ['claude', 'codex', 'agy']) {
    const { file, version } = helpFile(name)
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(text.startsWith(`$ ${name} --version\n`), name)
    assert.ok(text.split('[exit 0]')[0].includes(version), `${name}: the file's name carries the captured version`)
    assert.equal(/\/home\/|\/tmp\//.test(text), false, `${name}: no path of the machine that captured it`)
  }
})

test('the flags of the real CLI pass, per subcommand', () => {
  const agy = fakeCli('agy', { json: { response: 'ok' } })
  const r = call(agy, 'agy', ['-p', 'hi', '--agent', 'aether-judge', '--model', 'm', '--output-format', 'json', '--dangerously-skip-permissions'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), { response: 'ok' })

  const codex = fakeCli('codex', { stdout: 'done\n' })
  const e = call(codex, 'codex', ['exec', '--model=m', '--output-schema', 'schema.json', '--skip-git-repo-check', '-'])
  assert.equal(e.status, 0, e.stderr)
  assert.equal(e.stdout, 'done\n')
  assert.equal(call(codex, 'codex', ['--version']).status, 0)
})

test('a flag the captured help does not declare fails the call, and it is recorded', () => {
  for (const [name, args, flag] of [
    ['agy', ['-p', 'hi', '--max-turns', '3'], '--max-turns'],
    // A flag of `codex exec` is not a flag of `codex exec resume`, nor the reverse.
    ['codex', ['exec', 'resume', '--output-schema-x', 'f'], '--output-schema-x'],
    ['claude', ['-p', 'hi', '--no-such-flag=1'], '--no-such-flag'],
  ]) {
    const fake = fakeCli(name, { stdout: 'never\n' })
    const r = call(fake, name, args)
    assert.equal(r.status, 2, `${name}: ${r.stdout}${r.stderr}`)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, new RegExp(`unknown flag: ${flag}`))
    assert.deepEqual(fake.calls()[0].rejected, [flag])
  }
})

test('the script gives a structured answer, a quota refusal and a timeout, in order', () => {
  const agy = fakeCli('agy', [{ json: { verdict: 'approve' } }, { quota: true }, { timeout: true }])
  assert.deepEqual(JSON.parse(call(agy, 'agy', ['-p', 'one']).stdout), { verdict: 'approve' })
  const refused = call(agy, 'agy', ['-p', 'two'])
  assert.equal(refused.status, 1)
  assert.deepEqual(quotaRefusal(refused.stderr), { resetMs: 2 * 3600 * 1000 })
  const hung = call(agy, 'agy', ['-p', 'three'], { timeout: 1500 })
  assert.equal(hung.error && hung.error.code, 'ETIMEDOUT')
  assert.equal(agy.calls().length, 3)
})

test('calls() keeps the order, the folder, the arguments and stdin', (t) => {
  const codex = fakeCli('codex', {})
  const first = tempDir(t)
  const second = tempDir(t)
  call(codex, 'codex', ['exec', '-'], { cwd: first, input: 'prompt one' })
  call(codex, 'codex', ['exec', '--json', '-'], { cwd: second, input: 'prompt two' })
  assert.deepEqual(codex.calls().map((c) => [c.argv, c.cwd, c.stdin]), [
    [['exec', '-'], first, 'prompt one'],
    [['exec', '--json', '-'], second, 'prompt two'],
  ])
  assert.equal(codex.calls()[0].env.PATH, codex.binDir)
})

test('no call reaches a real CLI: PATH holds only the fakes and the system tools', () => {
  const agy = fakeCli('agy', {})
  const both = fakeCli('codex', {}, { binDir: agy.binDir })
  assert.deepEqual(Object.keys(agy.env()).sort(), ['HOME', 'PATH'])
  assert.deepEqual(agy.env().PATH.split(path.delimiter), [agy.binDir])
  assert.deepEqual(fs.readdirSync(agy.binDir).filter((f) => !/\.(json|jsonl)$/.test(f)).sort(), ['agy', 'bash', 'codex', 'env', 'git', 'node', 'sh'])
  // claude is installed on this kind of machine and has no fake here: by name it must not be found.
  const r = call(both, 'claude', ['--version'])
  assert.equal(r.error && r.error.code, 'ENOENT')
  assert.equal(call(agy, 'git', ['--version']).status, 0)
})
