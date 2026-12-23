'use strict'

// Runs the swarm workflow (plugins/aether/workflows/run.workflow.js) in Node with the workflow
// runtime's functions stubbed. Agents answer from scripted handlers, so a test checks the
// control flow and the order of calls without spending tokens. Ops commands for aether-wt and
// aether-lane answer as the bins would; a lane handler can replace the aether-lane answers.
// Another workflow of the plugin runs the same way, with the roles, the command reader and the
// default answers its test gives (see runWorkflow's options).

const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN } = require('./helpers.js')
const lanes = require('../plugins/aether/lib/lanes.js')
const { ladderCommand } = require('../plugins/aether/lib/wt-ladder.js')

const WORKFLOWS = path.join(PLUGIN, 'workflows')
const SWARM_SCRIPT = 'run.workflow.js'
const SWARM_ROLES = ['implementer', 'supervisor', 'reviewer', 'ops']
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor

// The runtime replays a resumed run by repeating its calls, so a workflow may not read the
// clock or random numbers. These stand-ins make any such read fail the test.
function forbidden(what) {
  return () => {
    throw new Error(`${what} is not allowed in a workflow`)
  }
}
function NoDate() {
  throw new Error('Date is not allowed in a workflow')
}
NoDate.now = forbidden('Date.now()')
const NoRandomMath = Object.create(Math, { random: { value: forbidden('Math.random()') } })

function loadWorkflow(script) {
  const source = fs.readFileSync(path.join(WORKFLOWS, script), 'utf8')
  if (!source.startsWith('export const meta = {')) throw new Error(`${script} must start with \`export const meta = {\``)
  const body = source.replace('export const meta', 'const meta')
  if (/^\s*(import|export)\b|\bimport\s*\(/m.test(body)) throw new Error('a workflow cannot import modules')
  return new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', 'Date', 'Math', 'require', 'process', body)
}

// What a clean aether-wt prints for each command the workflow gives the ops agent.
function aetherWt(call, state) {
  const [first, second] = call.command.rest
  switch (call.command.verb) {
    case 'merge':
      state.merged.add(second)
      return { merged: true, commit: `merge-${second}` }
    case 'remove':
      return { removed: true, patch: state.merged.has(second) ? null : path.join(state.args.runDir, 'patches', `${second}.patch`) }
    case 'diff':
      return { path: path.join(state.args.runDir, 'packages', 'final.diff'), base: state.args.integration.base, head: 'f1a1' }
    case 'status':
      return state.merged.has(second) ? { merged: true, branch: `aether/${first}/${second}`, commit: `merge-${second}`, head: `head-${second}` } : { merged: false, branch: `aether/${first}/${second}`, commit: null, head: `head-${second}` }
    case 'salvage':
      return { salvaged: false, files: [], committed: [], left: [], head: null, package: null }
    // The unit's worktree and branch as ensure hands them back; `advanced` or `conflict` come from the test's `ensure` option.
    case 'ensure':
      return { path: `wt-${second}`, branch: `aether/${first}/${second}`, created: false, salvaged: false, ...(state.ensure[second] || {}) }
    case 'sweep':
      return { removedWorktrees: [], removedBranches: [], remaining: { worktrees: [], branches: [] } }
    // A glob Owns entry is expanded from the unit worktree. Empty unless a test lists files, so a
    // glob that names nothing yet stays one item and the retry is not split (issue 14).
    case 'ls-files':
      return { files: [] }
    case 'gate':
      return { pass: true, checks: 'pass', findings: [], detail: '', tests: '# pass 12', knownFailures: [], timedOut: false, files: ['src/t1/a.js'] }
    case 'stuck':
      return { stuck: true, task: second, state: 'waiting', branch: `aether/${first}/${second}`, worktree: `wt-${second}`, head: `head-${second}`, outside: [], left: [] }
    case 'stuck-end': {
      const at = call.command.rest.indexOf('--outcome')
      return { ended: true, task: second, outcome: at === -1 ? undefined : call.command.rest[at + 1] }
    }
    case 'ladder': {
      const [first, second] = call.command.rest
      const rest = call.command.rest
      const flagVal = (name) => {
        const i = rest.indexOf(name)
        return i === -1 ? undefined : rest[i + 1]
      }
      const verdict = flagVal('--verdict')
      const payload = flagVal('--payload')
      const digestVal = flagVal('--digest')
      const repoRoot = state.args && state.args.repoRoot ? state.args.repoRoot : process.cwd()
      try {
        if (payload) {
          fs.mkdirSync(path.dirname(payload), { recursive: true })
          fs.writeFileSync(payload, call.payload ? call.payload.text : '', 'utf8')
          return ladderCommand(repoRoot, first, second, {
            verdict,
            payload,
            digest: digestVal,
            ladder: state.ladder,
          })
        }
        return ladderCommand(repoRoot, first, second, {
          ladder: state.ladder,
        })
      } catch (err) {
        return { error: err.message }
      }
    }
    default:
      throw new Error(`unexpected command for run ${first}: ${call.command.line}`)
  }
}

const DEADLINE_TICK = /: deadline \d+\/\d+$/
const STUCK_TICK = /: stuck wait \d+\/\d+$/
const stuckWaiting = (seconds) => ({ exitCode: 0, stdout: `${JSON.stringify({ paused: seconds, state: 'waiting', stop: false })}\n` })
const LEVEL = { low: 'low', medium: 'medium', high: 'high', xhigh: 'high' }
const GROUP = { 'gemini-3.8-flash': 'gemini', 'claude-sonnet-5-5': 'claude', 'claude-opus-5-5': 'claude', 'gpt-5.5-codex': 'openai', 'grok-4.7': 'grok' }
// The harness that runs a model when it is not agy's. A lane call names only its model, so this stands in for aether-lane's choice.
const HARNESS_OF = { 'gpt-5.5-codex': 'codex', 'grok-4.7': 'grok' }

// The lane block of a finished call, built from the flags its start was given.
function laneOf(started) {
  return {
    harness: HARNESS_OF[started.model] || 'agy',
    model: `${started.model}-${LEVEL[started.effort]}`,
    group: GROUP[started.model],
    effort: started.effort,
    durationMs: 1000,
    usage: { input: 1000, output: 200, thinking: 0, cacheRead: 500, total: 1200 },
    conversation: `conv-${started.call}`,
  }
}

// What aether-lane prints for a finished call, with the digest it computes.
function laneAnswer({ status = 'ok', result = null, lane, detail = '', files = null }) {
  const answer = { done: true, status, result, lane, detail }
  if (files) answer.files = files
  answer.digest = lanes.resultDigest({ result, lane })
  return answer
}

// What a clean `aether-lane pick` prints when no external pair takes the call: the native pair of the flags
// (points are stand-ins: no workflow test reads them).
function nativeDecision({ call, role, model, effort }) {
  const native = { id: `claude/${model}@${effort}`, model, effort, family: `claude-${model}-5-5`, intelligence: 50 }
  return { requested: 50, reference: { id: native.id, model, effort, intelligence: 50 }, picked: null, native, candidates: [], reason: `native ${native.id}: no external pair is a candidate`, call, role }
}

// What a clean aether-lane prints: no external pair for any call, every call started, and every wait done
// with the role's default answer.
function aetherLane(call, defaults) {
  switch (call.command.verb) {
    case 'pause':
      return { paused: Number(call.command.rest[1]) }
    case 'start':
      return { started: true, model: `${call.lane.model}-${LEVEL[call.lane.effort]}`, group: GROUP[call.lane.model] }
    case 'wait':
    case 'result': {
      if (!call.started) return { error: `no such lane call: ${call.lane.call}` }
      const role = call.started.role
      const result = defaults[role]({ role, unit: call.started.task || null, n: 1, lane: call.started })
      return laneAnswer({ result, lane: laneOf(call.started) })
    }
    case 'stop':
      return { stopped: [call.lane.call] }
    case 'took':
      return { logged: true }
    case 'pick':
      return nativeDecision(call.lane)
    default:
      throw new Error(`unexpected aether-lane command: ${call.command.line}`)
  }
}

// Default answers: every implementer finishes, every supervisor approves, the final reviewer
// passes, and every ops command succeeds.
function defaultHandlers(state) {
  const defaults = {
    implementer: () => ({ status: 'DONE', summary: 'Implemented the brief.', head: 'abc1234', tests: '3/3 pass', concerns: '', question: '' }),
    supervisor: () => ({ verdict: 'approve', findings: [], ruling: 'Approve: the diff meets the brief.', guidance: '', question: '' }),
    reviewer: () => ({ verdict: 'ready', findings: [], declined: [], summary: 'Ready to merge.' }),
    ops: (call) => aetherWt(call, state),
  }
  defaults.lane = (call) => aetherLane(call, defaults)
  return defaults
}

function parseCommand(prompt) {
  // The split pass lists the worktree through the ops agent (a workflow cannot read the disk).
  // Checked before the bin match: the prompt's `cd` line is not an aether-wt command.
  const listed = prompt.match(/git -C '([^']*)' ls-files/)
  if (listed) return { tool: 'git', line: listed[0], verb: 'ls-files', rest: [listed[1]] }
  const m = prompt.match(/(aether-wt|aether-lane) ([a-z]+(?:-[a-z]+)*)((?: [^\s']+)*)/)
  if (!m) return null
  return { tool: m[1], line: m[0], verb: m[2], rest: m[3].trim().split(' ').filter(Boolean) }
}

// The run, the call and the --flags of an aether-lane command.
function laneFlags(rest) {
  const flags = { run: rest[0], call: rest[1] }
  for (let i = 2; i < rest.length; i += 2) flags[rest[i].replace(/^--/, '')] = rest[i + 1]
  return flags
}

function payloadOf(prompt) {
  const m = /^=== aether-lane payload: (.+) ===$/m.exec(prompt)
  return m ? { path: m[1], text: prompt.slice(m.index + m[0].length + 1) } : null
}

// The args as the stubs see them, with how many JSON string layers were peeled to reach them (0 for an object).
// Invalid input is the workflow's to reject, not the harness's: a text that is not JSON gives a null value.
function peelArgs(args) {
  let value = args
  let layers = 0
  for (let i = 0; i < 2 && typeof value === 'string'; i++) {
    try {
      value = JSON.parse(value)
      layers++
    } catch {
      return { value: null, layers }
    }
  }
  return { value, layers }
}

function parseLeniently(args) {
  return peelArgs(args).value
}

// The same number of JSON string layers around a value: a string arrives as a string, a doubly encoded one doubly encoded,
// so the flow decodes the args as the Lead's or the Designer's text reaches it.
function encodeLayers(value, layers) {
  let out = value
  for (let i = 0; i < layers; i++) out = JSON.stringify(out)
  return out
}

// Lets the other units' calls start before this one goes on.
function tick() {
  return new Promise((resolve) => setImmediate(resolve))
}

// Runs the swarm workflow with `args`. A handler in `overrides` replaces the default for its role and
// gets (call, fallback): `call` describes the agent call, with `n` counting this role's calls for
// the unit (ops: for the unit and command); `fallback` is the default handler. An ops handler
// returns what aether-wt would print, or null for an agent that failed. `overrides.lane` answers
// aether-lane commands the same way, and may also return a string, printed as it is. By default `pick` answers with
// the native pair of its flags, and `took` with { logged: true }.
//
// An aether-lane call also carries `lane` (its run, call and flags), `payload` ({ path, text }, for
// a start), `digestOk` (for a start: whether --digest matches the payload) and `started` (for a
// wait, result or stop: the flags its start was given). A wait, result or stop also carries its start's
// role in `lane.role`.
//
// Resolves to { result, error, calls, events, logs, maxActive, ticks }. `events` holds "start <key>" and
// "end <key>" lines in order, where <key> is the role (and ops command) plus the unit.
//
// `options.script` runs another workflow of plugins/aether/workflows/ instead, with no lane bookkeeping:
// - `roles` are the agent types it may call, as aether:<role>;
// - `commandOf(prompt)` reads an ops call's command, as `call.command` ({ verb, ... }); `call.kind` is ops:<verb>,
//   and `call.payload` is the payload the prompt carries, or null;
// - `defaults(state)` makes the run's default handlers, one set per run.
// An ops handler may then also return { raw: { exitCode, stdout } }, which the workflow gets as it is.
async function runWorkflow(args, overrides = {}, options = {}) {
  const custom = Boolean(options.script)
  const script = custom ? options.script : SWARM_SCRIPT
  const roles = custom ? options.roles : SWARM_ROLES
  // The wait of the stuck units: the scenario's stuckWaitSeconds, or 0 when it gives none, even when
  // aether-plan compile printed another value. Anything that is not an object reaches the flow as it is.
  // The patched object goes back to the flow at the depth the args arrived with, so readArgs decodes the strings it is given.
  const peeled = peelArgs(args)
  const parsed = peeled.value
  const flowArgs = !custom && parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? encodeLayers({ ...parsed, stuckWaitSeconds: 'stuckWait' in overrides ? overrides.stuckWait : 0 }, peeled.layers)
    : args
  const state = { args: parseLeniently(flowArgs), merged: new Set(), lanes: {}, ladder: overrides.ladder || options.ladder, ensure: overrides.ensure || {} }
  const defaults = custom ? options.defaults(state) : defaultHandlers(state)
  const calls = []
  const events = []
  const logs = []
  const active = {}
  const maxActive = {}
  // The ticks of a native agent's time cap (`aether-lane pause`, labelled `...: deadline N/M`): they are the script's
  // clock, so they are kept apart from `calls`. By default a tick never ends, so no cap is reached; a test that wants
  // the clock to run gives overrides.deadline, which gets ({ label, seconds }) and may return a reply { exitCode, stdout }.
  const ticks = []

  async function agent(prompt, opts = {}) {
    if (!opts.agentType) throw new Error('every agent call needs an agentType')
    const role = opts.agentType.replace(/^aether:/, '')
    if (!roles.includes(role)) throw new Error(`unknown agent type: ${opts.agentType}`)
    if (!custom && role === 'ops' && (DEADLINE_TICK.test(opts.label || '') || STUCK_TICK.test(opts.label || ''))) {
      const seconds = Number(/--seconds (\d+)/.exec(prompt)[1])
      const stuck = STUCK_TICK.test(opts.label || '')
      if (!overrides.deadline) {
        // Record the tick before returning. A stuck wait with no clock still leaves a tick,
        // so an empty `ticks` means the wait did not run (#256 26).
        if (stuck) ticks.push({ label: opts.label, seconds, prompt })
        if (stuck) return stuckWaiting(seconds)
        return new Promise(() => {})
      }
      ticks.push({ label: opts.label, seconds, prompt })
      await tick()
      const reply = await overrides.deadline({ label: opts.label, seconds })
      return reply || (stuck ? stuckWaiting(seconds) : { exitCode: 0, stdout: `${JSON.stringify({ paused: seconds })}\n` })
    }
    const unitMatch = (opts.label || '').match(/^(task-\d+):/)
    const command = role === 'ops' ? (custom ? options.commandOf(prompt) : parseCommand(prompt)) : null
    const isLane = !custom && Boolean(command && command.tool === 'aether-lane')
    const isLadder = !custom && Boolean(command && command.tool === 'aether-wt' && command.verb === 'ladder')
    const isStuckOpen = !custom && Boolean(command && command.tool === 'aether-wt' && command.verb === 'stuck')
    const call = {
      role,
      model: opts.model,
      effort: opts.effort,
      label: opts.label,
      phase: opts.phase,
      schema: opts.schema,
      prompt,
      unit: unitMatch ? unitMatch[1] : null,
      command,
      lane: isLane ? laneFlags(command.rest) : null,
      payload: isLane || isLadder || isStuckOpen || (custom && role === 'ops') ? payloadOf(prompt) : null,
    }
    if (isLane && command.verb === 'start') {
      call.digestOk = Boolean(call.payload) && lanes.digest(call.payload.text) === call.lane.digest
      state.lanes[call.lane.call] = call.lane
    }
    if (isLane && command.verb !== 'start') call.started = state.lanes[call.lane.call] || null
    if (isLane && ['wait', 'result', 'stop'].includes(command.verb) && call.started) call.lane.role = call.started.role
    const kind = command ? (isLane ? `ops:lane-${command.verb}` : `ops:${command.verb}`) : role
    call.n = calls.filter((c) => c.unit === call.unit && c.kind === kind).length + 1
    call.kind = kind
    calls.push(call)
    const key = call.unit ? `${kind} ${call.unit}` : kind
    active[kind] = (active[kind] || 0) + 1
    maxActive[kind] = Math.max(maxActive[kind] || 0, active[kind])
    events.push(`start ${key}`)
    try {
      await tick()
      const handler = isLane ? overrides.lane || defaults.lane : overrides[role] || defaults[role]
      const answer = await handler(call, isLane ? defaults.lane : defaults[role])
      if (role !== 'ops' || answer === null) return answer
      if (answer.raw) return answer.raw
      if (typeof answer === 'string') return { exitCode: 0, stdout: answer }
      return { exitCode: answer.error ? 1 : 0, stdout: `${JSON.stringify(answer)}\n` }
    } finally {
      await tick()
      active[kind]--
      events.push(`end ${key}`)
    }
  }

  const parallel = (thunks) => Promise.all(thunks.map((thunk) => thunk()))
  const pipeline = forbidden('pipeline() in this harness')
  const phase = (title) => events.push(`phase ${title}`)
  const log = (message) => logs.push(String(message))

  let result = null
  let error = null
  try {
    result = await loadWorkflow(script)(agent, parallel, pipeline, phase, log, flowArgs, NoDate, NoRandomMath, undefined, undefined)
  } catch (err) {
    error = err
  }
  return { result, error, calls, events, logs, maxActive, ticks }
}

module.exports = { runWorkflow, laneAnswer, laneOf, HARNESS_OF }
