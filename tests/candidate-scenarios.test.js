'use strict'

// The four scenarios of spec 068 R18, end to end with simulated agents and executors. Each one groups what the
// suites already cover with doubles: a session that is not a Lead (the guard, the session start and aether-observe),
// the Lead's direct use of aether-delegate, a delegate run with only Claude and with a simulated external executor, and a
// whole swarm with only Claude and with a simulated lane. No test calls a model, a provider, the network or GitHub:
// the agents are the stubs of tests/workflow-harness.js, the external executor is the runChain double of runTask, and
// every record is synthetic and lives in a temporary folder.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, NO_LANES_CONFIG, LEAD_START, SESSION_COMMANDS, tempDir, makeRepo, compile, runSessionStart } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')
const { markSession } = require('../plugins/aether/lib/session.js')
const delegateTask = require('../plugins/aether/lib/delegate-task.js')
const delegateRun = require('../plugins/aether/lib/delegate-run.js')
const log = require('../plugins/aether/lib/delegate-log.js')

const bin = (name) => path.join(PLUGIN, 'bin', name)
const DELEGATE_BIN = bin('aether-delegate')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const EXTERNAL = { lanes: true, harnesses: ['grok'], deadlines: { quotaMs: 1 } }
const GROK = { id: 'grok/grok-4.7@high', harness: 'grok', model: 'grok-4.7', effort: 'high', group: 'grok' }
const ANSWER = 'The file has three cases, all covered.'
const listing = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : [])
const kindsOf = (dataDir, id) => log.readEntries(dataDir, { task: id }).map((entry) => entry.kind)

// The environment of a bin run: the owner's variables are not inherited (the helpers scrub AETHER_*), the data folder is
// the test's own, and the irreversible actions are refused rather than only logged.
const envOf = (dataDir, extra = {}) => ({ ...process.env, AETHER_DATA_DIR: dataDir, AETHER_IRREVERSIBLE: 'enforce', AETHER_LANES_CONFIG: NO_LANES_CONFIG, ...extra })

test('a session that is not a Lead has no effect: no write, no pending entry, no observe record, no bootstrap', (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  const before = [repo.dir, dataDir].map(listing)
  const specWrite = { hook_event_name: 'PreToolUse', session_id: 'plain-1', cwd: repo.dir, tool_name: 'Write', tool_input: { file_path: path.join(repo.dir, 'specs', '068-x', 'spec.md'), content: 'x' } }
  const push = { hook_event_name: 'PreToolUse', session_id: 'plain-1', cwd: repo.dir, tool_name: 'Bash', tool_input: { command: 'git push origin main' } }
  const wakeup = { hook_event_name: 'PostToolUse', session_id: 'plain-1', cwd: repo.dir, tool_name: 'ScheduleWakeup', tool_input: {}, tool_response: {} }
  const guard = (input) => spawnSync(process.execPath, [bin('aether-guard')], { cwd: repo.dir, input: JSON.stringify(input), encoding: 'utf8', env: envOf(dataDir) })
  const observe = (input) => spawnSync(process.execPath, [bin('aether-observe'), 'hook'], { cwd: repo.dir, input: JSON.stringify(input), encoding: 'utf8', env: envOf(dataDir) })

  for (const input of [specWrite, push]) {
    const r = guard(input)
    assert.deepEqual([r.status, r.stdout], [0, ''], `the guard allows ${input.tool_name} in a session that is not a Lead`)
  }
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'pending.jsonl')), false, 'no pending entry for the push')
  const o = observe(wakeup)
  assert.deepEqual([o.status, o.stdout], [0, ''])
  for (const args of SESSION_COMMANDS) {
    const r = runSessionStart(repo.dir, { ...process.env, AETHER_DATA_DIR: dataDir }, { hook_event_name: 'SessionStart', session_id: 'plain-1', source: 'startup' }, args)
    assert.deepEqual([r.status, r.stdout], [0, ''], `session start ${args.join(' ') || '(notes)'} prints no bootstrap`)
  }
  assert.deepEqual([repo.dir, dataDir].map(listing), before, 'no file is written in the project or the data folder')

  // The same inputs in a Lead session do have effect, so the silence above is the non-Lead status and not a broken hook.
  markSession(dataDir, 'lead-1', 1000)
  const leadPush = guard({ ...push, session_id: 'lead-1' })
  assert.equal(leadPush.status, 0)
  const pending = fs.readFileSync(path.join(repo.dir, '.aether', 'pending.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(pending.map((e) => [e.session, e.class, e.command]), [['lead-1', 'push', 'git push origin main']])
  assert.notDeepEqual(listing(dataDir), before[1], 'the Lead session writes its observe record')
  const part1 = runSessionStart(repo.dir, { ...process.env, AETHER_DATA_DIR: dataDir }, { ...LEAD_START, session_id: 'lead-1' }, ['--part', '1'])
  assert.equal(part1.status, 0)
  assert.match(JSON.parse(part1.stdout).hookSpecificOutput.additionalContext, /Aether mode bootstrap, part 1 of/)
})

test('direct use: aether-delegate begin opens a task and a verdict closes it', (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  markSession(dataDir, 'direct-1', 1000, { delegate: NATIVE })
  const input = path.join(tempDir(t, 'aether-input-'), 'event.json')
  fs.writeFileSync(input, JSON.stringify({ subagent_type: 'general-purpose', description: 'read the file', prompt: 'AETHER-TASK: direct-1\nRead the file and say how many cases it has.' }))
  const delegate = (args) => {
    const r = spawnSync(process.execPath, [DELEGATE_BIN, ...args], { cwd: repo.dir, encoding: 'utf8', env: envOf(dataDir) })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    return JSON.parse(r.stdout.trim().split('\n').pop())
  }

  const opened = delegate(['begin', '--session', 'direct-1', '--input', input])
  assert.deepEqual([opened.id, opened.kind, opened.args.model, opened.args.effort], ['direct-1', 'first', 'haiku', 'high'])
  assert.deepEqual(kindsOf(dataDir, 'direct-1'), ['launch'], 'begin writes the launch line')

  const answered = delegate(['answer', '--session', 'direct-1', '--task', 'direct-1', '--attempt', '1', '--text', ANSWER])
  assert.deepEqual(answered, { recorded: true })
  const closed = delegate(['verdict', '--task', 'direct-1', '--verdict', 'approve', '--session', 'direct-1'])
  assert.deepEqual([closed.ok, closed.task, closed.verdict], [true, 'direct-1', 'approved'])
  assert.deepEqual(kindsOf(dataDir, 'direct-1'), ['launch', 'answer', 'verdict'])
  const verdict = log.readEntries(dataDir, { task: 'direct-1' }).find((entry) => entry.kind === 'verdict')
  assert.deepEqual([verdict.verdict, verdict.attempt], ['approved', 1])
})

// One delegate's world: a project, a data folder, and the session's delegate settings, which the task reads through deps.
function delegateWorld(t, { settings, pick = null }) {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  let n = 0
  const deps = { dataDir, cwd: repo.dir, now: () => 1000 + (n += 1), settings, newId: () => `gen-${n}`, pickPair: async () => ({ pick, quota: [] }) }
  const call = (prompt) => ({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt } })
  return { repo, dataDir, deps, call }
}

test('delegation: a delegate runs with only Claude and with a simulated external executor', async (t) => {
  const brief = (id) => `AETHER-TASK: ${id}\nRead the file and say how many cases it has.`

  // Only Claude: the Lead's task is opened, Claude's answer is recorded, and the Lead's approve closes it.
  const claude = delegateWorld(t, { settings: NATIVE })
  const opened = await delegateTask.begin(claude.call(brief('claude-1')), claude.deps)
  assert.deepEqual([opened.kind, opened.args.model], ['first', 'haiku'])
  const answer = delegateRun.recordAnswer({ task: 'claude-1', attempt: 1, text: ANSWER, session: 's1', cwd: claude.repo.dir, dataDir: claude.dataDir })
  assert.deepEqual(answer, { recorded: true })
  const approved = await delegateTask.verdict({ task: 'claude-1', verdict: 'approve' }, claude.deps)
  assert.deepEqual([approved.ok, approved.verdict], [true, 'approved'])
  const claudeLog = log.readEntries(claude.dataDir, { task: 'claude-1' })
  assert.deepEqual(claudeLog.filter((e) => e.kind !== 'run-start').map((e) => e.kind), ['launch', 'answer', 'verdict'])
  assert.equal(claudeLog.find((e) => e.kind === 'answer').text, ANSWER)

  // A simulated external executor: the task goes to grok, the run's chain is the double that answers, and the
  // Lead's approve closes the result. The chain stands in for the external CLI, so no process starts.
  const external = delegateWorld(t, { settings: EXTERNAL, pick: GROK })
  const placed = await delegateTask.begin(external.call(brief('grok-1')), external.deps)
  assert.equal(placed.kind, 'first')
  assert.deepEqual(placed.external.pair, { harness: 'grok', model: 'grok-4.7', effort: 'high' })
  const executed = []
  const simulated = async (job) => {
    executed.push([job.id, job.session])
    return { ok: true, status: 'ok', text: ANSWER, changed: [], attempts: [{ harness: GROK.harness, model: GROK.model, effort: GROK.effort }] }
  }
  const result = await delegateRun.runTask({ id: 'grok-1', session: 's1', cwd: external.repo.dir, dataDir: external.dataDir }, { runChain: simulated })
  assert.deepEqual(executed, [['grok-1', 's1']], 'the simulated executor ran once')
  assert.deepEqual([result.ok, result.status, result.checks.ok], [true, 'ok', true])
  const judged = await delegateTask.verdict({ task: 'grok-1', verdict: 'approve' }, external.deps)
  assert.deepEqual([judged.ok, judged.verdict], [true, 'approved'])
  const grokLog = log.readEntries(external.dataDir, { task: 'grok-1' }).filter((e) => e.kind !== 'run-start')
  assert.deepEqual(grokLog.map((e) => e.kind), ['launch', 'result', 'verdict'])
  const written = grokLog.find((e) => e.kind === 'result')
  assert.deepEqual([written.ok, written.pair.id, written.attempt], [true, GROK.id, 1])
})

// The swarm's answers on a lane: the first pair of each role's list, and the native pair when a call has none.
const PAIRS = {
  implementer: { id: 'agy/gemini-3.8-flash@high', harness: 'agy', model: 'gemini-3.8-flash', family: 'gemini-3.8-flash', effort: 'high', group: null, intelligence: 40, costPerTaskUsd: 1 },
  supervisor: { id: 'agy/claude-sonnet-5-5@high', harness: 'agy', model: 'claude-sonnet-5-5', family: 'claude-sonnet-5-5', effort: 'high', group: null, intelligence: 40, costPerTaskUsd: 1 },
}
PAIRS.reviewer = PAIRS.supervisor
const FAMILY = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' }
const LANES = { superdelegation: true, harnesses: ['agy'], waits: { implementer: 3, supervisor: 2, reviewer: 2 } }

function onPairs(call, fallback) {
  if (call.command.verb !== 'pick') return fallback(call)
  const f = call.lane
  const picked = PAIRS[f.role] || null
  const native = { id: `claude/${f.model}@${f.effort}`, model: f.model, effort: f.effort, family: FAMILY[f.model], intelligence: 40 }
  return { call: f.call, role: f.role, requested: 40, reference: native, picked, native, reason: picked ? `took ${picked.id}` : 'native: test', candidates: [] }
}

test('swarm: a two-task plan runs to a merged integration with only Claude and with a simulated lane', async (t) => {
  const tasks = [task(1), task(2)]
  const expectMerged = (run) => {
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.deepEqual(run.result.units.map((u) => [u.id, u.status, u.commit]), [
      ['task-1', 'merged', 'merge-task-1'],
      ['task-2', 'merged', 'merge-task-2'],
    ])
    assert.deepEqual(run.calls.filter((c) => c.kind === 'ops:merge').map((c) => c.unit).sort(), ['task-1', 'task-2'])
    assert.equal(run.result.finalReview.status, 'done')
    assert.equal(run.result.finalReview.verdict, 'ready')
  }

  // Only Claude: every implementer, supervisor and the final reviewer is a native agent call.
  const claude = await runWorkflow(compile(makeRepo(t), plan(tasks)))
  expectMerged(claude)
  assert.equal(claude.calls.filter((c) => c.role === 'implementer').length, 2)
  assert.equal(claude.calls.filter((c) => c.role === 'supervisor').length, 2)
  assert.deepEqual(claude.calls.filter((c) => c.role === 'reviewer').map((c) => c.unit), [null], 'one final review')
  assert.equal(claude.calls.some((c) => c.command && c.command.tool === 'aether-lane'), false, 'no lane is called')

  // A simulated lane: the implementers and the supervisors go to the pairs of onPairs, and the final review goes to a lane.
  const args = { ...compile(makeRepo(t), plan(tasks)), lanes: LANES }
  const laned = await runWorkflow(args, { lane: onPairs })
  expectMerged(laned)
  const laneStarts = (role) => laned.calls.filter((c) => c.kind === 'ops:lane-start' && c.lane.role === role)
  assert.equal(laneStarts('implementer').length, 2, 'each implementer ran on the lane')
  assert.equal(laneStarts('reviewer').length, 1, 'one final review ran on the lane')
  assert.equal(laned.calls.filter((c) => c.role === 'implementer').length, 0, 'no implementer was a native call')
  assert.ok(laneStarts('implementer').every((c) => c.lane.model === PAIRS.implementer.model), 'the pair of the pick ran the implementers')
})
