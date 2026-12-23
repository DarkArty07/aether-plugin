import { expect, mock, test } from 'claude-code/testing'

// Tests for the delegate ladder in the mod: register.js hands the Lead's Agent calls to
// delegate.mjs, which asks bin/aether-delegate for the plan and runs the delegate's steps
// itself when it runs on another harness. The bin is answered from a queue here (the whole
// cycle against the real bin is in tests/delegate-mod.test.js); what these tests drive is
// the engine: tool.call, agent.spawn and turn.step. Run them with `claude plugin test plugins/aether`.

type Run = { argv: string[]; init: Record<string, unknown> }
type Write = { path: string; text: string }

const PLAN = { id: 't1', skip: false, step: 'haiku', kind: 'first', attempt: 1, args: { model: 'haiku', effort: 'high' }, notes: ['Aether delegate task t1: step haiku, attempt 1'], external: null }
const EXTERNAL = { id: 't1', edits: true, timeoutMs: 570000, pin: null }
// The external plan of a pair pick: delegate-task.js puts the pair on plan.external, as { harness, model, effort }.
const EXTERNAL_PAIR = { ...EXTERNAL, pair: { harness: 'muse', model: 'muse-2', effort: 'high' } }
const ANSWER_WRITE_FAILED = 'Aether: the answer of this delegate could not be recorded (write-failed); aether-delegate verdict finds no answer for this attempt.'
const RESCUE_REASON = 'Aether: the external attempt on muse muse-2 high did not deliver (off: quota gone); this task ran on Claude haiku high instead.'

// Answers what the mod asks Claude Code for. `verbs` answers each verb of aether-delegate
// (argv[2]) from a queue; every `wait` that says { done: false } moves the clock 540 s.
// The brake's calls to aether-autonomy fail, which leaves the brake inert (its own tests
// cover it). `replies` answers each step that reaches the model.
function stubs(on, { marked = true, verbs = {} as Record<string, unknown[]>, replies = [] as { answer: string; stopReason: string; usage?: Record<string, number> }[] } = {}) {
  const runs: Run[] = []
  const writes: Write[] = []
  const toolCalls: any[] = []
  const counts = { modelSteps: 0 }
  let agents = 0
  const clock = mock.clock(on, { now: 1000 })
  mock.env(on, { HOME: '/home/u', AETHER_DATA_DIR: '/home/u/aether-data' })
  on('session.id', () => ({ value: 's1' }))
  on('session.version', () => ({ value: { version: '2.1.296', base: '2.1.296', builtAt: '2026-10-09T00:00:00Z' } }))
  on('fs.list', () => ({ value: [] }))
  on('fs.exists', ($, e) => ({ value: marked && e.path.endsWith('/sessions/s1.json') }))
  on('fs.write', ($, e) => {
    writes.push({ path: e.path, text: e.text })
    return { value: undefined }
  })
  on('agent.spawn', () => {
    agents += 1
    return { model: 'claude-haiku-5-5', agentId: `agent-${agents}` }
  })
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* ($, e) {
    counts.modelSteps++
    const reply = replies.length > 0 ? replies.shift()! : { answer: 'from the model', stopReason: 'end_turn' }
    // The step as the engine streams it: the text of the answer in block 0, then the stop that ends the response.
    if (reply.answer !== '') yield { kind: 'text', index: 0, text: reply.answer }
    yield { kind: 'stop', stopReason: reply.stopReason, usage: null }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null, ...reply }
  })
  on('process.run', async ($, e) => {
    if (e.argv[2] === 'brake-settings' || e.argv[2] === 'brake-crossing') return { value: { exitCode: 1, stdout: '', stderr: '' } }
    runs.push({ argv: [...e.argv], init: { ...(e.init || {}) } })
    const queue = (verbs[e.argv[2]] ??= [])
    const next = queue.shift()
    if (next === undefined) throw new Error(`no answer for ${e.argv[2]}`)
    if (typeof next === 'function') return next({ clock, e })
    if (next instanceof Error) throw next
    if (e.argv[2] === 'wait' && (next as any).done === false) await clock.advance(540000)
    return { value: { exitCode: 0, stdout: `log line\n${JSON.stringify(next)}\n`, stderr: '' } }
  })
  on('tool.call', ($, e) => {
    toolCalls.push({ ...e })
    return { result: { context: ['earlier'] } }
  })
  return { runs, writes, toolCalls, counts }
}

const call = ($, prompt: string, extra = {}) =>
  ($.tool as any).call({ tool: 'Agent', subagent_type: 'general-purpose', description: 'task', prompt, model: 'opus', effort: 'max', ...extra })

const spawn = ($, prompt: string) =>
  $.agent.spawn({ tool_use_id: 'tu1', prompt, description: 'task', subagentType: 'general-purpose', model: 'haiku', background: false, fork: false })

// One step of the agent, read to the end: the chunks it yielded and its result.
async function collect(stream: any) {
  const chunks: any[] = []
  let s = await stream.next()
  while (s.done !== true) {
    chunks.push(s.value)
    s = await stream.next()
  }
  return { chunks, result: s.value }
}

const step = ($, fields: Record<string, unknown>) =>
  collect($.turn.step({ turnId: 't', model: 'claude-haiku-5-5', messageCount: 7, ...fields }))

// The text of an answer: the mod writes it, as JSON, to the file the answer verb reads, named last (--input).
const answerText = (run: Run, writes: Write[]) => JSON.parse(writes.find((w) => w.path === run.argv.at(-1))!.text).text

test('an Agent call the Lead made is rewritten with the plan model and effort, and its notes reach the Lead as context', async ($, on) => {
  const { runs, writes, toolCalls } = stubs(on, { verbs: { begin: [PLAN] } })
  const prompt = 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nFix it.'
  const out = await call($, prompt)
  expect(toolCalls.length).toBe(1)
  expect(toolCalls[0].subagent_type).toBe('general-purpose')
  expect(toolCalls[0].prompt).toBe(prompt)
  expect([toolCalls[0].model, toolCalls[0].effort]).toEqual(['haiku', 'high'])
  expect(out.result).toEqual({ context: ['earlier'] })
  expect(out.context).toEqual([PLAN.notes[0]])
  expect(runs[0].argv.slice(0, 3)).toEqual(['node', runs[0].argv[1], 'begin'])
  expect(runs[0].argv[1].endsWith('/bin/aether-delegate')).toBe(true)
  expect(writes[0].path.startsWith('/home/u/aether-data/delegates/in/')).toBe(true)
})

test('069: a Claude delegate binds its task and attempt to the usage meter by agent id', async ($, on) => {
  const plan = { ...PLAN, answerOf: { task: 't1', attempt: 1 } }
  const { writes } = stubs(on, {
    verbs: { begin: [plan], answer: [{ recorded: true }] },
    replies: [{ answer: 'done', stopReason: 'end_turn', usage: { input_tokens: 10, output_tokens: 4 } }],
  })
  const prompt = 'AETHER-TASK: t1\nRead.'
  await call($, prompt)
  const agent = await spawn($, prompt)
  await step($, { index: 0, agentId: agent.agentId })
  await $.turn.complete({ turnId: 't', answer: 'ok', durationMs: 5, isAborted: false, usage: null })
  const part = JSON.parse(writes.find(w => w.path.endsWith('/usage/s1/0.json'))!.text)
  expect(part.agents[agent.agentId].delegate).toEqual({ task: 't1', attempt: 1 })
  expect(part.entries[0]).toMatchObject({ agent: agent.agentId, input: 10, output: 4 })
})

test('a plan whose deny is text returns exactly that deny and does not call the tool', async ($, on) => {
  const text = 'Aether delegate task t1 was not launched: paused. Nothing was started.'
  const { toolCalls } = stubs(on, { verbs: { begin: [{ ...PLAN, args: null, deny: text, stop: 'quota', run: 'r1' }] } })
  const out = await call($, 'AETHER-TASK: t1\nFix it.')
  expect(out).toEqual({ deny: text })
  expect(toolCalls.length).toBe(0)
})

test('a deny that is empty or not a string, or no deny, still rewrites, calls next and remembers the call', async ($, on) => {
  const remembered = { ...PLAN, answerOf: { task: 't1', attempt: 1 } }
  const { runs, writes, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...remembered, deny: '' }, { ...remembered, deny: 0 }, remembered],
      answer: [{ recorded: true }, { recorded: true }, { recorded: true }],
    },
    replies: [
      { answer: 'empty deny', stopReason: 'end_turn' },
      { answer: 'number deny', stopReason: 'end_turn' },
      { answer: 'no deny', stopReason: 'end_turn' },
    ],
  })
  const prompts = ['AETHER-TASK: t1\nempty', 'AETHER-TASK: t1\nnumber', 'AETHER-TASK: t1\nnone']
  for (const prompt of prompts) {
    const out = await call($, prompt)
    expect(out.result).toEqual({ context: ['earlier'] })
    expect([toolCalls.at(-1).model, toolCalls.at(-1).effort]).toEqual(['haiku', 'high'])
  }
  expect(toolCalls.length).toBe(3)
  for (const prompt of prompts) {
    const spawned = await spawn($, prompt)
    const stepped = await step($, { index: 0, agentId: spawned.agentId })
    expect(stepped.result.stopReason).toBe('end_turn')
  }
  expect(counts.modelSteps).toBe(3)
  const answered = runs.filter((r) => r.argv[2] === 'answer')
  expect(answered.map((r) => answerText(r, writes))).toEqual(['empty deny', 'number deny', 'no deny'])
})

test('an aether:judge call is not touched and process.run is not invoked', async ($, on) => {
  const { runs, writes, toolCalls } = stubs(on)
  const event = { tool: 'Agent', subagent_type: 'aether:judge', description: 'judge it', prompt: 'Judge this.', model: 'opus', effort: 'max' }
  const out = await ($.tool as any).call(event)
  expect({ ...toolCalls[0], tool_use_id: undefined }).toEqual({ ...event, tool_use_id: undefined })
  expect(out.result).toEqual({ context: ['earlier'] })
  expect(runs).toEqual([])
  expect(writes).toEqual([])
})

test('an external delegate runs its first step with start and wait, and ends with no model request', async ($, on) => {
  const { runs, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL }],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: false }, { done: false }, { done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }],
    },
  })
  await call($, 'AETHER-TASK: t1\nDo it on another harness.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const agentId = spawned.agentId
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-haiku-5-5', messageCount: 7, agentId })
  const verbs = () => runs.map((r) => r.argv[2])
  const first = await stream.next()
  expect(first.value).toEqual({ kind: 'text', index: 0, text: '[Aether: the delegate is still working, 9 min so far]\n' })
  expect(verbs()).toEqual(['begin', 'start', 'wait'])
  const startArgv = runs[1].argv
  expect(startArgv.slice(startArgv.indexOf('--session'))).toEqual(['--session', 's1'])
  const second = await stream.next()
  expect(second.value).toEqual({ kind: 'text', index: 0, text: '[Aether: the delegate is still working, 18 min so far]\n' })
  expect(verbs()).toEqual(['begin', 'start', 'wait', 'wait'])
  expect(runs.slice(2).every((run) => run.argv.includes('--session') && run.argv.includes('s1'))).toBe(true)
  const answer = await stream.next()
  expect(answer.value).toEqual({ kind: 'text', index: 0, text: 'branch aether/r/task-1' })
  const stop = await stream.next()
  expect(stop.value).toEqual({ kind: 'stop', stopReason: 'end_turn', usage: null })
  const end = await stream.next()
  expect(end.done).toBe(true)
  expect(end.value.answer).toBe('branch aether/r/task-1')
  expect(counts.modelSteps).toBe(0)
  expect(verbs()).toEqual(['begin', 'start', 'wait', 'wait', 'wait'])
  for (const run of runs) expect(run.init.timeoutMs).toBeLessThan(600000)
})

test('a read-only delegate on Claude goes through the model, and its last answer is recorded with answer', async ($, on) => {
  const { runs, writes, toolCalls, counts } = stubs(on, {
    verbs: { begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: true }] },
    replies: [
      { answer: '', stopReason: 'tool_use' },
      { answer: 'found it', stopReason: 'end_turn' },
    ],
  })
  await call($, 'AETHER-TASK: t1\nAnswer this.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const agentId = spawned.agentId
  const answered = () => runs.filter((r) => r.argv[2] === 'answer')
  const first = await step($, { index: 0, agentId })
  expect(first.result.stopReason).toBe('tool_use')
  expect(answered().length).toBe(0)
  const last = await step($, { index: 1, agentId })
  expect(last.result.answer).toBe('found it')
  expect(counts.modelSteps).toBe(2)
  expect(answered().length).toBe(1)
  const run = answered()[0]
  expect(run.argv.slice(2, 4)).toEqual(['answer', '--session'])
  expect(run.argv.slice(run.argv.indexOf('--session'), run.argv.indexOf('--task'))).toEqual(['--session', 's1', '--stop-reason', 'end_turn'])
  expect(run.argv.slice(run.argv.indexOf('--task'), -1)).toEqual(['--task', 't1', '--attempt', '1', '--input'])
  expect(answerText(run, writes)).toBe('found it')
  expect(run.init.timeoutMs).toBeLessThanOrEqual(30000)
})

test('a read-only answer the turn cut off records its stop reason, while end_turn keeps its argv', async ($, on) => {
  const { runs, writes, toolCalls } = stubs(on, {
    verbs: { begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: true }] },
    replies: [{ answer: 'half an answer', stopReason: 'max_tokens' }],
  })
  await call($, 'AETHER-TASK: t1\nAnswer this.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const last = await step($, { index: 1, agentId: spawned.agentId })
  expect(last.result.answer).toBe('half an answer')
  const answered = runs.filter((r) => r.argv[2] === 'answer')
  expect(answered.length).toBe(1)
  const run = answered[0]
  expect(run.argv.slice(2, 4)).toEqual(['answer', '--session'])
  expect(run.argv.slice(run.argv.indexOf('--session'), run.argv.indexOf('--task'))).toEqual(['--session', 's1', '--stop-reason', 'max_tokens'])
  expect(run.argv.slice(run.argv.indexOf('--task'), -1)).toEqual(['--task', 't1', '--attempt', '1', '--input'])
  expect(answerText(run, writes)).toBe('half an answer')
})

test('a begin that fails keeps the model the Lead named', async ($, on) => {
  const { runs, toolCalls } = stubs(on, { verbs: { begin: [new Error('boom')] } })
  const out = await call($, 'AETHER-TASK: t1\nFix it.')
  expect([toolCalls[0].model, toolCalls[0].effort]).toEqual(['opus', 'max'])
  expect(out.result).toEqual({ context: ['earlier'] })
  expect(runs.map((r) => r.argv[2])).toEqual(['begin'])
})

test('a skipped begin on a call with no model leaves it untouched', async ($, on) => {
  const { runs, toolCalls } = stubs(on, { verbs: { begin: [{ skip: true }] } })
  const out = await ($.tool as any).call({ tool: 'Agent', subagent_type: 'general-purpose', description: 'task', prompt: 'AETHER-TASK: t1\nFix it.' })
  expect('model' in toolCalls[0]).toBe(false)
  expect(out).toEqual({ result: { context: ['earlier'] } })
  expect(runs.map((r) => r.argv[2])).toEqual(['begin'])
})

test('the rescue of an editing external delegate records the end of its attempt with answer', async ($, on) => {
  const { runs, writes, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL }],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: false, status: 'off', text: null }],
      answer: [{ recorded: true }],
    },
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const rescued = await step($, { index: 0, agentId: spawned.agentId })
  // No pair in this plan and no reason in the end: the line names the status only, as a text chunk before the stop.
  const line = 'Aether: the external attempt did not deliver (off); this task ran on Claude haiku high instead.'
  expect(rescued.chunks).toEqual([
    { kind: 'text', index: 0, text: 'from the model' },
    { kind: 'text', index: 1, text: line },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(rescued.result.answer).toBe(`from the model\n\n${line}`)
  expect(counts.modelSteps).toBe(1)
  const answered = runs.filter((r) => r.argv[2] === 'answer')
  expect(answered.length).toBe(1)
  expect(answered[0].argv.slice(answered[0].argv.indexOf('--task'), -1)).toEqual(['--task', 't1', '--attempt', '1', '--input'])
  expect(answerText(answered[0], writes)).toBe('from the model')
  expect(answered[0].init.timeoutMs).toBeLessThanOrEqual(30000)
})

test('a failed external end with a reason yields its line as a text chunk before the stop, and the record keeps the model answer', async ($, on) => {
  const { runs, writes, toolCalls } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL_PAIR }],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: false, status: 'off', reason: 'quota gone', text: null }],
      answer: [{ recorded: true }],
    },
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const rescued = await step($, { index: 0, agentId: spawned.agentId })
  expect(rescued.chunks).toEqual([
    { kind: 'text', index: 0, text: 'from the model' },
    { kind: 'text', index: 1, text: RESCUE_REASON },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(rescued.result.answer).toBe(`from the model\n\n${RESCUE_REASON}`)
  const answered = runs.filter((r) => r.argv[2] === 'answer')
  expect(answered[0].argv.slice(answered[0].argv.indexOf('--input'))).toEqual(['--input', answered[0].argv.at(-1)])
  expect(answerText(answered[0], writes)).toBe('from the model')
})

test('a start that fails yields the line with start failed, and no wait runs', async ($, on) => {
  const { runs, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL_PAIR }],
      start: [new Error('boom')],
      answer: [{ recorded: true }],
    },
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const rescued = await step($, { index: 0, agentId: spawned.agentId })
  const line = 'Aether: the external attempt on muse muse-2 high did not deliver (start failed); this task ran on Claude haiku high instead.'
  expect(rescued.chunks).toEqual([
    { kind: 'text', index: 0, text: 'from the model' },
    { kind: 'text', index: 1, text: line },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(rescued.result.answer).toBe(`from the model\n\n${line}`)
  expect(counts.modelSteps).toBe(1)
  expect(runs.map((r) => r.argv[2])).toEqual(['begin', 'start', 'answer'])
})

test('the rescue line is put on the answer once, on the step that ends the turn, when the rescue takes several steps', async ($, on) => {
  const { runs, writes, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL_PAIR }],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: false, status: 'off', reason: 'quota gone', text: null }],
      answer: [{ recorded: true }, { recorded: true }],
    },
    replies: [
      { answer: '', stopReason: 'tool_use' },
      { answer: 'done', stopReason: 'end_turn' },
      { answer: 'again', stopReason: 'end_turn' },
    ],
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const agentId = spawned.agentId
  const first = await step($, { index: 0, agentId })
  expect(first.result.answer).toBe('')
  expect(first.chunks).toEqual([{ kind: 'stop', stopReason: 'tool_use', usage: null }])
  const second = await step($, { index: 1, agentId })
  expect(second.chunks).toEqual([
    { kind: 'text', index: 0, text: 'done' },
    { kind: 'text', index: 1, text: RESCUE_REASON },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(second.result.answer).toBe(`done\n\n${RESCUE_REASON}`)
  const third = await step($, { index: 2, agentId })
  expect(third.chunks).toEqual([
    { kind: 'text', index: 0, text: 'again' },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(third.result.answer).toBe('again')
  expect(counts.modelSteps).toBe(3)
  const recorded = runs.filter((r) => r.argv[2] === 'answer').map((r) => answerText(r, writes))
  expect(recorded).toEqual(['done', 'again'])
})

test('a delivered external answer and a pure Claude answer carry no rescue line', async ($, on) => {
  const { toolCalls } = stubs(on, {
    verbs: {
      begin: [
        { ...PLAN, external: EXTERNAL },
        { ...PLAN, id: 't2', external: null, answerOf: { task: 't2', attempt: 1 } },
      ],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }],
      answer: [{ recorded: true }],
    },
    replies: [{ answer: 'found it', stopReason: 'end_turn' }],
  })
  await call($, 'AETHER-TASK: t1\nDo it on another harness.')
  await call($, 'AETHER-TASK: t2\nAnswer this.')
  const delivered = await spawn($, toolCalls[0].prompt)
  const claude = await spawn($, toolCalls[1].prompt)
  // Neither step yields a line: the delivered answer is the delegate's own, the Claude answer the model's.
  const external = await step($, { index: 0, agentId: delivered.agentId })
  expect(external.chunks).toEqual([{ kind: 'text', index: 0, text: 'branch aether/r/task-1' }, { kind: 'stop', stopReason: 'end_turn', usage: null }])
  expect(external.result.answer).toBe('branch aether/r/task-1')
  const answer = await step($, { index: 0, agentId: claude.agentId })
  expect(answer.chunks).toEqual([{ kind: 'text', index: 0, text: 'found it' }, { kind: 'stop', stopReason: 'end_turn', usage: null }])
  expect(answer.result.answer).toBe('found it')
})

test('a begin that throws on a call with no model runs it on haiku, tells the Lead, and records handler-threw', async ($, on) => {
  const { toolCalls, writes } = stubs(on, { verbs: { begin: [new Error('boom')] } })
  const out = await ($.tool as any).call({ tool: 'Agent', subagent_type: 'general-purpose', description: 'task', prompt: 'AETHER-TASK: t1\nFix it.' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(toolCalls[0].model).toBe('haiku')
  expect(out.context).toEqual([
    'Aether could not register this delegate task because begin failed; the call ran as a plain agent on haiku, outside the ladder; there is no task to judge with aether-delegate, and its result carries no checks.',
  ])
  const fault = writes.find((w) => w.path.includes('/observe/faults/'))
  expect(fault).toBeTruthy()
  expect(JSON.parse(fault!.text).faults).toEqual([{ time: 1000, source: 'delegate.begin', class: 'handler-threw', kind: 'Error' }])
  expect(fault!.text.includes('boom')).toBe(false)
})

test('a begin that times out denies the Agent call, which does not run, and records handler-timeout (R13)', async ($, on) => {
  const { toolCalls, writes } = stubs(on, {
    verbs: {
      begin: [
        async ({ clock }: any) => {
          await clock.advance(25160)
          throw new Error('aborted')
        },
      ],
    },
  })
  const out = await ($.tool as any).call({ tool: 'Agent', subagent_type: 'general-purpose', description: 'task', prompt: 'AETHER-TASK: t1\nFix it.' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(out).toEqual({ deny: 'aether-delegate begin did not finish in 25 s under load; launch the same task again.' })
  expect(toolCalls.length).toBe(0)
  const fault = writes.find((w) => w.path.includes('/observe/faults/'))
  expect(fault).toBeTruthy()
  expect(JSON.parse(fault!.text).faults).toEqual([{ time: 26160, source: 'delegate.begin', class: 'handler-timeout', kind: 'Error' }])
})

test('a begin that fails on a call naming model sonnet keeps sonnet and names it in the note', async ($, on) => {
  const { toolCalls, writes } = stubs(on, {
    verbs: {
      begin: [new Error('boom')],
    },
  })
  const out = await ($.tool as any).call({ tool: 'Agent', subagent_type: 'general-purpose', description: 'task', prompt: 'AETHER-TASK: t1\nFix it.', model: 'sonnet' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(toolCalls[0].model).toBe('sonnet')
  expect(out.context).toEqual([
    'Aether could not register this delegate task because begin failed; the call ran as a plain agent on sonnet, outside the ladder; there is no task to judge with aether-delegate, and its result carries no checks.',
  ])
  const fault = writes.find((w) => w.path.includes('/observe/faults/'))
  expect(fault).toBeTruthy()
  expect(JSON.parse(fault!.text).faults).toEqual([{ time: 1000, source: 'delegate.begin', class: 'handler-threw', kind: 'Error' }])
})

test('a blocked external end returns the question and patch path to the Lead and runs no Claude step (#294)', async ($, on) => {
  const blockedText = 'Need src/other.js in Owns to export helper().\nPatch: /tmp/task-1-attempt-1.patch'
  const { runs, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL_PAIR }],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: false, status: 'blocked', text: blockedText, reason: 'Need src/other.js in Owns to export helper().' }],
    },
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const out = await step($, { index: 0, agentId: spawned.agentId })
  const expected = `Aether: the external delegate on muse muse-2 high answered BLOCKED; no other pair and no Claude agent tried it.\n\n${blockedText}`
  expect(out.chunks).toEqual([
    { kind: 'text', index: 0, text: expected },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(out.result.answer).toBe(expected)
  expect(counts.modelSteps).toBe(0)
  expect(runs.map((r) => r.argv[2])).toEqual(['begin', 'start', 'wait'])
})

test('a paused external end answers the pause and the relaunch, and runs no Claude step', async ($, on) => {
  const reason = 'autonomous run auto-1 is paused by the quota brake (96% used; resumeAt 2026-10-21T13:02:00.000Z); it is paused, not ended; start nothing of this run and wait until it resumes.'
  const { runs, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL_PAIR }],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: false, status: 'paused', text: null, reason }],
    },
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const out = await step($, { index: 0, agentId: spawned.agentId })
  const text = out.result.answer
  expect(text).toMatch(/paused by the quota brake/)
  expect(text).toMatch(/same AETHER-TASK/)
  expect(text).not.toMatch(/\n/)
  expect(out.chunks).toEqual([
    { kind: 'text', index: 0, text },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(counts.modelSteps).toBe(0)
  expect(runs.map((r) => r.argv[2])).toEqual(['begin', 'start', 'wait'])
})

test('a blocked external end without a pair omits the pair from its header and runs no Claude step', async ($, on) => {
  const blockedText = 'Need src/other.js in Owns.'
  const { runs, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL }],
      start: [{ started: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: false, status: 'blocked', text: blockedText }],
    },
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const out = await step($, { index: 0, agentId: spawned.agentId })
  const expected = `Aether: the external delegate answered BLOCKED; no other pair and no Claude agent tried it.\n\n${blockedText}`
  expect(out.chunks).toEqual([
    { kind: 'text', index: 0, text: expected },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(out.result.answer).toBe(expected)
  expect(counts.modelSteps).toBe(0)
  expect(runs.map((r) => r.argv[2])).toEqual(['begin', 'start', 'wait'])
})

test('an answer that starts with --- reaches answer intact, in its file, and records no write-failed', async ($, on) => {
  const answer = '---\n\nthe rule above, and the rest of the answer'
  const { runs, writes, toolCalls } = stubs(on, {
    verbs: { begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: true }] },
    replies: [{ answer, stopReason: 'end_turn' }],
  })
  await call($, 'AETHER-TASK: t1\nAnswer this.')
  const spawned = await spawn($, toolCalls[0].prompt)
  await step($, { index: 1, agentId: spawned.agentId })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const run = runs.filter((r) => r.argv[2] === 'answer').at(-1)!
  expect(run.argv.slice(run.argv.indexOf('--task'), -1)).toEqual(['--task', 't1', '--attempt', '1', '--input'])
  expect(answerText(run, writes)).toBe(answer)
  expect(writes.some((w) => w.path.includes('/observe/faults/'))).toBe(false)
})

test('an answer of 200 kB reaches answer intact, from its file', async ($, on) => {
  const answer = 'a'.repeat(200_000)
  const { runs, writes, toolCalls } = stubs(on, {
    verbs: { begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: true }] },
    replies: [{ answer, stopReason: 'end_turn' }],
  })
  await call($, 'AETHER-TASK: t1\nAnswer this.')
  const spawned = await spawn($, toolCalls[0].prompt)
  await step($, { index: 1, agentId: spawned.agentId })
  const run = runs.filter((r) => r.argv[2] === 'answer').at(-1)!
  expect(answerText(run, writes)).toBe(answer)
})

test('an answer that cannot be written for real appears in the result text the Lead gets, and is recorded as write-failed', async ($, on) => {
  const { runs, writes, toolCalls } = stubs(on, {
    verbs: { begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [new Error('boom')] },
    replies: [{ answer: 'found it', stopReason: 'end_turn' }],
  })
  await call($, 'AETHER-TASK: t1\nAnswer this.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const last = await step($, { index: 1, agentId: spawned.agentId })
  expect(runs.filter((r) => r.argv[2] === 'answer').length).toBe(1)
  expect(last.result.answer).toBe(`found it\n\n${ANSWER_WRITE_FAILED}`)
  expect(last.chunks).toEqual([
    { kind: 'text', index: 0, text: 'found it' },
    { kind: 'text', index: 1, text: ANSWER_WRITE_FAILED },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  await new Promise((resolve) => setTimeout(resolve, 0))
  const fault = writes.find((w) => w.path.includes('/observe/faults/'))
  expect(JSON.parse(fault!.text).faults).toEqual([{ time: 1000, source: 'delegate.answer', class: 'write-failed', kind: 'Error' }])
})

test('#326: an answer that ran out of time is sent once, and the Lead is told it may or may not be recorded', async ($, on) => {
  const notice = 'Aether: recording the answer of this delegate did not finish in 30 s (handler-timeout); it may or may not be recorded, so check with aether-delegate verdict.'
  const { runs, writes, toolCalls } = stubs(on, {
    verbs: { begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [() => ({ deny: '$.process.run(node) aborted: still running after 30000ms' })] },
    replies: [{ answer: 'found it', stopReason: 'end_turn' }],
  })
  await call($, 'AETHER-TASK: t1\nAnswer this.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const last = await step($, { index: 1, agentId: spawned.agentId })
  expect(runs.filter((r) => r.argv[2] === 'answer').length).toBe(1)
  expect(last.result.answer).toBe(`found it\n\n${notice}`)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const fault = writes.find((w) => w.path.includes('/observe/faults/'))
  expect(JSON.parse(fault!.text).faults.map((f) => [f.source, f.class])).toEqual([['delegate.answer', 'handler-timeout']])
})

test('#326: a bin that answers recorded: false is told to the Lead and recorded as write-failed', async ($, on) => {
  const { writes, toolCalls } = stubs(on, {
    verbs: { begin: [{ ...PLAN, answerOf: { task: 't1', attempt: 1 } }], answer: [{ recorded: false }] },
    replies: [{ answer: 'found it', stopReason: 'end_turn' }],
  })
  await call($, 'AETHER-TASK: t1\nAnswer this.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const last = await step($, { index: 1, agentId: spawned.agentId })
  expect(last.result.answer).toBe(`found it\n\n${ANSWER_WRITE_FAILED}`)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const fault = writes.find((w) => w.path.includes('/observe/faults/'))
  expect(JSON.parse(fault!.text).faults).toEqual([{ time: 1000, source: 'delegate.answer', class: 'write-failed' }])
})

test('a start answered { started: false, alive: true } waits on the live run and never asks the model (R14)', async ($, on) => {
  const { runs, toolCalls, counts } = stubs(on, {
    verbs: {
      begin: [{ ...PLAN, external: EXTERNAL_PAIR }],
      start: [{ started: false, alive: true, id: 't1', pid: 1 }],
      wait: [{ done: true, ok: true, status: 'ok', text: 'branch aether/r/task-1' }],
    },
  })
  await call($, 'AETHER-TASK: t1\nAETHER-OWNS: src/**\nDo it.')
  const spawned = await spawn($, toolCalls[0].prompt)
  const out = await step($, { index: 0, agentId: spawned.agentId })
  expect(out.chunks).toEqual([
    { kind: 'text', index: 0, text: 'branch aether/r/task-1' },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  expect(out.result.answer).toBe('branch aether/r/task-1')
  expect(counts.modelSteps).toBe(0)
  expect(runs.map((r) => r.argv[2])).toEqual(['begin', 'start', 'wait'])
})
