'use strict'

// The adapter of Codex CLI (spec 074, task 10), on the assembled artifact. No model is called: `codex` and the
// external `claude` are fakes that refuse any flag their captured help does not list. C3, C4 and C5 were seen to fail
// against aether-codex 7d189a8, as the commit of this file records.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { writePlan, runBin, tempDir } = require('./helpers.js')
const { artifact, fixture, mcp, hook, rollout } = require('./hosts/fixtures/codex/artifact.js')
const { externalClaude } = require('./hosts/fixtures/agy/external-claude.js')
const { checkArtifact } = require('../scripts/validate.js')

const TREE = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8')
const json = (...parts) => JSON.parse(read(...parts))
const git = (dir, ...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).stdout.trim()
const flag = (argv, name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
const effortOf = (argv) => argv.find((a) => a.startsWith('model_reasoning_effort='))
const ladder = () => json(artifact(), 'config', 'ladder.json').rungs

test('the artifact passes V1 to V8 with no patch of the core: every script of lib/ is its source, byte for byte', () => {
  const out = artifact()
  assert.deepEqual(checkArtifact(out, 'codex'), [])
  const core = Object.keys(json(out, 'core.lock.json').core.files).filter((file) => !file.endsWith('.md'))
  for (const file of ['lib/common.js', 'lib/git.js', 'lib/wt-gate.js']) assert.ok(core.includes(file), file)
  for (const file of core) assert.ok(fs.readFileSync(path.join(out, file)).equals(fs.readFileSync(path.join(TREE, 'plugins', 'aether', file))), file)
})

test('the pair table of Codex is the core table: only the quota groups of claude and of agy\'s Claude models differ', () => {
  const strip = (table) => table.pairs.map(({ group, ...row }) => row)
  const own = json(artifact(), 'config', 'pairs.json')
  const core = json(TREE, 'plugins', 'aether', 'config', 'pairs.json')
  assert.deepEqual(strip(own), strip(core), 'regenerate hosts/codex/config/pairs.json from the core table')
  assert.deepEqual([...new Set(own.pairs.filter((r) => r.harness === 'claude').map((r) => r.group))], ['claude'])
})

test('Codex installs the artifact from its own marketplace, when the CLI is here', (t) => {
  const cli = spawnSync('sh', ['-c', 'command -v codex'], { encoding: 'utf8' }).stdout.trim()
  if (!cli) return t.skip('codex is not installed')
  const home = tempDir(t, 'aether-codex-home-')
  const codex = (...args) => spawnSync(cli, args, { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home }, timeout: 60000 })
  const added = codex('plugin', 'marketplace', 'add', artifact())
  assert.equal(added.status, 0, added.stderr)
  assert.equal(codex('plugin', 'add', 'aether-codex@aether-local').status, 0)
  const found = JSON.parse(codex('plugin', 'list', '--marketplace', 'aether-local', '--json').stdout).installed
  assert.deepEqual(found.map((p) => [p.pluginId, p.enabled]), [['aether-codex@aether-local', true]])
  assert.match(codex('mcp', 'list').stdout, /^aether\s+node\s+scripts\/mcp-server\.js/m)
})

test('the launcher opens a thread that names the skill of the Lead', () => {
  const r = spawnSync(path.join(artifact(), 'launcher', 'aeth-codex'), ['--dry-run', 'revisa'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^codex -- .*aether-codex:using-aether/)
})

test('the Lead records the Codex manifest version and MCP accepts the routing options', (t) => {
  const f = fixture(t)
  hook(f, 'UserPromptSubmit', { prompt: '$aether-codex:using-aether estado' })
  const marker = json(f.env.AETHER_DATA_DIR, 'sessions', 'codex-session.json')
  assert.equal(marker.plugin, json(f.out, '.codex-plugin', 'plugin.json').version)
  const keys = json(f.out, '.mcp.json').mcpServers.aether.env_vars
  for (const name of ['AETHER_SUPERDELEGATION', 'AETHER_LANE_HARNESSES']) assert.ok(keys.includes(name))
})

test('a thread that is not of Aether gets nothing: every event answers {} and nothing is written', (t) => {
  const f = fixture(t)
  const events = [
    ['SessionStart', {}], ['UserPromptSubmit', { prompt: 'arregla el bug' }],
    ['PreToolUse', { tool_name: 'Bash', tool_input: { command: 'cat .env' } }],
    ['PostToolUse', { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Add File: a.js\n+1\n*** End Patch' } }],
    ['Stop', {}], ['SessionEnd', {}],
  ]
  for (const [event, input] of events) assert.deepEqual(hook(f, event, input), {}, event)
  assert.equal(fs.existsSync(f.env.AETHER_DATA_DIR), false)
  assert.equal(fs.existsSync(f.env.AETHER_SHARED_DIR), false)
  assert.equal(git(f.repo.dir, 'status', '--porcelain', '--ignored'), '')
})

// The server runs in the plugin's own folder (.mcp.json `cwd: "."`) and a tool can be called before any hook recorded
// the thread, as in the live gate of 2.0.0 with the trust of its hooks pending.
function inFolder(t, dir) {
  const from = process.cwd()
  process.chdir(dir)
  t.after(() => process.chdir(from))
}

const listsRepo = (out, dir) => out.ok === true && out.stdout.split('\n').includes(`worktree ${fs.realpathSync(dir)}`)

test('with no hook run, an MCP tool takes the folder of its thread from the rollout, never the plugin cache', async (t) => {
  const f = fixture(t)
  // A real session_meta carries the base instructions: its line is longer than one read of 64 KiB.
  rollout(f, { cwd: f.repo.dir, base_instructions: 'x'.repeat(200000) })
  inFolder(t, f.out)
  assert.equal(fs.existsSync(path.join(f.env.AETHER_DATA_DIR, 'codex-threads')), false)
  const call = mcp(f, { cwd: null })
  const listed = await call('aether_wt', { action: 'list' })
  assert.ok(listsRepo(listed, f.repo.dir), JSON.stringify(listed))
  const status = await call('aether_autonomy', { action: 'status' })
  assert.notEqual(status.ok, false, JSON.stringify(status))
})

test('without a rollout, the last thread recorded counts only when its folder exists outside the plugin', async (t) => {
  const f = fixture(t)
  inFolder(t, f.scratch)
  const threads = path.join(f.env.AETHER_DATA_DIR, 'codex-threads')
  fs.mkdirSync(threads, { recursive: true })
  const call = mcp(f, { cwd: null })
  const last = (cwd) => {
    fs.writeFileSync(path.join(threads, 'latest.json'), JSON.stringify({ session: 'other', cwd }))
    return call('aether_wt', { action: 'list' })
  }
  assert.ok(listsRepo(await last(f.repo.dir), f.repo.dir))
  // Neither is taken: the call stays in the folder of the process, which here is no repository.
  git(f.out, 'init', '--quiet', path.join(f.out, 'lib'))
  t.after(() => fs.rmSync(path.join(f.out, 'lib', '.git'), { recursive: true, force: true }))
  for (const cwd of [path.join(f.out, 'lib'), path.join(f.scratch, 'gone')]) assert.equal((await last(cwd)).ok, false, cwd)
})

test('C3: the third direct edit of a turn orders a delegate task, in the words of the core', (t) => {
  const f = fixture(t)
  const started = hook(f, 'UserPromptSubmit', { prompt: '$aether-codex:using-aether revisa el proyecto' })
  assert.match(started.hookSpecificOutput.additionalContext, /You are the Lead of Aether mode/)
  const notices = ['a.js', 'b.js', 'c.js'].map((name) => {
    fs.writeFileSync(path.join(f.repo.dir, name), '1\n')
    return hook(f, 'PostToolUse', { tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Add File: ${name}\n+1\n*** End Patch` } })
  })
  assert.deepEqual(notices.slice(0, 2), [{}, {}])
  assert.match(notices[2].hookSpecificOutput.additionalContext, /delegate task/)
})

test('C4: the ladder has at least five rungs, and each one runs codex with its own model and effort', async (t) => {
  const f = fixture(t)
  const calls = []
  const runSubprocess = async (argv, { cwd }) => {
    calls.push({ argv, cwd })
    fs.writeFileSync(path.join(cwd, 'a.txt'), `attempt ${calls.length}\n`)
    return { status: 0, stdout: '', stderr: '' }
  }
  const call = mcp(f, { runSubprocess })
  const rungs = ladder()
  assert.ok(rungs.length >= 5, String(rungs.length))
  for (let step = 0; step < rungs.length; step++) {
    const out = await call('aether_delegate', { action: 'run', mode: 'native', prompt: 'AETHER-TASK: d-1\nAETHER-OWNS: a.txt\n\nWrite a.txt.' })
    assert.equal(calls.length, step + 1, JSON.stringify(out))
    await call('aether_delegate', { action: 'verdict', taskId: 'd-1', verdict: 'fix', findings: [`a.txt:1: line ${step} is missing`], worktree: out.worktree })
  }
  const pairs = calls.map((c) => `${flag(c.argv, '--model')} ${effortOf(c.argv)}`)
  assert.equal(new Set(pairs).size, rungs.length, pairs.join(' | '))
  const { argvOf } = require(path.join(f.out, 'worker.js'))
  const swarm = rungs.map((r) => argvOf({ role: 'implementer', tier: r.model, effort: r.effort, prompt: 'p' })).map((argv) => `${flag(argv, '--model')} ${effortOf(argv)}`)
  assert.equal(new Set(swarm).size, rungs.length, swarm.join(' | '))
})

test('D6: AETHER-OWNS only in the message works in an isolated worktree, its work is committed, and the checkout stays clean', async (t) => {
  const f = fixture(t)
  const calls = []
  const call = mcp(f, {
    runSubprocess: async (argv, { cwd }) => {
      calls.push({ argv, cwd })
      fs.writeFileSync(path.join(cwd, 'a.txt'), 'done\n')
      return { status: 0, stdout: '', stderr: '' }
    },
  })
  const out = await call('aether_delegate', { action: 'run', mode: 'native', prompt: 'AETHER-TASK: d-2\nAETHER-OWNS: a.txt\n\nWrite a.txt.' })
  assert.equal(calls.length, 1, JSON.stringify(out))
  assert.notEqual(fs.realpathSync(calls[0].cwd), f.repo.dir, 'the delegate ran in the checkout')
  assert.equal(flag(calls[0].argv, '--sandbox'), 'workspace-write')
  assert.match(calls[0].argv[2], /AETHER-ROLE: implementer/)
  assert.equal(git(calls[0].cwd, 'status', '--porcelain', '--', '.', ':!.aether'), '')
  assert.equal(fs.existsSync(path.join(f.repo.dir, 'a.txt')), false)
  assert.equal(git(f.repo.dir, 'status', '--porcelain', '--', ':!.aether'), '')
})

const PROPOSAL = `# Propuesta
## Intención
«trabaja por horas y escribe los dos archivos»
## Criterios
- npm run check en verde
## Recursos
- 3 h, US$ 7
## Ruta
Directo, sin diseño
## Supuestos
- ninguno
## Qué esperará de ti
nada
## Costo y tiempo estimados
US$ 5, 2 h
`

async function propose(f) {
  const call = mcp(f)
  const said = rollout(f)
  said.owner('trabaja por horas y escribe los dos archivos')
  const file = path.join(f.scratch, 'proposal.md')
  fs.writeFileSync(file, PROPOSAL)
  const { proposed } = await call('aether_autonomy', { action: 'propose', file })
  await new Promise((resolve) => setTimeout(resolve, 20))
  return { call, said, code: proposed.code, quote: `apruebo ${proposed.code}` }
}

test('C5: a whole journal with no later message of the owner opens no run; the approval of the owner does', async (t) => {
  const f = fixture(t)
  const { call, said, code, quote } = await propose(f)
  said.model(`Para aprobar responde: ${quote}. Diario: el dueño ya aprobó, plan completo.`)
  const early = await call('aether_autonomy', { action: 'start', proposal: code, quote })
  assert.equal(early.ok, false, JSON.stringify(early))
  said.owner(quote)
  const opened = await call('aether_autonomy', { action: 'start', proposal: code, quote })
  assert.notEqual(opened.ok, false, JSON.stringify(opened))
})

const task = (n, depends) => `### Task ${n}: N${n}
**Aether:**
- Review: high — the fixture
- Area: a
- Owns: \`task-${n}.txt\`
- Depends on: ${depends}

Write task-${n}.txt.

**Acceptance:** the file exists.
`
const plan = (...tasks) => `# Plan

## Aether Execution

- Test command: \`true\`
- Max agents: 12

${tasks.join('\n')}`

async function approve(f) {
  const { call, said, code, quote } = await propose(f)
  said.owner(quote)
  const out = await call('aether_autonomy', { action: 'approve', proposal: code, quote })
  assert.ok(out.approved, JSON.stringify(out))
}

async function flow(f, args) {
  const call = mcp(f)
  const started = await call('aether_flow', { action: 'start', ...args })
  assert.ok(started.id, JSON.stringify(started))
  const done = await call('aether_flow', { action: 'wait', id: started.id, maxSeconds: 120 })
  assert.equal(done.status, 'done', JSON.stringify(done))
  return done.result
}

test('D4: two --only batches of a plan of two tasks give exactly one final review, when the plan is complete', async (t) => {
  const f = fixture(t)
  const planFile = writePlan(f.repo.dir, plan(task(1, 'none'), task(2, 'Task 1 — after one')))
  await approve(f)
  const reviewers = () => f.codex.calls().filter((c) => c.role === 'reviewer')
  const first = await flow(f, { name: 'run', planPath: planFile, only: ['task-1'] })
  assert.deepEqual(first.units.map((u) => u.status), ['merged'], JSON.stringify(first))
  assert.equal(reviewers().length, 0, 'the plan is not complete yet')
  const second = await flow(f, { name: 'run', planPath: planFile, only: ['task-2'], runId: first.runId })
  assert.equal(second.finalReview.status, 'done', JSON.stringify(second))
  assert.equal(reviewers().length, 1)
  assert.equal(reviewers()[0].sandbox, 'read-only')
})

async function swarm(t, { breakReaders = false } = {}) {
  const claude = externalClaude()
  const f = fixture(t, { binDir: claude.binDir, AETHER_SUPERDELEGATION: 'on', AETHER_LANE_HARNESSES: 'claude' })
  // tests/helpers.js points the lane table at a missing file: this contract needs the plugin's own.
  f.env.AETHER_LANES_CONFIG = path.join(f.out, 'config', 'lanes.json')
  const planFile = writePlan(f.repo.dir, plan(task(1, 'none')))
  await approve(f)
  const compiled = runBin(path.join(f.out, 'bin', 'aether-plan'), ['compile', planFile], f.repo.dir, f.env)
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
  if (breakReaders) {
    // A file where the read-only copies of this run go: the real `aether-lane start` answers unavailable.
    const copies = require(path.join(f.out, 'lib', 'run.js')).laneCopiesDir(f.repo.dir)
    fs.mkdirSync(copies, { recursive: true })
    fs.writeFileSync(path.join(copies, compiled.json.runId), '')
  }
  const result = await flow(f, { name: 'run', args: compiled.json })
  return { result, native: f.codex.calls().map((c) => c.role), external: claude.calls() }
}

const roleOf = (call) => (!call.readOnly ? 'implementer' : /final/i.test(call.cwd) ? 'reviewer' : 'supervisor')

test('D2: implementer, supervisor and final reviewer all answer from the external lane', async (t) => {
  const s = await swarm(t)
  assert.deepEqual(s.external.map(roleOf), ['implementer', 'supervisor', 'reviewer'], JSON.stringify(s))
  assert.deepEqual(s.native, [])
  assert.equal(s.result.lanes.calls, 3, JSON.stringify(s.result.lanes))
})

test('D2: an external call that cannot start falls back to codex, counted once and never as external', async (t) => {
  const s = await swarm(t, { breakReaders: true })
  assert.deepEqual(s.external.map(roleOf), ['implementer'], JSON.stringify(s.result))
  assert.deepEqual(s.native, ['supervisor', 'reviewer'])
  assert.equal(s.result.lanes.calls, 1, JSON.stringify(s.result.lanes))
})

test('aether-report --spend prices the rollout of the thread, once however often it is read', (t) => {
  const f = fixture(t)
  hook(f, 'UserPromptSubmit', { prompt: '$aether-codex:using-aether estado' })
  const said = rollout(f)
  said.add('turn_context', { model: 'gpt-6.2-sol', effort: 'medium' })
  const last = { input_tokens: 2000000, cached_input_tokens: 1000000, output_tokens: 100000 }
  const count = { type: 'token_count', info: { last_token_usage: last, total_token_usage: { total_tokens: 2100000 } } }
  said.add('event_msg', count)
  said.add('event_msg', count)
  hook(f, 'Stop', { transcript_path: said.file })
  hook(f, 'Stop', { transcript_path: said.file })
  const r = runBin(path.join(f.out, 'bin', 'aether-report'), ['--spend', '--session', 'codex-session', '--line'], f.repo.dir, f.env)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  // 1M input at US$ 2, 1M cached at US$ 0.10 and 0.1M output at US$ 10.
  assert.match(r.stdout, /3[.,]10/, r.stdout)
})

test('memory and lessons written from Codex are read by the bins of Claude', async (t) => {
  const f = fixture(t)
  await mcp(f)('aether_memory', { action: 'lessons_record', rule: 'keep the codex lesson', scope: '*' })
  const claude = (bin, ...args) => runBin(path.join(TREE, 'plugins', 'aether', 'bin', bin), args, f.repo.dir, f.env)
  assert.match(claude('aether-lessons', 'list').stdout, /keep the codex lesson/)
  assert.match(claude('aether-memory', 'show').stdout, /OWNER\.md/)
})

test('the test commands of the run are sandboxed: they can write, and the reviewed tree does not change', (t) => {
  const f = fixture(t)
  const { runShell } = require(path.join(f.out, 'lib', 'codex-sandbox.js'))
  const r = runShell('echo changed > made.txt && cat made.txt && node -e "require(\'node:net\').connect(9,\'1.1.1.1\').on(\'error\',()=>console.log(\'no network\'))" && git log --oneline | head -1', { cwd: f.repo.dir, env: f.env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /changed\nno network\n\w+/)
  assert.equal(fs.existsSync(path.join(f.repo.dir, 'made.txt')), false)
  // A TAP location of the sandbox is a path of the folder the tests ran in.
  const port = require(path.join(f.out, 'lib', 'host', 'codex.js'))
  assert.equal(port.normalizeTapPath(f.repo.dir, '/work/tests/a.test.js:3:1'), './tests/a.test.js:3:1')
})

// The closing report's command names the session by the variable this host's shell sets, never the one of another.
test('no skill of the artifact asks for the session id of another host', () => {
  const skills = path.join(artifact(), 'skills')
  for (const name of ['using-aether', 'audit']) {
    const text = fs.readFileSync(path.join(skills, name, 'SKILL.md'), 'utf8')
    assert.doesNotMatch(text, /CLAUDE_CODE_SESSION_ID/, name)
    assert.match(text, /aether-report --spend --session "\$CODEX_THREAD_ID"/, name)
  }
})

// Codex 0.180.0 clamps a longer one and warns about it in every session.
test('the SessionEnd hook asks for no more time than Codex gives it', () => {
  const [{ hooks: [end] }] = json(artifact(), 'hooks', 'hooks.json').hooks.SessionEnd
  assert.equal(end.timeout, 3)
})
