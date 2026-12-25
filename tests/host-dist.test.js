'use strict'

// Spec 074 task 13: the installers use only dist/ and a dry run writes nothing in the home folder, the Codex
// package is reproducible, each artifact's version agrees with its lock, and the evidence matrix declares no live
// capability without a recorded run. No model and no real host CLI is called.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const { after } = require('node:test')

// Registered while the file loads, so the shared folder outlives the test that fills it.
const shared = []
after(() => shared.splice(0).forEach((remove) => remove()))

const { tempDir } = require('./helpers.js')
const { sha256, walk, LOCK, ROOT } = require('../scripts/assemble.js')
const { pack } = require('../scripts/pack.js')

const HOSTS = ['agy', 'codex']
const read = (file) => fs.readFileSync(file, 'utf8')
const json = (file) => JSON.parse(read(file))

let built = null
function dist() {
  if (built) return built
  // Shared by the tests of this file: removed when the file ends, not with the test that built it.
  built = tempDir({ after: (remove) => shared.push(remove) }, 'aether-dist-')
  pack(built)
  return built
}

// A home nothing may touch and, on PATH, a stub of each host CLI that records its arguments.
function sandbox(t) {
  const home = tempDir(t, 'dist-home-')
  const bin = tempDir(t, 'dist-bin-')
  const log = path.join(bin, 'calls.log')
  for (const name of HOSTS) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> '${log}'\n`, { mode: 0o755 })
  }
  const out = path.join(tempDir(t, 'dist-out-'), 'dist')
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: home, AETHER_DIST: out }
  const calls = () => (fs.existsSync(log) ? read(log).trim().split('\n') : [])
  const install = (host, ...args) => spawnSync('bash', [path.join(ROOT, 'hosts', host, 'install.sh'), ...args], { env, encoding: 'utf8' })
  return { home, out, calls, install }
}

const sequence = {
  agy: (out) => [`agy plugin validate ${out}/agy --strict`, 'agy plugin uninstall aether-agy', `agy plugin install ${out}/agy`],
  codex: (out) => ['codex plugin remove aether-codex@aether-local', 'codex plugin marketplace remove aether-local',
    `codex plugin marketplace add ${out}/codex`, 'codex plugin add aether-codex@aether-local'],
}

for (const host of HOSTS) {
  test(`${host}: a dry run names the commands over dist/ only, runs no CLI and writes nothing in the home folder`, (t) => {
    const box = sandbox(t)
    const result = box.install(host, '--dry-run')
    assert.equal(result.status, 0, result.stderr)
    const commands = result.stdout.split('\n').filter((line) => line.startsWith(`${host} `))
    assert.deepEqual(commands, sequence[host](box.out))
    for (const word of commands.join(' ').split(' ').filter((w) => w.startsWith('/'))) assert.ok(word.startsWith(box.out + '/'), word)
    assert.deepEqual(box.calls(), [])
    assert.deepEqual(fs.readdirSync(box.home), [])
    assert.ok(fs.existsSync(path.join(box.out, host, LOCK)), 'the artifact was assembled and checked')
  })

  test(`${host}: an install runs that sequence, over an earlier install of the same names`, (t) => {
    const box = sandbox(t)
    const result = box.install(host)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(box.calls(), sequence[host](box.out))
  })

  test(`${host}: an unknown option stops before anything`, (t) => {
    const box = sandbox(t)
    assert.equal(box.install(host, '--force').status, 2)
    assert.deepEqual(box.calls(), [])
    assert.equal(fs.existsSync(box.out), false)
  })

  test(`${host}: without AETHER_DIST the installer works in dist/ of the clone, and it is not shipped in the artifact`, () => {
    assert.match(read(path.join(ROOT, 'hosts', host, 'install.sh')), /\$\{AETHER_DIST:-\$repo\/dist\}/)
    assert.equal(fs.existsSync(path.join(dist(), host, 'install.sh')), false)
  })

  test(`${host}: the version of the artifact agrees between its manifest, its lock and host.json`, () => {
    const out = path.join(dist(), host)
    const declared = json(path.join(ROOT, 'hosts', host, 'host.json'))
    const lock = json(path.join(out, LOCK))
    assert.equal(json(path.join(out, declared.manifest.path)).version, lock.version)
    assert.equal(lock.version, declared.version)
    assert.equal(lock.core.version, json(path.join(ROOT, 'plugins', 'aether', '.claude-plugin', 'plugin.json')).version)
    assert.match(lock.core.commit, /^[0-9a-f]{40}$/)
    for (const [file, hash] of Object.entries(lock.core.files)) assert.equal(sha256(fs.readFileSync(path.join(ROOT, 'plugins', 'aether', file))), hash, file)
    for (const [file, hash] of Object.entries(lock.files)) assert.equal(sha256(fs.readFileSync(path.join(out, file))), hash, file)
  })
}

test('the Codex package and its SHA-256 are the same from two builds, and hold the artifact', (t) => {
  const [first, second] = [dist(), tempDir(t, 'dist-again-')]
  // A later time on the sources must not enter the package.
  pack(second)
  fs.utimesSync(path.join(second, 'codex', LOCK), new Date(), new Date(Date.now() + 60000))
  pack(second)
  for (const name of ['codex.tar.gz', 'codex.tar.gz.sha256']) {
    assert.ok(fs.readFileSync(path.join(first, name)).equals(fs.readFileSync(path.join(second, name))), name)
  }
  assert.equal(read(path.join(first, 'codex.tar.gz.sha256')), `${sha256(fs.readFileSync(path.join(first, 'codex.tar.gz')))}  codex.tar.gz\n`)
  const unpacked = tempDir(t, 'dist-unpacked-')
  execFileSync('tar', ['-xzf', path.join(first, 'codex.tar.gz'), '-C', unpacked])
  const inside = path.join(unpacked, 'aether-codex')
  assert.deepEqual(walk(inside), walk(path.join(first, 'codex')))
  for (const file of walk(inside)) {
    assert.ok(fs.readFileSync(path.join(inside, file)).equals(fs.readFileSync(path.join(first, 'codex', file))), file)
    assert.equal(fs.statSync(path.join(inside, file)).mode & 0o111, fs.statSync(path.join(first, 'codex', file)).mode & 0o111, file)
  }
})

test('npm run assemble builds both artifacts and the package', () => {
  assert.equal(json(path.join(ROOT, 'package.json')).scripts.assemble, 'node scripts/pack.js')
})

// The rows of the table under a heading, as arrays of cells, without the header and its rule.
function table(text, heading) {
  const from = text.indexOf(`\n## ${heading}\n`)
  assert.notEqual(from, -1, heading)
  const body = text.slice(from + heading.length + 5).split('\n## ')[0]
  return body.split('\n').filter((line) => line.startsWith('|')).slice(2).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
}

test('the evidence matrix marks every capability of each host, and declares none live without a recorded run', () => {
  const page = read(path.join(ROOT, 'docs', 'guide', 'hosts.md'))
  const matrix = table(page, 'Evidence matrix')
  const runs = table(page, 'Recorded live runs').filter((row) => fs.existsSync(path.join(ROOT, row.at(-1).replaceAll('`', ''))))
  assert.ok(matrix.length >= 10)
  for (const [capability, ...cells] of matrix) {
    assert.equal(cells.length, 4, capability)
    for (const [index, value] of cells.slice(0, 3).entries()) {
      assert.match(value, /^(live|offline|unverified)$/, `${capability}: ${value}`)
      const host = ['claude', 'agy', 'codex'][index]
      if (value === 'live') assert.ok(runs.some((row) => row[0] === host && row[1] === capability), `${capability}: ${host} is live with no recorded run`)
    }
  }
})
