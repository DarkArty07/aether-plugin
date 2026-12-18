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
function cached(h, version, body, market = 'mkt') {
  const dir = path.join(h, 'config', 'plugins', 'cache', market, 'aether-ext', version, 'launcher')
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

const NAME = 'aeth-ext'
const OWN_STUB = `#!/bin/sh\n${MARKER}\necho old\n`
const writeFile = (file, text, mode = 0o755) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { mode })
}
// What a path holds, for the rule tests: nothing (null), a link with its target, a folder, or a file with its text.
function snapshot(file) {
  let stat
  try {
    stat = fs.lstatSync(file)
  } catch {
    return null
  }
  if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(file)}`
  if (stat.isDirectory()) return 'dir'
  return `file:${fs.readFileSync(file, 'utf8')}`
}

// The rules of replacement and of refusal of setup, as data. A row prepares the folders (and may return the PATH to
// use), runs the bin with its arguments and states its outcome. Exit 0 installs or replaces; 2 is a usage mistake and 3
// a file that is taken. A row with written false must leave the file it checks exactly as it found it.
const RULES = [
  { name: 'a free path gets the stub, not replaced', prepare: () => {}, status: 0, replaced: false, written: true },
  { name: 'an own stub is replaced in place', prepare: (h, dir) => writeFile(path.join(dir, NAME), OWN_STUB), status: 0, replaced: true, written: true },
  { name: '--check on an own stub says it would replace and changes nothing', prepare: (h, dir) => writeFile(path.join(dir, NAME), OWN_STUB), extra: ['--check'], status: 0, replaced: true, written: false },
  { name: '--check on a free path says it would install and changes nothing', prepare: () => {}, extra: ['--check'], status: 0, replaced: false, written: false },
  {
    name: 'a file whose marker is inside a line of other text is refused with exit 3',
    prepare: (h, dir) => writeFile(path.join(dir, NAME), '#!/bin/sh\necho "# aether-ext-setup stub"\n'),
    status: 3, replaced: false, written: false,
  },
  {
    name: 'a file whose marker line has leading spaces is refused with exit 3',
    prepare: (h, dir) => writeFile(path.join(dir, NAME), '#!/bin/sh\n  # aether-ext-setup stub\n'),
    status: 3, replaced: false, written: false,
  },
  {
    name: 'a stub over 64 KiB is not read as its own and is refused with exit 3',
    prepare: (h, dir) => writeFile(path.join(dir, NAME), `#!/bin/sh\n${MARKER}\n${'echo x\n'.repeat(12000)}`),
    status: 3, replaced: false, written: false,
  },
  {
    name: 'a link to a stub is not its own: refused with exit 3, and the link stays',
    prepare: (h, dir) => {
      writeFile(path.join(h, 'real', NAME), OWN_STUB)
      fs.mkdirSync(dir, { recursive: true })
      fs.symlinkSync(path.join(h, 'real', NAME), path.join(dir, NAME))
    },
    status: 3, replaced: false, written: false,
  },
  {
    name: 'a folder of that name is refused with exit 3',
    prepare: (h, dir) => fs.mkdirSync(path.join(dir, NAME), { recursive: true }),
    status: 3, replaced: false, written: false,
  },
  {
    name: 'an executable of that name elsewhere on the PATH stops it before it writes',
    prepare: (h) => {
      writeFile(path.join(h, 'other', NAME), '#!/bin/sh\necho theirs\n')
      return { PATH: `${path.join(h, 'other')}:/usr/bin:/bin` }
    },
    status: 3, replaced: false, written: false,
  },
  {
    name: 'a stub of this command elsewhere on the PATH does not stop it',
    prepare: (h) => {
      writeFile(path.join(h, 'other', NAME), OWN_STUB)
      return { PATH: `${path.join(h, 'other')}:/usr/bin:/bin` }
    },
    status: 0, replaced: false, written: true,
  },
  {
    name: 'a file of that name on the PATH that is not executable does not stop it',
    prepare: (h) => {
      writeFile(path.join(h, 'other', NAME), 'not run\n', 0o644)
      return { PATH: `${path.join(h, 'other')}:/usr/bin:/bin` }
    },
    status: 0, replaced: false, written: true,
  },
  {
    name: '--dir that is a file is a usage error with exit 2, and the file stays',
    prepare: (h) => writeFile(path.join(h, 'file'), 'x\n'),
    dir: (h) => path.join(h, 'file'),
    file: (h) => path.join(h, 'file'),
    status: 2, replaced: false, written: false,
  },
  {
    name: '--dir under a file is a usage error with exit 2, and nothing is made',
    prepare: (h) => writeFile(path.join(h, 'file'), 'x\n'),
    dir: (h) => path.join(h, 'file', 'bin'),
    file: (h) => path.join(h, 'file'),
    status: 2, replaced: false, written: false,
  },
  {
    name: 'an empty --dir is a usage error with exit 2',
    prepare: () => {},
    dir: () => '',
    file: (h) => path.join(h, 'bin', NAME),
    status: 2, replaced: false, written: false,
  },
]

for (const rule of RULES) {
  test(`setup: ${rule.name}`, () => {
    const h = home()
    const dir = rule.dir ? rule.dir(h) : path.join(h, 'bin')
    const file = rule.file ? rule.file(h) : path.join(dir, NAME)
    const env = rule.prepare(h, dir) || {}
    const before = snapshot(file)
    const r = setup(h, ['--dir', dir, ...(rule.extra || [])], env)
    assert.equal(r.status, rule.status, r.stderr)
    if (rule.status === 0) {
      assert.equal(r.json.replaced, rule.replaced)
      assert.equal(r.json.written, rule.written)
    }
    if (rule.written) assert.notEqual(snapshot(file), before)
    else assert.equal(snapshot(file), before)
  })
}

test('a file-system error that is not a SetupError ends with a one-line message and exit 1, no stack', () => {
  const h = home()
  const loop = path.join(h, 'loop')
  fs.symlinkSync(loop, loop)
  const r = setup(h, ['--dir', loop])
  assert.equal(r.status, 1)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /^aeth-ext-setup: [^\n]+\n$/)
  assert.doesNotMatch(r.stderr, /\n\s+at /)
})

test('newestLauncher and the stub pick the same file when two launchers have the same version: the lower name wins', () => {
  const h = home()
  cached(h, '0.10.0', 'echo "zeta $@"', 'zeta')
  const lower = cached(h, '0.10.0', 'echo "alpha $@"', 'alpha')
  const dir = path.join(h, 'bin')
  const installed = setup(h, ['--dir', dir])
  assert.equal(installed.status, 0, installed.stderr)
  assert.equal(installed.json.launcher, lower)
  assert.equal(installed.json.launcherVersion, '0.10.0')
  const r = spawnSync('/bin/sh', [path.join(dir, NAME), 'a'], { env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config') }, encoding: 'utf8' })
  assert.equal(r.stdout.trim(), 'alpha a')
})

test('067 R11: la línea de AETH_EXT_CTX de la habilidad nombra el 272000 de Astra sin quitar el 200000', () => {
  const skill = fs.readFileSync(path.join(PLUGIN, 'skills', 'setup', 'SKILL.md'), 'utf8')
  const line = skill.split('\n').find((l) => l.includes('`AETH_EXT_CTX`'))
  assert.ok(line, 'la línea existe')
  assert.ok(line.includes('272000'), line)
  assert.ok(line.includes('200000'), line)
})
