'use strict'

// The assembler and rules V1 to V8 (spec 074 plan §4, task 4), on a toy host in a temporary tree: for each rule one
// case that breaks it and one that keeps it. The last tests assemble the real core.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { assemble, findSection, walk, sha256, LOCK } = require('../scripts/assemble.js')
const { checkArtifact } = require('../scripts/validate.js')

const REPO = path.join(__dirname, '..')
const CORE_JSON = JSON.parse(fs.readFileSync(path.join(REPO, 'hosts', 'core.json'), 'utf8'))
const SKILL = '# S\n\nRun it in Claude Code.\n\n## Tools\n\nThe original tools.\n\n```\n## not a heading\n```\n\n## Keep\n\nClaude Code keeps this.\n'
const SECTION = findSection(SKILL, '## Tools').text

function write(root, file, content) {
  const target = path.join(root, file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
}

const HOST = () => ({
  id: 'toy',
  version: '1.0.0',
  manifest: { path: 'plugin.json', allowedKeys: ['name', 'version'], marketplace: 'market.json' },
  files: ['plugin.json', 'market.json', 'hooks/**', 'lib/host/toy.js', 'config/a.json'],
  text: {
    terms: { 'Claude Code': 'Toy CLI' },
    sections: [{ file: 'skills/s/SKILL.md', heading: '## Tools', sha256: sha256(SECTION), with: 'text/tools.md' }],
  },
})

// A repository with a small core and the adapter of a toy host, and `build()`, which assembles it.
function toy(t, change = (host) => host) {
  const root = tempDir(t, 'aether-toy-')
  const core = (file, content) => write(root, `plugins/aether/${file}`, content)
  const own = (file, content) => write(root, `hosts/toy/${file}`, content)
  core('.claude-plugin/plugin.json', { name: 'aether', version: '9.9.9' })
  core('lib/x.js', "'use strict'\nmodule.exports = require('./y.js')\n")
  core('lib/y.js', "'use strict'\nmodule.exports = 1\n")
  core('bin/aether-toy', "#!/usr/bin/env node\nrequire('../lib/x.js')\n")
  fs.chmodSync(path.join(root, 'plugins/aether/bin/aether-toy'), 0o755)
  core('config/a.json', { a: 1 })
  core('skills/s/SKILL.md', SKILL)
  core('LICENSE', 'license\n')
  core('hooks/hooks.json', { claudeOnly: true })
  write(root, 'hosts/core.json', { ...CORE_JSON, terms: { claude: ['Claude Code'], toy: ['Toy CLI'], other: ['Other CLI'] } })
  const host = change(HOST())
  own('host.json', host)
  own('plugin.json', { name: 'aether-toy', version: '1.0.0' })
  own('market.json', { plugins: [{ name: 'aether-toy', source: './' }] })
  own('hooks/hooks.json', { hooks: { PreToolUse: [{ command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/h.js"' }, { command: 'node ./h.js --flag' }] } })
  own('hooks/h.js', "require('../lib/x.js')\n")
  own('lib/host/toy.js', "'use strict'\nmodule.exports = {}\n")
  own('text/tools.md', '## Tools\n\nThe toy tools.\n')
  const out = path.join(tempDir(t, 'aether-out-'), 'toy')
  const build = () => assemble('toy', out, { root })
  const problems = () => checkArtifact(out, 'toy', { root })
  return { root, out, core, own, build, problems, read: (file) => fs.readFileSync(path.join(out, file), 'utf8') }
}

const rules = (problems) => [...new Set(problems.map((p) => p.rule))].sort()

test('a clean toy artifact keeps V1 to V8: core byte for byte, texts rewritten, host.json and lock', (t) => {
  const h = toy(t)
  const { files, lock } = h.build()
  assert.deepEqual(h.problems(), [])
  assert.equal(h.read('lib/y.js'), "'use strict'\nmodule.exports = 1\n")
  assert.equal(h.read('skills/s/SKILL.md'), '# S\n\nRun it in Toy CLI.\n\n## Tools\n\nThe toy tools.\n## Keep\n\nToy CLI keeps this.\n')
  assert.deepEqual(files, [
    'LICENSE', 'bin/aether-toy', 'config/a.json', 'hooks/h.js', 'hooks/hooks.json', 'host.json', 'lib/host/toy.js',
    'lib/x.js', 'lib/y.js', 'market.json', 'plugin.json', 'skills/s/SKILL.md',
  ])
  assert.equal(fs.statSync(path.join(h.out, 'bin/aether-toy')).mode & 0o777, 0o755)
  assert.deepEqual([lock.host, lock.version, lock.core.version, lock.core.commit], ['toy', '1.0.0', '9.9.9', null])
  assert.equal(lock.core.files['lib/y.js'], sha256("'use strict'\nmodule.exports = 1\n"))
})

test('assembling twice gives the same hashes, also over an earlier artifact', (t) => {
  const h = toy(t)
  const first = h.build().lock
  const bytes = () => walk(h.out).map((file) => [file, sha256(fs.readFileSync(path.join(h.out, file)))])
  const before = bytes()
  write(h.out, 'left-over.txt', 'from an older build')
  assert.deepEqual(h.build().lock, first)
  assert.deepEqual(bytes(), before)
})

test('a folder with files that is not an artifact is never emptied', (t) => {
  const h = toy(t)
  write(h.out, 'mine.txt', 'keep')
  assert.throws(() => h.build(), /nothing was written/)
  assert.equal(h.read('mine.txt'), 'keep')
})

test('V1: one byte changed in a core file is found; a declared data replacement is not a change', (t) => {
  const broken = toy(t)
  broken.build()
  fs.writeFileSync(path.join(broken.out, 'lib/y.js'), "'use strict'\nmodule.exports = 2\n")
  assert.deepEqual(broken.problems().filter((p) => p.rule === 'V1').map((p) => p.path), ['lib/y.js'])

  const kept = toy(t, (host) => ({ ...host, overrides: ['config/a.json'] }))
  kept.own('config/a.json', { a: 'toy' })
  kept.build()
  assert.deepEqual(kept.problems(), [])
  assert.equal(JSON.parse(kept.read('config/a.json')).a, 'toy')
})

test('V2: an adapter file on the path of a core file is refused, declared or not; only data can be replaced', (t) => {
  const copied = toy(t, (host) => ({ ...host, files: [...host.files, 'lib/x.js'] }))
  copied.build()
  copied.own('lib/x.js', "'use strict'\n")
  assert.deepEqual(copied.problems().filter((p) => p.rule === 'V2').map((p) => p.path), ['lib/x.js'])
  assert.throws(() => copied.build(), /V2 lib\/x\.js/)

  const code = toy(t, (host) => ({ ...host, files: [...host.files, 'lib/x.js'], overrides: ['lib/x.js'] }))
  code.own('lib/x.js', "'use strict'\n")
  assert.throws(() => code.build(), /V2 lib\/x\.js: only data/)

  const loose = toy(t)
  loose.own('notes.txt', 'undeclared')
  assert.throws(() => loose.build(), /V2 notes\.txt/)

  const kept = toy(t, (host) => ({ ...host, overrides: ['config/a.json'] }))
  kept.own('config/a.json', { a: 2 })
  kept.build()
  assert.deepEqual(kept.problems(), [])
})

test('V3: an adapter has no workflow and no Python orchestration; its own scripts are fine', (t) => {
  for (const file of ['run.py', 'design.workflow.js', 'workflows/run.js']) {
    const h = toy(t, (host) => ({ ...host, files: [...host.files, file] }))
    h.build()
    h.own(file, '')
    assert.deepEqual(h.problems().filter((p) => p.rule === 'V3').map((p) => p.path), [file])
    assert.throws(() => h.build(), /V3/)
  }
  const kept = toy(t, (host) => ({ ...host, files: [...host.files, 'worker.js'] }))
  kept.own('worker.js', "require('./lib/x.js')\n")
  kept.build()
  assert.deepEqual(kept.problems(), [])
})

test('V4: a replaced section that changed or vanished fails; a change elsewhere in the text does not', (t) => {
  for (const [from, to] of [['The original tools.', 'New tools.'], ['## Tools', '## Tooling']]) {
    const h = toy(t)
    h.build()
    h.core('skills/s/SKILL.md', SKILL.replace(from, to))
    assert.deepEqual(rules(h.problems()).includes('V4'), true, to)
    assert.throws(() => h.build(), /V4 skills\/s\/SKILL\.md/)
  }
  const kept = toy(t)
  kept.core('skills/s/SKILL.md', SKILL.replace('keeps this.', 'keeps that.'))
  kept.build()
  assert.deepEqual(kept.problems(), [])
  assert.match(kept.read('skills/s/SKILL.md'), /keeps that/)
})

test('V5: a require or a hook command with no target is found, from the folder it runs in', (t) => {
  const required = toy(t)
  required.core('lib/x.js', "'use strict'\nmodule.exports = require('./nope.js')\n")
  required.build()
  assert.deepEqual(required.problems().map((p) => [p.rule, p.path]), [['V5', 'lib/x.js']])

  const split = toy(t)
  split.core('lib/z.mjs', "import {\n  a,\n} from './gone.mjs'\n")
  split.build()
  assert.deepEqual(split.problems().map((p) => [p.rule, p.path]), [['V5', 'lib/z.mjs']])

  for (const command of ['node ./gone.js', 'node "${CLAUDE_PLUGIN_ROOT}/bin/gone"', 'node /usr/lib/outside.js', 'node ../../h.js']) {
    const h = toy(t)
    h.own('hooks/hooks.json', { hooks: [{ command }] })
    h.build()
    assert.deepEqual(h.problems().map((p) => [p.rule, p.path]), [['V5', 'hooks/hooks.json']], command)
  }

  const kept = toy(t, (host) => ({ ...host, hookCwd: 'root', rootVariables: ['PLUGIN_ROOT'] }))
  kept.own('hooks/hooks.json', { hooks: [{ command: 'node hooks/h.js && node "$PLUGIN_ROOT/bin/aether-toy"' }] })
  kept.build()
  assert.deepEqual(kept.problems(), [])
})

test('V6: the manifest keeps to the allowed keys and versions, and the marketplace offers that plugin', (t) => {
  const cases = {
    'a key that is not allowed': ['plugin.json', { name: 'aether-toy', version: '1.0.0', hooks: './x' }],
    'another version': ['plugin.json', { name: 'aether-toy', version: '0.9.0' }],
    'no plugin of that name': ['market.json', { plugins: [{ name: 'other', source: './' }] }],
    'a source outside': ['market.json', { plugins: [{ name: 'aether-toy', source: { path: '../x' } }] }],
  }
  for (const [name, [file, content]] of Object.entries(cases)) {
    const h = toy(t)
    h.own(file, content)
    h.build()
    assert.deepEqual(h.problems().map((p) => p.rule), ['V6'], name)
  }
  const kept = toy(t)
  kept.own('market.json', { plugins: [{ name: 'aether-toy', source: { source: 'local', path: './' } }] })
  kept.build()
  assert.deepEqual(kept.problems(), [])
})

test('V7: a term of another host fails unless the adapter says why', (t) => {
  const unmapped = toy(t, (host) => ({ ...host, text: { ...host.text, terms: {} } }))
  unmapped.build()
  assert.deepEqual(unmapped.problems().map((p) => [p.rule, p.path]), [['V7', 'skills/s/SKILL.md']])

  const own = toy(t)
  own.own('hooks/h.js', "// for Other CLI\nrequire('../lib/x.js')\n")
  own.build()
  assert.deepEqual(own.problems().map((p) => [p.rule, p.path]), [['V7', 'hooks/h.js']])

  const excused = (reason) => toy(t, (host) => ({ ...host, text: { ...host.text, terms: {} }, exceptions: [{ path: 'skills/**', term: 'Claude Code', reason }] }))
  const bare = excused('')
  bare.build()
  assert.deepEqual(rules(bare.problems()), ['V7'])
  const kept = excused('the text compares both hosts')
  kept.build()
  assert.deepEqual(kept.problems(), [])
})

test('V8: the lock matches the version and the contents, and the core it was taken from', (t) => {
  const cases = {
    version: (h) => {
      const lock = JSON.parse(h.read(LOCK))
      write(h.out, LOCK, { ...lock, version: '2.0.0' })
    },
    'an added file': (h) => write(h.out, 'extra.txt', 'x'),
    'a removed file': (h) => fs.rmSync(path.join(h.out, 'LICENSE')),
    'a core changed afterwards': (h) => h.core('LICENSE', 'another\n'),
    'no lock': (h) => fs.rmSync(path.join(h.out, LOCK)),
  }
  for (const [name, break_] of Object.entries(cases)) {
    const h = toy(t)
    h.build()
    assert.deepEqual(h.problems(), [], name)
    break_(h)
    assert.equal(rules(h.problems()).includes('V8'), true, name)
  }
})

// The real core with a toy adapter: the list of hosts/core.json has to close by itself.
function realCore(t) {
  const root = tempDir(t, 'aether-real-')
  fs.cpSync(path.join(REPO, 'plugins', 'aether'), path.join(root, 'plugins', 'aether'), { recursive: true })
  write(root, 'hosts/core.json', CORE_JSON)
  write(root, 'hosts/toy/host.json', { id: 'toy', version: '1.0.0', manifest: { path: 'plugin.json' }, files: ['plugin.json', 'lib/host/toy.js'] })
  write(root, 'hosts/toy/plugin.json', { name: 'aether-toy', version: '1.0.0' })
  write(root, 'hosts/toy/lib/host/toy.js', "'use strict'\nmodule.exports = { ...require('./claude.js'), id: 'toy' }\n")
  return root
}

test('the real core assembles, closes (V5), loads the port of its host, and leaves the Claude marketplace alone', (t) => {
  const marketplace = path.join(REPO, '.claude-plugin', 'marketplace.json')
  const before = fs.readFileSync(marketplace, 'utf8')
  const root = realCore(t)
  const out = path.join(tempDir(t, 'aether-real-out-'), 'toy')
  const { files } = assemble('toy', out, { root })
  // V7 is the term map of each real adapter, which this toy one does not have.
  assert.deepEqual(checkArtifact(out, 'toy', { root }).filter((p) => p.rule !== 'V7'), [])
  for (const file of ['lib/host/index.js', 'workflows/run.workflow.js', 'bin/aether-wt', 'hooks/ops-command.mjs', 'LICENSE']) assert.ok(files.includes(file), file)
  assert.equal(files.some((f) => f.startsWith('.claude-plugin/') || f === 'hooks/hooks.json'), false)
  const loaded = spawnSync(process.execPath, ['-p', `require(${JSON.stringify(path.join(out, 'lib/host/index.js'))}).host().id`], { encoding: 'utf8' })
  assert.equal(loaded.stdout.trim(), 'toy', loaded.stderr)
  assert.equal(fs.readFileSync(marketplace, 'utf8'), before)
  assert.deepEqual(JSON.parse(before).plugins.map((p) => p.source), ['./plugins/aether', './plugins/aether-ext'])
  assert.match(fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8'), /^dist\/$/m)
})

test('the command assembles into --out and reports a host that does not exist', (t) => {
  const script = path.join(REPO, 'scripts', 'assemble.js')
  const out = path.join(tempDir(t), 'x')
  const missing = spawnSync(process.execPath, [script, 'nobody', '--out', out], { encoding: 'utf8' })
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /^assemble: /)
  assert.equal(fs.existsSync(out), false)
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2)
})
