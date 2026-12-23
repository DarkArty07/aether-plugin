'use strict'

const log = require('../plugins/aether/lib/delegate-log.js')
const { unverdictedDelegates } = require('../plugins/aether/lib/delegate-report.js')

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { makeRepo, tempDir, PLUGIN, NO_LANES_CONFIG } = require('./helpers.js')

const HOOKS = path.join(__dirname, '..', 'plugins', 'aether', 'hooks')
let createDelegates
test.before(async () => {
  ;({ createDelegates } = await import(path.join(HOOKS, 'delegate.mjs')))
})

const CTX = { session: 's1', dataDir: '/data', root: '/plugin' }
const out = (value) => ({ exitCode: 0, stdout: `log line\n${JSON.stringify(value)}\n`, stderr: '' })
const EV = { subagent_type: 'general-purpose', description: 'Fix it', prompt: 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nFix it.', model: 'opus', effort: 'max' }
const PLAN = { id: 't1', skip: false, step: 'haiku', kind: 'first', attempt: 1, args: { model: 'haiku', effort: 'high' }, notes: ['Aether delegate task t1: step haiku, attempt 1'], external: null }
const EXTERNAL = { id: 't1', edits: true, timeoutMs: 570000, pin: null }

// `verbs` answers each verb (argv[2]) from a queue. Every `wait` that says { done: false } moves the clock 540 s.
// `answerWriteErrors` are thrown, one each, by the writes of an answer file.
function make(verbs, { answerWriteErrors = [] } = {}) {
  const calls = { runs: [], writes: [] }
  const queues = Object.fromEntries(Object.entries(verbs).map(([verb, list]) => [verb, [...list]]))
  const state = { now: 1000 }
  const writeErrors = [...answerWriteErrors]
  const $ = {
    clock: { now: async () => state.now },
    fs: {
      write: async (file, text) => {
        if (file.includes('/delegates/answers/') && writeErrors.length > 0) throw writeErrors.shift()
        calls.writes.push({ file, text })
      },
    },
    process: {
      run: async (argv, init) => {
        calls.runs.push({ argv, init })
        const next = queues[argv[2]]?.shift()
        if (next === undefined) throw new Error(`no answer for ${argv[2]}`)
        if (typeof next === 'function') return next(state)
        if (next instanceof Error) throw next
        if (argv[2] === 'wait' && next.done === false) state.now += 540000
        return out(next)
      },
    },
  }
  return { $, calls, state }
}
const recorder = () => { const seen = []; return { seen, next: async (event) => (seen.push(event), { model: 'x', agentId: 'agent-1' }) } }
const collect = async (generator) => {
  const chunks = []
  let step = await generator.next()
  while (step.done !== true) { chunks.push(step.value); step = await generator.next() }
  return { chunks, result: step.value }
}
// One step of the model as the engine streams it: the text of its answer in block 0, then the stop that ends its response.
async function* streamed({ answer, stopReason }) {
  if (answer !== '') yield { kind: 'text', index: 0, text: answer }
  yield { kind: 'stop', stopReason, usage: null }
  return { turnId: 't', index: 0, answer, toolUses: [], stopReason, usage: null }
}

test('an aether agent is not touched and nothing runs', async () => {
  const { $, calls } = make({})
  const { seen, next } = recorder()
  await createDelegates().toolCall($, { ...EV, subagent_type: 'aether:judge' }, next, CTX)
  assert.deepEqual(seen, [{ ...EV, subagent_type: 'aether:judge' }])
  assert.equal(calls.runs.length + calls.writes.length, 0)
})

test('the plan decides the model and effort, whatever the Lead asked; its notes reach the Lead (C1, E2)', async () => {
  const { $, calls } = make({ begin: [PLAN] })
  const { seen, next } = recorder()
  const result = await createDelegates().toolCall($, EV, async (event) => (seen.push(event), { context: ['earlier'] }), CTX)
  assert.deepEqual([seen[0].model, seen[0].effort], ['haiku', 'high'])
  assert.deepEqual(result.context, ['earlier', PLAN.notes[0]])
  assert.deepEqual(calls.runs[0].argv.slice(0, 3), ['node', '/plugin/bin/aether-delegate', 'begin'])
  assert.ok(calls.writes[0].file.startsWith('/data/delegates/in/'))
  void next
})

test('a plan that rewrites the prompt (a correction on Claude) puts the new prompt on the call', async () => {
  const { $ } = make({ begin: [{ ...PLAN, args: { ...PLAN.args, prompt: 'Fix it.\n## Findings to fix\nsrc/a.js:3: empty case' } }] })
  const { seen, next } = recorder()
  await createDelegates().toolCall($, EV, next, CTX)
  assert.ok(seen[0].prompt.includes('## Findings to fix'))
})

test('the isolation of the plan lands on the call when the task edits (R13)', async () => {
  const { $ } = make({ begin: [{ ...PLAN, args: { ...PLAN.args, isolation: 'worktree' } }] })
  const { seen, next } = recorder()
  await createDelegates().toolCall($, EV, next, CTX)
  assert.equal(seen[0].isolation, 'worktree')
})

test('a failing or skipped begin leaves the call as the Lead made it', async () => {
  for (const verbs of [{ begin: [new Error('boom')] }, { begin: [{ id: null, skip: true, args: null, notes: [], external: null }] }]) {
    const { $ } = make(verbs)
    const { seen, next } = recorder()
    await createDelegates().toolCall($, EV, next, CTX)
    assert.deepEqual(seen, [EV])
  }
})

test('an external delegate is the first step of its agent: started, waited for, and answered with no model request (C9, E10)', async () => {
  const { $, calls, state } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: false }, { done: false }, { done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }] })
  const delegates = createDelegates()
  const { next } = recorder()
  await delegates.toolCall($, EV, next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  assert.equal(delegates.has('agent-1'), true)
  let asked = 0
  const generator = delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, async function* () { asked += 1; return {} }, CTX)
  // The generator is driven by hand: a step that waited for the delegate and only then yielded its beats would pass a
  // test that collects every chunk first, and the engine kills a step that emits nothing for 600 s (Task 17).
  const runs = () => calls.runs.map((r) => r.argv[2])
  const first = await generator.next()
  assert.deepEqual(first.value, { kind: 'text', index: 0, text: '[Aether: the delegate is still working, 9 min so far]\n' })
  assert.deepEqual(runs(), ['begin', 'start', 'wait'], 'the first beat comes before the second wait')
  const second = await generator.next()
  assert.deepEqual(second.value, { kind: 'text', index: 0, text: '[Aether: the delegate is still working, 18 min so far]\n' })
  assert.deepEqual(runs(), ['begin', 'start', 'wait', 'wait'], 'the second beat comes before the third wait')
  // The files of a delegate are keyed by session and id (issue 148): the mod hands its session to start and to every wait.
  const startArgv = calls.runs[1].argv
  assert.deepEqual(startArgv.slice(startArgv.indexOf('--session')), ['--session', CTX.session])
  assert.ok(calls.runs.slice(2).every((run) => run.argv.includes('--session') && run.argv.includes(CTX.session)), 'every wait carries the session')
  const answer = await generator.next()
  assert.deepEqual(answer.value, { kind: 'text', index: 0, text: 'branch aether/r/task-1' })
  const stop = await generator.next()
  assert.deepEqual(stop.value, { kind: 'stop', stopReason: 'end_turn', usage: null })
  const end = await generator.next()
  assert.equal(end.done, true)
  assert.equal(end.value.answer, 'branch aether/r/task-1', 'the answer of the agent has no beats')
  assert.equal(asked, 0, 'no model request')
  assert.deepEqual(runs(), ['begin', 'start', 'wait', 'wait', 'wait'])
  assert.ok(state.now - 1000 > 600000, 'the simulated delegate took more than 10 minutes')
  for (const run of calls.runs) assert.ok(run.init.timeoutMs < 600000)
})

test('a failed wait gives a beat before its retry (the engine kills a step that emits nothing for 600 s)', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [new Error('hung'), { done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const generator = delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, async function* () { return {} }, CTX)
  const first = await generator.next()
  assert.equal(first.value.kind, 'text')
  assert.equal(first.value.text, '[Aether: the delegate is still working, 0 min so far]\n', 'the clock of the test moves only on a wait that answers { done: false }')
  assert.deepEqual(calls.runs.map((r) => r.argv[2]), ['begin', 'start', 'wait'], 'the beat comes before the retry')
  assert.equal((await generator.next()).value.text, 'branch aether/r/task-1')
})

test('an external delegate that does not deliver is left to the model, at the model of the plan (R14)', async () => {
  const { $ } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: false, status: 'no-candidate', text: null }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  let asked = 0
  await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, async function* () { asked += 1; return { answer: 'from the model' } }, CTX))
  assert.equal(asked, 1)
})

test('a start answered { started: false, alive: true } waits on the live run and never asks the model (R14)', async () => {
  const { $, calls } = make({
    begin: [{ ...PLAN, external: EXTERNAL }],
    start: [{ started: false, alive: true, id: 't1', pid: 1 }],
    wait: [{ done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }],
  })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  let asked = 0
  const { chunks, result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, async function* () { asked += 1; return { answer: 'from the model' } }, CTX))
  assert.equal(asked, 0, 'the model is never asked')
  assert.deepEqual(calls.runs.map((r) => r.argv[2]), ['begin', 'start', 'wait'])
  assert.equal(result.answer, 'branch aether/r/task-1')
  assert.deepEqual(chunks, [
    { kind: 'text', index: 0, text: 'branch aether/r/task-1' },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
})

const READ_ONLY_EXTERNAL = { ...EXTERNAL, edits: false }
const answersOf = (calls) => calls.runs.filter((r) => r.argv[2] === 'answer')
// The text of an answer the mod sent: the JSON file the answer verb reads, named last (--input).
const answerText = (run, calls) => JSON.parse(calls.writes.find((w) => w.file === run.argv.at(-1)).text).text
// The line a rescued route puts on its answer, for a plan with no pair and an end with no reason (PLAN's args are haiku high).
const ANSWER_WRITE_FAILED = 'Aether: the answer of this delegate could not be recorded (write-failed); aether-delegate verdict finds no answer for this attempt.'
const LINE = (detail) => `Aether: the external attempt did not deliver (${detail}); this task ran on Claude haiku high instead.`

test('a read-only external delegate that does not deliver is answered by the model: its answer is recorded for the attempt (R6, issue 83)', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, external: READ_ONLY_EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: false, status: 'quota', text: null }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  let asked = 0
  const model = () => { asked += 1; return streamed({ answer: 'from the model', stopReason: 'end_turn' }) }
  const { chunks, result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, model, CTX))
  assert.equal(asked, 1)
  assert.deepEqual(chunks, [
    { kind: 'text', index: 0, text: 'from the model' },
    { kind: 'text', index: 1, text: LINE('quota') },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ], 'the line is a text chunk of its own, before the stop')
  assert.equal(result.answer, `from the model\n\n${LINE('quota')}`)
  const recorded = answersOf(calls)
  assert.equal(recorded.length, 1, 'the answer of the attempt is recorded once')
  assert.deepEqual(recorded[0].argv.slice(recorded[0].argv.indexOf('--task'), -1), ['--task', 't1', '--attempt', '1', '--input'])
  assert.equal(answerText(recorded[0], calls), 'from the model')
})

test('the rescue of a read-only external delegate records its answer once, at the last step, not at the first', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, external: READ_ONLY_EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: false, status: 'quota', text: null }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const replies = [{ answer: '', stopReason: 'tool_use' }, { answer: 'found it', stopReason: 'end_turn' }]
  const model = () => streamed(replies.shift())
  const first = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, model, CTX))
  assert.equal(first.result.stopReason, 'tool_use')
  assert.deepEqual(first.chunks, [{ kind: 'stop', stopReason: 'tool_use', usage: null }], 'a step that calls a tool yields no line')
  assert.equal(answersOf(calls).length, 0, 'a step that calls a tool records nothing')
  const second = await collect(delegates.step($, { index: 1, agentId: 'agent-1', turnId: 't' }, model, CTX))
  assert.deepEqual(second.chunks, [
    { kind: 'text', index: 0, text: 'found it' },
    { kind: 'text', index: 1, text: LINE('quota') },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ], 'the line is yielded once, before the stop of the step that ends the turn')
  assert.equal(second.result.answer, `found it\n\n${LINE('quota')}`)
  const recorded = answersOf(calls)
  assert.equal(recorded.length, 1)
  assert.deepEqual(recorded[0].argv.slice(recorded[0].argv.indexOf('--task'), -1), ['--task', 't1', '--attempt', '1', '--input'])
  assert.equal(answerText(recorded[0], calls), 'found it')
})

test('a read-only external delegate that delivers records no answer: the agent ends at its first step', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, external: READ_ONLY_EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  let asked = 0
  const model = async function* () { asked += 1; return { answer: 'from the model', stopReason: 'end_turn' } }
  const { result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, model, CTX))
  assert.equal(result.answer, 'branch aether/r/task-1')
  assert.equal(asked, 0, 'no model request')
  assert.equal(answersOf(calls).length, 0, 'the delegate delivered: nothing to answer')
})

test('the rescue of an editing external delegate records the end of its attempt once, at its last step (spec 031, C1)', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: false, status: 'off', text: null }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const model = () => streamed({ answer: 'done, in the worktree', stopReason: 'end_turn' })
  const { chunks, result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, model, CTX))
  assert.deepEqual(chunks, [
    { kind: 'text', index: 0, text: 'done, in the worktree' },
    { kind: 'text', index: 1, text: LINE('off') },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  assert.equal(result.answer, `done, in the worktree\n\n${LINE('off')}`)
  const recorded = answersOf(calls)
  assert.equal(recorded.length, 1)
  assert.deepEqual(recorded[0].argv.slice(recorded[0].argv.indexOf('--task'), -1), ['--task', 't1', '--attempt', '1', '--input'])
  assert.equal(answerText(recorded[0], calls), 'done, in the worktree')
})

test('an editing external delegate that delivers records no end: its result line is the arrival (spec 031, C1)', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  let asked = 0
  const model = async function* () { asked += 1; return { answer: 'from the model', stopReason: 'end_turn' } }
  const { result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, model, CTX))
  assert.equal(result.answer, 'branch aether/r/task-1')
  assert.equal(asked, 0)
  assert.equal(answersOf(calls).length, 0)
})

test('an external delegate that fails after beats shows the beats and then the answer of the model (R14)', async () => {
  const { $ } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: false }, { done: true, ok: false, status: 'no-candidate', text: null }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  let asked = 0
  const model = () => { asked += 1; return streamed({ answer: 'from the model', stopReason: 'end_turn' }) }
  const { chunks, result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, model, CTX))
  assert.equal(asked, 1)
  assert.deepEqual(chunks, [
    { kind: 'text', index: 0, text: '[Aether: the delegate is still working, 9 min so far]\n' },
    { kind: 'text', index: 0, text: 'from the model' },
    { kind: 'text', index: 1, text: LINE('no-candidate') },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  assert.equal(result.answer, `from the model\n\n${LINE('no-candidate')}`)
})

test('a rescue line after a heartbeat takes the block after it, when the model writes no text', async () => {
  const { $ } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: false }, { done: true, ok: false, status: 'off', text: null }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const { chunks, result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, () => streamed({ answer: '', stopReason: 'end_turn' }), CTX))
  assert.deepEqual(chunks, [
    { kind: 'text', index: 0, text: '[Aether: the delegate is still working, 9 min so far]\n' },
    { kind: 'text', index: 1, text: LINE('off') },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ], 'the heartbeat is block 0, so the line is block 1')
  assert.equal(result.answer, LINE('off'))
})

test('the rescue line names the pair the plan holds in plan.external.pair, not a step note (#240)', async () => {
  const pair = { harness: 'muse', model: 'muse-2', effort: 'high' }
  const { $ } = make({ begin: [{ ...PLAN, external: { ...EXTERNAL, pair } }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: false, status: 'off', reason: 'quota gone', text: null }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const { result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, () => streamed({ answer: 'from the model', stopReason: 'end_turn' }), CTX))
  assert.equal(result.answer, 'from the model\n\nAether: the external attempt on muse muse-2 high did not deliver (off: quota gone); this task ran on Claude haiku high instead.')
})

// The answer of the agent of an external delegate launched on codex gpt-6.2-sol low, whose wait ends as `done` says.
async function answerOf(done) {
  const pair = { harness: 'codex', model: 'gpt-6.2-sol', effort: 'low' }
  const { $ } = make({ begin: [{ ...PLAN, external: { ...EXTERNAL, pair } }], start: [{ started: true, id: 't1', pid: 1 }], wait: [{ done: true, ok: false, text: null, ...done }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const { result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, () => streamed({ answer: 'from the model', stopReason: 'end_turn' }), CTX))
  return result.answer
}

test('a BLOCKED names the pair that answered it, not the one the call was launched on (#403)', async () => {
  const blocked = { status: 'blocked', text: 'Need src/other.js in Owns.' }
  assert.equal(
    await answerOf({ ...blocked, ran: ['codex/gpt-6.1-terra@medium'] }),
    'Aether: the external delegate on codex gpt-6.1-terra medium answered BLOCKED; no other pair and no Claude agent tried it.\n\nNeed src/other.js in Owns.',
  )
  assert.equal(
    await answerOf({ ...blocked, ran: ['agy/gemini-4-neon@low', 'codex/gpt-6.1-terra@low', 'grok/grok-4.7@high'] }),
    'Aether: the external delegate on grok grok-4.7 high answered BLOCKED; agy gemini-4-neon low, then codex gpt-6.1-terra low tried it before, and no Claude agent did.\n\nNeed src/other.js in Owns.',
  )
  // A result that names no pairs, as one an earlier version wrote: the pair of the launch is all there is to name.
  assert.match(await answerOf(blocked), /^Aether: the external delegate on codex gpt-6\.2-sol low answered BLOCKED; no other pair /)
})

test('a rescue names the pairs that did not deliver, and none when none ran (#403)', async () => {
  const line = (on) => `from the model\n\nAether: the external attempt${on} did not deliver (no-candidate: quota gone); this task ran on Claude haiku high instead.`
  const failed = { status: 'no-candidate', reason: 'quota gone' }
  assert.equal(await answerOf({ ...failed, ran: ['codex/gpt-6.1-terra@low', 'agy/gemini-4-neon@low'] }), line(' on codex gpt-6.1-terra low, then agy gemini-4-neon low'))
  assert.equal(await answerOf({ ...failed, ran: [] }), line(''))
  assert.equal(await answerOf(failed), line(' on codex gpt-6.2-sol low'), 'an end that says nothing of its pairs leaves the pair of the launch')
})

test('a read-only delegate on Claude goes through the model untouched, and its last answer is recorded with no model request of the mod (R6)', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  assert.equal(delegates.has('agent-1'), true)
  let asked = 0
  const step = (index, result) => collect(delegates.step($, { index, agentId: 'agent-1', turnId: 't' }, async function* () { asked += 1; return result }, CTX))
  const tool = await step(0, { answer: '', stopReason: 'tool_use' })
  assert.equal(tool.result.stopReason, 'tool_use')
  assert.deepEqual(calls.runs.map((r) => r.argv[2]), ['begin'], 'a step that calls a tool records nothing')
  const last = await step(1, { answer: 'found it', stopReason: 'end_turn' })
  assert.equal(last.result.answer, 'found it')
  assert.equal(asked, 2, 'every step still goes to the model')
  const run = calls.runs.at(-1)
  assert.deepEqual(run.argv.slice(2, 4), ['answer', '--session'])
  assert.deepEqual(run.argv.slice(run.argv.indexOf('--session'), run.argv.indexOf('--task')), ['--session', 's1', '--stop-reason', 'end_turn'])
  assert.deepEqual(run.argv.slice(run.argv.indexOf('--task'), -1), ['--task', 't1', '--attempt', '1', '--input'])
  assert.equal(answerText(run, calls), 'found it')
  // Above the two waits for the log's lock that answer may make (10 s each), and bounded.
  assert.ok(run.init.timeoutMs > 20000 && run.init.timeoutMs <= 30000)
})

test('a read-only answer the turn cut off records its stop reason, while end_turn keeps its argv (defect 045)', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: true }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const { result } = await collect(delegates.step($, { index: 1, agentId: 'agent-1', turnId: 't' }, () => streamed({ answer: 'half an answer', stopReason: 'max_tokens' }), CTX))
  assert.equal(result.stopReason, 'max_tokens')
  const run = calls.runs.at(-1)
  assert.deepEqual(run.argv.slice(2, 4), ['answer', '--session'])
  assert.deepEqual(run.argv.slice(run.argv.indexOf('--session'), run.argv.indexOf('--task')), ['--session', 's1', '--stop-reason', 'max_tokens'])
  assert.deepEqual(run.argv.slice(run.argv.indexOf('--task'), -1), ['--task', 't1', '--attempt', '1', '--input'])
  assert.equal(answerText(run, calls), 'half an answer')
})

test('a stop reason that is empty is recorded without --stop-reason, and a spaced one is sent with underscores (defect 045, #321 minor 9)', async () => {
  const cases = [
    ['', null],
    ['max tokens reached', 'max_tokens_reached'],
  ]
  for (const [stopReason, sent] of cases) {
    const { $, calls } = make({ begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: true }] })
    const delegates = createDelegates()
    await delegates.toolCall($, EV, recorder().next, CTX)
    delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
    await collect(delegates.step($, { index: 1, agentId: 'agent-1', turnId: 't' }, () => streamed({ answer: 'an answer', stopReason }), CTX))
    const run = calls.runs.at(-1)
    assert.deepEqual(run.argv.slice(2, 4), ['answer', '--session'], stopReason)
    if (sent === null) assert.equal(run.argv.includes('--stop-reason'), false, stopReason)
    else assert.deepEqual(run.argv.slice(run.argv.indexOf('--session'), run.argv.indexOf('--task')), ['--session', 's1', '--stop-reason', sent], stopReason)
    assert.deepEqual(run.argv.slice(run.argv.indexOf('--task'), -1), ['--task', 't1', '--attempt', '1', '--input'], stopReason)
    assert.equal(answerText(run, calls), 'an answer', stopReason)
  }
})

test('a failing answer record never breaks the step of a read-only delegate on Claude', async () => {
  const { $ } = make({ begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [new Error('boom')] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const { result } = await collect(delegates.step($, { index: 3, agentId: 'agent-1', turnId: 't' }, async function* () { return { answer: 'found it', stopReason: 'end_turn' } }, CTX))
  // The step goes on, and the Lead is told that the answer was not recorded (R10).
  assert.equal(result.answer, `found it\n\n${ANSWER_WRITE_FAILED}`)
})

const UNCONFIRMED = 'Aether: recording the answer of this delegate did not finish in 30 s (handler-timeout); it may or may not be recorded, so check with aether-delegate verdict.'
const systemError = (code, text = 'ZEBRA') => Object.assign(new Error(`${code}: ${text}`), { code })
const CLAUDE_READER = { ...PLAN, answerOf: { task: 't1', attempt: 1 } }
const CLAUDE_EDITOR = { ...PLAN, args: { ...PLAN.args, isolation: 'worktree' }, answerOf: { task: 't1', attempt: 1 } }

// A delegate on Claude that is bound to its agent; `end` runs the step that ends its turn, and `faults` holds what it
// reported.
async function answering(verbs, { plan = CLAUDE_READER, answerWriteErrors } = {}) {
  const { $, calls, state } = make({ begin: [plan], ...verbs }, { answerWriteErrors })
  const faults = []
  const ctx = { ...CTX, fault: (...args) => faults.push(args) }
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, ctx)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', ctx)
  const end = () => collect(delegates.step($, { index: 1, agentId: 'agent-1', turnId: 't' }, () => streamed({ answer: 'found it', stopReason: 'end_turn' }), ctx))
  return { calls, faults, end, state }
}

test('a full disk under the answer file tells the Lead, reports the error, and nothing is sent or tried again (#326)', async () => {
  const full = systemError('ENOSPC')
  const { calls, faults, end } = await answering({ answer: [{ recorded: true }] }, { answerWriteErrors: [full, systemError('ENOSPC')] })
  const { result, chunks } = await end()
  assert.equal(result.answer, `found it\n\n${ANSWER_WRITE_FAILED}`)
  assert.deepEqual(chunks.map((c) => c.kind), ['text', 'text', 'stop'])
  assert.deepEqual(faults, [['delegate.answer', 'write-failed', full]])
  assert.equal(answersOf(calls).length, 0)
  assert.equal(calls.writes.filter((w) => w.file.includes('/delegates/answers/')).length, 0, 'the write is not tried again')
})

test('a transient failure of the answer file or of the start of the bin is run again once, and nothing is reported (#326)', async () => {
  const { calls, faults, end } = await answering({ answer: [new Error('spawn EAGAIN'), { recorded: true }] }, { answerWriteErrors: [systemError('EMFILE')] })
  const { result } = await end()
  assert.equal(result.answer, 'found it')
  assert.deepEqual(faults, [])
  const runs = answersOf(calls)
  assert.equal(runs.length, 2)
  assert.deepEqual(runs[0].argv, runs[1].argv, 'the same answer file is sent')
  assert.equal(answerText(runs[1], calls), 'found it')
})

test('a run that ended is never run again, whatever it printed: a printed EAGAIN is no failed start (#326)', async () => {
  const garbled = () => ({ exitCode: 0, stdout: 'EAGAIN: not a JSON line\n', stderr: '' })
  const failed = () => ({ exitCode: 1, stdout: '{"error":"EAGAIN"}\n', stderr: '' })
  for (const output of [garbled, failed, new Error('process aborted: EAGAIN'), systemError('EMFILE')]) {
    const { calls, faults, end } = await answering({ answer: [output, { recorded: true }] })
    assert.equal((await end()).result.answer, `found it\n\n${ANSWER_WRITE_FAILED}`)
    assert.equal(answersOf(calls).length, 1)
    assert.equal(faults.length, 1)
  }
})

test('a start that keeps failing is reported after one retry', async () => {
  const { calls, faults, end } = await answering({ answer: [new Error('spawn EAGAIN'), new Error('spawn EAGAIN'), { recorded: true }] })
  assert.equal((await end()).result.answer, `found it\n\n${ANSWER_WRITE_FAILED}`)
  assert.equal(answersOf(calls).length, 2)
  assert.deepEqual(faults.map((f) => f.slice(0, 2)), [['delegate.answer', 'write-failed']])
})

test('a record that ran out of time is not sent again, and the Lead is told it may or may not be there (#326)', async () => {
  const stopped = new Error('$.process.run(node) aborted: still running after 30000ms')
  // The engine says it, or the call took the whole limit.
  const slow = (state) => { state.now += 30000; throw new Error('killed') }
  for (const failure of [stopped, slow, new Error('still running after 30000ms: EAGAIN')]) {
    const { calls, faults, end } = await answering({ answer: [failure, { recorded: true }] })
    const { result, chunks } = await end()
    assert.equal(result.answer, `found it\n\n${UNCONFIRMED}`)
    assert.deepEqual(chunks.at(-2), { kind: 'text', index: 1, text: UNCONFIRMED })
    assert.equal(answersOf(calls).length, 1, 'the line may be in the log already: it is never sent twice')
    assert.deepEqual(faults.map((f) => f.slice(0, 2)), [['delegate.answer', 'handler-timeout']])
  }
})

test('a bin that answers recorded: false is not silent, except for the second end of an editing attempt (#326)', async () => {
  const reader = await answering({ answer: [{ recorded: false }] })
  assert.equal((await reader.end()).result.answer, `found it\n\n${ANSWER_WRITE_FAILED}`)
  // Nothing was thrown, so the fault carries no error.
  assert.deepEqual(reader.faults, [['delegate.answer', 'write-failed']])
  // The `ended` line of an editing attempt is written once: a later end of the same agent writes nothing, which is fine.
  const editor = await answering({ answer: [{ recorded: true }, { recorded: false }] }, { plan: CLAUDE_EDITOR })
  assert.equal((await editor.end()).result.answer, 'found it')
  assert.equal((await editor.end()).result.answer, 'found it')
  assert.deepEqual(editor.faults, [])
  // A first end that writes nothing is a failure, editing or not.
  const lost = await answering({ answer: [{ recorded: false }] }, { plan: CLAUDE_EDITOR })
  assert.equal((await lost.end()).result.answer, `found it\n\n${ANSWER_WRITE_FAILED}`)
  assert.equal(lost.faults.length, 1)
})

// The real bin with a data directory of its own, and a $ whose writes and processes are real.
function realBin(t, session) {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-e2e-answer-')
  fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'sessions', `${session}.delegate.json`), JSON.stringify({ lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }))
  const env = { ...process.env, AETHER_DATA_DIR: dataDir, AETHER_LANES_CONFIG: NO_LANES_CONFIG }
  const run = (argv, init = {}) => {
    const r = spawnSync(argv[0], argv.slice(1), { cwd: (init && init.cwd) || repo.dir, env, encoding: 'utf8', timeout: (init && init.timeoutMs) || 30000 })
    return { exitCode: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
  }
  const $ = {
    clock: { now: async () => Date.now() },
    fs: { write: async (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, 'utf8') } },
    process: { run: async (argv, init) => run(argv, init) },
  }
  return { repo, dataDir, run, $ }
}

test('with the real aether-delegate, a log that refuses the write reaches the Lead as a notice (#326)', { skip: process.getuid?.() === 0 && 'root ignores file modes' }, async (t) => {
  const { dataDir, $ } = realBin(t, 's-full')
  const faults = []
  const ctx = { session: 's-full', dataDir, root: PLUGIN, fault: (...args) => faults.push(args) }
  const delegates = createDelegates()
  const brief = 'AETHER-TASK: t-full\nRead the tree and say what is in it.'
  const seen = []
  await delegates.toolCall($, { subagent_type: 'general-purpose', description: 'e2e', prompt: brief }, async (event) => (seen.push(event), {}), ctx)
  delegates.bind($, seen[0], 'agent-1', ctx)
  const logFile = path.join(dataDir, 'delegates', 'log.jsonl')
  fs.chmodSync(logFile, 0o444)
  // The mode is put back here: the data directory is removed before any later hook of the test would run.
  const { result } = await collect(delegates.step($, { index: 1, agentId: 'agent-1', turnId: 't' }, () => streamed({ answer: 'found it', stopReason: 'end_turn' }), ctx))
    .finally(() => fs.chmodSync(logFile, 0o644))
  assert.equal(result.answer, `found it\n\n${ANSWER_WRITE_FAILED}`)
  assert.deepEqual(faults, [['delegate.answer', 'write-failed']])
  const kinds = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line).kind)
  assert.deepEqual(kinds, ['launch'], 'the answer is not in the log')
})

test('the real aether-delegate takes an answer that starts with --- as the value of --text (#326, hypothesis a)', (t) => {
  const { dataDir, run } = realBin(t, 's-text')
  const bin = [process.execPath, path.join(PLUGIN, 'bin', 'aether-delegate')]
  const text = '---\n\n--attempt 9 is part of the answer'
  const out = run([...bin, 'answer', '--session', 's-text', '--task', 't-text', '--attempt', '1', '--text', text])
  assert.deepEqual(JSON.parse(out.stdout.trim()), { recorded: true })
  const lines = fs.readFileSync(path.join(dataDir, 'delegates', 'log.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(lines.map((l) => [l.kind, l.attempt, l.text]), [['answer', 1, text]])
})

test('a later step of the same agent is never taken over', async () => {
  const { $ } = make({ begin: [{ ...PLAN, external: EXTERNAL }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  let asked = 0
  await collect(delegates.step($, { index: 1, agentId: 'agent-1', turnId: 't' }, async function* () { asked += 1; return {} }, CTX))
  assert.equal(asked, 1)
})

test('the whole delegation cycle with the real aether-delegate: begin on haiku-high, approve refused, fix rises to haiku-xhigh, then sonnet-high, approve (R13)', async (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-e2e-deleg-')
  fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true })
  fs.writeFileSync(
    path.join(dataDir, 'sessions', 's-e2e.delegate.json'),
    JSON.stringify({ lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }),
  )
  const env = { ...process.env, AETHER_DATA_DIR: dataDir, AETHER_LANES_CONFIG: NO_LANES_CONFIG }
  const ctx = { session: 's-e2e', dataDir, root: PLUGIN }
  const $ = {
    clock: { now: async () => Date.now() },
    fs: { write: async (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, 'utf8') } },
    process: {
      run: async (argv, init = {}) => {
        const r = spawnSync(argv[0], argv.slice(1), { cwd: (init && init.cwd) || repo.dir, env, encoding: 'utf8', timeout: (init && init.timeoutMs) || 30000 })
        return { exitCode: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
      },
    },
  }
  const verdict = (...args) => {
    const r = spawnSync(process.execPath, [path.join(PLUGIN, 'bin', 'aether-delegate'), 'verdict', '--session', 's-e2e', '--task', 't-e2e', ...args], { cwd: repo.dir, env, encoding: 'utf8' })
    return JSON.parse(r.stdout.trim().split('\n').pop())
  }
  const brief = 'AETHER-TASK: t-e2e\nAETHER-OWNS: src/**\nAETHER-TESTS: node -e "process.exit(0)"\nImplement src/a.js.'
  const delegates = createDelegates()
  const seen = []
  const launch = (extra = {}) => delegates.toolCall($, { subagent_type: 'general-purpose', description: 'e2e', prompt: brief, ...extra }, async (event) => (seen.push(event), {}), ctx)

  await launch({ model: 'opus', effort: 'max' })
  assert.deepEqual([seen[0].model, seen[0].effort], ['haiku', 'high'])

  const refused = verdict('--verdict', 'approve', '--worktree', repo.dir)
  assert.equal(refused.ok, false, 'an approve with no edited file is refused')

  const finding = 'src/a.js:1: missing module.exports'
  const first = verdict('--verdict', 'fix', '--finding', finding)
  assert.deepEqual([first.ok, first.next.kind, first.next.step, first.next.cause], [true, 'rise', 'haiku-xhigh', 'failed'])
  await launch()
  assert.deepEqual([seen[1].model, seen[1].effort], ['haiku', 'xhigh'])
  assert.match(seen[1].prompt, /## Findings to fix/)

  const second = verdict('--verdict', 'fix', '--finding', finding)
  assert.deepEqual([second.ok, second.next.kind, second.next.step, second.next.cause], [true, 'rise', 'sonnet-high', 'failed'])
  await launch()
  assert.deepEqual([seen[2].model, seen[2].effort], ['sonnet', 'high'])

  fs.mkdirSync(path.join(repo.dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, 'src', 'a.js'), 'module.exports = 1\n')
  const approved = verdict('--verdict', 'approve', '--worktree', repo.dir)
  assert.equal(approved.ok, true, JSON.stringify(approved))
})

test('an editing delegate on Claude leaves an ended line when its agent ends, and the real verdict still checks its worktree (spec 031, C1)', async (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-e2e-ended-')
  fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'sessions', 's-end.delegate.json'), JSON.stringify({ lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }))
  const env = { ...process.env, AETHER_DATA_DIR: dataDir, AETHER_LANES_CONFIG: NO_LANES_CONFIG }
  const ctx = { session: 's-end', dataDir, root: PLUGIN }
  const $ = {
    clock: { now: async () => Date.now() },
    fs: { write: async (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, 'utf8') } },
    process: {
      run: async (argv, init = {}) => {
        const r = spawnSync(argv[0], argv.slice(1), { cwd: (init && init.cwd) || repo.dir, env, encoding: 'utf8', timeout: (init && init.timeoutMs) || 30000 })
        return { exitCode: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
      },
    },
  }
  const brief = 'AETHER-TASK: t-end\nAETHER-OWNS: src/**\nAETHER-TESTS: node -e "process.exit(0)"\nImplement src/a.js.'
  const delegates = createDelegates()
  const seen = []
  await delegates.toolCall($, { subagent_type: 'general-purpose', description: 'end', prompt: brief }, async (event) => (seen.push(event), {}), ctx)
  delegates.bind($, seen[0], 'agent-end', ctx)
  assert.equal(delegates.has('agent-end'), true, 'the mod routes an attempt that edits on Claude')
  assert.deepEqual(unverdictedDelegates({ dataDir, session: 's-end' }), [], 'while the agent runs, nothing has arrived')

  const model = async function* () { return { answer: 'done, in the worktree', stopReason: 'end_turn' } }
  await collect(delegates.step($, { index: 0, agentId: 'agent-end', turnId: 't' }, model, ctx))
  const written = log.readEntries(dataDir, { task: 't-end' }).filter((e) => e.kind !== 'launch')
  assert.deepEqual(written.map((e) => [e.kind, e.attempt, e.session, Object.hasOwn(e, 'text')]), [['ended', 1, 's-end', false]])
  assert.deepEqual(unverdictedDelegates({ dataDir, session: 's-end' }), [{ task: 't-end', session: 's-end', attempt: 1, step: 'haiku-high' }])

  fs.mkdirSync(path.join(repo.dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, 'src', 'a.js'), 'module.exports = 1\n')
  const judged = spawnSync(process.execPath, [path.join(PLUGIN, 'bin', 'aether-delegate'), 'verdict', '--session', 's-end', '--task', 't-end', '--verdict', 'approve', '--worktree', repo.dir], { cwd: repo.dir, env, encoding: 'utf8' })
  const approved = JSON.parse(judged.stdout.trim().split('\n').pop())
  assert.equal(approved.ok, true, JSON.stringify(approved))
  assert.deepEqual(unverdictedDelegates({ dataDir, session: 's-end' }), [])
})

test('the answer verb reads its text from --input, so a text that starts with --- and one of 200 kB reach the log (R10)', (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-answer-file-')
  const env = { ...process.env, AETHER_DATA_DIR: dataDir, AETHER_LANES_CONFIG: NO_LANES_CONFIG }
  const file = path.join(dataDir, 'answer.txt')
  const bin = path.join(PLUGIN, 'bin', 'aether-delegate')
  for (const text of ['---\n\nthe rule above', 'a'.repeat(200000)]) {
    fs.writeFileSync(file, JSON.stringify({ text }), 'utf8')
    const r = spawnSync(process.execPath, [bin, 'answer', '--session', 's1', '--task', 't1', '--attempt', '1', '--input', file], { cwd: repo.dir, env, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), { recorded: true })
  }
  const texts = log.readEntries(dataDir, { task: 't1', session: 's1' }).filter((entry) => entry.kind === 'answer').map((entry) => entry.text.slice(0, 4))
  assert.deepEqual(texts, ['---\n', 'aaaa'])
})

test('#354: an unverified runner never starts a competing Claude rescue', async () => {
  const { $ } = make({ begin: [{ ...PLAN, external: EXTERNAL }], start: [{ started: false, blocked: true, id: 't1' }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const { result } = await collect(delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, () => assert.fail('duplicate rescue'), CTX))
  assert.match(result.answer, /BLOCKED.*previous runner/)
})

test('#354: preserve an ending stop when the stream fails before returning its result', async () => {
  const { $, calls } = make({ begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }] })
  const delegates = createDelegates()
  await delegates.toolCall($, EV, recorder().next, CTX)
  delegates.bind($, { ...EV, model: 'haiku', effort: 'high' }, 'agent-1', CTX)
  const stop = { kind: 'stop', stopReason: 'end_turn', usage: null }
  const failure = new Error('stream interrupted after stop')
  const chunks = []
  async function* broken() {
    yield stop
    throw failure
  }
  const stream = delegates.step($, { index: 1, agentId: 'agent-1', turnId: 't' }, broken, CTX)
  await assert.rejects(async () => {
    for await (const chunk of stream) chunks.push(chunk)
  }, (err) => err === failure)
  assert.deepEqual(chunks, [stop])
  assert.ok(calls.runs.every(call => call.argv[2] !== 'answer'))
})
