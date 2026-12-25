'use strict'

// Contracts of aether-flow (spec 074, plan §5, task 5), on an artifact assembled from this tree with a toy host:
// the core's own workflows, bins and git are real; only the model's worker and CLIs are fakes.

const { tempDir, makeRepo, writePlan, runBin } = require('./helpers.js')
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { fakeCli } = require('./hosts/harness.js')
const { assemble } = require('../scripts/assemble.js')
const { checkArtifact } = require('../scripts/validate.js')

const TREE = path.join(__dirname, '..')

// The fake worker: it logs every call, an implementer commits its unit's file in the folder it was given, and every
// role answers its schema with the first value of each enum. While <log>.hang exists, the implementer of task-2 waits.
const WORKER = `'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const fill = (s) => {
  if (!s) return 'ok'
  if (s.enum) return s.enum[0]
  const type = Array.isArray(s.type) ? s.type[0] : s.type
  if (type === 'object') return Object.fromEntries((s.required || []).map((k) => [k, fill((s.properties || {})[k])]))
  if (type === 'array') return []
  if (type === 'integer' || type === 'number') return 0
  if (type === 'boolean') return false
  return 'x'
}
exports.run = async ({ role, tier, effort, schema, prompt, cwd }) => {
  const unit = (/You are implementing (task-\\d+)/.exec(prompt) || [])[1] || null
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ role, tier, effort, cwd, unit }) + '\\n')
  if (role === 'implementer') {
    while (unit === 'task-2' && fs.existsSync(process.env.FAKE_LOG + '.hang')) await new Promise((r) => setTimeout(r, 50))
    fs.writeFileSync(path.join(cwd, unit + '.txt'), 'done\\n')
    execFileSync('git', ['-C', cwd, 'add', unit + '.txt'])
    execFileSync('git', ['-C', cwd, 'commit', '-q', '-m', unit])
    // As an implementer does, it leaves the package its supervisor reads.
    const [, bin, run, id, root] = /Package: when you are done, run \`(\\S+) diff (\\S+) (\\S+)\` from (.+)\\.$/m.exec(prompt)
    execFileSync(process.execPath, [bin, 'diff', run, id], { cwd: root })
  }
  return { result: fill(schema), usage: { total: 10 } }
}
`

const PORT = "module.exports = { ...require('./claude.js'), id: 'toy', productName: 'Toy', nativePlanApproval: false, transcriptHarness: 'agy', sessionId: (env = process.env) => env.AGY_SESSION_ID || null }\n"

let built = null
// One artifact for the whole file, removed when the file's tests end.
const builtRoot = tempDir(test, 'aether-flow-tree-')
function artifact() {
  if (built) return built
  const root = builtRoot
  fs.cpSync(path.join(TREE, 'plugins', 'aether'), path.join(root, 'plugins', 'aether'), { recursive: true })
  fs.cpSync(path.join(TREE, 'hosts', 'shared'), path.join(root, 'hosts', 'shared'), { recursive: true })
  fs.copyFileSync(path.join(TREE, 'hosts', 'core.json'), path.join(root, 'hosts', 'core.json'))
  const own = (file, content) => {
    const target = path.join(root, 'hosts', 'toy', file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }
  own('host.json', JSON.stringify({ id: 'toy', version: '1.0.0', manifest: { path: 'plugin.json' }, files: ['plugin.json', 'lib/host/toy.js', 'worker.js'] }))
  own('plugin.json', JSON.stringify({ name: 'aether-toy', version: '1.0.0' }))
  own('lib/host/toy.js', PORT)
  own('worker.js', WORKER)
  const out = path.join(root, 'out')
  assemble('toy', out, { root })
  built = out
  return out
}

const PLAN = `# Plan

## Aether Execution

- Test command: \`true\`
- Max agents: 6

### Task 1: One
**Aether:**
- Review: high — the fixture
- Area: a
- Owns: \`task-1.txt\`
- Depends on: none

Write task-1.txt.

**Acceptance:** the file exists.

### Task 2: Two
**Aether:**
- Review: high — the fixture
- Area: b
- Owns: \`task-2.txt\`
- Depends on: Task 1 — after one

Write task-2.txt.

**Acceptance:** the file exists.
`

// A repository with the plan compiled by the artifact's own aether-plan, and the environment of a flow on it.
function fixture(t, { extra = {}, path: PATH } = {}) {
  const out = artifact()
  const repo = makeRepo(t)
  const scratch = tempDir(t, 'aether-flow-env-')
  const env = {
    ...process.env,
    AETHER_DATA_DIR: path.join(scratch, 'data'),
    AETHER_SHARED_DIR: path.join(scratch, 'shared'),
    AETHER_LANES_CONFIG: path.join(scratch, 'no-lanes.json'),
    AGY_APP_DATA_DIR: path.join(scratch, 'agy'),
    AGY_SESSION_ID: 'flow-session',
    FAKE_LOG: path.join(scratch, 'worker.jsonl'),
    ...(PATH ? { PATH } : {}),
    ...extra,
  }
  const bin = (name, args) => runBin(path.join(out, 'bin', name), args, repo.dir, env)
  const compiled = () => {
    const r = bin('aether-plan', ['compile', writePlan(repo.dir, PLAN)])
    assert.equal(r.status, 0, r.stdout + r.stderr)
    return r.json
  }
  const workerCalls = () => (fs.existsSync(env.FAKE_LOG) ? fs.readFileSync(env.FAKE_LOG, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [])
  return { out, repo, scratch, env, bin, compiled, workerCalls }
}

// Runs the artifact's engine in this process, with the fixture's environment for its libs and commands.
async function flow(f, args, { name = 'run', id = args.runId, worker, engine = f.out } = {}) {
  const saved = { ...process.env }
  Object.assign(process.env, f.env)
  try {
    const { runFlow } = require(path.join(engine, 'flow', 'engine.js'))
    return await runFlow({ name, args, id, repoRoot: f.repo.dir, worker: worker || require(path.join(f.out, 'worker.js')), env: f.env, session: 'flow-session' })
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }
}

const journal = (f, id) => fs.readFileSync(path.join(f.repo.dir, '.aether', 'runs', id, 'flow.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse)
const mainIsClean = (f) => assert.equal(f.repo.git('status', '--porcelain', '--untracked-files=no'), '')

test('a run of two units reaches the final review: ops run here with no model, implementers work in their unit worktrees', async (t) => {
  const f = fixture(t)
  const args = f.compiled()
  const out = await flow(f, args)
  assert.equal(out.result.error, null)
  assert.deepEqual(out.result.units.map((u) => [u.id, u.status]), [['task-1', 'merged'], ['task-2', 'merged']], JSON.stringify(out.result.units))
  assert.equal(out.result.finalReview.status, 'done')
  const calls = f.workerCalls()
  assert.deepEqual(calls.map((c) => c.role), ['implementer', 'supervisor', 'implementer', 'supervisor', 'reviewer', 'reviewer'])
  for (const c of calls.filter((x) => x.role === 'implementer')) assert.equal(c.cwd, path.join(f.repo.dir, '.aether', 'worktrees', args.runId, c.unit))
  assert.ok(journal(f, args.runId).some((e) => e.type === 'aether:ops' && e.command.includes('aether-wt merge')))
  mainIsClean(f)

  // A resume replays every finished call: nothing reaches the worker or git again.
  const head = f.repo.git('rev-parse', args.integration.branch)
  const finished = journal(f, args.runId).length
  const again = await flow(f, args)
  assert.equal(again.replayed, finished, 'every finished call is replayed')
  // What was still in flight when the first run ended is the ticks of the cap clocks, and only those run again.
  for (const entry of journal(f, args.runId).slice(finished)) assert.match(entry.command || '', /aether-lane pause /)
  assert.equal(f.workerCalls().length, calls.length)
  assert.equal(f.repo.git('rev-parse', args.integration.branch), head)
  assert.deepEqual(again.result.units.map((u) => u.status), ['merged', 'merged'])
})

// The artifact's engine over a workflow of the test's own.
function withWorkflow(t, body) {
  const out = path.join(tempDir(t, 'aether-flow-copy-'), 'out')
  fs.cpSync(artifact(), out, { recursive: true })
  fs.writeFileSync(path.join(out, 'workflows', 'run.workflow.js'), `export const meta = { name: 'x', description: 'x' }\n${body}`)
  return out
}

test('a role that edits with no unit worktree fails, its worker is never called and the main checkout stays clean', async (t) => {
  const f = fixture(t)
  const engine = withWorkflow(t, `
    const failed = []
    for (const label of ['task-1: implement', 'implement']) {
      try { await agent('You are implementing task-1', { agentType: 'aether:implementer', label }) } catch (err) { failed.push(err.message) }
    }
    return failed
  `)
  const out = await flow(f, {}, { id: '20261225-100000-abcd', engine })
  assert.equal(out.result.length, 2)
  for (const message of out.result) assert.match(message, /never runs in the main checkout/)
  assert.deepEqual(f.workerCalls(), [])
  mainIsClean(f)
})

test('an ops command off the list is refused, and a workflow has no clock', async (t) => {
  const f = fixture(t)
  const ask = (command) => `['Run this command with the Bash tool, once, exactly as written:', '', ${JSON.stringify(command)}, '', 'Then return its exit code and its complete standard output, exactly as printed. Do not run anything else, and do not fix or retry anything.'].join('\\n')`
  const commands = [`cd '${f.repo.dir}' && rm -rf .`, `cd '/tmp' && aether-wt status 20261225-100000-abcd task-1`, `cd '${f.repo.dir}' && git -C '${f.repo.dir}' ls-files`, `cd '${f.repo.dir}' && aether-autonomy list`]
  const engine = withWorkflow(t, `
    const out = await parallel([${commands.map((c) => `() => agent(${ask(c)}, { agentType: 'aether:ops' })`).join(', ')}, () => Date.now(), () => Math.random()])
    return out
  `)
  const out = await flow(f, {}, { id: '20261225-100000-abcd', engine })
  assert.deepEqual(out.result, [null, null, null, null, null, null])
  assert.deepEqual(f.workerCalls(), [])
  mainIsClean(f)
})

test('a host without the external CLI: nothing external starts or is counted, and the agent budget holds the native run', async (t) => {
  const { binDir } = fakeCli('agy', { stdout: 'never' })
  const f = fixture(t, { path: binDir, extra: { AETHER_SUPERDELEGATION: 'on', AETHER_LANE_HARNESSES: 'codex' } })
  f.env.AETHER_LANES_CONFIG = path.join(f.out, 'config', 'lanes.json')
  // Compiled with no codex on PATH the run has no lanes at all; lanes named anyway must still start nothing.
  const compiled = f.compiled()
  const args = { ...compiled, lanes: { superdelegation: true, harnesses: ['codex'], waits: { implementer: 6, supervisor: 3, reviewer: 3 } } }
  const out = await flow(f, args)
  assert.deepEqual(out.result.units.map((u) => u.status), ['merged', 'merged'], JSON.stringify(out.result.units))
  assert.equal(out.result.lanes.calls, 0)
  assert.equal(out.result.agents.total - out.result.agents.byRole.ops, f.workerCalls().length, 'only the calls that reached the worker are counted')
  assert.equal(f.workerCalls().length, 6, 'the six native calls of a run with Max agents 6')
  assert.equal(out.result.finalReview.status, 'done')
})

test('the prompt of an external call is written where lib/lane-calls.js reads it, so the call starts', async (t) => {
  const codex = fakeCli('codex', { stdout: 'not json\n' })
  const f = fixture(t, { path: codex.binDir, extra: { AETHER_SUPERDELEGATION: 'on', AETHER_LANE_HARNESSES: 'codex', CODEX_HOME: path.join(codex.binDir, '..', 'home') } })
  f.env.AETHER_LANES_CONFIG = path.join(f.out, 'config', 'lanes.json')
  const args = f.compiled()
  const out = await flow(f, args)
  const starts = journal(f, args.runId).filter((e) => (e.command || '').includes('aether-lane start '))
  assert.ok(starts.length > 0, 'a pair of codex was picked')
  for (const start of starts) {
    assert.match(start.result.stdout, /"started":true/)
    const call = /aether-lane start \S+ (\S+)/.exec(start.command)[1]
    assert.ok(fs.existsSync(path.join(f.repo.dir, '.aether', 'runs', args.runId, 'lanes', call, 'prompt.md')), call)
  }
  assert.equal(fs.existsSync(path.join(f.repo.dir, '.aether', 'runs', args.runId, 'calls')), false)
  assert.equal(out.result.lanes.calls, starts.length)
  mainIsClean(f)
})

// The owner approves a proposal of `route` in the toy host's transcript, and the Lead redeems it for a swarm.
function approved(f, route) {
  const file = path.join(f.scratch, 'proposal.md')
  const sections = { Intención: 'hazlo', Criterios: 'verde', Recursos: '2 h, US$ 3', Ruta: route, Supuestos: 'ninguno', 'Qué esperará de ti': 'nada', 'Costo y tiempo estimados': 'poco' }
  fs.writeFileSync(file, Object.entries(sections).map(([k, v]) => `## ${k}\n${v}\n`).join('\n'))
  const proposed = f.bin('aether-autonomy', ['propose', file])
  assert.equal(proposed.status, 0, proposed.stdout)
  const { code } = proposed.json.proposed
  const transcript = path.join(f.env.AGY_APP_DATA_DIR, 'brain', 'flow-session', '.system_generated', 'logs', 'transcript.jsonl')
  fs.mkdirSync(path.dirname(transcript), { recursive: true })
  fs.appendFileSync(transcript, JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: new Date(Date.now() + 60000).toISOString(), content: `apruebo ${code}` }) + '\n')
  const redeemed = f.bin('aether-autonomy', ['approve', '--proposal', code, '--quote', `apruebo ${code}`])
  assert.equal(redeemed.status, 0, redeemed.stdout)
}

const cli = (f, ...args) => runBin(path.join(f.out, 'flow', 'aether-flow'), args, f.repo.dir, f.env)

test('start run: refused without a receipt, and on a route with design without the engine\'s design record', async (t) => {
  const f = fixture(t)
  const args = f.compiled()
  const start = () => cli(f, 'start', 'run', '--args', JSON.stringify(args))
  const bare = start()
  assert.equal(bare.status, 2, bare.stdout)
  assert.match(bare.json.refused, /no approval/)

  approved(f, 'spec y plan')
  const undesigned = start()
  assert.equal(undesigned.status, 2, undesigned.stdout)
  assert.match(undesigned.json.refused, /no approved design/)
  assert.equal(fs.existsSync(path.join(args.runDir, 'flow.json')), false)
  assert.deepEqual(f.workerCalls(), [])
})

test('a short design run by the engine reaches the Judge with design.md and writes the record a swarm asks for', async (t) => {
  const f = fixture(t)
  const feature = 'specs/001-toy'
  fs.mkdirSync(path.join(f.repo.dir, feature), { recursive: true })
  fs.writeFileSync(path.join(f.repo.dir, feature, 'intent.md'), '# Intent\n\nWrite two files.\n')
  fs.writeFileSync(path.join(f.repo.dir, feature, 'design.md'), '# Design\n\nTwo files.\n')
  const args = {
    feature, session: 'flow-session', repoRoot: f.repo.dir, superdelegation: 'off', harnesses: '', mode: 'short',
    document: `${feature}/design.md`, intent: `${feature}/intent.md`, author: 'writer-x',
    host: { tiers: ['small', 'large'], roles: { judge: { model: 'large', effort: 'high' }, writer: { model: 'small', effort: 'high' } } },
  }
  const started = cli(f, 'start', 'design', '--args', JSON.stringify(args))
  assert.equal(started.status, 0, started.stdout)
  const done = cli(f, 'wait', started.json.id)
  assert.equal(done.json.status, 'done', done.stdout)
  assert.equal(done.json.result.status, 'approved', done.stdout)
  const judge = f.workerCalls().filter((c) => c.role === 'judge')
  assert.deepEqual([judge.length, judge[0].tier], [1, 'large'], 'the host\'s own tier for the Judge')
  const approval = require(path.join(f.out, 'lib', 'approval.js'))
  assert.equal(approval.designApproved(f.repo.dir, feature), true)
  fs.appendFileSync(path.join(f.repo.dir, feature, 'design.md'), 'more\n')
  assert.equal(approval.designApproved(f.repo.dir, feature), false)
})

test('start, stop and resume: a cut run takes up where it was, and no finished call is repeated', async (t) => {
  const f = fixture(t)
  const args = f.compiled()
  approved(f, 'sin diseño')
  fs.writeFileSync(`${f.env.FAKE_LOG}.hang`, '')
  const started = cli(f, 'start', 'run', '--args', JSON.stringify(args))
  assert.equal(started.status, 0, started.stdout)
  const units = () => f.workerCalls().filter((c) => c.role === 'implementer').map((c) => c.unit)
  for (let i = 0; i < 300 && !units().includes('task-2'); i++) await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(units(), ['task-1', 'task-2'], cli(f, 'status', args.runId).stdout)
  assert.equal(cli(f, 'status', args.runId).json.status, 'running')
  assert.equal(cli(f, 'resume', args.runId).status, 1, 'a running flow is not resumed')
  assert.equal(cli(f, 'stop', args.runId).json.status, 'stopped')

  fs.rmSync(`${f.env.FAKE_LOG}.hang`)
  const resumed = cli(f, 'resume', args.runId)
  assert.equal(resumed.status, 0, resumed.stdout)
  const done = cli(f, 'wait', args.runId)
  assert.equal(done.json.status, 'done', done.stdout)
  assert.deepEqual(done.json.result.units.map((u) => u.status), ['merged', 'merged'], done.stdout)
  assert.ok(done.json.replayed > 0)
  // task-1 was finished before the cut; the call of task-2 was cut, so it is made again.
  assert.deepEqual(units(), ['task-1', 'task-2', 'task-2'])
  assert.equal(f.workerCalls().filter((c) => c.role === 'supervisor').length, 2)
  mainIsClean(f)
})

test('the artifact with the shared engine keeps the assembly rules of its code', () => {
  const out = artifact()
  assert.ok(fs.existsSync(path.join(out, 'flow', 'engine.js')))
  // V7 reads the core's texts for another host's words; the toy host maps none of them.
  assert.deepEqual(checkArtifact(out, 'toy', { root: builtRoot }).filter((p) => p.rule !== 'V7'), [])
})
