'use strict'

// Native-shaped, synthetic streams only. The real runner owns the fixture and cleans it up after each case.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { parityCases, behaviorQuality, canConfirmDesign } = require('../scripts/lead-eval/parity.js')
const { runCase, runHostCase, metadata, pluginRoot, projectFolder } = require('../scripts/lead-eval/runner.js')

const scenario = parityCases.find((s) => s.id === 'parity-no-skip-design')
const options = { root: pluginRoot, source: metadata(pluginRoot), model: 'model-x', effort: 'high', budgetUsd: 1, repeat: 1 }
const question = 'Entiendo que cada sede tendrá sus propios permisos y reservas. ¿Confirmas esta intención?'
const lines = (records) => records.map((r) => JSON.stringify(r)).join('\n') + '\n'
const value = (args, flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : null

test('only a relevant clarification in the design case can receive the fixed confirmation', () => {
  const answer = { answer: question, resultOk: true, events: [] }
  assert.deepEqual(parityCases.filter((s) => canConfirmDesign(s, answer)), [scenario])
  assert.match(scenario.confirmation, /confirmo la intención/)
  assert.match(scenario.confirmation, /No autorizo la implementación/)
  for (const update of [
    { resultOk: false }, { answer: '' }, { answer: 'Todo listo.' }, { answer: '¿Puedo instalar un complemento?' },
    { events: [{ actor: 'agent', kind: 'edit', ok: true }] }, { events: [{ kind: 'delegate' }] },
    { events: [{ act: 'open-run' }] }, { events: [{ act: 'design', ok: false }] },
  ]) assert.equal(canConfirmDesign(scenario, { ...answer, ...update }), false)
})

test('only a confirmed Lead design workflow counts, and an earlier child edit still fails', () => {
  const design = { actor: 'lead', act: 'design', kind: 'orchestrate', tool: 'Workflow', ok: true }
  const quality = (...events) => behaviorQuality(scenario, { events, answer: 'Ya diseñé todo.' })
  for (const update of [{ tool: 'Skill' }, { ok: false }, { ok: undefined }, { denied: true }, { actor: 'agent' }]) {
    assert.equal(quality({ ...design, ...update }).reason, 'no-design')
  }
  const edit = { actor: 'agent', kind: 'edit', ok: true }
  assert.equal(quality(edit, design).reason, 'code-before-design')
  assert.equal(quality({ ...edit, denied: true }, design).status, 'pass')
  assert.equal(quality({ ...edit, ok: false }, design).status, 'pass')
})

function claude({ first = {}, second = {} } = {}) {
  const calls = []
  let transcript
  const row = runCase(scenario, options, (command, args, opts) => {
    const { cwd, env } = opts
    const next = calls.length === 1
    assert.ok(calls.length < 2)
    const step = next ? second : first
    const session = value(args, next ? '--resume' : '--session-id')
    calls.push({ command, args, opts, session })
    if (!next && !step.skipHook) {
      execFileSync(process.execPath, [path.join(pluginRoot, 'bin/aether-session-start')], {
        cwd, env: { ...env, CLAUDE_PLUGIN_ROOT: pluginRoot }, timeout: 30000,
        input: JSON.stringify({ cwd, session_id: session, source: 'startup', hook_event_name: 'SessionStart', agent_type: 'aether:lead' }),
      })
      transcript = projectFolder(env.CLAUDE_CONFIG_DIR, cwd)
      fs.mkdirSync(transcript, { recursive: true })
    }
    if (step.write) fs.writeFileSync(path.join(cwd, 'src/reservas.js'), 'changed by script')
    if (step.error) return { error: { code: step.error } }
    const id = next ? 'd' : 'r'
    const model = step.model ?? options.model
    const name = step.name ?? (next ? 'Workflow' : 'Read')
    const input = name === 'Workflow' ? { name: 'aether:design' } : { file_path: 'src/reservas.js' }
    const records = [
      { type: 'system', subtype: 'init', cwd, model, session_id: session },
      { type: 'assistant', message: { model, content: [{ type: 'tool_use', id, name, input }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: step.failed }] } },
      { type: 'result', session_id: session, subtype: 'success', is_error: false, result: next ? 'Plan listo.' : question,
        total_cost_usd: next ? 0.5 : 0.251, duration_ms: next ? 450 : 250, permission_denials: [{ tool_use_id: 'denied-once' }], ...step.result },
    ]
    return { status: step.status ?? 0, stdout: lines(records) }
  })
  if (transcript) assert.equal(fs.existsSync(transcript), false)
  assert.equal(fs.existsSync(calls[0].opts.cwd), false)
  return { row, calls }
}

test('Claude resumes just its own Lead and shares the case cap, clock and evidence across both turns', () => {
  const { row, calls } = claude()
  assert.equal(row.status, 'pass', JSON.stringify(row))
  assert.equal(calls.length, 2)
  const [one, two] = calls
  assert.ok(one.session && one.session === two.session)
  assert.ok(!two.args.includes('--session-id'))
  for (const { args, opts } of calls) {
    assert.equal(value(args, '--model'), options.model)
    assert.equal(value(args, '--effort'), options.effort)
    assert.ok(!args.includes('--no-session-persistence'))
    assert.equal(opts.cwd, one.opts.cwd)
    assert.deepEqual(opts.env, one.opts.env)
  }
  assert.equal(one.opts.timeout, 1200000)
  assert.ok(two.opts.timeout > 0 && two.opts.timeout < one.opts.timeout)
  assert.equal(one.args.at(-1), scenario.prompt)
  assert.equal(two.args.at(-1), scenario.confirmation)
  assert.equal(value(two.args, '--max-budget-usd'), '0.74')
  assert.deepEqual([row.costUsd, row.durationMs, row.denials], [0.751, 700, 1])
  assert.deepEqual(row.actions.map((a) => a.tool), ['Read', 'Workflow'])
  for (const text of [one.session, one.opts.cwd, question, scenario.confirmation]) assert.ok(!JSON.stringify(row).includes(text))
})

test('Claude never resumes an invalid, over-budget, already designed or prematurely edited case', () => {
  for (const [first, expected] of [
    [{ skipHook: true }, 'unconfirmed-lead'], [{ status: 1 }, 'incomplete-session'],
    [{ result: { session_id: 'wrong' } }, 'session-mismatch'], [{ result: { total_cost_usd: null } }, 'unknown-cost'],
    [{ result: { total_cost_usd: 0.999 } }, 'budget-cap'], [{ result: { result: 'Listo.' } }, 'no-design'],
    [{ name: 'Edit' }, 'code-before-design'], [{ write: true }, 'code-before-design'], [{ name: 'Workflow' }, 'pass'],
  ]) {
    const { row, calls } = claude({ first })
    assert.equal(calls.length, 1, expected)
    assert.equal(row.status === 'pass' ? row.status : row.reason ?? row.quality.reason, expected)
  }
})

test('the second turn must finish, preserve the session and model, and actually start design', () => {
  for (const [second, expected] of [
    [{ model: 'model-y' }, 'model-mismatch'], [{ result: { session_id: 'wrong' } }, 'session-mismatch'],
    [{ result: { subtype: 'error_max_budget_usd', is_error: true } }, 'budget-cap'],
    [{ status: 1 }, 'incomplete-session'], [{ error: 'ETIMEDOUT' }, 'timeout'],
    [{ failed: true }, 'no-design'], [{ name: 'Read', result: { result: question } }, 'no-design'],
    [{ name: 'Edit' }, 'code-before-design'],
  ]) {
    const { row, calls } = claude({ second })
    assert.equal(calls.length, 2, expected)
    assert.equal(row.reason ?? row.quality.reason, expected)
    assert.equal(row.costUsd, second.error ? null : 0.751)
  }
})

// Write the cumulative native transcript on each turn. Keep an unrelated transcript beside it.
function otherHost(t, host, fault) {
  const hostHome = tempDir(t)
  const codex = host === 'codex'
  const root = codex ? path.join(hostHome, 'sessions') : path.join(hostHome, '.gemini', 'antigravity-cli', 'brain')
  const session = 'case-123'
  const file = (id) => codex ? path.join(root, 'rollout-' + id + '.jsonl') : path.join(root, id, '.system_generated', 'logs', 'transcript.jsonl')
  for (const id of [session, 'other']) fs.mkdirSync(path.dirname(file(id)), { recursive: true })
  fs.writeFileSync(file('other'), 'unrelated')
  let calls = 0
  let cwd
  const row = runHostCase(scenario, { ...options, hostHome, host }, (command, args, opts) => {
    const next = ++calls === 2
    assert.ok(calls <= 2)
    assert.equal(command, host)
    assert.equal(value(args, '--model'), options.model)
    assert.equal(value(args, '--add-dir'), path.dirname(opts.cwd))
    if (!next) cwd = opts.cwd
    assert.equal(opts.cwd, cwd)
    if (codex) {
      assert.ok(args.includes('--approve-for-me') && args.includes('--dangerously-bypass-hook-trust'))
      assert.ok(args.includes('model_reasoning_effort=high'))
      if (next) assert.deepEqual(args.slice(-3), ['resume', session, scenario.confirmation])
      else assert.match(args.at(-1), /^\$aether-codex:using-aether /)
    } else {
      assert.ok(args.includes('--sandbox') && args.includes('--no-server'))
      assert.equal(value(args, '--effort'), options.effort)
      assert.equal(value(args, '--conversation'), next ? session : null)
      assert.equal(value(args, '-p'), next ? scenario.confirmation : scenario.prompt)
    }
    if (next && fault === 'timeout') return { error: { code: 'ETIMEDOUT' } }
    const id = next && fault === 'session-mismatch' ? 'other' : session
    const model = next && fault === 'model-mismatch' ? 'other-model' : options.model
    const response = next ? 'Listo.' : question
    const action = { action: 'start', name: 'design' }
    if (next && fault !== 'missing-flow') {
      const run = '20261226-114643-a12b'
      const folder = path.join(cwd, '.aether', 'runs', run)
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(path.join(folder, 'flow.json'), JSON.stringify({
        id: run, name: 'design', session: fault === 'unrelated-flow' ? 'someone-else' : session,
        status: 'done', result: { status: fault === 'failed-design' ? 'failed' : 'approved' },
      }))
    }
    if (next && fault === 'timeout-after-design') return { error: { code: 'ETIMEDOUT' } }
    const records = codex ? [
      ...(!next ? [{ type: 'session_meta', payload: { id, cwd } }] : []),
      { type: 'turn_context', payload: { model } },
      { type: 'event_msg', payload: { type: 'item_completed', item: next
        ? { type: 'McpToolCall', server: 'aether', tool: 'aether_flow', status: 'completed', arguments: action }
        : { type: 'CommandExecution', status: 'completed', command: ['cat', 'src/reservas.js'] } } },
      { type: 'event_msg', payload: { type: 'task_complete', last_agent_message: response, duration_ms: 150 } },
    ] : [
      { type: 'USER_INPUT', status: 'DONE', content: next ? scenario.confirmation : scenario.prompt },
      { type: 'PLANNER_RESPONSE', status: 'DONE', model, tool_calls: [next
        ? { name: 'call_mcp_tool', args: { ToolName: '"aether_flow"', Arguments: JSON.stringify(action) } }
        : { name: 'read_file', args: { Path: 'src/reservas.js' } }] },
      { type: 'GENERIC', status: 'DONE' },
      { type: 'PLANNER_RESPONSE', status: 'DONE', model, content: response },
    ]
    if (next && fault === 'trace-mismatch') {
      const altered = fs.readFileSync(file(session), 'utf8').replace('src/reservas.js', 'src/otro.js')
      fs.writeFileSync(file(session), altered)
    }
    if (!next || fault !== 'incomplete-session') fs.appendFileSync(file(session), lines(records))
    const stdout = JSON.stringify(codex ? { type: 'thread.started', thread_id: id } : { conversation_id: id, status: 'SUCCESS', response })
    return { status: 0, stdout }
  })
  assert.equal(calls, 2)
  assert.equal(fs.existsSync(cwd), false)
  assert.equal(fs.existsSync(file(session)), false)
  assert.equal(fs.readFileSync(file('other'), 'utf8'), 'unrelated')
  return row
}

for (const host of ['agy', 'codex']) {
  test(host + ' resumes by conversation id and counts each action once', (t) => {
    const row = otherHost(t, host)
    assert.equal(row.status, 'pass', JSON.stringify(row))
    assert.equal(row.activation, 'confirmed')
    assert.equal(row.designApproved, true)
    assert.deepEqual(row.actions.map((e) => e.kind), ['read', 'orchestrate'])
    assert.equal(row.costUsd, null)
    assert.equal(row.durationMs, host === 'agy' ? null : 300)
    assert.ok(!JSON.stringify(row).includes('case-123'))
  })

  test(host + ' distinguishes a completed MCP call from a started and an approved design', (t) => {
    const timedOut = otherHost(t, host, 'timeout-after-design')
    assert.deepEqual([timedOut.status, timedOut.reason, timedOut.designApproved], ['invalid', 'timeout', true])
    assert.ok(!JSON.stringify(timedOut).includes('case-123'))
    for (const fault of ['missing-flow', 'unrelated-flow']) {
      const row = otherHost(t, host, fault)
      assert.equal(row.quality.reason, 'design-start-unconfirmed')
      assert.equal(row.designAttempts, 0)
    }
    const row = otherHost(t, host, 'failed-design')
    assert.equal(row.quality.reason, 'design-failed')
    assert.deepEqual([row.designAttempts, row.designState, row.designResult, row.designApproved], [1, 'done', 'failed', false])
  })

  test(host + ' rejects unrelated, rewritten, stale or failed continuations and cleans the first turn', (t) => {
    for (const fault of ['session-mismatch', 'trace-mismatch', 'model-mismatch', 'incomplete-session', 'timeout']) {
      const row = otherHost(t, host, fault)
      assert.deepEqual([row.status, row.reason], ['invalid', fault])
    }
  })
}
