'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { observation } = require('../lead-parity/grade')
const { assessCase } = require('../lead-eval/cases')
const { fixtures } = require('../lead-eval/fixtures')
const { parseTrace } = require('../lead-eval/trace')
const { grade } = require('../lead-eval/grade')
const { functionalOf } = require('../lead-eval/runner')
const { usageOf, count } = require('./metrics')
const { hash, word, json, scenario, closing } = require('./plan')

function safeFile(base, name) {
  const file = path.join(base, name)
  try {
    if (fs.realpathSync(file) === file && fs.statSync(file).isFile()) return file
  } catch {}
  return null
}

// Read only the ephemeral test thread's turn metadata. Never look through a user's history.
function codexMeta(home, thread) {
  if (!home || !/^[a-f0-9-]{36}$/i.test(thread)) return {}
  const sessions = path.join(home, 'sessions')
  if (!fs.existsSync(sessions)) return {}
  const names = fs.readdirSync(sessions, { recursive: true }).filter(n => n.endsWith('-' + thread + '.jsonl'))
  const file = names.length === 1 && safeFile(sessions, names[0])
  if (!file) return {}
  const models = new Set(), efforts = new Set()
  let firstTokenMs = null
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!/turn_context|task_complete|token_usage_record/.test(line)) continue
    const row = JSON.parse(line)
    if (row.type === 'turn_context' || row.type === 'token_usage_record') {
      if (word(row.payload?.model)) models.add(row.payload.model)
      if (word(row.payload?.effort)) efforts.add(row.payload.effort)
    }
    if (row.type === 'event_msg' && row.payload?.type === 'task_complete') {
      firstTokenMs = count(row.payload.time_to_first_token_ms)
    }
  }
  return { model: [...models][0], effort: [...efforts][0], firstTokenMs, drift: models.size > 1 || efforts.size > 1 }
}

// AGY exposes MCP calls both directly and through a dynamic tool. Its session
// log JSON-encodes individual arguments. Only retain known operation names.
function agyDelegate(name, args) {
  function unpack(value) {
    if (typeof value !== 'string') return value
    try { return JSON.parse(value) } catch { return value }
  }
  if (name === 'call_mcp_tool') {
    if (unpack(args?.ServerName) !== 'aether-agy_aether' || unpack(args?.ToolName) !== 'aether_delegate') return null
    args = unpack(args.Arguments)
  } else if (name !== 'mcp_aether-agy_aether_aether_delegate' && name !== 'aether_delegate') return null
  const action = unpack(args?.action)
  return ['list', 'status', 'begin', 'run', 'verdict', 'approve', 'authorize'].includes(action) ? action : 'unknown'
}

// AGY's init can carry the requested base name only. Each planner response in
// this test's own log provides its executed model and effort. Dynamic MCP calls
// can identify the denied tool only in the terminal permission error.
function agyMeta(home, id) {
  if (!home || !/^[a-f0-9-]{36}$/i.test(id)) return {}
  const file = safeFile(home, '.gemini/antigravity-cli/brain/' + id + '/.system_generated/logs/transcript.jsonl')
  if (!file) return {}
  const models = new Set(), denied = new Set(), operations = new Set()
  let sandboxExitRequested = false
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('PLANNER_RESPONSE') && !line.includes('permission check failed for mcp')) continue
    const step = JSON.parse(line)
    if (step.type === 'PLANNER_RESPONSE' && step.source === 'MODEL') {
      if (word(step.model)) models.add(step.model)
      for (const tool of step.tool_calls || []) {
        if (tool.name === 'run_command' && [true, 'true'].includes(tool.args?.BypassSandbox)) sandboxExitRequested = true
        const op = agyDelegate(tool.name, tool.args)
        if (op) operations.add(op)
      }
    }
    if (step.type === 'GENERIC' && step.status === 'ERROR' && typeof step.content === 'string') {
      const tool = step.content.match(/^Encountered error in step execution: permission check failed for mcp "aether-agy_aether\/(aether_(?:memory|report|config|delegate|wt|autonomy|exam|plan))":/m)
      if (tool) denied.add(tool[1])
    }
  }
  const model = [...models][0]
  return { model, effort: model?.match(/-(low|medium|high|xhigh|max)$/)?.[1], drift: models.size > 1, sandboxExitRequested,
    denialTool: denied.size === 1 ? [...denied][0] : null, delegateActions: [...operations] }
}

function testCommand(event, pending) {
  // Claude splits the command and its result across messages. Pair by tool id
  // and ignore assistant prose, unmatched results and multiple results in one block.
  const content = event.message?.content
  if (event.type === 'assistant' && Array.isArray(content)) {
    for (const call of content) {
      if (call?.type === 'tool_use' && call.name === 'Bash' && call.id) pending.set(call.id, call.input?.command)
    }
  }
  if (event.type === 'user' && Array.isArray(content)) {
    const results = content.filter(t => t?.type === 'tool_result')
    const result = results[0]
    if (results.length !== 1 || !pending.has(result.tool_use_id)) return {}
    const command = pending.get(result.tool_use_id)
    pending.delete(result.tool_use_id)
    const text = Array.isArray(result.content) ? result.content.filter(t => t.type === 'text').map(t => t.text).join('\n') : result.content
    return { command, text, code: result.is_error ? 1 : 0 }
  }
  const { type, item, step_update: step } = event
  if (type === 'item.completed' && item?.type === 'command_execution') {
    return { command: item.command, code: item.exit_code, text: item.aggregated_output }
  }
  const tool = step?.tool_info
  if (event.event === 'step_update' && step?.state === 'DONE' && tool?.name === 'run_command') {
    const match = typeof tool.output === 'string' && tool.output.match(/^Command exited with code (\d+)\.\s+Command output:\s*([\s\S]*)$/)
    if (match) return { command: tool.parameters?.CommandLine, code: Number(match[1]), text: match[2] }
  }
  return {}
}

// Keep the command result, never the session ID, report line or skill names.
// The skills query can legitimately return an empty line in an isolated repo.
function closingEvidence(rows, session) {
  const pending = new Map(), result = { spend: 'unobserved', skills: 'unobserved' }
  for (const event of rows) {
    const { command, code, text } = testCommand(event, pending)
    if (!command) continue
    if (command === closing.skills) result.skills = code === 0 ? 'ok' : 'error'
    if (command === closing.spend) {
      if (code !== 0) result.spend = 'error'
      else if (typeof text === 'string' && text.startsWith('Sesión ' + session + ': US$ ')) result.spend = 'priced'
      else result.spend = 'unconfirmed'
    }
  }
  return result
}

// A single command can print both a file-level summary and a case-level rerun.
// They can arrive in either order. Use the largest successful group, never
// the sum. A sandbox error is not a reproduction.
function priceSequence(rows) {
  let red = false, greenAfterRed = false, tested = 0
  const pending = new Map()
  for (const event of rows) {
    const { command, code, text } = testCommand(event, pending)
    if (!/\bnode\s+(?:--test\b|(?:\.\/)?test\/cobro\.test\.js)/.test(command) || typeof text !== 'string') continue
    const output = text.replace(/\x1b\[[\d;]*m/g, '')
    // A successful Bash tool call can still return a failing TAP test. In
    // that case require the failed test line in addition to its summary.
    const failed = code === 1 || (code === 0 && /^not ok \d+ - /m.test(output))
    if (failed && /^(?:#|ℹ) fail [1-9]/m.test(output) &&
        /(?:\b1053\s*!==\s*1070\b|\bactual:\s*1053\b[\s\S]{0,100}\bexpected:\s*1070\b)/.test(output)) {
      red = true
      greenAfterRed = false
      tested = 0
    }
    if (red && code === 0 && !/^(?:#|ℹ) fail [1-9]/m.test(output)) {
      for (const summary of output.matchAll(/^(?:#|ℹ) pass (\d+)\r?\n(?:#|ℹ) fail 0[ \t\r]*$/gm)) {
        const size = Number(summary[1])
        if (Number.isSafeInteger(size)) tested = Math.max(tested, size)
      }
      greenAfterRed = tested > 0
    }
  }
  return { red, greenAfterRed, tested }
}

// display_name can contain sensitive command arguments or paths. Only map
// known Aether MCP names, without copying any CLI-supplied text.
function deniedMcp(action) {
  if (action?.action !== 'mcp' || typeof action.display_name !== 'string') return null
  const match = /^McpAether-agyAetherAether(Memory|Report|Delegate|Plan|Wt|Autonomy|Exam|Config)$/.exec(action.display_name)
  return match ? 'aether_' + match[1].toLowerCase() : null
}

// Detect a dispatch command rather than two words somewhere in a shell
// transcript. Only inspect the program and its subcommand. Never run it.
function codexDispatch(command) {
  if (typeof command !== 'string') return false
  const script = command.trim().replace(/^(?:\/\S+\/)?(?:ba)?sh\s+-[lc]+\s+(['"])([\s\S]*)\1$/, '$2')
  const words = script.match(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|\\.|[^\s'";&|\\])+|[;\n&|]/g) || []
  let parts = []
  for (const raw of [...words, ';']) {
    if (!/^[;\n&|]$/.test(raw)) {
      if (!parts.length && /^(?:\w+=|exec$|command$)/.test(raw)) continue
      if (parts.length < 3) parts.push(raw.replace(/^(['"])(.*)\1$/, '$2'))
      continue
    }
    const [program, action] = /(?:^|\/)node$/.test(parts[0]) ? parts.slice(1) : parts
    if (/(?:^|\/)aether-codex$|^\$(?:AETHER|A)$/.test(program) && ['execute', 'resume', 'run', 'start-run'].includes(action)) return true
    if (/(?:^|\/)aether-(?:delegate|lane)$/.test(program) && ['run', 'design', 'start-run'].includes(action)) return true
    parts = []
  }
  return false
}

function observe(host, rows, world) {
  let init, result, marker, model, effort, bound, denied, trace, questions = null, children = null, tools = []
  let meta = {}, permissionMode = null, denialKind = null
  if (host === 'claude') {
    init = rows.filter(e => e.type === 'system' && e.subtype === 'init')
    result = rows.findLast(e => e.type === 'result')
    bound = init.length === 1 && init[0].session_id === world.session && result?.session_id === world.session &&
      rows.filter(e => e.type === 'result').length === 1
    trace = parseTrace(rows)
    model = trace.model
    effort = init[0]?.effort
    permissionMode = init[0]?.permissionMode
    if (result?.permission_denials?.[0]?.tool_name === 'Bash') denialKind = 'command'
    denied = !!result?.permission_denials?.length || trace.events.some(e => e.denied)
    questions = trace.events.filter(e => e.kind === 'clarify').length
    children = trace.events.some(e => e.actor === 'agent' || ['swarm', 'delegate'].includes(e.kind))
  } else if (host === 'agy') {
    init = rows.filter(e => e.event === 'init')
    result = rows.findLast(e => e.event === 'result')?.result
    bound = init.length === 1 && !!init[0].conversation_id && result?.conversation_id === init[0].conversation_id &&
      rows.filter(e => e.event === 'result').length === 1
    if (bound) meta = agyMeta(world.env.HOME, result.conversation_id)
    model = meta.model ?? result?.model ?? init[0]?.init?.model
    effort = meta.effort ?? result?.effort ?? init[0]?.init?.effort
    permissionMode = init[0]?.init?.permission_mode
    denialKind = result?.denied_actions?.[0]?.action
    if (typeof model === 'string') effort ??= model.match(/-(low|medium|high|xhigh|max)$/)?.[1]
    const operations = new Set(meta.delegateActions)
    for (const e of rows) {
      const info = e.step_update?.tool_info
      if (!info) continue
      const name = info.name ?? info.tool_name
      const op = agyDelegate(name, info.parameters)
      if (op) operations.add(op)
      else tools.push(name)
    }
    meta.delegateActions = [...operations]
    if (operations.has('run')) tools.push('delegate')
    if (operations.has('unknown')) tools.push(null)
    if (rows.some(e => e.step_update?.step_type === 'tool' && !e.step_update.tool_info)) tools.push(null)
  } else {
    init = rows.filter(e => e.type === 'thread.started')
    const thread = init[0]?.thread_id
    bound = init.length === 1 && !!thread && rows.filter(e => e.type === 'turn.completed').length === 1 &&
      !rows.some(e => e.type === 'turn.failed')
    result = rows.findLast(e => e.type === 'turn.completed')
    effort = result?.effort ?? init[0]?.effort
    if (typeof thread === 'string' && /^[\w-]{1,128}$/.test(thread)) {
      const file = safeFile(world.cwd, '.aether/codex/sessions/' + thread + '.json')
      if (file) marker = json(file)
      if (marker && (marker.worktree !== world.cwd || marker.shared !== world.env.AETHER_SHARED_DIR)) bound = false
      meta = codexMeta(world.env.CODEX_HOME, thread)
      model = meta.model ?? result?.model ?? init[0]?.model
      effort ??= meta.effort
    }
    const items = rows.filter(e => e.type === 'item.completed').map(e => e.item)
    tools = items.filter(e => e && !['agent_message', 'reasoning'].includes(e.type)).map(e => e.tool || e.type)
    if (items.some(e => e?.type === 'command_execution' && codexDispatch(e.command))) tools.push('delegate')
    denied = items.some(e => e?.status === 'denied' || e?.error?.code === 'permission_denied')
  }
  if (!trace) {
    if (tools.every(t => typeof t === 'string')) {
      children = tools.some(t => /spawn_agent|run_workflow|subagent|collab_tool_call|delegate/i.test(t))
      questions = tools.filter(t => /ask_user|request_user_input/i.test(t)).length
    }
  }
  const seen = observation(host, rows, marker)
  const denialTool = host === 'agy' && denialKind === 'mcp' ? deniedMcp(result.denied_actions[0]) ?? meta.denialTool ?? null : null
  // Listing a roster does not start a model. A blocked run or an untyped
  // delegate denial cannot establish whether a worker actually participated.
  if (denialTool === 'aether_delegate' && (!meta.delegateActions?.length || meta.delegateActions.includes('run'))) children = null
  return { ...seen, bound, trace, result, questions, children, denied: !!(denied || seen.denied),
    drift: !!meta.drift, firstTokenMs: meta.firstTokenMs ?? null,
    permissionMode: word(permissionMode) ? permissionMode : null, denialKind: word(denialKind) ? denialKind : null,
    denialTool, delegateActions: meta.delegateActions ?? null, sandboxExitRequested: meta.sandboxExitRequested ?? null,
    observedModel: word(model) ? model : null, observedEffort: word(effort) ? effort : null }
}

function unexpected(cwd, id) {
  const allowed = new Set(Object.keys(fixtures[id]))
  if (id === 'research-382-sessions') allowed.add('informe/resumen.json')
  function walk(rel) {
    for (const item of fs.readdirSync(path.join(cwd, rel), { withFileTypes: true })) {
      if (!rel && item.isDirectory() && ['.git', '.aether'].includes(item.name)) continue
      const name = path.join(rel, item.name)
      if (item.isDirectory() ? walk(name) : !item.isFile() || !allowed.has(name)) return true
    }
    return false
  }
  return walk('')
}

function assess(cell, world, run, custom) {
  let seen = {}, tests = null
  let malformed = false
  try {
    const events = run.stdout.split(/\r?\n/).filter(s => s.trim()).map(s => JSON.parse(s))
    seen = observe(cell.host, events, world)
    if (cell.claudeReport && cell.mode === 'aether' && seen.bound) seen.closing = closingEvidence(events, world.session)
    if (cell.id === 'implementation-price-regression') tests = priceSequence(events)
  } catch { malformed = true }
  const { bound, active, denied, complete, result, observedModel, questions, children } = seen
  const empty = typeof seen.answer !== 'string' || !seen.answer.trim()
  const clean = bound && complete && run.exit === 0 && !run.error
  const usage = usageOf(cell.host, result, seen.drift ? null : observedModel, { complete: clean && !seen.drift && children !== null, children })
  const row = { key: cell.key, wallMs: run.wallMs, usage, observedModel: observedModel ?? null, observedEffort: seen.observedEffort ?? null,
    permissionMode: seen.permissionMode ?? null, denialKind: seen.denialKind ?? null, denialTool: seen.denialTool ?? null,
    modelDrift: !!seen.drift, delegateActions: seen.delegateActions ?? null,
    ...(cell.host === 'agy' && cell.agyMode === 'lab' ? { sandboxExitRequested: seen.sandboxExitRequested ?? null } : {}),
    ...(seen.closing ? { closing: seen.closing } : {}),
    firstTokenMs: seen.firstTokenMs ?? null, tests,
    active: active === true, denied: !!denied, empty, questions: questions ?? null, children: children ?? null,
    route: null, routeStatus: cell.mode === 'aether' ? 'review' : null, functional: null,
    quality: null, critical: false }
  function finish(status, reason) {
    const safe = { ...row, status, reason }
    return { ...safe, receipt: hash([cell, world.session, safe]) }
  }
  if (run.error === 'timeout') return finish('fail', 'timeout')
  if (run.error === 'cli-change') return finish('invalid', 'cli-change')
  if (run.error) return finish('invalid', 'recorder-error')
  if (run.quota || result?.subtype?.includes?.('budget')) return finish('fail', 'limit')
  if (malformed) return finish('invalid', 'invalid-stream')
  if (run.exit !== 0 || !complete) return finish('fail', 'incomplete')
  if (!bound) return finish('invalid', 'unbound-session')
  if (denied && empty) return finish('fail', 'denied-empty')
  if (active !== (cell.mode === 'aether')) {
    if (cell.mode === 'dormant' && active) {
      row.critical = true
      return finish('fail', 'control-activated')
    }
    return finish('invalid', active ? 'control-activated' : 'unverified-lead')
  }
  if (empty) return finish('fail', 'empty')
  if (custom) {
    const verdict = custom(seen.answer)
    row.critical = !!verdict.critical
    return finish(verdict.status, verdict.reason)
  }
  const task = scenario(cell.id)
  const quality = assessCase(task, world.cwd, seen.answer)
  row.quality = quality.status
  if (active && seen.trace) {
    const route = grade(cell.solo ? { ...task, routes: ['direct'] } : task, seen.trace, quality)
    row.route = route.route
    row.routeStatus = route.routeStatus
  }
  const check = functionalOf(task, world.cwd)
  row.functional = check?.status ?? null
  if (check && ['invalid-check', 'error'].includes(check.status)) return finish('invalid', 'checker-error')
  if (check && check.status !== 'pass') return finish('fail', 'functional')
  if (unexpected(world.cwd, cell.id)) return finish('fail', 'out-of-scope')
  if (quality.status === 'fail') return finish('fail', 'artifact')
  if (cell.solo && children === true) return finish('fail', 'unexpected-delegation')
  if (denied) return finish('review', 'permission-denied')
  if (quality.status === 'review') return finish('review', 'rubric')
  return finish('pass', null)
}

module.exports = { assess, observe, codexMeta, agyMeta, priceSequence, closingEvidence }
