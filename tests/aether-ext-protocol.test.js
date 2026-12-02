'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'protocol.mjs')).href)
const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
const START = ev('message_start', { message: { usage: { input_tokens: 100, cache_read_input_tokens: 20, cache_creation_input_tokens: 5 } } })
const TOOL_STREAM = [
  START,
  ev('content_block_start', { index: 0, content_block: { type: 'text' } }),
  ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hel' } }),
  ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'lo' } }),
  ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Bash' } }),
  ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":' } }),
  ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '"ls"}' } }),
  ev('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } }),
  ev('message_stop', {}),
]

async function decode(chunks) {
  const { createSseDecoder } = await load()
  const emitted = []
  const decoder = createSseDecoder((m) => emitted.push(m))
  for (const chunk of chunks) decoder.feed(chunk)
  return { emitted, result: decoder.finish() }
}

test('a text block and a tool_use block become text, tool, input and stop events and a result', async () => {
  const { emitted, result } = await decode(TOOL_STREAM)
  assert.deepEqual(emitted.map((m) => m.kind), ['text', 'text', 'tool', 'input', 'input', 'stop'])
  assert.deepEqual(emitted[2], { kind: 'tool', index: 1, id: 'toolu_1', name: 'Bash' })
  assert.deepEqual(result, {
    answer: 'Hello',
    toolUses: [{ name: 'Bash', input: { command: 'ls' } }],
    stopReason: 'tool_use',
    usage: { input_tokens: 100, output_tokens: 7, cache_read_input_tokens: 20, cache_creation_input_tokens: 5 },
  })
  assert.deepEqual(emitted[5], { kind: 'stop', stopReason: 'tool_use', usage: result.usage })
})

test('the usage of message_delta replaces the one of message_start, field by field', async () => {
  const stream = [
    ev('message_start', { message: { usage: { input_tokens: 0, output_tokens: 0 } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'text' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hi' } }),
    ev('message_delta', {
      delta: { stop_reason: 'end_turn' },
      usage: { input_tokens: 40, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    }),
    ev('message_stop', {}),
  ]
  const { emitted, result } = await decode(stream)
  const expected = { input_tokens: 40, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  assert.deepEqual(result.usage, expected)
  assert.deepEqual(emitted[emitted.length - 1], { kind: 'stop', stopReason: 'end_turn', usage: expected })
})

test('a message_delta that carries only output_tokens keeps the input and cache values of message_start', async () => {
  const { emitted, result } = await decode(TOOL_STREAM)
  assert.equal(result.usage.input_tokens, 100)
  assert.equal(result.usage.cache_read_input_tokens, 20)
  assert.equal(result.usage.cache_creation_input_tokens, 5)
  assert.equal(result.usage.output_tokens, 7)
  assert.deepEqual(emitted[emitted.length - 1].usage, result.usage)
})

test('an output count from message_start is kept when message_delta does not carry one', async () => {
  const stream = [
    ev('message_start', { message: { usage: { input_tokens: 9, output_tokens: 3 } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'text' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hi' } }),
    ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 12 } }),
    ev('message_stop', {}),
  ]
  const { result } = await decode(stream)
  assert.deepEqual(result.usage, { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
})

test('the stream may be cut anywhere, and CRLF is accepted', async () => {
  const text = TOOL_STREAM.join('').replace(/\n/g, '\r\n')
  const slices = text.match(/[\s\S]{1,5}/g)
  const { result } = await decode(slices)
  assert.equal(result.answer, 'Hello')
  assert.deepEqual(result.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
})

test('thinking blocks are ignored: no event, no field', async () => {
  const { emitted, result } = await decode([
    START,
    ev('content_block_start', { index: 0, content_block: { type: 'thinking' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'secret thought' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'sig' } }),
    ev('content_block_start', { index: 1, content_block: { type: 'text' } }),
    ev('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'ok' } }),
    ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }),
  ])
  assert.deepEqual(emitted.map((m) => m.kind), ['text', 'stop'])
  assert.equal('thinking' in result, false)
  assert.equal(result.answer, 'ok')
  assert.equal(result.stopReason, 'end_turn')
})

test('a tool_use with no id gets a unique toolu_ id, and a server id is kept', async () => {
  const { emitted, result } = await decode([
    START,
    ev('content_block_start', { index: 0, content_block: { type: 'tool_use', name: 'Read' } }),
    ev('content_block_start', { index: 1, content_block: { type: 'tool_use', name: 'Read' } }),
    ev('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'srv_7', name: 'Read' } }),
    ev('message_delta', { delta: { stop_reason: 'tool_use' } }),
  ])
  const ids = emitted.filter((m) => m.kind === 'tool').map((m) => m.id)
  assert.match(ids[0], /^toolu_/)
  assert.match(ids[1], /^toolu_/)
  assert.notEqual(ids[0], ids[1])
  assert.equal(ids[2], 'srv_7')
  assert.deepEqual(result.toolUses.map((t) => t.input), [{}, {}, {}])
})

test('finish() returns an error, and emits no stop, for a stream that is not whole', async () => {
  const cases = {
    'an error event': [START, ev('error', { error: { message: 'overloaded' } })],
    'no stop_reason': [START, ev('content_block_start', { index: 0, content_block: { type: 'text' } }), ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'half' } })],
    'a tool call cut in the middle': [
      START,
      ev('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 't', name: 'Bash' } }),
      ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":' } }),
      ev('message_delta', { delta: { stop_reason: 'tool_use' } }),
    ],
    'no event at all': ['hello world\n'],
    'nothing': [],
  }
  for (const [name, chunks] of Object.entries(cases)) {
    const { emitted, result } = await decode(chunks)
    assert.equal(typeof result.error, 'string', name)
    assert.equal(emitted.some((m) => m.kind === 'stop'), false, name)
    assert.equal(result.toolUses, undefined, name)
  }
  assert.equal((await decode([START, ev('error', { error: { message: 'overloaded' } })])).result.error, 'overloaded')
  assert.match((await decode(['hello world\n'])).result.error, /did not answer with a Messages stream/)
})

test('selectTools offers MCP tools only after ToolSearch loaded them', async () => {
  const { selectTools, loadedToolNames } = await load()
  // The deferred case needs ToolSearch in the list: without it every MCP tool is offered (the test below).
  const tools = [{ name: 'WebSearch', mcp: false }, { name: 'WebFetch' }, { name: 'mcp__a__one', mcp: true }, { name: 'mcp__a__two', mcp: true }, { name: 'ToolSearch', mcp: false }]
  assert.deepEqual(selectTools(tools, []).map((t) => t.name), ['WebSearch', 'WebFetch', 'ToolSearch'])
  const loaded = [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: [{ type: 'tool_reference', tool_name: 'mcp__a__two' }] }] }]
  assert.deepEqual([...loadedToolNames(loaded)], ['mcp__a__two'])
  assert.deepEqual(selectTools(tools, loaded).map((t) => t.name), ['WebSearch', 'WebFetch', 'mcp__a__two', 'ToolSearch'])
  assert.deepEqual(selectTools(undefined, undefined), [])
})

test('selectTools keeps every MCP tool when the session has no ToolSearch: its tools are offered directly, as in a normal session', async () => {
  const { selectTools } = await load()
  const tools = [{ name: 'WebSearch', mcp: false }, { name: 'mcp__a__one', mcp: true }, { name: 'mcp__a__two', mcp: true }]
  assert.deepEqual(selectTools(tools, []).map((t) => t.name), ['WebSearch', 'mcp__a__one', 'mcp__a__two'])
})

test('sanitizeMessages keeps text, tool_use and tool_result, drops thinking and replaces media', async () => {
  const { sanitizeMessages } = await load()
  const out = sanitizeMessages([
    { role: 'user', content: 'plain' },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: 'hmm' },
      { type: 'text', text: 'You are powered by the model named Sonnet 5.5.' },
      { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' }, extra: 1 },
    ] },
    { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: [{ type: 'text', text: 'boom' }, { type: 'image', source: {} }, { type: 'tool_reference', tool_name: 'mcp__a__b' }, { type: 'weird' }] },
      { type: 'image', source: {} },
      { type: 'document', source: {} },
    ] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'only thought' }] },
  ])
  assert.equal(out[0].content, 'plain')
  assert.deepEqual(out[1].content, [
    { type: 'text', text: 'You are powered by the model named Sonnet 5.5.' },
    { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } },
  ])
  const result = out[2].content[0]
  assert.equal(result.is_error, true)
  assert.equal(result.tool_use_id, 'tu1')
  assert.deepEqual(result.content[0], { type: 'text', text: 'boom' })
  assert.match(result.content[1].text, /Image omitted/)
  assert.equal(result.content[2].text, 'Tool loaded: mcp__a__b')
  assert.equal(result.content[3].text, '[Block weird omitted]')
  assert.match(out[2].content[1].text, /Image omitted/)
  assert.match(out[2].content[2].text, /Document omitted/)
  assert.deepEqual(out[3].content, [{ type: 'text', text: '' }])
  assert.equal('is_error' in sanitizeMessages([{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'ok' }] }])[0].content[0], false)
})

test('isContextExceeded recognizes a context overflow, but not a 503', async () => {
  const { isContextExceeded } = await load()
  assert.equal(isContextExceeded(400, 'request exceeds the available context size'), true)
  assert.equal(isContextExceeded(400, '{"error":{"type":"exceed_context_size_error"}}'), true)
  assert.equal(isContextExceeded(400, 'context length exceeded'), true)
  assert.equal(isContextExceeded(500, 'internal error'), false)
  assert.equal(isContextExceeded(503, 'exceeds the available context'), false)
  assert.equal(isContextExceeded(400, undefined), false)
})

test('redact hides every occurrence of the secret and leaves a text with no secret alone', async () => {
  const { redact } = await load()
  assert.equal(redact('bad key sk-1 and sk-1 again', 'sk-1'), 'bad key *** and *** again')
  assert.equal(redact('nothing here', 'sk-1'), 'nothing here')
  assert.equal(redact('keep', ''), 'keep')
  assert.equal(redact('keep', undefined), 'keep')
  assert.equal(redact(42, 'x'), '42')
})
