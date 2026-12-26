'use strict'

// Golden traces of what Claude does today (spec 074 task 1, R18): the calls of the two workflows, the output of
// SessionStart and the decisions of the guard, compared byte for byte with tests/hosts/golden/*.json. A change of
// the shared core that reaches Claude changes a trace. The agents are stubs: nothing calls a model.
// UPDATE_GOLDEN=1 records the traces again; do it only for a change of Claude's behaviour that was asked for.

const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const helpers = require('./helpers.js')
const { PLUGIN, WT_BIN, SESSION_COMMANDS, makeRepo, tempDir, compile, commitIn, runBin, runSessionStart } = helpers
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')

const GOLDEN = path.join(__dirname, 'hosts', 'golden')
const GUARD_BIN = path.join(PLUGIN, 'bin', 'aether-guard')

// The same commits on every run, so a trace never depends on when it was recorded.
process.env.GIT_AUTHOR_DATE = '2026-01-01T00:00:00Z'
process.env.GIT_COMMITTER_DATE = '2026-01-01T00:00:00Z'

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)

// What differs between two runs of the same behaviour: temporary folders, the checkout, the run id, the commit ids
// and the digests of payloads that carry those.
function normalizer(pairs) {
  const known = pairs.filter(([from]) => from).sort((a, b) => b[0].length - a[0].length)
  return (text) => {
    let out = String(text)
    for (const [from, to] of known) out = out.split(from).join(to)
    return out.replace(/--digest [A-Za-z0-9:._-]+/g, '--digest <DIGEST>').replace(/\b[0-9a-f]{40}\b/g, '<SHA>')
  }
}

function golden(name, value) {
  const file = path.join(GOLDEN, `${name}.json`)
  const text = `${JSON.stringify(value, null, 2)}\n`
  if (process.env.UPDATE_GOLDEN === '1') {
    fs.mkdirSync(GOLDEN, { recursive: true })
    fs.writeFileSync(file, text)
    return
  }
  assert.deepEqual(value, JSON.parse(fs.readFileSync(file, 'utf8')), `${name}: Claude's behaviour differs from its golden trace`)
  assert.equal(text, fs.readFileSync(file, 'utf8'), `${name}: the golden file is not as recorded`)
}

// One scenario of a workflow: the agent calls in order, the ticks of a stuck wait, and how it ended.
function record(run, normalize) {
  assert.equal(run.error, null, run.error && run.error.stack)
  return {
    calls: run.calls.map((c) => ({
      agentType: `aether:${c.role}`,
      model: c.model ?? null,
      effort: c.effort ?? null,
      promptSha: sha(normalize(c.prompt)),
      label: c.label ?? null,
    })),
    ticks: run.ticks.map((t) => t.label),
    status: run.result && run.result.status !== undefined ? run.result.status : null,
    units: ((run.result && run.result.units) || []).map((u) => ({ id: u.id, status: u.status, attempts: u.attempts ?? null })),
    external: (run.result && run.result.lanes) || null,
  }
}

// --- the swarm ---------------------------------------------------------------------------------

const swarmNormalizer = (repo, args) => normalizer([[args.runId, '<RUN>'], [repo.dir, '<REPO>'], [PLUGIN, '<PLUGIN>']])

const finding = { severity: 'important', title: 'missing edge case', file: 'src/t1/a.js:3', evidence: 'gap' }
const retry = { verdict: 'retry', findings: [finding], ruling: 'Retry: missing edge case.', guidance: 'handle the edge case', question: '' }

async function swarm(t, name, markdown, overrides = {}, prepare = (args) => args) {
  const repo = makeRepo(t)
  const args = prepare(compile(repo, markdown), repo)
  const run = await runWorkflow(args, overrides)
  golden(name, record(run, swarmNormalizer(repo, args)))
  return run
}

test('golden run: two waves', async (t) => {
  await swarm(t, 'run-two-waves', plan([task(1), task(2), task(3, { depends: 'Task 1 — needs its code' })]))
})

test('golden run: a rejection climbs a rung', async (t) => {
  await swarm(t, 'run-rejection', plan([task(1)]), {
    supervisor: (call, approve) => (call.n === 1 ? retry : approve(call)),
  })
})

test('golden run: a unit that gets stuck', async (t) => {
  const run = await swarm(t, 'run-stuck', plan([task(1), task(2)]), {
    stuckWait: 120,
    supervisor: (call, approve) => (call.unit === 'task-1' ? retry : approve(call)),
  })
  assert.equal(run.ticks.length > 0, true, 'the stuck wait ran')
})

test('golden run: a relaunch with --only', async (t) => {
  const markdown = plan([task(1), task(2, { depends: 'Task 1 — needs its code' })])
  await swarm(t, 'run-only', markdown, {}, (first, repo) => {
    const unit = runBin(WT_BIN, ['ensure', first.runId, 'task-1'], repo.dir).json
    commitIn(repo, unit.path, 'src/t1/a.js', '1\n', 'task 1')
    assert.equal(runBin(WT_BIN, ['merge', first.runId, 'task-1'], repo.dir).json.merged, true)
    runBin(WT_BIN, ['remove', first.runId, 'task-1'], repo.dir)
    return compile(repo, markdown, ['--run', first.runId, '--only', 'task-2'])
  })
})

test('golden run: an external lane that does not start', async (t) => {
  const pair = { id: 'agy/gemini-3.8-flash@high', harness: 'agy', model: 'gemini-3.8-flash', family: 'gemini-3.8-flash', effort: 'high', group: null, intelligence: 40, costPerTaskUsd: 1 }
  const lanes = { superdelegation: true, harnesses: ['agy'], waits: { implementer: 3, supervisor: 2, reviewer: 2 } }
  const run = await swarm(
    t,
    'run-lane-no-start',
    plan([task(1)]),
    {
      lane: (call, fallback) => {
        if (call.command.verb === 'start') return { started: false, detail: 'the harness did not start' }
        if (call.command.verb !== 'pick') return fallback(call)
        const f = call.lane
        const native = { id: `claude/${f.model}@${f.effort}`, model: f.model, effort: f.effort, family: `claude-${f.model}-5-5`, intelligence: 40 }
        return { call: f.call, role: f.role, requested: 40, reference: native, picked: pair, native, reason: `took ${pair.id}`, candidates: [] }
      },
    },
    (args) => ({ ...args, lanes }),
  )
  assert.equal(run.calls.some((c) => c.kind === 'ops:lane-start'), true, 'a lane start was tried')
  assert.equal(run.calls.some((c) => c.role === 'implementer'), true, 'the native implementer took over')
})

// --- the design --------------------------------------------------------------------------------

const FEATURE = 'specs/007-demo'
const DESIGN_ARGS = { feature: FEATURE, session: 'sess-1', repoRoot: '/repo', superdelegation: 'off', harnesses: 'agy' }
const SHORT_ARGS = { ...DESIGN_ARGS, mode: 'short', document: `${FEATURE}/design.md`, intent: 'Understanding: add a retry. Owner: «hazlo robusto»', author: 'opus' }
const DESIGN_ROLES = ['writer', 'judge', 'examiner', 'mapper', 'skill-scout', 'skill-reviewer', 'ops']
const APPROVE = { verdict: 'approve', findings: [], openQuestions: [] }
const EXAM = { tests: [{ id: 'c1', criterion: 'C1', command: 'node --test .aether/exam/c1.test.js', files: ['c1.test.js'] }], notes: 'none' }
const COMMAND = /^cd '[^']*' && (?:PATH='[^']*':"\$PATH" )?(aether-lane|aether-plan|aether-exam) ([a-z-]+)(.*)$/m
const commandOf = (prompt) => {
  const m = COMMAND.exec(prompt)
  return m ? { tool: m[1], verb: m[2], rest: m[3].trim().split(' ').filter(Boolean), line: `${m[1]} ${m[2]}${m[3]}` } : null
}

// Every seat round is handed back to the native agent.
function designHandlers() {
  let starts = 0
  const seats = require('../plugins/aether/lib/seats.js')
  return {
    writer: (call) => {
      if (call.label.startsWith('spec:')) return { spec: `${FEATURE}/spec.md`, commit: 'c1', clarify: [], assumptions: ['A1. a default'], proposals: ['P1. a proposal'], questions: [], disagreements: [] }
      if (call.label.startsWith('plan: writer tasks')) return { tasks: `${FEATURE}/tasks.md`, commit: 'c3', check: '{"ok":true}', assumptions: [], questions: [] }
      return { plan: `${FEATURE}/plan.md`, commit: 'c2', complexity: '| Violation | Why needed |', assumptions: [], questions: [] }
    },
    judge: () => APPROVE,
    examiner: () => EXAM,
    'skill-scout': () => ({ topics: [] }),
    ops: (call) => {
      const { verb, rest } = call.command
      if (verb === 'seat-start') return { started: true, id: `${rest[0]}-20261015-12000${++starts}-ab12` }
      if (verb === 'seat-wait') {
        const seat = rest[0].split('-')[0]
        return { done: true, exitCode: 3, value: { unavailable: 'no-external', seat, native: { ...seats.NATIVE[seat] }, tried: [] } }
      }
      if (verb === 'seat-stop') return { stopped: true }
      if (verb === 'check') return { ok: true, tasks: 3, waves: [['task-1', 'task-2', 'task-3']], warnings: [] }
      if (verb === 'requirements') return { requirements: 8, threshold: 15, map: false }
      if (verb === 'skills' && rest[0] === 'topics') return { ok: true, topics: [], errors: [], warnings: [] }
      if (verb === 'skills' && rest[0] === 'find') return { ok: true, topics: [], candidates: [], rejected: [], pending: [], errors: [] }
      if (verb === 'store') return { stored: '/data/exams/007-demo' }
      if (verb === 'recover' || verb === 'ids') return { feature: rest[0], tests: [] }
      throw new Error(`unexpected ops command: ${call.command.line}`)
    },
  }
}

async function design(name, args) {
  const run = await runWorkflow(JSON.stringify(args), {}, { script: 'design.workflow.js', roles: DESIGN_ROLES, commandOf, defaults: designHandlers })
  golden(name, record(run, normalizer([[PLUGIN, '<PLUGIN>']])))
}

test('golden design: a full design', async () => {
  await design('design-full', DESIGN_ARGS)
})

test('golden design: a short design', async () => {
  await design('design-short', SHORT_ARGS)
})

// --- the hooks ---------------------------------------------------------------------------------

function hookEnv(t) {
  const home = tempDir(t, 'aether-golden-home-')
  const data = tempDir(t, 'aether-golden-data-')
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CLAUDE_PLUGIN_ROOT: PLUGIN,
    CLAUDE_PLUGIN_DATA: data,
    AETHER_LANES_CONFIG: helpers.NO_LANES_CONFIG,
    AETHER_AUTO_SKILLS: '0',
  }
  return { home, data, env }
}

function sessionStart(t, input) {
  const repo = makeRepo(t)
  const { home, data, env } = hookEnv(t)
  // The bootstrap accounts for the path's length when choosing section breaks.
  // Give the part commands a stable path before splitting, even in a short checkout.
  const partRoot = 'golden-plugin-root'
  fs.symlinkSync(PLUGIN, path.join(repo.dir, partRoot), 'dir')
  const normalize = normalizer([[repo.dir, '<REPO>'], [home, '<HOME>'], [data, '<DATA>'], [PLUGIN, '<PLUGIN>'], [partRoot, '<PLUGIN>'], [path.basename(repo.dir), '<REPONAME>']])
  return SESSION_COMMANDS.map((args) => {
    const commandEnv = args[0] === '--part' ? { ...env, CLAUDE_PLUGIN_ROOT: partRoot } : env
    const r = runSessionStart(repo.dir, commandEnv, input, args)
    const stdout = normalize(r.stdout)
    return { args, status: r.status, stdoutSha: stdout === '' ? '' : sha(stdout), length: stdout.length }
  })
}

test('golden SessionStart: a plain session', (t) => {
  golden('session-plain', sessionStart(t, { hook_event_name: 'SessionStart', session_id: 'golden-plain', source: 'startup' }))
})

test('golden SessionStart: a Lead session', (t) => {
  golden('session-lead', sessionStart(t, { hook_event_name: 'SessionStart', session_id: 'golden-lead', source: 'startup', agent_type: 'aether:lead' }))
})

const LEAD = { agent_type: 'aether:lead' }
const agent = (type) => ({ agent_id: `id-${type}`, agent_type: type })
const WHO = {
  plain: {},
  lead: LEAD,
  writer: agent('aether:writer'),
  implementer: agent('aether:implementer'),
  judge: agent('aether:judge'),
  examiner: agent('aether:examiner'),
  general: agent('general-purpose'),
}
const write = (file) => ['Write', { file_path: file, content: 'x' }]
const edit = (file) => ['Edit', { file_path: file, old_string: 'a', new_string: 'b' }]
const bash = (command) => ['Bash', { command }]

// The fixed table: who, the call, and whether irreversible actions are enforced.
function guardTable(repo, home) {
  const files = ['specs/001-a/spec.md', 'specs/001-a/plan.md', 'specs/001-a/tasks.md', 'specs/001-a/intent.md', '.specify/memory/constitution.md', 'src/app.js', '.aether/exam/c1.test.js']
  const rows = []
  for (const who of Object.keys(WHO)) for (const file of files) rows.push([who, write(path.join(repo, file))])
  for (const who of ['plain', 'lead', 'implementer']) {
    rows.push([who, edit(path.join(repo, 'specs/001-a/spec.md'))])
    rows.push([who, write(path.join(home, '.claude', 'settings.json'))])
    rows.push([who, write(path.join(home, '.claude', 'projects', 'p', 's.jsonl'))])
    rows.push([who, write(path.join(repo, '.claude', 'settings.local.json'))])
    rows.push([who, write(path.join(repo, '.aether', 'autonomy', 'x', 'run.json'))])
    for (const command of [
      'git status',
      'cat .claude/settings.json',
      'git push origin main',
      'git merge feature/x',
      'gh pr merge 1 --squash',
      'npm publish',
      'rm -rf /srv/data',
      'npx skills add owner/repo -g',
      'systemctl --user restart app.service',
    ]) rows.push([who, bash(command)])
  }
  return rows
}

for (const mode of ['log', 'enforce']) {
  test(`golden guard: the fixed table, irreversible actions in ${mode}`, (t) => {
    const repo = makeRepo(t)
    const { home, data, env } = hookEnv(t)
    const normalize = normalizer([[repo.dir, '<REPO>'], [home, '<HOME>'], [data, '<DATA>'], [PLUGIN, '<PLUGIN>']])
    // The guard acts only in a session that SessionStart marked: every agent but `plain` is in the Lead's.
    assert.equal(runSessionStart(repo.dir, env, { hook_event_name: 'SessionStart', session_id: 'golden-lead', source: 'startup', agent_type: 'aether:lead' }).status, 0)
    const decisions = guardTable(repo.dir, home).map(([who, [tool, input]]) => {
      const session = who === 'plain' ? 'golden-plain' : 'golden-lead'
      const event = { hook_event_name: 'PreToolUse', session_id: session, cwd: repo.dir, tool_name: tool, tool_input: input, ...WHO[who] }
      const r = spawnSync(process.execPath, [GUARD_BIN], {
        cwd: repo.dir,
        encoding: 'utf8',
        input: JSON.stringify(event),
        env: mode === 'enforce' ? { ...env, AETHER_IRREVERSIBLE: 'enforce' } : env,
      })
      return { who, tool, target: normalize(input.command || input.file_path), status: r.status, output: normalize(r.stdout.trim()) }
    })
    assert.equal(decisions.some((d) => d.output !== ''), true, 'the table reaches a refusal')
    golden(`guard-${mode}`, decisions)
  })
}
