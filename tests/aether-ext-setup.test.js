'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const PLUGIN = path.join(ROOT, 'plugins', 'aether-ext')
const BIN = path.join(PLUGIN, 'bin', 'aeth-ext-setup')
const MARKER = '# aether-ext-setup stub'

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-setup-'))
  fs.mkdirSync(path.join(dir, 'config'))
  return dir
}
function setup(h, args = [], extraEnv = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config'), ...extraEnv },
    encoding: 'utf8',
  })
  let json = null
  try { json = JSON.parse(r.stdout) } catch { /* the failures print no JSON */ }
  return { ...r, json }
}
function cached(h, version, body) {
  const dir = path.join(h, 'config', 'plugins', 'cache', 'mkt', 'aether-ext', version, 'launcher')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'aeth-ext'), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return path.join(dir, 'aeth-ext')
}

test('the bin and the stub are executable files, and the stub keeps the marker on its second line', () => {
  assert.ok(fs.statSync(BIN).mode & 0o111)
  const h = home()
  const r = setup(h, ['--dir', path.join(h, 'bin')])
  assert.equal(r.status, 0, r.stderr)
  const stub = path.join(h, 'bin', 'aeth-ext')
  assert.ok(fs.statSync(stub).mode & 0o111)
  const lines = fs.readFileSync(stub, 'utf8').split('\n')
  assert.equal(lines[0], '#!/bin/sh')
  assert.equal(lines[1], MARKER)
})

test('a free path gets the stub, the folder is created, and the JSON says where and how to put it on the PATH', () => {
  const h = home()
  const dir = path.join(h, 'new', 'bin')
  const r = setup(h, ['--dir', dir])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.path, path.join(dir, 'aeth-ext'))
  assert.equal(r.json.dir, dir)
  assert.equal(r.json.onPath, false)
  assert.equal(r.json.replaced, false)
  assert.equal(r.json.written, true)
  assert.equal(r.json.launcher, null)
  assert.equal(r.json.launcherVersion, null)
  assert.match(r.json.shellHint, new RegExp(`export PATH="${dir}:\\$PATH"`))
  assert.match(r.json.shellHint, new RegExp(`fish_add_path ${dir}`))
  assert.equal(setup(h, ['--dir', dir], { PATH: `${dir}:/usr/bin:/bin` }).json.onPath, true)
})

test('running it again replaces its own stub in place', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'aeth-ext'), `#!/bin/sh\n${MARKER}\necho old\n`, { mode: 0o755 })
  const r = setup(h, ['--dir', dir])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.replaced, true)
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'aeth-ext'), 'utf8'), /echo old/)
})

test('a file of that name that is not its own stays untouched and ends with exit 3', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'aeth-ext'), '#!/bin/sh\necho mine\n', { mode: 0o755 })
  const r = setup(h, ['--dir', dir])
  assert.equal(r.status, 3)
  assert.match(r.stderr, new RegExp(path.join(dir, 'aeth-ext').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(fs.readFileSync(path.join(dir, 'aeth-ext'), 'utf8'), '#!/bin/sh\necho mine\n')
})

test('a command of that name elsewhere on the PATH, not its own, stops it before it writes', () => {
  const h = home()
  const other = path.join(h, 'other')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'aeth-ext'), '#!/bin/sh\necho theirs\n', { mode: 0o755 })
  const dir = path.join(h, 'bin')
  const r = setup(h, ['--dir', dir], { PATH: `${other}:/usr/bin:/bin` })
  assert.equal(r.status, 3)
  assert.equal(fs.existsSync(path.join(dir, 'aeth-ext')), false)
})

test('--check writes nothing and applies the same rules', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  const r = setup(h, ['--dir', dir, '--check'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.written, false)
  assert.equal(fs.existsSync(dir), false)
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'aeth-ext'), 'not a stub\n', { mode: 0o755 })
  assert.equal(setup(h, ['--dir', dir, '--check']).status, 3)
})

test('an unknown option is a usage error with exit 2', () => {
  const h = home()
  const r = setup(h, ['--name', 'other'])
  assert.equal(r.status, 2)
  assert.equal(fs.existsSync(path.join(h, '.local')), false)
})

test('the default folder is ~/.local/bin', () => {
  const h = home()
  const r = setup(h)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.path, path.join(h, '.local', 'bin', 'aeth-ext'))
})

test('--dir with a leading ~ is expanded to HOME, quoted or not, and ~ alone is HOME: no folder named ~ appears under the cwd', () => {
  const h = home()
  const run = (dir) => {
    const r = spawnSync(process.execPath, [BIN, '--dir', dir], {
      cwd: h,
      env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config') },
      encoding: 'utf8',
    })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout)
  }
  assert.equal(run('~/x').dir, path.join(h, 'x'))
  assert.equal(fs.existsSync(path.join(h, 'x', 'aeth-ext')), true)
  assert.equal(run('~').dir, h)
  assert.equal(fs.existsSync(path.join(h, '~')), false)
})

test('the stub runs the newest installed launcher by version, with every argument, and ignores a folder that is not a release', () => {
  const h = home()
  cached(h, '0.9.0', 'echo "v0.9.0 $@"')
  const newest = cached(h, '0.10.0', 'echo "v0.10.0 $@"')
  cached(h, 'abc123def456', 'echo "hash $@"')
  const dir = path.join(h, 'bin')
  const installed = setup(h, ['--dir', dir])
  assert.equal(installed.json.launcher, newest)
  assert.equal(installed.json.launcherVersion, '0.10.0')
  const r = spawnSync('/bin/sh', [path.join(dir, 'aeth-ext'), 'a', 'b c'], { env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config') }, encoding: 'utf8' })
  assert.equal(r.stdout.trim(), 'v0.10.0 a b c')
})

test('the stub with no installed launcher says how to install it and exits with 1', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  setup(h, ['--dir', dir])
  const r = spawnSync('/bin/sh', [path.join(dir, 'aeth-ext')], { env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config') }, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /\/aether-ext:setup/)
})

test('the skill is for the owner only, runs the bin, lists the variables and the shells, and names no router', () => {
  const skill = fs.readFileSync(path.join(PLUGIN, 'skills', 'setup', 'SKILL.md'), 'utf8')
  assert.match(skill, /^---\n[\s\S]*?\nname: setup\n[\s\S]*?\n---\n/)
  assert.match(skill, /disable-model-invocation: true/)
  assert.match(skill, /aeth-ext-setup/)
  for (const name of ['AETH_EXT_URL', 'AETH_EXT_MODEL', 'AETH_EXT_KEY', 'AETH_EXT_CTX']) assert.ok(skill.includes(name), name)
  for (const shell of ['bash', 'zsh', 'fish']) assert.ok(skill.includes(shell), shell)
  assert.doesNotMatch(skill, /router/i)
})
