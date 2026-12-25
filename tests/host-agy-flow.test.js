'use strict'

// Contracts of agy's design, final review and autonomous run (spec 074, task 9). D3, D4 and D5 were seen to fail
// against aether-agy 67bc838 (AGY_CONTRACT_ROOT=<its plugin folder>) and pass on the assembled artifact. No model is
// called.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { writePlan, runBin } = require('./helpers.js')
const { artifact, fixture } = require('./hosts/fixtures/agy/artifact.js')
const { fakeAgy } = require('./hosts/fixtures/agy/fake-agy.js')

const isPort = () => fs.existsSync(path.join(artifact(), 'workflows', 'run.py'))
const read = (file) => fs.readFileSync(file, 'utf8')

function mcp(f) {
  const { callTool } = require(path.join(f.out, 'lib', 'mcp-tools.js'))
  return (name, args) => callTool(name, args, { env: f.env, cwd: f.repo.dir, pluginRoot: f.out })
}

// The owner's and the model's lines of an agy transcript, where lib/voice.js reads them.
function transcript(f) {
  const file = path.join(f.env.AGY_APP_DATA_DIR, 'brain', 'agy-session', '.system_generated', 'logs', 'transcript.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const add = (line) => fs.appendFileSync(file, `${JSON.stringify({ ...line, created_at: new Date().toISOString() })}\n`)
  return {
    owner: (text) => add({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>` }),
    model: (text) => add({ source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: text }),
  }
}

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

// Python for aether-agy's own workflows, with agent() stubbed as its workflows tests do.
const PY = `
import asyncio, json, subprocess, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
args = json.loads(sys.argv[3])
seen = []
def fill(s):
    if not s: return "ok"
    if "enum" in s: return s["enum"][0]
    t = s.get("type")
    if t == "object": return {k: fill(s.get("properties", {}).get(k)) for k in s.get("required", [])}
    return [] if t == "array" else 0 if t in ("integer", "number") else False if t == "boolean" else "x"
async def agent(*, prompt, schema, role=None, type_name=None, workspace=None, model=None, **rest):
    name = (type_name or role).replace("aether-", "")
    seen.append(name)
    if name == "implementer":
        import re
        unit = re.search(r"task-\\d+", prompt).group(0)
        tree = Path(args["repoRoot"], ".aether", "worktrees", args["runId"], unit)
        Path(tree, unit + ".txt").write_text("done\\n")
        subprocess.run(["git", "add", unit + ".txt"], cwd=tree, check=True)
        subprocess.run(["git", "commit", "-qm", unit], cwd=tree, check=True)
    return fill(schema)
import importlib
flow = importlib.import_module(sys.argv[2])
entry = flow.run_design if sys.argv[2] == "design" else flow.run_swarm
out = asyncio.run(entry(args, agent_fn=agent))
print(json.dumps({"result": out, "seen": seen}))
`

function python(f, name, args) {
  const r = spawnSync('/usr/bin/python3', ['-B', '-c', PY, path.join(f.out, 'workflows'), name, JSON.stringify(args)], { cwd: f.repo.dir, env: f.env, encoding: 'utf8', timeout: 120000 })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}

// Starts a workflow with the aether_flow tool and waits for its end.
async function flow(f, args) {
  const call = mcp(f)
  const started = await call('aether_flow', { action: 'start', session: 'agy-session', ...args })
  assert.ok(started.id, JSON.stringify(started))
  const done = await call('aether_flow', { action: 'wait', id: started.id, maxSeconds: 120 })
  assert.equal(done.status, 'done', JSON.stringify(done))
  return done.result
}

test('D3: a short design with design.md reaches the Judge', async (t) => {
  const agy = fakeAgy()
  const f = fixture(t, { PATH: agy.binDir })
  const feature = 'specs/001-toy'
  fs.mkdirSync(path.join(f.repo.dir, feature), { recursive: true })
  fs.writeFileSync(path.join(f.repo.dir, feature, 'intent.md'), '# Intent\n\nWrite two files.\n')
  fs.writeFileSync(path.join(f.repo.dir, feature, 'design.md'), '# Design\n\nTwo files.\n')
  const args = { feature, session: 'agy-session', repoRoot: f.repo.dir, superdelegation: 'off', harnesses: '', mode: 'short', document: `${feature}/design.md`, intent: `${feature}/intent.md`, author: 'gemini-4-hydrogen' }
  if (isPort()) {
    const out = python(f, 'design', args)
    assert.ok(out.seen.includes('judge'), JSON.stringify(out.result))
    return
  }
  const result = await flow(f, { name: 'design', args })
  assert.equal(result.status, 'approved', JSON.stringify(result))
  assert.deepEqual(agy.calls().filter((c) => c.role === 'judge').map((c) => c.model), ['gemini-4-neon-high'])
  assert.equal(require(path.join(f.out, 'lib', 'approval.js')).designApproved(f.repo.dir, feature), true)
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
const PLAN = `# Plan

## Aether Execution

- Test command: \`true\`
- Max agents: 12

${task(1, 'none')}
${task(2, 'Task 1 — after one')}`

// The receipt of a swarm with no run: a proposal, the owner's answer and approve.
async function approve(f) {
  const call = mcp(f)
  const said = transcript(f)
  said.owner('haz la propuesta')
  const file = path.join(f.scratch, 'proposal.md')
  fs.writeFileSync(file, PROPOSAL)
  const { proposed } = await call('aether_autonomy', { action: 'propose', file, session: 'agy-session' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  said.owner(`apruebo ${proposed.code}`)
  const out = await call('aether_autonomy', { action: 'approve', proposal: proposed.code, quote: `apruebo ${proposed.code}`, session: 'agy-session' })
  assert.ok(out.approved, JSON.stringify(out))
}

test('D4: two --only batches of a plan of two tasks give exactly one final review, when the plan is complete', async (t) => {
  const agy = fakeAgy()
  const f = fixture(t, { PATH: agy.binDir })
  const planFile = writePlan(f.repo.dir, PLAN)
  if (isPort()) {
    const compile = (...extra) => {
      const r = runBin(path.join(f.out, 'bin', 'aether-plan'), ['compile', planFile, ...extra], f.repo.dir, f.env)
      assert.equal(r.status, 0, r.stdout + r.stderr)
      return r.json
    }
    const first = compile('--only', 'task-1')
    const a = python(f, 'run', first)
    const b = python(f, 'run', compile('--run', first.runId, '--only', 'task-2'))
    assert.equal([...a.seen, ...b.seen].filter((r) => r === 'reviewer').length, 1, `batch 1: ${a.seen}; batch 2: ${b.seen}`)
    return
  }
  await approve(f)
  const first = await flow(f, { name: 'run', planPath: planFile, only: ['task-1'] })
  assert.deepEqual(first.units.map((u) => u.status), ['merged'], JSON.stringify(first))
  assert.equal(agy.calls().filter((c) => c.role === 'reviewer').length, 0, 'the plan is not complete yet')
  const second = await flow(f, { name: 'run', planPath: planFile, only: ['task-2'], runId: first.runId })
  assert.equal(second.finalReview.status, 'done', JSON.stringify(second))
  assert.equal(agy.calls().filter((c) => c.role === 'reviewer').length, 1)
})

test('a swarm with no receipt and no open run is refused, and nothing starts', async (t) => {
  if (isPort()) return t.skip('aether-agy has no aether_flow')
  const agy = fakeAgy()
  const f = fixture(t, { PATH: agy.binDir })
  const planFile = writePlan(f.repo.dir, PLAN)
  const out = await mcp(f)('aether_flow', { action: 'start', name: 'run', planPath: planFile, session: 'agy-session' })
  assert.match(out.refused || '', /no approval/, JSON.stringify(out))
  assert.equal(agy.calls().length, 0)
})

// The SessionStart hook of the Lead's agent, run as agy runs it.
function sessionStart(f) {
  const dir = path.join(f.out, 'scripts', 'hooks')
  const [entry] = Object.values(JSON.parse(read(path.join(dir, 'lead.json'))))[0].SessionStart
  const r = spawnSync('sh', ['-c', entry.command], { cwd: dir, encoding: 'utf8', env: f.env, input: JSON.stringify({ hookEventName: 'SessionStart', cwd: f.repo.dir, conversationId: 'agy-session' }) })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

test('D5: after SessionStart a run opens only on a later message of the owner, resumes and closes with its brief', async (t) => {
  const f = fixture(t)
  const call = mcp(f)
  const said = transcript(f)
  const injected = sessionStart(f)
  assert.ok(injected.injectSteps, JSON.stringify(injected))
  said.owner('trabaja por horas y escribe los dos archivos')
  const file = path.join(f.repo.dir, 'proposal.md')
  fs.writeFileSync(file, PROPOSAL)
  const proposed = await call('aether_autonomy', { action: 'propose', file, session: 'agy-session' }).catch(() => null)
  const code = proposed && proposed.proposed ? proposed.proposed.code : null
  const quote = code ? `apruebo ${code}` : 'trabaja por horas y escribe los dos archivos'
  const start = () => call('aether_autonomy', { action: 'start', session: 'agy-session', quote, ...(code ? { proposal: code } : {}) })
  if (code) {
    said.model(`Para aprobar responde: apruebo ${code}`)
    const early = await start()
    assert.equal(early.ok, false, `it opened with no later message of the owner: ${JSON.stringify(early)}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
    said.owner(quote)
  }
  const opened = await start()
  assert.notEqual(opened.ok, false, `it did not open on the owner's message: ${JSON.stringify(opened)}`)
  const id = opened.id || opened.run?.id || opened.started?.id
  assert.ok(id, JSON.stringify(opened))
  const resumed = await call('aether_autonomy', { action: 'continue', runId: id, session: 'agy-session-2' })
  assert.notEqual(resumed.ok, false, JSON.stringify(resumed))
  const brief = path.join(f.repo.dir, '.aether', 'autonomy', id, 'brief.md')
  fs.writeFileSync(brief, '# Brief\n\nDone.\n')
  const closed = await call('aether_autonomy', { action: 'end', runId: id, args: ['--outcome', 'done'], session: 'agy-session-2' })
  assert.notEqual(closed.ok, false, JSON.stringify(closed))
  const state = JSON.parse(read(path.join(f.repo.dir, '.aether', 'autonomy', id, 'run.json')))
  assert.ok(state.ended || state.outcome === 'done' || state.status !== 'open', JSON.stringify(state))
})
