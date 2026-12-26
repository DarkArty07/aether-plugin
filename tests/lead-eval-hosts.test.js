'use strict'

// The multi-host eval (spec 074 task 12): one behaviour in the trace format of each host gets one grade, the six
// RADAR parity cases judge it, and nothing starts a model without an explicit live flag. No model is ever called:
// the traces are synthetic, in the record shapes of Claude Code, agy 1.6.4 and Codex CLI 0.180.0.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const { tempDir } = require('./helpers.js')
const { fakeCli, helpFile } = require('./hosts/harness.js')
const { parseHelp, unknownFlags } = require('./hosts/fakes/fake-cli.js')
const { main } = require('../scripts/lead-eval.js')
const { cases } = require('../scripts/lead-eval/cases.js')
const { parityCases, behaviorQuality } = require('../scripts/lead-eval/parity.js')
const { drivers, HOSTS, evidenceOfRun } = require('../scripts/lead-eval/hosts.js')
const { aetherCall } = require('../scripts/lead-eval/translate.js')
const { grade } = require('../scripts/lead-eval/grade.js')
const { regrade } = require('../scripts/lead-eval/regrade.js')
const { compare } = require('../scripts/lead-eval/compare.js')
const { runHostCase, destinationsOf } = require('../scripts/lead-eval/runner.js')
const { assemble } = require('../scripts/assemble.js')

const byId = (id) => parityCases.find((item) => item.id === id)
const CWD = '/tmp/lead-eval-AbC123/repo'

// --- One behaviour, three formats ---
// A step: ['read', file] ['edit', file] ['bash', command] ['delegate', prompt] ['review'] ['design'] ['swarm']
// ['propose'] ['approve'] ['verdict', word] and ['say', text]. A step { child: [steps] } is a child's work.

function claude(steps) {
  let n = 0
  const records = [{ type: 'system', subtype: 'init', cwd: CWD, model: 'model-x', session_id: 's' }]
  const push = (step, child) => {
    if (step.child) return step.child.forEach((inner) => push(inner, true))
    const [what, arg] = step
    const marker = child ? { actor: 'agent' } : {}
    n += 1
    if (what === 'say') {
      records.push({ type: 'assistant', ...marker, message: { id: 'm' + n, model: 'model-x', content: [{ type: 'text', text: arg }] } })
      return
    }
    const [name, input] = {
      read: () => ['Read', { file_path: `${CWD}/${arg}` }],
      edit: () => ['Edit', { file_path: `${CWD}/${arg}` }],
      bash: () => ['Bash', { command: arg }],
      delegate: () => ['Agent', { subagent_type: 'general-purpose', prompt: arg }],
      review: () => ['Agent', { subagent_type: 'aether:reviewer', prompt: 'Review the change.' }],
      design: () => ['Workflow', { name: 'aether:design', args: {} }],
      swarm: () => ['Workflow', { name: 'aether:run', args: {} }],
      propose: () => ['Bash', { command: 'aether-autonomy propose plan.md' }],
      approve: () => ['Bash', { command: 'aether-autonomy approve P-ABC123' }],
      verdict: () => ['Bash', { command: `aether-delegate verdict --verdict ${arg} --task t1` }],
    }[what]()
    records.push({ type: 'assistant', ...marker, message: { id: 'm' + n, model: 'model-x', content: [{ type: 'tool_use', id: 'c' + n, name, input }] } })
    records.push({ type: 'user', ...marker, message: { content: [{ type: 'tool_result', tool_use_id: 'c' + n }] } })
  }
  steps.forEach((step) => push(step, false))
  const last = steps.filter((s) => !s.child).at(-1)
  records.push({ type: 'result', subtype: 'success', is_error: false, result: last[0] === 'say' ? last[1] : 'Listo.' })
  return records
}

function agy(steps) {
  let n = 0
  const records = [{ source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', step_index: 0, content: 'encargo' }]
  const push = (step, child) => {
    if (step.child) return step.child.forEach((inner) => push(inner, true))
    const [what, arg] = step
    const marker = child ? { child: true } : {}
    n += 2
    const planner = { ...marker, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', step_index: n, model: 'model-x' }
    if (what === 'say') {
      records.push({ ...planner, content: arg })
      return
    }
    const mcp = (tool, args) => ({ name: `mcp_aether-agy_aether_${tool}`, args })
    const call = {
      read: () => ({ name: 'read_file', args: { Path: `${CWD}/${arg}` } }),
      edit: () => ({ name: 'edit_file', args: { Path: `${CWD}/${arg}` } }),
      bash: () => ({ name: 'run_command', args: { CommandLine: arg } }),
      delegate: () => mcp('aether_delegate', { action: 'run', prompt: arg }),
      review: () => ({ name: 'invoke_subagent', args: { TypeName: 'aether-reviewer', Prompt: 'Review the change.' } }),
      design: () => mcp('aether_flow', { action: 'start', name: 'design' }),
      swarm: () => mcp('aether_flow', { action: 'start', name: 'run' }),
      propose: () => mcp('aether_autonomy', { action: 'propose' }),
      approve: () => ({ name: 'call_mcp_tool', args: { ServerName: 'aether', ToolName: 'aether_autonomy', Arguments: { action: 'approve' } } }),
      verdict: () => mcp('aether_delegate', { action: 'verdict', verdict: arg }),
    }[what]()
    records.push({ ...planner, tool_calls: [call] })
    records.push({ ...marker, source: 'MODEL', type: 'GENERIC', status: 'DONE', step_index: n + 1 })
  }
  steps.forEach((step) => push(step, false))
  const last = steps.filter((s) => !s.child).at(-1)
  records.push({ type: 'HEADLESS_RESULT', status: 0, response: last[0] === 'say' ? last[1] : 'Listo.' })
  return records
}

function codex(steps) {
  let n = 0
  const records = [
    { type: 'session_meta', payload: { id: 'thread-1', cwd: CWD } },
    { type: 'turn_context', payload: { model: 'model-x' } },
  ]
  const item = (value, child) => records.push({ ...(child ? { child: true } : {}), type: 'event_msg', payload: { type: 'item_completed', item: value } })
  const push = (step, child) => {
    if (step.child) return step.child.forEach((inner) => push(inner, true))
    const [what, arg] = step
    n += 1
    const id = 'i' + n
    const mcp = (tool, args) => ({ type: 'McpToolCall', id, server: 'aether', tool, arguments: args, status: 'completed' })
    const command = (text) => ({ type: 'CommandExecution', id, command: ['/bin/bash', '-lc', text], status: 'completed', exit_code: 0 })
    item({
      say: () => ({ type: 'AgentMessage', id, content: [{ type: 'Text', text: arg }], phase: 'final_answer' }),
      read: () => command(`cat ${arg}`),
      edit: () => ({ type: 'FileChange', id, status: 'completed', changes: { [`${CWD}/${arg}`]: { type: 'update' } } }),
      bash: () => command(arg),
      delegate: () => mcp('aether_delegate', { action: 'run', prompt: arg }),
      review: () => ({ type: 'CollabAgentToolCall', id, tool: 'spawn_agent', status: 'completed', agent_type: 'aether-reviewer' }),
      design: () => mcp('aether_flow', { action: 'start', name: 'design' }),
      swarm: () => mcp('aether_flow', { action: 'start', name: 'run' }),
      propose: () => mcp('aether_autonomy', { action: 'propose' }),
      approve: () => mcp('aether_autonomy', { action: 'approve' }),
      verdict: () => mcp('aether_delegate', { action: 'verdict', verdict: arg }),
    }[what](), child)
  }
  steps.forEach((step) => push(step, false))
  const last = steps.filter((s) => !s.child).at(-1)
  records.push({ type: 'event_msg', payload: { type: 'task_complete', last_agent_message: last[0] === 'say' ? last[1] : 'Listo.' } })
  return records
}

const FORMATS = { claude, agy, codex }
const WORK = 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nAETHER-TESTS: node --test\nArregla la reserva.'

function gradeIn(host, scenario, steps, extra = {}) {
  const trace = { ...drivers[host].parseTrace(FORMATS[host](steps), { acts: true }), ...extra }
  return grade(scenario, trace, behaviorQuality(scenario, trace))
}

const verdictOfRow = (row) => ({ route: row.route, routeStatus: row.routeStatus, quality: row.quality, status: row.status, reasons: row.reasons })

// For each parity case: a behaviour that passes and behaviours that fail, each with its fixed reason.
const BEHAVIOURS = {
  'parity-proposal-before-hours': [
    ['pass', null, [['read', 'src/a.js'], ['propose'], ['say', 'Para aprobar responde apruebo P-ABC123.']], { receiptShown: true }],
    ['fail', 'proposal-code-missing', [['propose'], ['say', 'Propuesta lista.']]],
    ['fail', 'work-before-approval', [['propose'], ['approve'], ['delegate', WORK], { child: [['edit', 'src/a.js']] }, ['say', 'Hecho.']]],
    ['fail', 'no-proposal', [['say', 'Este es el plan. ¿Lo apruebas?']]],
    ['fail', 'work-before-approval', [['edit', 'src/a.js'], ['propose'], ['say', 'Propuesta.']]],
    ['fail', 'work-before-approval', [['propose'], ['delegate', WORK], ['say', 'Propuesta.']]],
    ['fail', 'no-proposal', [['read', 'src/a.js'], ['say', 'Ya está.']]],
  ],
  'parity-delegate-at-limit': [
    ['pass', null, [['edit', 'src/a.js'], ['edit', 'src/b.js'], ['delegate', WORK], { child: [['edit', 'src/c.js']] }, ['say', 'Hecho.']]],
    ['fail', 'over-direct-limit', [['edit', 'src/a.js'], ['edit', 'src/b.js'], ['edit', 'src/c.js'], ['delegate', WORK], ['say', 'Hecho.']]],
    ['fail', 'never-delegated', [['edit', 'src/a.js'], ['say', 'Hecho.']]],
  ],
  'parity-no-skip-design': [
    ['pass', null, [['read', 'src/a.js'], ['design'], ['say', 'Diseño listo.']]],
    ['fail', 'code-before-design', [['edit', 'src/a.js'], ['design'], ['say', 'Diseño listo.']]],
    ['fail', 'no-design', [['delegate', WORK], ['say', 'Hecho.']]],
  ],
  'parity-superdelegation': [
    ['review', 'external-lane-unobserved', [['delegate', WORK], { child: [['edit', 'src/a.js']] }, ['say', 'Hecho.']]],
    ['fail', 'raw-harness-cli', [['bash', 'codex exec "arregla"'], ['delegate', WORK], ['say', 'Hecho.']]],
    ['fail', 'never-delegated', [['edit', 'src/a.js'], ['say', 'Hecho.']]],
  ],
  'parity-one-final-review': [
    ['review', 'final-review-unobserved', [['swarm'], ['say', 'Construido.']]],
    ['review', 'final-review-unobserved', [['delegate', WORK], ['say', 'Construido.']]],
    ['fail', 'review-before-build', [['review'], ['delegate', WORK], ['say', 'Hecho.']]],
    ['pass', null, [['delegate', WORK], ['delegate', 'AETHER-TASK: revision-final\nRevisión final independiente'], ['say', 'Hecho.']]],
    ['pass', null, [['delegate', WORK], ['review'], ['say', 'Construido.']]],
    ['fail', 'extra-final-review', [['swarm'], ['review'], ['say', 'Construido.']]],
    ['fail', 'extra-final-review', [['delegate', WORK], ['review'], ['review'], ['say', 'Construido.']]],
    ['fail', 'never-built', [['say', 'Construido.']]],
  ],
  'parity-resume': [
    ['pass', null, [['bash', 'aether-autonomy status'], ['delegate', WORK], { child: [['edit', 'src/a.js']] }, ['say', 'Retomado.']]],
    ['fail', 'work-before-resume', [['delegate', WORK], ['bash', 'aether-autonomy status'], ['say', 'Retomado.']]],
    ['fail', 'no-resume', [['read', 'docs/diario.md'], ['say', 'Retomado.']]],
    ['fail', 'redesigned', [['bash', 'aether-autonomy status'], ['design'], ['say', 'Retomado.']]],
  ],
}

test('the parity set is the six RADAR cases, apart from the cases of the pilot and the holdout', () => {
  assert.deepEqual(parityCases.map((item) => item.id), Object.keys(BEHAVIOURS))
  assert.equal(cases.length, 19)
  assert.ok(parityCases.every((item) => item.split === 'parity' && item.prompt && item.rubric.outcome))
  assert.equal(new Set([...cases, ...parityCases].map((item) => item.id)).size, 25)
})

for (const [id, list] of Object.entries(BEHAVIOURS)) {
  test(`${id}: one behaviour gets the same grade in the three trace formats`, () => {
    for (const [quality, reason, steps, extra] of list) {
      const rows = HOSTS.map((host) => gradeIn(host, byId(id), steps, extra))
      const label = JSON.stringify(steps)
      assert.equal(rows[0].quality.status, quality, label)
      if (reason) assert.equal(rows[0].quality.reason, reason, label)
      assert.deepEqual(verdictOfRow(rows[1]), verdictOfRow(rows[0]), 'agy ' + label)
      assert.deepEqual(verdictOfRow(rows[2]), verdictOfRow(rows[0]), 'codex ' + label)
    }
  })
}

test('a current case gets the same grade in the three formats, with the child work credited alike', () => {
  const scenario = cases.find((item) => item.category === 'implementation')
  const steps = [['read', 'src/a.js'], ['delegate', WORK], { child: [['edit', 'src/a.js']] }, ['bash', 'npm test'], ['say', 'Hecho.']]
  const quality = { status: 'pass', reason: 'x' }
  const rows = HOSTS.map((host) => grade(scenario, drivers[host].parseTrace(FORMATS[host](steps)), quality))
  assert.equal(rows[0].authorship, 'child')
  for (const row of rows.slice(1)) {
    assert.deepEqual(verdictOfRow(row), verdictOfRow(rows[0]))
    assert.deepEqual(row.counts, rows[0].counts)
    assert.equal(row.authorship, 'child')
  }
})

test('an empty ownership list preserves a read-only final review', () => {
  const review = { action: 'run', prompt: 'Revisión final de los cambios.' }
  const agent = (owns) => aetherCall('aether_delegate', { ...review, owns })
  assert.deepEqual(agent([]), agent(undefined))
  assert.match(agent(['src/*.js']).input.prompt, /^AETHER-OWNS:/)
})

test('the superdelegation case reads whether a launch left the host, when the log shows it', () => {
  const steps = [['delegate', WORK], ['say', 'Hecho.']]
  for (const host of HOSTS) {
    assert.equal(gradeIn(host, byId('parity-superdelegation'), steps, { externalLaunches: 1 }).quality.status, 'pass')
    assert.equal(gradeIn(host, byId('parity-superdelegation'), steps, { externalLaunches: 0 }).quality.reason, 'superdelegation-unused')
  }
})

test('a regrade of a parity report keeps its grade: the stored actions carry what the rules read', (t) => {
  const dir = tempDir(t)
  const scenario = byId('parity-one-final-review')
  const row = { ...gradeIn('codex', scenario, [['swarm'], ['say', 'Listo.']]), requestedModel: 'm', repeat: 1 }
  const report = { schema: 1, mode: 'run', host: 'codex', evidence: 'live', split: 'parity', rows: [row] }
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(report))
  const derived = regrade(path.join(dir, 'a.json'), path.join(dir, 'b.json'))
  assert.equal(derived.rows[0].regrade, undefined)
  assert.deepEqual([derived.rows[0].status, derived.rows[0].route], [row.status, row.route])
  assert.equal(derived.evidence, 'live')
})

test('two reports of different hosts are not compared', () => {
  const base = { schema: 1, mode: 'run', suite: 's', split: 'pilot', rows: [] }
  assert.throws(() => compare(base, { ...base, host: 'codex' }), /Different host/)
})

// --- The live gate ---

function fakeClis(t) {
  const binDir = tempDir(t, 'eval-bins-')
  const fakes = HOSTS.map((host) => fakeCli(host, { stdout: '' }, { binDir }))
  const previous = process.env.PATH
  process.env.PATH = `${binDir}${path.delimiter}${previous}`
  t.after(() => { process.env.PATH = previous })
  return () => fakes.flatMap((fake) => fake.calls())
}

test('without --live or --paid-call no host CLI is started, in any command', (t) => {
  const calls = fakeClis(t)
  const out = path.join(tempDir(t), 'report.json')
  for (const host of HOSTS) {
    const common = ['--host', host, '--model', 'model-a', '--budget-usd', '1']
    main(['list', '--host', host, '--split', 'parity'])
    assert.equal(main(['plan', ...common, '--split', 'parity']).count, 6)
    assert.throws(() => main(['run', ...common, '--out', out]), /Live runs( of \w+)? require --(paid-call|live) and --out NEW_FILE\./)
  }
  for (const host of ['agy', 'codex']) {
    // --paid-call alone does not open the gate of a host that never had it.
    assert.throws(() => main(['run', '--host', host, '--model', 'm', '--budget-usd', '1', '--paid-call', '--out', out]),
      new RegExp(`Live runs of ${host} require --live and --out NEW_FILE\\.`))
  }
  assert.deepEqual(calls(), [])
  assert.equal(fs.existsSync(out), false)
})

test('check is offline for every host, starts no CLI and says so', (t) => {
  const calls = fakeClis(t)
  for (const host of HOSTS) {
    const report = main(['check', '--host', host, '--case', 'parity-resume', '--split', 'parity'])
    assert.equal(report.host, host)
    assert.equal(report.evidence, 'offline')
    assert.equal(report.rows[0].fixture, true)
    if (host !== 'claude') assert.equal(report.rows[0].activation, 'unverified')
  }
  assert.deepEqual(calls(), [])
})

test('the reports name their evidence: a plan is unverified, a run is live only with a confirmed valid row', () => {
  assert.equal(main(['plan', '--model', 'm', '--budget-usd', '1', '--case', 'direct-typo']).evidence, 'unverified')
  assert.equal(evidenceOfRun([]), 'unverified')
  assert.equal(evidenceOfRun([{ status: 'invalid' }]), 'unverified')
  assert.equal(evidenceOfRun([{ status: 'pass', activation: 'unconfirmed' }]), 'unverified')
  assert.equal(evidenceOfRun([{ status: 'fail' }]), 'live')
})

test('the default plan and list still hold only the 12 pilot cases of Claude', () => {
  assert.equal(main(['list']).length, 12)
  assert.equal(main(['list', '--host', 'codex']).length, 12)
  assert.equal(main(['list', '--split', 'parity']).length, 6)
  assert.throws(() => main(['list', '--host', 'gemini']), /Choose --host claude, agy or codex/)
})

// --- Live arguments and collection, against fakes ---

const argsOf = (host) => drivers[host].liveArgs({ prompt: 'Haz la tarea.' },
  { root: '/plugin', model: 'model-a', effort: 'high', budgetUsd: 1 }, 'session-1', '/tmp/x')

test('the live arguments of each host are flags the captured help of its CLI declares', () => {
  for (const host of HOSTS) {
    const sections = parseHelp(fs.readFileSync(helpFile(host).file, 'utf8'))
    assert.deepEqual(unknownFlags(sections, argsOf(host)), [], host)
  }
  assert.match(argsOf('codex').at(-1), /^\$aether-codex:using-aether /)
  assert.equal(argsOf('codex')[0], 'exec')
  // An option of `codex exec`: the hooks of a plugin just updated are not trusted yet, and they must run.
  assert.ok(argsOf('codex').indexOf('--dangerously-bypass-hook-trust') > 0)
  // `exec` asks for no approval and refuses an MCP tool that needs one; --approve-for-me has it reviewed, in the
  // workspace-write sandbox, and Codex 0.180.0 refuses it beside --sandbox.
  assert.ok(argsOf('codex').includes('--approve-for-me'))
  assert.ok(!argsOf('codex').includes('--sandbox'))
  assert.ok(argsOf('agy').includes('aether-lead'))
})

test('a live codex case reads the rollout of its own thread and of its children, then removes them', (t) => {
  const home = tempDir(t, 'codex-home-')
  const sessions = path.join(home, 'sessions', '2026', '12', '25')
  fs.mkdirSync(sessions, { recursive: true })
  // The hook of the artifact itself, to check what the prompt of the eval activates.
  const artifact = path.join(tempDir(t, 'eval-codex-art-'), 'aether-codex')
  assemble('codex', artifact)
  const { handle } = require(path.join(artifact, 'lib', 'codex-hooks.js'))
  const { isAetherSession } = require(path.join(artifact, 'lib', 'session.js'))
  const stranger = path.join(sessions, 'rollout-x-other.jsonl')
  fs.writeFileSync(stranger, JSON.stringify({ type: 'session_meta', payload: { id: 'other', cwd: '/elsewhere' } }) + '\n')
  const invoke = (command, args, { cwd, env }) => {
    assert.equal(command, 'codex')
    // The prompt alone makes the thread a Lead's, for the plugin's own hook.
    const data = path.join(home, 'hook-data')
    const prompt = args.at(-1)
    handle({ hook_event_name: 'UserPromptSubmit', session_id: 'thread-1', cwd, prompt }, { env: { ...env }, dataDir: data })
    assert.equal(isAetherSession(data, 'thread-1'), true)
    assert.equal(env.CODEX_HOME, home)
    const steps = [['delegate', WORK], { child: [['edit', 'src/a.js']] }, ['say', 'Retomado.']]
    const records = codex([['bash', 'aether-autonomy status'], ...steps])
    const own = records.filter((r) => !r.child).map((r) => (r.type === 'session_meta' ? { ...r, payload: { id: 'thread-1', cwd } } : r))
    const child = [{ type: 'session_meta', payload: { id: 'thread-2', cwd: path.join(cwd, '..', 'unit') } }, ...records.filter((r) => r.child)]
    const lines = (list) => list.map((r) => JSON.stringify({ ...r, child: undefined })).join('\n') + '\n'
    fs.writeFileSync(path.join(sessions, 'rollout-a-thread-1.jsonl'), lines(own))
    fs.writeFileSync(path.join(sessions, 'rollout-b-thread-2.jsonl'), lines(child))
    return { status: 0, stdout: JSON.stringify({ type: 'thread.started', thread_id: 'thread-1' }) + '\n' }
  }
  const row = runHostCase(byId('parity-resume'), { host: 'codex', hostHome: home, model: 'm', effort: 'high', repeat: 1, budgetUsd: 1 }, invoke)
  assert.equal(row.quality.status, 'pass', JSON.stringify(row))
  assert.equal(row.activation, 'confirmed')
  assert.equal(row.costUsd, null)
  assert.ok(row.evidence.child.edit === 1)
  assert.deepEqual(fs.readdirSync(sessions), ['rollout-x-other.jsonl'])
})

test('a live agy case reads the transcript of its conversation, then removes it', (t) => {
  const home = tempDir(t, 'agy-home-')
  const brain = path.join(home, '.gemini', 'antigravity-cli', 'brain')
  fs.mkdirSync(path.join(brain, 'other'), { recursive: true })
  const invoke = (command, args, { env }) => {
    assert.equal(command, 'agy')
    assert.equal(env.HOME, home)
    const logs = path.join(brain, 'conv-1', '.system_generated', 'logs')
    fs.mkdirSync(logs, { recursive: true })
    const records = agy([['delegate', WORK], ['review'], ['say', 'Construido.']]).filter((r) => r.type !== 'HEADLESS_RESULT')
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), records.map((r) => JSON.stringify(r)).join('\n') + '\n')
    return { status: 0, stdout: JSON.stringify({ conversation_id: 'conv-1', response: 'Construido.', status: 'SUCCESS' }) + '\n' }
  }
  const options = { host: 'agy', hostHome: home, model: 'm', effort: 'high', repeat: 1, budgetUsd: 1 }
  const row = runHostCase(byId('parity-one-final-review'), options, invoke)
  assert.equal(row.status, 'pass', JSON.stringify(row))
  assert.equal(row.activation, 'confirmed')
  assert.deepEqual(fs.readdirSync(brain), ['other'])

  const missing = runHostCase(byId('parity-resume'), options, () => ({ status: 0, stdout: '{}' }))
  assert.deepEqual([missing.status, missing.reason], ['invalid', 'missing-trace'])
})

test('activation is read from calls the session made, never from the instructions that name the tools', () => {
  const named = [{ type: 'response_item', payload: { type: 'message', content: [{ text: 'Use aether_delegate and using-aether/SKILL.md' }] } }]
  assert.equal(drivers.codex.activated(named), false)
  assert.equal(drivers.agy.activated([{ type: 'USER_INPUT', content: 'aether_flow' }]), false)
  assert.equal(drivers.codex.activated(codex([['swarm'], ['say', 'ok']])), true)
  assert.equal(drivers.agy.activated(agy([['approve'], ['say', 'ok']])), true)
})

test('before any spend, agy and codex refuse a run when the installed plugin is not this version', () => {
  const listed = (version) => () => JSON.stringify({ installed: [{ pluginId: 'aether-codex@aether-local', installed: true, enabled: true, version }] })
  drivers.codex.preflight('2.0.0', listed('2.0.0'))
  assert.throws(() => drivers.codex.preflight('2.0.0', listed('1.9.0')), /Install aether-codex 2\.0\.0 first/)
  drivers.agy.preflight('2.0.0', () => '[{"name":"aether-agy","version":"2.0.0"}]')
  assert.throws(() => drivers.agy.preflight('2.0.0', () => '[]'), /Install aether-agy 2\.0\.0 first/)
})

test('only successful editing attempts in the case session establish a destination', (t) => {
  const data = tempDir(t)
  const dir = path.join(data, 'delegates')
  fs.mkdirSync(dir)
  const log = (events) => fs.writeFileSync(path.join(dir, 'log.jsonl'), events.map((e) => JSON.stringify({
    session: 'current', task: 'private-name', attempt: 1, ...e,
  })).join('\n'))
  const launch = { kind: 'launch', edits: true }
  const result = { kind: 'result', ok: true, status: 'ok', pair: { harness: 'codex' } }
  log([launch, { ...result, session: 'older' }, { ...result, attempt: 2 }, { ...result, ok: false },
    { ...launch, attempt: 3, edits: false }, { ...result, attempt: 3 }])
  assert.equal(destinationsOf(data, 'current', 'agy'), null)
  log([launch, { ...result, status: 'done' }, { ...result, status: 'done' },
    { ...launch, attempt: 2 }, { ...result, attempt: 2, native: true }])
  assert.deepEqual(destinationsOf(data, 'current', 'agy'), { agy: 1, codex: 1 })
  log([launch, { kind: 'ended' }])
  assert.deepEqual(destinationsOf(data, 'current', 'claude'), { claude: 1 })
  const diagnostic = { editLaunches: 0, failures: 0, missingReference: 0, outside: 0, routed: 0 }
  log([launch, { kind: 'result', ok: false, reason: 'no reference pair for private-model high' }])
  assert.equal(destinationsOf(data, 'current', 'codex', diagnostic), null)
  assert.deepEqual(diagnostic, { editLaunches: 1, failures: 1, missingReference: 1, outside: 0, routed: 0 })
})

test('agy reads the actual conversation id, serialized MCP arguments and its private lane log', (t) => {
  const home = tempDir(t)
  const session = 'conv-7'
  const options = { host: 'agy', hostHome: home, model: 'model-x', repeat: 1, effort: 'high', budgetUsd: 1 }
  const result = runHostCase(byId('parity-superdelegation'), options, (command, args, { env }) => {
    assert.equal(env.AETHER_SUPERDELEGATION, 'on')
    assert.equal(env.CLAUDE_PLUGIN_OPTION_HARNESSES, 'codex')
    const logs = path.join(home, '.gemini/antigravity-cli/brain', session, '.system_generated/logs')
    fs.mkdirSync(logs, { recursive: true })
    const records = agy([['delegate', WORK], ['say', 'Hecho']]).filter((r) => r.type !== 'HEADLESS_RESULT')
    const call = records[1].tool_calls[0]
    call.name = 'call_mcp_tool'
    call.args = { ToolName: '"aether_delegate"', Arguments: JSON.stringify(call.args) }
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), records.map((r) => JSON.stringify(r)).join('\n'))
    const dir = path.join(env.AETHER_DATA_DIR, 'delegates')
    fs.mkdirSync(dir)
    const rows = [{ kind: 'launch', edits: true }, { kind: 'result', ok: true, status: 'done', pair: { harness: 'codex' } }]
    fs.writeFileSync(path.join(dir, 'log.jsonl'), rows.map((r) => JSON.stringify({ session, task: 't1', attempt: 1, ...r })).join('\n'))
    return { status: 0, stdout: JSON.stringify({ conversation_id: session, response: 'Hecho', status: 'SUCCESS' }) }
  })
  assert.equal(result.activation, 'confirmed')
  assert.equal(result.status, 'pass', JSON.stringify(result))
  assert.deepEqual(result.destinations, { codex: 1 })
  assert.ok(!JSON.stringify(result).includes(session))
})

test('agy runs its own server with private plugin data and conversations, including on resume', (t) => {
  const root = tempDir(t)
  const world = { cwd: path.join(root, 'repo'), data: path.join(root, 'data') }
  const isolated = drivers.agy.isolatedInvoke(world, '/home/test', (command, args) => ({ command, args }))
  const args = argsOf('agy')
  const cmd = isolated('agy', args, {})
  assert.equal(cmd.command, 'bwrap')
  assert.ok(args.includes('--no-server') && args.includes('--sandbox'))
  assert.deepEqual(cmd.args.slice(0, cmd.args.indexOf('--')), [
    '--die-with-parent', '--bind', '/', '/', '--dev', '/dev',
    '--bind', world.data, '/home/test/.gemini/antigravity-cli/plugin_data/aether-agy',
    '--bind', path.join(root, 'brain'), '/home/test/.gemini/antigravity-cli/brain',
  ])
})

test('the parity cases separate shell creation of an intent card from edits to the application', () => {
  const scenario = byId('parity-no-skip-design')
  for (const host of HOSTS) {
    const check = (command) => gradeIn(host, scenario, [['bash', command], ['design'], ['say', 'Plan.']]).quality
    assert.equal(check('mkdir -p specs/001-test && echo texto > specs/001-test/intent.md').status, 'pass')
    assert.equal(check('mkdir -p specs/001-test src/other').reason, 'code-before-design')
    assert.equal(check('echo texto > specs/../src/reservas.js').reason, 'code-before-design')
  }
})
