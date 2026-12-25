'use strict'

// Contracts of agy's delegates, superdelegation and ladder (spec 074, task 8). Each was seen to fail against
// aether-agy 67bc838 (AGY_CONTRACT_ROOT=<its plugin folder>) and passes on the assembled artifact. No model is called.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { writePlan, runBin } = require('./helpers.js')
const { artifact, fixture } = require('./hosts/fixtures/agy/artifact.js')
const { externalClaude } = require('./hosts/fixtures/agy/external-claude.js')

const isPort = () => fs.existsSync(path.join(artifact(), 'workflows', 'run.py'))
const flag = (argv, name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
const status = (dir) => spawnSync('git', ['-C', dir, 'status', '--porcelain', '--', ':!.aether'], { encoding: 'utf8' }).stdout.trim()
const ladder = () => JSON.parse(fs.readFileSync(path.join(artifact(), 'config', 'ladder.json'), 'utf8')).rungs

// aether_delegate of the MCP server, with a fake `agy -p` that writes the owned file where it is run.
function delegate(f) {
  const { callTool } = require(path.join(f.out, 'lib', 'mcp-tools.js'))
  const calls = []
  const runSubprocess = async (argv, { cwd }) => {
    calls.push({ argv, cwd })
    fs.writeFileSync(path.join(cwd, 'a.txt'), `attempt ${calls.length}\n`)
    return { status: 0, stdout: JSON.stringify({ response: 'done', conversation_id: `c-${calls.length}`, usage: {} }), stderr: '' }
  }
  const call = (args) => callTool('aether_delegate', { session: 'agy-session', mode: 'native', ...args }, { env: f.env, cwd: f.repo.dir, pluginRoot: f.out, runSubprocess })
  return { calls, call }
}

const BRIEF = 'AETHER-TASK: d-1\nAETHER-OWNS: a.txt\n\nWrite a.txt.'

test('D6: AETHER-OWNS only in the message works in an isolated worktree with the role agent, and the checkout stays clean', async (t) => {
  const f = fixture(t)
  const d = delegate(f)
  const out = await d.call({ action: 'run', prompt: BRIEF })
  assert.equal(d.calls.length, 1, JSON.stringify(out))
  assert.notEqual(fs.realpathSync(d.calls[0].cwd), f.repo.dir, 'the delegate ran in the checkout')
  assert.equal(fs.existsSync(path.join(f.repo.dir, 'a.txt')), false)
  assert.equal(status(f.repo.dir), '')
  assert.equal(flag(d.calls[0].argv, '--agent'), 'aether-implementer')
})

test('D6: arguments that say other than the message are refused, and so is the checkout given as a worktree', async (t) => {
  const f = fixture(t)
  const d = delegate(f)
  const contradiction = await d.call({ action: 'run', prompt: BRIEF, owns: ['b.txt'] })
  assert.equal(contradiction.refused, 'contract', JSON.stringify(contradiction))
  const checkout = await d.call({ action: 'run', prompt: BRIEF, worktree: f.repo.dir })
  assert.equal(checkout.refused, 'worktree', JSON.stringify(checkout))
  assert.equal(d.calls.length, 0)
})

test('D7: the seven rungs of a delegate give seven different --model arguments', async (t) => {
  const f = fixture(t)
  const d = delegate(f)
  for (let step = 0; step < 7; step++) {
    const out = await d.call({ action: 'run', prompt: BRIEF })
    assert.equal(d.calls.length, step + 1, JSON.stringify(out))
    await d.call({ action: 'verdict', taskId: 'd-1', verdict: 'fix', findings: [`a.txt:1: line ${step} is missing`], worktree: out.worktree })
  }
  assert.equal(new Set(d.calls.map((c) => flag(c.argv, '--model'))).size, 7, d.calls.map((c) => flag(c.argv, '--model')).join(' '))
})

// The model a swarm asks of agy for each rung: the worker's argument on the artifact, and on aether-agy 67bc838 the
// tier its run.py hands to agent().
function swarmModels() {
  const rungs = ladder()
  if (!isPort()) {
    const { argvOf } = require(path.join(artifact(), 'worker.js'))
    return rungs.map((r) => flag(argvOf({ role: 'implementer', tier: r.model, effort: r.effort, prompt: 'p' }), '--model'))
  }
  const code = `import json, sys\nsys.path.insert(0, sys.argv[1])\nimport run\nprint(json.dumps([run._agent_model_tier(r["model"], r["effort"]) for r in json.loads(sys.argv[2])]))`
  const r = spawnSync('python3', ['-B', '-c', code, path.join(artifact(), 'workflows'), JSON.stringify(rungs)], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

test('D7: the seven rungs of a swarm give seven different models', () => {
  const models = swarmModels()
  assert.equal(new Set(models).size, 7, models.join(' '))
})

const PLAN = `# Plan

## Aether Execution

- Test command: \`true\`
- Max agents: 8

### Task 1: One
**Aether:**
- Review: high — the fixture
- Area: a
- Owns: \`task-1.txt\`
- Depends on: none

Write task-1.txt.

**Acceptance:** the file exists.
`

// The native worker of the artifact's swarm: it records each role and answers its schema. It builds no diff package,
// so a supervisor on another harness could not start after it.
function nativeWorker(seen) {
  const fill = (s) => {
    if (!s) return 'ok'
    if (s.enum) return s.enum[0]
    const type = Array.isArray(s.type) ? s.type[0] : s.type
    if (type === 'object') return Object.fromEntries((s.required || []).map((k) => [k, fill((s.properties || {})[k])]))
    return type === 'array' ? [] : type === 'integer' || type === 'number' ? 0 : type === 'boolean' ? false : 'x'
  }
  return {
    run: async ({ role, schema }) => {
      seen.push(role)
      return { result: fill(schema), usage: { total: 1 } }
    },
  }
}

// aether-agy 67bc838 runs its own run.py; its agent() is stubbed here as its workflows tests do.
const DRIVER = `
import asyncio, json, subprocess, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import run
args = json.loads(sys.argv[2])
seen = []
def fill(s):
    if not s: return "ok"
    if "enum" in s: return s["enum"][0]
    t = s.get("type")
    if t == "object": return {k: fill(s.get("properties", {}).get(k)) for k in s.get("required", [])}
    return [] if t == "array" else 0 if t in ("integer", "number") else False if t == "boolean" else "x"
async def agent(*, prompt, schema, role, type_name, workspace, model):
    seen.append(type_name.replace("aether-", ""))
    if type_name == "aether-implementer":
        workspace = Path(args["repoRoot"], ".aether", "worktrees", args["runId"], "task-1")
        Path(workspace, "task-1.txt").write_text("done\\n")
        subprocess.run(["git", "add", "task-1.txt"], cwd=workspace, check=True)
        subprocess.run(["git", "commit", "-qm", "task-1"], cwd=workspace, check=True)
    return fill(schema)
out = asyncio.run(run.run_swarm(args, agent_fn=agent))
print(json.dumps({"result": out, "seen": seen}))
`

async function swarm(t, { breakReaders = false } = {}) {
  const claude = externalClaude()
  const f = fixture(t, { PATH: claude.binDir, AETHER_SUPERDELEGATION: 'on', AETHER_LANE_HARNESSES: 'claude' })
  // tests/helpers.js points the lane table at a missing file: this contract needs the plugin's own.
  f.env.AETHER_LANES_CONFIG = path.join(f.out, 'config', 'lanes.json')
  const planFile = writePlan(f.repo.dir, PLAN)
  const compiled = runBin(path.join(f.out, 'bin', 'aether-plan'), ['compile', planFile], f.repo.dir, f.env)
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
  const args = compiled.json
  if (breakReaders) {
    // A file where the read-only copies of this run go: the real `aether-lane start` answers unavailable.
    const copies = require(path.join(f.out, 'lib', 'run.js')).laneCopiesDir(f.repo.dir)
    fs.mkdirSync(copies, { recursive: true })
    fs.writeFileSync(path.join(copies, args.runId), '')
  }
  if (isPort()) {
    const r = spawnSync('/usr/bin/python3', ['-B', '-c', DRIVER, path.join(f.out, 'workflows'), JSON.stringify(args)], { cwd: f.repo.dir, env: f.env, encoding: 'utf8', timeout: 120000 })
    assert.equal(r.status, 0, r.stderr)
    const out = JSON.parse(r.stdout.trim().split('\n').pop())
    return { result: out.result, native: out.seen, external: claude.calls() }
  }
  const native = []
  const { runFlow } = require(path.join(f.out, 'flow', 'engine.js'))
  const out = await runFlow({ name: 'run', args, id: args.runId, repoRoot: f.repo.dir, worker: nativeWorker(native), env: f.env })
  return { result: out.result, native, external: claude.calls() }
}

const roleOf = (call) => (!call.readOnly ? 'implementer' : /final/i.test(call.cwd) ? 'reviewer' : 'supervisor')

test('D2: implementer, supervisor and final reviewer all answer from the external lane', async (t) => {
  const s = await swarm(t)
  assert.deepEqual(s.external.map(roleOf), ['implementer', 'supervisor', 'reviewer'], JSON.stringify(s))
  assert.deepEqual(s.native, [])
  assert.equal(s.result.lanes.calls, 3, JSON.stringify(s.result.lanes))
})

test('D2: an external call that cannot start falls back to native, counted once and never as external', async (t) => {
  const s = await swarm(t, { breakReaders: true })
  assert.deepEqual(s.external.map(roleOf), ['implementer'], JSON.stringify(s.result))
  assert.deepEqual(s.native, ['supervisor', 'reviewer'])
  assert.equal(s.result.lanes.calls, 1, JSON.stringify(s.result.lanes))
  if (!isPort()) {
    assert.ok(s.result.lanes.unavailable >= 2, JSON.stringify(s.result.lanes))
    assert.equal(s.result.agents.total - (s.result.agents.byRole.ops || 0), s.native.length, 'an unavailable start costs no agent: ' + JSON.stringify(s.result.agents))
  }
})
