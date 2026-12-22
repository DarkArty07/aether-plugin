'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const LAUNCHER = path.join(ROOT, 'plugins', 'aether-ext', 'launcher', 'aeth-ext')
const AETHER_LAUNCHER = path.join(ROOT, 'plugins', 'aether', 'launcher', 'aether-lead')

// A directory with fake commands. Each fake writes its name, its arguments and its environment to LOG.
function sandbox(names) {
  const dir = require('./helpers.js').tempDir(test, 'ext-launcher-')
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  const log = path.join(dir, 'log.txt')
  for (const name of names) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n{ echo "CMD:${name}"; for a in "$@"; do echo "ARG:$a"; done; env | sed 's/^/ENV:/'; } > "${log}"\n`, { mode: 0o755 })
  }
  return { dir, bin, log }
}
const run = (sb, env, args = []) =>
  spawnSync('/bin/sh', [LAUNCHER, ...args], { env: { PATH: `${sb.bin}:/usr/bin:/bin`, HOME: sb.dir, ...env }, encoding: 'utf8' })
const logged = (sb) => (fs.existsSync(sb.log) ? fs.readFileSync(sb.log, 'utf8').split('\n') : [])
const GOOD = { AETH_EXT_URL: 'https://ext.test/v1/messages', AETH_EXT_MODEL: 'ext-model' }

test('the launcher file is executable, starts with a shell line and names no router', () => {
  assert.ok(fs.statSync(LAUNCHER).mode & 0o111)
  const text = fs.readFileSync(LAUNCHER, 'utf8')
  assert.ok(text.startsWith('#!/bin/sh\n'))
  assert.doesNotMatch(text, /router/i)
})

test('a missing or empty AETH_EXT_URL stops with exit 2, names the variable and starts nothing', () => {
  for (const env of [{ AETH_EXT_MODEL: 'm' }, { AETH_EXT_URL: '', AETH_EXT_MODEL: 'm' }]) {
    const sb = sandbox(['aeth'])
    const r = run(sb, env)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /AETH_EXT_URL/)
    assert.deepEqual(logged(sb), [])
  }
})

test('a missing or empty AETH_EXT_MODEL stops with exit 2, names the variable and starts nothing', () => {
  for (const env of [{ AETH_EXT_URL: 'https://x/v1/messages' }, { AETH_EXT_URL: 'https://x/v1/messages', AETH_EXT_MODEL: '' }]) {
    const sb = sandbox(['aeth'])
    const r = run(sb, env)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /AETH_EXT_MODEL/)
    assert.deepEqual(logged(sb), [])
  }
})

test('with both variables it runs aeth with every argument, the mark and the irreversible guard on enforce', () => {
  const sb = sandbox(['aeth'])
  const r = run(sb, { ...GOOD, AETH_EXT_KEY: 'sk-ext-1' }, ['--resume', 'abc', '-p', 'two words'])
  assert.equal(r.status, 0)
  const lines = logged(sb)
  assert.ok(lines.includes('CMD:aeth'))
  assert.deepEqual(lines.filter((l) => l.startsWith('ARG:')), ['ARG:--resume', 'ARG:abc', 'ARG:-p', 'ARG:two words'])
  for (const want of ['ENV:AETH_EXT_SESSION=1', 'ENV:AETH_EXT_URL=https://ext.test/v1/messages', 'ENV:AETH_EXT_MODEL=ext-model', 'ENV:AETH_EXT_KEY=sk-ext-1', 'ENV:AETHER_IRREVERSIBLE=enforce']) {
    assert.ok(lines.includes(want), want)
  }
})

test('an AETHER_IRREVERSIBLE the shell already set is kept', () => {
  const sb = sandbox(['aeth'])
  run(sb, { ...GOOD, AETHER_IRREVERSIBLE: 'log' })
  assert.ok(logged(sb).includes('ENV:AETHER_IRREVERSIBLE=log'))
})

test('CLAUDE_CODE_ENABLE_AWAY_SUMMARY is forced to 0 whether unset or set in the shell', () => {
  const unset = sandbox(['aeth'])
  run(unset, GOOD)
  assert.ok(logged(unset).includes('ENV:CLAUDE_CODE_ENABLE_AWAY_SUMMARY=0'))
  const forced = sandbox(['aeth'])
  run(forced, { ...GOOD, CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '1' })
  assert.ok(logged(forced).includes('ENV:CLAUDE_CODE_ENABLE_AWAY_SUMMARY=0'))
})

test('ANTHROPIC_BASE_URL and the account credentials reach the next command as the shell left them, or stay absent', () => {
  const kept = { ANTHROPIC_BASE_URL: 'http://other.test:9/anthropic', ANTHROPIC_API_KEY: 'k1', ANTHROPIC_AUTH_TOKEN: 't2', CLAUDE_CODE_OAUTH_TOKEN: 'o3' }
  const sb = sandbox(['aeth'])
  run(sb, { ...GOOD, ...kept })
  const lines = logged(sb)
  for (const [k, v] of Object.entries(kept)) assert.ok(lines.includes(`ENV:${k}=${v}`), k)
  const bare = sandbox(['aeth'])
  run(bare, GOOD)
  const bareLines = logged(bare)
  for (const k of Object.keys(kept)) assert.equal(bareLines.some((l) => l.startsWith(`ENV:${k}=`)), false, k)
  assert.equal(bareLines.some((l) => l.startsWith('ENV:AETH_EXT_KEY=')), false)
})

test('it prefers aeth, falls back to aether-lead, and says what to install when there is neither', () => {
  const both = sandbox(['aeth', 'aether-lead'])
  run(both, GOOD)
  assert.ok(logged(both).includes('CMD:aeth'))
  const fallback = sandbox(['aether-lead'])
  run(fallback, GOOD)
  assert.ok(logged(fallback).includes('CMD:aether-lead'))
  const none = sandbox([])
  const r = run(none, GOOD)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /\/aether:setup/)
})

test("through the real aether launcher it opens the Lead session and passes the mark on", () => {
  const sb = sandbox(['claude'])
  fs.symlinkSync(AETHER_LAUNCHER, path.join(sb.bin, 'aeth'))
  const r = run(sb, GOOD, ['--plugin-dir', '/tmp/tree/plugins/aether-ext'])
  assert.equal(r.status, 0)
  const lines = logged(sb)
  assert.ok(lines.includes('CMD:claude'))
  const args = lines.filter((l) => l.startsWith('ARG:'))
  assert.ok(args.includes('ARG:--agent') && args.includes('ARG:aether:lead'))
  assert.ok(args.includes('ARG:--effort') && args.includes('ARG:xhigh'))
  assert.ok(args.includes('ARG:--permission-mode'))
  assert.deepEqual(args.slice(-2), ['ARG:--plugin-dir', 'ARG:/tmp/tree/plugins/aether-ext'])
  for (const want of ['ENV:AETH_EXT_SESSION=1', 'ENV:AETH_EXT_URL=https://ext.test/v1/messages', 'ENV:AETH_EXT_MODEL=ext-model', 'ENV:AETHER_IRREVERSIBLE=enforce']) {
    assert.ok(lines.includes(want), want)
  }
})

test('067 R11: la ayuda del lanzador (sus comentarios) nombra el 272000 de Astra junto al 200000 y no nombra el servicio', () => {
  const text = fs.readFileSync(LAUNCHER, 'utf8')
  const lines = text.split('\n')
  const at = lines.findIndex((l) => l.startsWith('#') && l.includes('AETH_EXT_CTX'))
  assert.ok(at >= 0, 'el comentario existe')
  const help = lines.slice(at, at + 4).join('\n')
  assert.match(help, /272000/)
  assert.match(help, /200000/)
  assert.doesNotMatch(text, /router/i)
})

test('only the external launcher disables prompt suggestions for its child (#367)', () => {
  for (const env of [GOOD, { ...GOOD, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'true' }]) {
    const sb = sandbox(['aeth'])
    assert.equal(run(sb, env).status, 0)
    assert.ok(logged(sb).includes('ENV:CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false'))
  }
})
