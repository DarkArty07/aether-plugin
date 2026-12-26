'use strict'

// The adapter of Antigravity CLI (spec 074, task 7), on the assembled artifact. No model is called: `agy` is a fake
// that refuses any flag its captured help does not list, except in the static validation of the manifest.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { fakeCli } = require('./hosts/harness.js')
const { artifact, fixture } = require('./hosts/fixtures/agy/artifact.js')
const { checkArtifact } = require('../scripts/validate.js')

const TREE = path.join(__dirname, '..')
const ROLES = ['lead', 'writer', 'judge', 'examiner', 'mapper', 'skill-scout', 'skill-reviewer', 'implementer', 'supervisor', 'reviewer', 'ops']
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8')

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
}

test('the artifact passes V1 to V8, with only the manifest keys agy admits and no term of another host', () => {
  const out = artifact()
  assert.deepEqual(checkArtifact(out, 'agy'), [])
  const manifest = JSON.parse(read(out, 'plugin.json'))
  const admitted = JSON.parse(read(TREE, 'hosts', 'agy', 'host.json')).manifest.allowedKeys
  assert.deepEqual(Object.keys(manifest).filter((k) => !admitted.includes(k)), [])
  for (const file of walk(out).filter((f) => f.endsWith('.md'))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /Claude Code|ExitPlanMode|EnterPlanMode|AskUserQuestion|CLAUDE_PLUGIN_ROOT/, file)
  }
})

test('agy plugin validate --strict passes, when the CLI is here', (t) => {
  const home = tempDir(t, 'aether-agy-home-')
  const r = spawnSync('agy', ['plugin', 'validate', '--strict', artifact()], { encoding: 'utf8', env: { ...process.env, HOME: home }, timeout: 60000 })
  if (r.error && r.error.code === 'ENOENT') return t.skip('agy is not installed')
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

test('agy agent lists all roles launched with --agent, when the CLI is here', (t) => {
  const home = tempDir(t, 'aether-agy-home-')
  const app = path.join(home, '.gemini', 'antigravity-cli')
  fs.mkdirSync(app, { recursive: true })
  // Exercise agy's agent loader on the assembled files without installing a plugin or opening a session.
  for (const dir of ['agents', 'scripts']) fs.symlinkSync(path.join(artifact(), dir), path.join(app, dir))
  const r = spawnSync('agy', ['agent'], {
    cwd: home, encoding: 'utf8', timeout: 15000,
    env: { PATH: process.env.PATH, HOME: home, AGY_APP_DATA_DIR: app },
  })
  if (r.error?.code === 'ENOENT') return t.skip('agy is not installed')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const agents = r.stdout.split(/\s+/).filter((name) => name.startsWith('aether-'))
  assert.deepEqual(agents.sort(), ROLES.filter((role) => role !== 'ops').map((role) => `aether-${role}`).sort())
})

test('every role has its agent with its tools and a hook that resolves from the folder of its JSON', () => {
  const out = artifact()
  for (const role of ROLES) {
    const front = /^---\n([\s\S]*?)\n---\n/.exec(read(out, 'agents', `${role}.md`))[1]
    assert.match(front, new RegExp(`^name: aether-${role}$`, 'm'), role)
    assert.match(front, /^tools:\n {2}- \w+/m, role)
    const hooks = /^hooks:\n {2}- (\S+)$/m.exec(front)
    assert.ok(hooks, `${role} has no hooks`)
    const file = path.resolve(out, 'agents', hooks[1])
    const commands = JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))).match(/node [^"]+/g)
    for (const command of commands) assert.ok(fs.existsSync(path.resolve(path.dirname(file), command.split(' ')[1])), `${file}: ${command}`)
  }
})

// agy --agent only lists main agents. A workflow worker starts its own CLI
// session, even when that role is also available to the Lead as a subagent.
test('each agy worker can start with --agent and keeps its own permissions', () => {
  const out = artifact()
  const { argvOf } = require(path.join(out, 'worker.js'))
  const design = JSON.parse(read(out, 'config', 'agy.json')).design.roles
  for (const role of [...Object.keys(design), 'implementer', 'supervisor', 'reviewer']) {
    const argv = argvOf({ role, prompt: 'p' })
    const name = argv[argv.indexOf('--agent') + 1]
    const front = /^---\n([\s\S]*?)\n---\n/.exec(read(out, 'agents', `${role}.md`))[1]
    assert.equal(/^name: (\S+)$/m.exec(front)[1], name)
    assert.match(front, /^mainAgent: true$/m, name)
    assert.match(front, /^subagent: true$/m, name)
    const policy = ['writer', 'examiner', 'implementer'].includes(role) ? role : 'readonly'
    assert.equal(/^hooks:\n  - (\S+)$/m.exec(front)[1], `../scripts/hooks/${policy}.json`, name)
    assert.equal(argv.includes('--sandbox'), policy === 'readonly', name)
    if (policy === 'readonly') assert.doesNotMatch(front, /^  - (?:write_file|edit_file)$/m, name)
  }
  // The engine runs ops itself, without a CLI session.
  assert.match(read(out, 'agents', 'ops.md'), /^mainAgent: false$/m)
})

// Runs a hook as agy does: the command of its JSON, from the folder of that JSON.
function hook(f, json, event, input) {
  const dir = path.join(f.out, 'scripts', 'hooks')
  const table = Object.values(JSON.parse(read(dir, json)))[0]
  const [entry] = table[event]
  const command = (entry.hooks ? entry.hooks[0] : entry).command
  const r = spawnSync('sh', ['-c', command], { cwd: dir, encoding: 'utf8', env: f.env, input: JSON.stringify({ hookEventName: event, cwd: f.repo.dir, conversationId: 'agy-session', ...input }) })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

test('the PreToolUse hooks answer in the form of agy: configuration, exam and read-only roles', (t) => {
  const f = fixture(t)
  const write = (file) => ({ toolCall: { name: 'write_file', args: { Path: path.join(f.repo.dir, file) } } })
  const run = (command) => ({ toolCall: { name: 'run_command', args: { CommandLine: command } } })
  const decision = (json, input) => hook(f, json, 'PreToolUse', input).decision
  assert.equal(decision('lead.json', write('.gemini/antigravity-cli/settings.json')), 'deny')
  assert.equal(decision('lead.json', write('.claude/settings.json')), 'deny')
  assert.equal(decision('lead.json', write('src/a.js')), 'allow')
  assert.equal(decision('readonly.json', write('src/a.js')), 'deny')
  assert.equal(decision('readonly.json', run('git log -1')), 'allow')
  assert.equal(decision('readonly.json', run('rm -rf src')), 'deny')
  assert.equal(decision('implementer.json', write('specs/001-x/spec.md')), 'deny')
  assert.equal(decision('writer.json', write('specs/001-x/spec.md')), 'allow')
  assert.equal(decision('writer.json', write('.gemini/antigravity-cli/settings.json')), 'deny')
  assert.equal(decision('examiner.json', write('.aether/exam/check.js')), 'allow')
  assert.equal(decision('examiner.json', write('src/a.js')), 'deny')
})

test('a session without Aether has no effect: no hook of the plugin itself, and the server writes nothing on start', (t) => {
  const f = fixture(t)
  assert.equal(fs.existsSync(path.join(f.out, 'hooks.json')), false)
  assert.equal(fs.existsSync(path.join(f.out, 'hooks', 'hooks.json')), false)
  const before = walk(f.scratch).length + walk(f.repo.dir).length
  const rpc = [{ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]
  const r = spawnSync(process.execPath, [path.join(f.out, 'scripts', 'mcp-server.js')], { cwd: f.repo.dir, env: f.env, encoding: 'utf8', input: `${rpc.map((m) => JSON.stringify(m)).join('\n')}\n`, timeout: 20000 })
  const [init, list] = r.stdout.trim().split('\n').map(JSON.parse)
  assert.equal(init.result.serverInfo.version, '2.0.1')
  assert.ok(list.result.tools.some((tool) => tool.name === 'aether_delegate'))
  assert.equal(walk(f.scratch).length + walk(f.repo.dir).length, before)
})

test('the port finds the session of agy and the version of the artifact', () => {
  const out = artifact()
  const port = require(path.join(out, 'lib', 'host', 'index.js')).host()
  assert.equal(port.id, 'agy')
  assert.equal(port.sessionId({ ANTIGRAVITY_CONVERSATION_ID: 'c-1' }), 'c-1')
  assert.equal(port.sessionId({ AGY_SESSION_ID: 's-1' }), 's-1')
  assert.equal(port.sessionId({}, { conversationId: 'h-1' }), 'h-1')
  assert.ok(port.externalHarnesses().includes('claude') && !port.externalHarnesses().includes('agy'))
  const { manifestFile } = require(path.join(out, 'lib', 'host', 'paths.js'))
  assert.equal(JSON.parse(fs.readFileSync(manifestFile(out), 'utf8')).version, '2.0.1')
})

test('memory and lessons written from agy are read by the bins of Claude', async (t) => {
  const f = fixture(t)
  const { callTool } = require(path.join(f.out, 'lib', 'mcp-tools.js'))
  const call = (args) => callTool('aether_memory', args, { env: f.env, cwd: f.repo.dir, pluginRoot: f.out })
  await call({ action: 'lessons_record', rule: 'keep the agy lesson', scope: '*' })
  await call({ action: 'init-owner' })
  const claude = (bin, ...args) => spawnSync(process.execPath, [path.join(TREE, 'plugins', 'aether', 'bin', bin), ...args], { cwd: f.repo.dir, env: { ...f.env, AETHER_HARNESS: 'claude' }, encoding: 'utf8' })
  assert.match(claude('aether-lessons', 'list').stdout, /keep the agy lesson/)
  assert.match(claude('aether-memory', 'show').stdout, /OWNER\.md/)
})

// A transcript of agy as its CLI writes it, under the brain folder of the fixture.
function transcript(f, id, records) {
  const file = path.join(f.env.AGY_APP_DATA_DIR, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${records.map((r) => JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-25T10:00:00Z', ...r })).join('\n')}\n`)
  return file
}

const CHILD = '11111111-2222-4333-8444-555555555555'

// The Lead: 1M input at US$ 3, 1M cached at US$ 0.15 and 0.1M output at US$ 15 (4.65). Its child: 1M input at US$ 1.50.
function leadAndChild(f) {
  transcript(f, CHILD, [{ model: 'gemini-4-hydrogen-low', input_tokens: 1000000 }])
  return transcript(f, 'agy-session', [{ model: 'gemini-4-neon-medium', input_tokens: 1000000, cache_read_tokens: 1000000, output_tokens: 60000, thinking_tokens: 40000, content: `{"conversationId": "${CHILD}"}` }])
}

const reportBin = (f, ...args) => {
  const r = spawnSync(process.execPath, [path.join(f.out, 'bin', 'aether-report'), '--spend', ...args], { cwd: f.repo.dir, env: f.env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  return r.stdout
}

test('aether-report --spend prices the Lead and its child once however often it is read, marked approximate', (t) => {
  const f = fixture(t)
  leadAndChild(f)
  for (const read of [1, 2]) {
    const spend = JSON.parse(reportBin(f, '--session', 'agy-session'))
    assert.deepEqual([spend.usd.toFixed(2), spend.leadUsd.toFixed(2), spend.agentsUsd.toFixed(2), spend.approximate, spend.complete], ['6.15', '4.65', '1.50', true, true], `read ${read}`)
  }
  assert.match(reportBin(f, '--session', 'agy-session', '--line'), /US\$ 6\.15 a precio de lista.*Gasto aproximado/)
  assert.match(reportBin(f, '--line'), /agy-session: US\$ 6\.15/)
})

test('the Stop and PostInvocation hooks of the Lead meter its transcript, and aether_report says it is approximate', async (t) => {
  const f = fixture(t)
  const file = leadAndChild(f)
  const part = path.join(f.env.AETHER_DATA_DIR, 'usage', 'agy-session', '1.json')
  for (const event of ['PostInvocation', 'Stop']) {
    fs.rmSync(part, { force: true })
    hook(f, 'lead.json', event, { transcriptPath: file })
    assert.equal(JSON.parse(read(part)).entries.length, 2, event)
  }
  const { callTool } = require(path.join(f.out, 'lib', 'mcp-tools.js'))
  const spend = await callTool('aether_report', { action: 'spend', session: 'agy-session' }, { env: f.env, cwd: f.repo.dir, pluginRoot: f.out })
  assert.deepEqual([spend.usd.toFixed(2), spend.approximate], ['6.15', true])
})

test('the worker calls agy with the role\'s agent, the exact model and only flags of the captured help', async (t) => {
  const agy = fakeCli('agy', { json: { response: '{"ok":true}', structured_output: { ok: true } } })
  const f = fixture(t, { PATH: agy.binDir })
  const { argvOf, run } = require(path.join(f.out, 'worker.js'))
  const argv = argvOf({ role: 'supervisor', tier: 'gemini-4-neon', effort: 'medium', schemaFile: '/tmp/s.json', prompt: 'p' })
  assert.deepEqual([argv[argv.indexOf('--model') + 1], argv[argv.indexOf('--agent') + 1], argv.includes('--sandbox')], ['gemini-4-neon-medium', 'aether-supervisor', true])
  assert.equal(argvOf({ role: 'implementer', tier: 'haiku', effort: 'low', prompt: 'p' }).includes('--sandbox'), false)
  const saved = { PATH: process.env.PATH }
  process.env.PATH = agy.binDir
  t.after(() => Object.assign(process.env, saved))
  const answer = await run({ role: 'judge', tier: 'opus', effort: 'high', schema: { type: 'object', required: ['ok'] }, prompt: 'judge it', cwd: f.repo.dir })
  assert.deepEqual(answer.result, { ok: true })
  assert.equal(agy.calls().length, 1)
})

test('the agy plan Writer returns the text of the complexity table even when it produced a list of rows', () => {
  const { writerResult } = require(path.join(artifact(), 'worker.js'))
  const schema = { properties: { plan: { type: 'string' }, complexity: { type: 'string' } } }
  const answer = { plan: 'plan.md', assumptions: ['one'], questions: [], commit: 'abc', complexity: [] }
  assert.deepEqual(writerResult('writer', schema, answer), { ...answer, complexity: '' })
  const rows = { ...answer, complexity: ['one R1', 'two R2'] }
  assert.deepEqual(writerResult('writer', schema, JSON.stringify(rows)), { ...rows, complexity: 'one R1\ntwo R2' })
  assert.deepEqual(answer.complexity, [])
  assert.equal(writerResult('judge', schema, answer), answer)
  assert.equal(writerResult('writer', {}, answer), answer)
  for (const complexity of [[{ invalid: true }], ['one', 2], 'one', null]) {
    const original = { ...answer, complexity }
    assert.equal(writerResult('writer', schema, original), original)
  }
})

// The closing report's command names the session by the variable this host's shell sets, never the one of another.
test('no skill of the artifact asks for the session id of another host', () => {
  const skills = path.join(artifact(), 'skills')
  for (const name of ['using-aether', 'audit']) {
    const text = fs.readFileSync(path.join(skills, name, 'SKILL.md'), 'utf8')
    assert.doesNotMatch(text, /CLAUDE_CODE_SESSION_ID/, name)
    assert.match(text, /aether-report --spend --session "\$ANTIGRAVITY_CONVERSATION_ID"/, name)
  }
})
