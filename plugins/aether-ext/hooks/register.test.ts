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
function stubs(on, { env = ENV as Record<string, string>, input = 1000, refuse = null as null | ((name: string) => boolean) } = {}) {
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
  on('process.spawn', async function* () {
    counts.spawns++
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

test('a turn that ends above the percentage of the window compacts, with the step result at usage null', async ($, on) => {
  const { counts } = stubs(on, { input: 170000 })
  const { result } = await step($)
  expect(result.usage).toBe(null)
  await $.turn.complete({ turnId: 't', answer: 'ok', durationMs: 5, isAborted: false, usage: null })
  expect(counts.compacts).toBe(1)
})

test('a turn below the percentage does not compact', async ($, on) => {
  const { counts } = stubs(on, { input: 1000 })
  await step($)
  await $.turn.complete({ turnId: 't', answer: 'ok', durationMs: 5, isAborted: false, usage: null })
  expect(counts.compacts).toBe(0)
})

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
