'use strict'

// The host port (spec 074 plan §3, task 3): without a host.json every function gives what the libs gave before the
// port, and an artifact with its own host.json has the libs ask its adapter.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { PLUGIN, WT_BIN, makeRepo, tempDir, compile, commitIn, runBin } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { host, loadHost, MEMBERS } = require('../plugins/aether/lib/host/index.js')
const { ADAPTER_NAMES } = require('../plugins/aether/lib/harness/index.js')
const run = require('../plugins/aether/lib/run.js')

test('without a host.json the host is Claude and the port has every member of the interface', () => {
  assert.equal(fs.existsSync(path.join(PLUGIN, 'host.json')), false)
  const port = host()
  assert.equal(port, require('../plugins/aether/lib/host/claude.js'))
  assert.deepEqual([...MEMBERS].sort(), Object.keys(port).sort())
  assert.deepEqual([port.id, port.productName, port.nativePlanApproval, port.transcriptHarness], ['claude', 'Claude Code', true, 'claude'])
  assert.equal(run.currentHarness({}), 'claude')
})

test('Claude: the data folder, the session id and the external harnesses are the current ones', () => {
  const port = host()
  const config = path.join(os.tmpdir(), 'aether-port-config')
  const cached = path.join(config, 'plugins', 'cache', 'aether-plugin', 'aether', '9.9.9')
  assert.equal(port.dataDir({ CLAUDE_CONFIG_DIR: config }, cached), path.join(config, 'plugins', 'data', 'aether-aether-plugin'))
  assert.equal(port.dataDir({ CLAUDE_CONFIG_DIR: config }, '/somewhere/plugins/aether'), path.join(config, 'plugins', 'data', 'aether-inline'))
  assert.equal(port.dataDir({}, '/somewhere'), path.join(os.homedir(), '.claude', 'plugins', 'data', 'aether-inline'))
  assert.equal(run.dataDir({ CLAUDE_CONFIG_DIR: config }, cached), port.dataDir({ CLAUDE_CONFIG_DIR: config }, cached))
  assert.equal(run.dataDir({ AETHER_DATA_DIR: '/data' }), '/data', 'the override of the core comes before the port')

  assert.equal(port.sessionId({ CLAUDE_CODE_SESSION_ID: 's-env' }), 's-env')
  assert.equal(port.sessionId({ CLAUDE_CODE_SESSION_ID: 's-env' }, { session_id: 's-hook' }), 's-hook')
  assert.equal(port.sessionId({ CODEX_SESSION_ID: 'other' }), null)

  assert.deepEqual(port.externalHarnesses(), ADAPTER_NAMES)
  assert.notEqual(port.externalHarnesses(), ADAPTER_NAMES, 'a copy: a caller cannot change the registry')
})

test('Claude: the protected paths, the hook forms, the shell, git and TAP locations are the current ones', (t) => {
  const port = host()
  const { text, command, isConfig } = port.protectedPaths()
  for (const file of ['/r/.claude/settings.json', '.claude/settings.local.json', '/r/.claude/hooks/x.sh']) assert.equal(text.test(file), true, file)
  for (const file of ['/r/.claude/skills/x/SKILL.md', '/r/.codex/config.toml', '/r/claude/settings.json']) assert.equal(text.test(file), false, file)
  assert.equal('echo x > ./.claude/settings.json'.match(command)[1], './.claude/settings.json')
  assert.equal('cat .claude/skills/a'.match(command), null)
  const repo = makeRepo(t)
  const { classifyClaudePath } = require('../plugins/aether/lib/tree-paths.js')
  assert.equal(isConfig(path.join(repo.dir, '.claude', 'settings.json'), repo.dir, classifyClaudePath), true)
  assert.equal(isConfig(path.join(repo.dir, 'src', 'a.js'), repo.dir, classifyClaudePath), false)

  assert.deepEqual(port.hookInput('{"tool_name":"Bash"}'), { tool_name: 'Bash' })
  assert.equal(port.hookOutput(null), null)
  assert.deepEqual(port.hookOutput({ reason: 'no' }), { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } })

  const done = port.runShell('printf "%s" "$PWD"', { cwd: repo.dir, encoding: 'utf8' })
  assert.deepEqual([done.status, done.stdout], [0, repo.dir])
  assert.deepEqual(port.gitOptions(), {})
  assert.equal(port.normalizeTapPath(repo.dir, '/work/test.js:1:2'), '/work/test.js:1:2')
})

test('a host.json names the adapter, and one that is not understood is never taken for Claude', (t) => {
  const root = tempDir(t)
  const file = path.join(root, 'host.json')
  fs.writeFileSync(file, '{"id":"claude"}')
  assert.equal(loadHost(root).id, 'claude')
  for (const bad of ['{"id":"nobody"}', '{"id":"../x"}', '{}', 'not json']) {
    fs.writeFileSync(file, bad)
    assert.throws(() => loadHost(root), undefined, bad)
  }
})

test('with a port of its own, aether-wt gate runs the tests through its runShell', (t) => {
  const artifact = tempDir(t, 'aether-toy-host-')
  for (const dir of ['bin', 'lib', 'config']) fs.cpSync(path.join(PLUGIN, dir), path.join(artifact, dir), { recursive: true })
  fs.writeFileSync(path.join(artifact, 'host.json'), '{"id":"toy"}')
  const log = path.join(artifact, 'shell.log')
  fs.writeFileSync(path.join(artifact, 'lib', 'host', 'toy.js'), `'use strict'
const claude = require('./claude.js')
module.exports = { ...claude, id: 'toy', runShell: (command, options) => {
  require('node:fs').appendFileSync(${JSON.stringify(log)}, command + '\\n')
  return claude.runShell(command, options)
} }
`)
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1)], { execution: ['- Test command: `echo gate-ran`'] }))
  const unit = runBin(WT_BIN, ['ensure', args.runId, 'task-1'], repo.dir).json
  commitIn(repo, unit.path, 'src/t1/a.js', '1\n', 'work')
  const gate = runBin(path.join(artifact, 'bin', 'aether-wt'), ['gate', args.runId, 'task-1'], repo.dir)
  assert.equal(gate.status, 0, gate.stdout + gate.stderr)
  assert.equal(gate.json.pass, true, gate.stdout)
  assert.match(fs.readFileSync(log, 'utf8'), /^echo gate-ran$/m)
})
