import { expect, mock, test } from 'claude-code/testing'

// Tests for plugins/aether-ext: the main thread goes to the external model, a step with an agentId does not,
// and the plugin lets the aether mod answer its own steps in either order. Run them with
// `claude plugin test plugins/aether-ext`.

const ENV = { AETH_EXT_SESSION: '1', AETH_EXT_URL: 'http://ext.test/v1/messages', AETH_EXT_MODEL: 'ext-model', AETH_EXT_CTX: '200000', HOME: '/home/u' }
const lines = (events: object[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n'
const childOutput = (input: number) =>
  lines([
    { kind: 'text', index: 0, text: 'from ext' },
    { kind: 'stop', stopReason: 'end_turn', usage: { input_tokens: input, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
    { kind: 'final', answer: 'from ext', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: input, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
  ])

// What stands for the aether mod: self-contained, as an inline plugin's register must be.
const fakeAether = (tier: 'prepend' | 'append') => ({
  name: 'aether-fake',
  tier,
  register(on) {
    on('turn.step', async function* ($, e, next) {
      if (e.agentId === 'agent-ops' && e.index === 0) {
        const answer = 'ops answered by aether'
        yield { kind: 'text', index: 0, text: answer }
        yield { kind: 'stop', stopReason: 'end_turn', usage: null }
        return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
      }
      const result = yield* next(e)
      if (result && result.usage) await $.fs.write(`/fake-aether/usage/${e.turnId}`, JSON.stringify({ model: result.usage.model || e.model }))
      return result
    })
  },
})

// `refuse(name)` true makes that read of $.env.get fail. The engine takes one env.get hook per test, so with refuse
// the variables are answered here instead of by mock.env.
function stubs(on, { env = ENV as Record<string, string>, input = 1000, refuse = null as null | ((name: string) => boolean), models = [{ id: 'ext-model' }, { id: 'other-model', context_length: 64000 }], seenModels = null as null | string[], seenPayloads = null as null | any[], hookPostSwitch = true } = {}) {
  const counts = { claudeSteps: 0, spawns: 0, compacts: 0, statuses: 0 }
  const writes: string[] = []
  if (refuse) {
    on('env.get', ($, e) => {
      if (refuse(e.name)) throw new Error('environment refused')
      return { value: env[e.name] }
    })
  } else {
    mock.env(on, env)
  }
  on('session.id', () => ({ value: 's1' }))
  on('fs.write', ($, e) => {
    writes.push(e.path)
    return { value: undefined }
  })
  on('prompt.compose', () => ({ sections: [{ id: 'sys', text: 'SYS', scope: 'session' }] }))
  on('session.messages', () => ({ value: [{ role: 'user', content: 'hi' }] }))
  on('tool.list', () => ({ value: [{ name: 'Bash', description: 'run', mcp: false }] }))
  on('process.spawn', async function* ($, e) {
    if (e.argv[1].endsWith('/models.mjs')) {
      yield { stream: 'stdout', text: JSON.stringify({ kind: 'models', models }) + '\n' }
      return { value: { code: 0, signal: null } }
    }
    counts.spawns++
    if (seenModels) seenModels.push(JSON.parse(e.input).model)
    if (seenPayloads) seenPayloads.push(JSON.parse(e.input))
    yield { stream: 'stdout', text: childOutput(input) }
    return { value: { code: 0, signal: null } }
  })
  on('ui.status', () => {
    counts.statuses++
    return { value: undefined }
  })
  on('session.compact', () => {
    counts.compacts++
    return { messages: [{ role: 'user', text: 'summary', toolUses: [] }] }
  })
  if (hookPostSwitch) on('classic.PostModelSwitch', () => ({}))
  on('turn.complete', () => ({ text: 'ok' }))
  // The step that reaches Claude: the engine's bottom.
  on('turn.step', async function* ($, e) {
    counts.claudeSteps++
    return { turnId: e.turnId, index: e.index, answer: 'from claude', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-sonnet-5-5' } }
  })
  return { counts, writes }
}

async function step($, fields: Record<string, unknown> = {}) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-5', messageCount: 3, ...fields })
  const chunks: any[] = []
  let s = await stream.next()
  while (s.done !== true) {
    chunks.push(s.value)
    s = await stream.next()
  }
  return { chunks, result: s.value }
}

for (const tier of ['prepend', 'append'] as const) {
  test(`with the aether mod ${tier === 'prepend' ? 'outside' : 'inside'} the plugin: the main thread is answered by the external model and no usage entry is written`, { plugins: [fakeAether(tier)] }, async ($, on) => {
    const { counts, writes } = stubs(on)
    const { result } = await step($)
    expect(result.answer).toBe('from ext')
    expect(result.usage).toBe(null)
    expect(counts.spawns).toBe(1)
    expect(counts.claudeSteps).toBe(0)
    expect(writes.filter((p) => p.startsWith('/fake-aether/'))).toEqual([])
  })

  test(`with the aether mod ${tier === 'prepend' ? 'outside' : 'inside'} the plugin: the ops agent is answered by the aether mod and the plugin makes no request`, { plugins: [fakeAether(tier)] }, async ($, on) => {
    const { counts } = stubs(on)
    const { result } = await step($, { agentId: 'agent-ops' })
    expect(result.answer).toBe('ops answered by aether')
    expect(counts.spawns).toBe(0)
    expect(counts.claudeSteps).toBe(0)
  })

  test(`with the aether mod ${tier === 'prepend' ? 'outside' : 'inside'} the plugin: another agent reaches Claude and is metered under Claude's model name`, { plugins: [fakeAether(tier)] }, async ($, on) => {
    const { counts, writes } = stubs(on)
    const { result } = await step($, { agentId: 'agent-x', turnId: 'tx' })
    expect(result.answer).toBe('from claude')
    expect(counts.spawns).toBe(0)
    expect(counts.claudeSteps).toBe(1)
    expect(writes).toContain('/fake-aether/usage/tx')
  })
}

test('a session without the mark does nothing: the step reaches Claude, no request, no status', { plugins: [fakeAether('prepend')] }, async ($, on) => {
  const { counts } = stubs(on, { env: { AETH_EXT_URL: ENV.AETH_EXT_URL, AETH_EXT_MODEL: ENV.AETH_EXT_MODEL, HOME: '/home/u' } })
  const { result } = await step($)
  expect(result.answer).toBe('from claude')
  expect(counts.spawns).toBe(0)
  expect(counts.claudeSteps).toBe(1)
  expect(counts.statuses).toBe(0)
})

test('/aeth-ext off sends the main thread back to Claude and /aeth-ext on to the external model', async ($, on) => {
  const { counts } = stubs(on)
  const off = await $.command.run({ command: 'aeth-ext', args: 'off' })
  expect(JSON.stringify(off)).toContain('Anthropic')
  expect((await step($)).result.answer).toBe('from claude')
  const on2 = await $.command.run({ command: 'aeth-ext', args: 'on' })
  expect(JSON.stringify(on2)).toContain('ext-model')
  expect((await step($)).result.answer).toBe('from ext')
  expect(counts.spawns).toBe(1)
  expect(counts.claudeSteps).toBe(1)
})

for (const [window, limit] of [[1000000, 400000], [128000, 128000]]) {
  for (const used of [limit - 1, limit]) {
    test(`397: ventana ${window}, uso ${used}, corte en ${limit}`, async ($, on) => {
      const env = { ...ENV, AETH_EXT_CTX: String(window), AETH_EXT_COMPACT_PCT: '80' }
      const { counts } = stubs(on, { env, input: used - 3 })
      const { result } = await step($)
      expect(result.usage).toBe(null)
      await $.turn.complete({ turnId: 't', answer: 'ok', durationMs: 5, isAborted: false, usage: null })
      expect(counts.spawns).toBe(used === limit ? 2 : 1)
      expect(counts.compacts).toBe(0)
    })
  }
}

test('a dormant session whose step hook fails passes the step through to Claude: aether-ext answers for no step it does not own', async ($, on) => {
  // The mark is read first: a refused read fails the hook before it calls next.
  const { counts } = stubs(on, { env: { AETH_EXT_URL: ENV.AETH_EXT_URL, AETH_EXT_MODEL: ENV.AETH_EXT_MODEL, HOME: '/home/u' }, refuse: (name) => name === 'AETH_EXT_SESSION' })
  const { result } = await step($)
  expect(result.answer).toBe('from claude')
  expect(counts.spawns).toBe(0)
  expect(counts.claudeSteps).toBe(1)
})

test('after one rejected $.env.get, the next event decides again, and the session is the external one', async ($, on) => {
  let refusals = 1
  const { counts } = stubs(on, {
    refuse: (name) => {
      if (name !== 'AETH_EXT_SESSION' || refusals === 0) return false
      refusals--
      return true
    },
  })
  const first = await step($)
  expect(first.result.answer).toBe('from claude')
  const second = await step($)
  expect(second.result.answer).toBe('from ext')
  expect(counts.spawns).toBe(1)
  expect(counts.claudeSteps).toBe(1)
})

test('R1: /aeth-ext models opens a picker pane, preselects the current model, and picking switches the next step', async ($, on) => {
  const seenModels: string[] = []
  let openCalls = 0
  let closeCalls = 0
  stubs(on, { seenModels })
  on('ui.open', () => {
    openCalls++
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => {
    closeCalls++
    return { value: undefined }
  })
  await $.command.run({ command: 'aeth-ext', args: 'models' })
  expect(openCalls).toBe(1)
  const mounted = await $.ui.mount({ plugin: 'aether-ext', surface: 'terminal', component: 'Pane', requestId: 'aeth-ext-models', props: { title: 'External models', isFocused: true, bodyColumns: 80, placement: 'inline', scroll: { offset: 0, bodyRows: 10 }, columns: 80, rows: 10 } as any })
  await mounted.select({ key: 'aeth-ext-model-select', value: 'other-model' })
  expect(closeCalls).toBe(1)
  await step($)
  expect(seenModels).toEqual(['other-model'])
})

test('R4: when the surface refuses the pane, /aeth-ext models answers the list as text', async ($, on) => {
  stubs(on, { models: [{ id: 'ext-model' }, { id: 'm2' }] })
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'narrow' } }))
  on('ui.close', () => ({ value: undefined }))
  const out = await $.command.run({ command: 'aeth-ext', args: 'models' })
  expect(JSON.stringify(out)).toContain('m2')
  expect(JSON.stringify(out)).toContain('/aeth-ext model <id>')
})

test('R5: PostModelSwitch and session.append turn external model off, Kept model as does not', async ($, on) => {
  const { counts } = stubs(on)
  await $.session.append({
    door: 'command',
    origin: { kind: 'person' },
    uuid: 'u0',
    message: { type: 'user', content: [{ type: 'text', text: '<local-command-stdout>Kept model as claude-sonnet-5-5</local-command-stdout>' }] },
  } as any)
  expect((await step($)).result.answer).toBe('from ext')

  await $.classic.PostModelSwitch({
    session_id: 's1',
    transcript_path: '/t',
    cwd: '/w',
    hook_event_name: 'PostModelSwitch',
    from_model: 'claude-sonnet-5-5',
    to_model: 'claude-opus-4-5',
    requested_model: 'opus',
    source: 'picker',
    context_tokens: 0,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0,
  } as any)
  expect((await step($)).result.answer).toBe('from claude')

  await $.command.run({ command: 'aeth-ext', args: 'on' })
  await $.session.append({
    door: 'command',
    origin: { kind: 'person' },
    uuid: 'u1',
    message: { type: 'user', content: [{ type: 'text', text: '<local-command-stdout>Set model to claude-opus-4-5</local-command-stdout>' }] },
  } as any)
  expect((await step($)).result.answer).toBe('from claude')
  expect(counts.claudeSteps).toBe(2)
})

test('R11: a dormant session passes PostModelSwitch and session.append through', async ($, on) => {
  let postPassed = 0
  let appendPassed = 0
  stubs(on, { env: { AETH_EXT_URL: ENV.AETH_EXT_URL, AETH_EXT_MODEL: ENV.AETH_EXT_MODEL, HOME: '/home/u' }, hookPostSwitch: false })
  on('classic.PostModelSwitch', () => {
    postPassed++
    return {}
  })
  on('session.append', ($, e, next) => {
    appendPassed++
    return next(e)
  })
  await $.classic.PostModelSwitch({ session_id: 's1', transcript_path: '/t', cwd: '/w', hook_event_name: 'PostModelSwitch', from_model: 'a', to_model: 'b', requested_model: null, source: 'picker', context_tokens: 0, prompt_cache_warm: false, cache_ttl: '5m', estimated_cache_write_usd: 0 } as any)
  await $.session.append({ door: 'command', origin: { kind: 'person' }, uuid: 'u2', message: { type: 'user', content: [{ type: 'text', text: '<local-command-stdout>Set model to b</local-command-stdout>' }] } } as any)
  expect(postPassed).toBe(1)
  expect(appendPassed).toBe(1)
})

for (const count of [70, 200]) {
  test(`R1: /aeth-ext models with ${count} models paginates within 64 options, walks pages, and picks from the last page`, async ($, on) => {
    const models = [{ id: 'ext-model' }, ...Array.from({ length: count - 1 }, (_, i) => ({ id: `m-${i + 1}` }))]
    const seenModels: string[] = []
    let closeCalls = 0
    stubs(on, { models, seenModels })
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.close', () => {
      closeCalls++
      return { value: undefined }
    })

    await $.command.run({ command: 'aeth-ext', args: 'models' })
    const mounted = await $.ui.mount({
      plugin: 'aether-ext',
      surface: 'terminal',
      component: 'Pane',
      requestId: 'aeth-ext-models',
      props: { title: 'External models', isFocused: true, bodyColumns: 80, placement: 'inline', scroll: { offset: 0, bodyRows: 10 }, columns: 80, rows: 10 } as any,
    })

    const expectedPages = Math.ceil(count / 62)
    for (let page = 0; page < expectedPages - 1; page++) {
      const select = await mounted.find({ type: 'Select', key: 'aeth-ext-model-select' })
      expect(select).toBeDefined()
      expect(select!.props.options.length).toBeLessThanOrEqual(64)
      await mounted.select({ key: 'aeth-ext-model-select', value: 'nav next' })
      expect(closeCalls).toBe(0)
    }

    const lastSelect = await mounted.find({ type: 'Select', key: 'aeth-ext-model-select' })
    expect(lastSelect).toBeDefined()
    expect(lastSelect!.props.options.length).toBeLessThanOrEqual(64)
    const lastModel = `m-${count - 1}`
    await mounted.select({ key: 'aeth-ext-model-select', value: lastModel })
    expect(closeCalls).toBe(1)
    await step($)
    expect(seenModels).toEqual([lastModel])
  })
}

test('MCP tool schemas are discovered via mcp.mjs once per server and forwarded to stream.mjs', async ($, on) => {
  let mcpSpawns = 0
  const seenPayloads: any[] = []
  mock.env(on, ENV)
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/proj' }))
  on('session.root', () => ({ value: '/proj' }))
  on('prompt.compose', () => ({ sections: [{ id: 'sys', text: 'SYS', scope: 'session' }] }))
  on('session.messages', () => ({
    value: [
      { role: 'user', content: 'open' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'ToolSearch', input: { query: 'select:mcp__rea__open_binary' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'tool_reference', tool_name: 'mcp__rea__open_binary' }] }] },
    ],
  }))
  on('tool.list', () => ({
    value: [
      { name: 'ToolSearch', description: 'load', mcp: false },
      { name: 'mcp__rea__open_binary', description: 'open', mcp: true },
    ],
  }))
  on('process.spawn', async function* ($, e) {
    if (e.argv[1].endsWith('/models.mjs')) {
      yield { stream: 'stdout', text: lines([{ kind: 'models', models: [{ id: 'ext-model' }] }]) }
      return { value: { code: 0, signal: null } }
    }
    if (e.argv[1].endsWith('/mcp.mjs')) {
      mcpSpawns++
      const req = JSON.parse(e.input)
      expect(req.servers).toEqual(['rea'])
      expect(req.cwd).toBe('/proj')
      yield {
        stream: 'stdout',
        text: JSON.stringify({
          kind: 'schemas',
          probed: ['rea'],
          schemas: {
            mcp__rea__open_binary: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
          },
        }) + '\n',
      }
      return { value: { code: 0, signal: null } }
    }
    seenPayloads.push(JSON.parse(e.input))
    yield { stream: 'stdout', text: childOutput(100) }
    return { value: { code: 0, signal: null } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('turn.step', async function* () {
    return { turnId: 't', index: 0, answer: 'from claude', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  await step($)
  await step($)
  expect(mcpSpawns).toBe(1)
  expect(seenPayloads.length).toBe(2)
  for (const p of seenPayloads) {
    const tool = p.tools.find((t: any) => t.name === 'mcp__rea__open_binary')
    expect(tool.input_schema).toEqual({ type: 'object', properties: { path: { type: 'string' } }, required: ['path'] })
  }
})

test('055 R2, R3: session.compact answers main thread via external model and vetoes precompute on the real engine', async ($, on) => {
  const seenPayloads: any[] = []
  let claudeCompact = 0
  mock.env(on, ENV)
  on('process.spawn', async function* ($, e) {
    seenPayloads.push(JSON.parse(e.input))
    yield {
      stream: 'stdout',
      text: lines([
        { kind: 'final', answer: 'Session continues from an earlier summarized conversation.', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } },
      ]),
    }
    return { value: { code: 0, signal: null } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('session.compact', () => {
    claudeCompact++
    return { messages: [{ role: 'user', text: 'from claude', toolUses: [] }] }
  })

  const pre = await $.session.compact({ trigger: 'precompute', messages: [{ role: 'user', text: 'hi', toolUses: [] }] })
  expect('skip' in pre).toBe(true)
  expect(seenPayloads.length).toBe(0)

  const res = await $.session.compact({
    trigger: 'manual',
    instructions: 'focus on tests',
    messages: [{ role: 'user', text: 'fix the bug', toolUses: [] }],
  })
  expect(claudeCompact).toBe(0)
  expect(seenPayloads.length).toBe(1)
  expect(seenPayloads[0].tools).toEqual([])
  expect(seenPayloads[0].messages[0].content).toContain('focus on tests')
  expect(res).toEqual({
    messages: [{ role: 'user', text: 'Session continues from an earlier summarized conversation.', toolUses: [] }],
  })
})

test('effort: the picker sets the effort that the next request carries, and auto sends none', async ($, on) => {
  const seenPayloads: any[] = []
  let closeCalls = 0
  stubs(on, { seenPayloads })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => {
    closeCalls++
    return { value: undefined }
  })
  await $.command.run({ command: 'aeth-ext', args: 'effort' })
  const mounted = await $.ui.mount({
    plugin: 'aether-ext',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'aeth-ext-effort',
    props: { title: 'External effort', isFocused: true, bodyColumns: 80, placement: 'inline', scroll: { offset: 0, bodyRows: 10 }, columns: 80, rows: 10 } as any,
  })
  await mounted.select({ key: 'aeth-ext-effort-select', value: 'high' })
  expect(closeCalls).toBe(1)
  await step($)
  expect(seenPayloads[0].effort).toBe('high')
  await $.command.run({ command: 'aeth-ext', args: 'effort auto' })
  await step($)
  expect('effort' in seenPayloads[1]).toBe(false)
})

test('effort: when the surface refuses the pane, /aeth-ext effort answers the levels as text', async ($, on) => {
  stubs(on)
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'narrow' } }))
  on('ui.close', () => ({ value: undefined }))
  const out = await $.command.run({ command: 'aeth-ext', args: 'effort' })
  expect(JSON.stringify(out)).toContain('persistent')
  expect(JSON.stringify(out)).toContain('/aeth-ext effort <level>')
})

test('effort <level>: a free value such as none is sent as written', async ($, on) => {
  const seenPayloads: any[] = []
  stubs(on, { seenPayloads })
  expect(JSON.stringify(await $.command.run({ command: 'aeth-ext', args: 'effort none' }))).toContain('External effort set to none.')
  await step($)
  expect(seenPayloads[0].effort).toBe('none')
})

test('status distinguishes the last completed external request from a later selection and the host label (#331)', async ($, on) => {
  stubs(on)
  const status = async () => JSON.stringify(await $.command.run({ command: 'aeth-ext', args: 'status' }))
  expect(await status()).not.toContain('Last successful')
  expect((await step($)).result.usage).toBe(null)
  await $.command.run({ command: 'aeth-ext', args: 'model other-model' })
  expect(await status()).toContain('External model other-model active')
  expect(await status()).toContain('Last successful external step requested ext-model.')
  await step($, { agentId: 'sub' })
  expect(await status()).toContain('Last successful external step requested ext-model.')
  await step($)
  await $.command.run({ command: 'aeth-ext', args: 'off' })
  expect(await status()).toContain('Last successful external step requested other-model.')
})
