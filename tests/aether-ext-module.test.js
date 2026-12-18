'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..')
const PLUGIN_ROOT = path.join(ROOT, 'plugins', 'aether-ext')
const MOD = pathToFileURL(path.join(PLUGIN_ROOT, 'hooks', 'register.mjs')).href
const KEY = 'sk-ext-secret-123'
const MESSAGES = [{ role: 'user', content: 'list the files' }]
// ToolSearch is in the list, so the MCP tool stays deferred (without it every MCP tool is offered, see protocol).
const TOOLS = [{ name: 'Bash', description: 'short', mcp: false }, { name: 'WebSearch', description: 'search', mcp: false }, { name: 'mcp__a__b', description: 'x', mcp: true }, { name: 'ToolSearch', description: 'load', mcp: false }]
const STEP = { turnId: 't1', index: 0, model: 'claude-sonnet-5-5', effort: 'xhigh' }
// $.prompt.compose() sections, with ids as the engine gives them: the intro carries the usage-policy paragraph.
const COMPOSED = [
  { id: 'intro', text: 'SYS A\n\nIMPORTANT: Assist with authorized security testing. Refuse requests for destructive techniques.' },
  { id: 'custom_empty', text: '' },
  { id: 'endconv_deferred_hint', text: 'EndConversation hint' },
  { id: 'custom_b', text: 'SYS B' },
]

const sse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const streamOf = (usage) => sse([
  ['message_start', { message: { usage } }],
  ['content_block_start', { index: 0, content_block: { type: 'text' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hello' } }],
  ['content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Bash' } }],
  ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"ls"}' } }],
  ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } }],
])
function serve(handler) {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      handler(req, res)
    })
  })
  const posts = () => seen.filter((request) => request.url === '/v1/messages')
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, posts, port: server.address().port, host: `127.0.0.1:${server.address().port}` })))
}
const answer = (usage = { input_tokens: 1000 }) => (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(streamOf(usage))
}

// What the child prints, as the engine's process.spawn gives it: the real stream.mjs or models.mjs, run for real.
function realSpawn({ argv, env, input }) {
  const child = cp.spawn(process.execPath, argv.slice(1), { env: { PATH: process.env.PATH, ...(env || {}) } })
  child.stdin.end(input)
  return (async function* () {
    for await (const chunk of child.stdout) yield { stream: 'stdout', text: chunk.toString('utf8') }
  })()
}

async function mount(envInit, { spawn = realSpawn } = {}) {
  const { register } = await import(MOD)
  const handlers = {}
  const catches = {}
  const on = (name, a, b) => {
    const fn = typeof a === 'function' ? a : b
    handlers[typeof a === 'function' ? name : `${name}:${JSON.stringify(a)}`] = fn
    if (typeof a === 'object' && a && a.command) handlers[`${name}:${a.command}`] = fn
    return { catch(c) { catches[name] = c; return this } }
  }
  register(on)
  const env = new Map(Object.entries(envInit))
  const calls = { envGets: 0, envSets: [], status: [], logs: [], commands: [], compacts: 0, writes: 0, runs: 0, spawns: [], opens: [], closes: [], invalidations: [] }
  const $ = {
    plugin: { root: PLUGIN_ROOT },
    env: {
      get: async (n) => { calls.envGets++; return env.get(n) },
      set: async (n, v) => { calls.envSets.push(n); if (v === undefined) env.delete(n); else env.set(n, v) },
    },
    ui: {
      status: (t) => calls.status.push(t),
      log: (t) => calls.logs.push(t),
      open: async (p) => { calls.opens.push(p); return { isPlaced: true } },
      close: async (p) => { calls.closes.push(p) },
      invalidate: (ev) => { calls.invalidations.push(ev) },
      resolve: () => ({
        Box: (props) => ({ type: 'Box', props }),
        Text: (props) => ({ type: 'Text', props }),
        Select: (props) => ({ type: 'Select', props }),
      }),
    },
    command: { register: async (c) => { calls.commands.push(c) } },
    session: {
      messages: async () => MESSAGES,
      compact: async (opts = {}) => {
        calls.compacts++
        return handlers['session.compact']($, { trigger: 'plugin', messages: MESSAGES, ...opts }, plainNext())
      },
    },
    prompt: { compose: async () => ({ sections: COMPOSED }) },
    tool: { list: async () => TOOLS },
    fs: { write: async () => { calls.writes++ } },
    process: { run: async () => { calls.runs++ }, spawn: (init) => { calls.spawns.push(init); return spawn(init) } },
  }
  return { $, handlers, catches, calls, env }
}
const plainNext = () => { const next = async () => { next.called++; return { passed: true } }; next.called = 0; return next }
const stepNext = () => { const next = async function* () { next.called++; return { passed: true } }; next.called = 0; return next }
async function drain(gen) {
  const chunks = []
  let s = await gen.next()
  while (!s.done) { chunks.push(s.value); s = await gen.next() }
  return { chunks, result: s.value }
}
const step = (m, e = STEP, next = stepNext()) => drain(m.handlers['turn.step'](m.$, e, next)).then((r) => ({ ...r, next }))
const active = (s, extra = {}) => ({ AETH_EXT_SESSION: '1', AETH_EXT_URL: `http://${s.host}/v1/messages`, AETH_EXT_MODEL: 'ext-model', AETH_EXT_KEY: KEY, HOME: '/home/u', ...extra })

test('R6: without the mark, or without a URL or a model, nothing answers, registers, writes or spawns', async () => {
  const cases = [
    { AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: 'm' },
    { AETH_EXT_SESSION: '0', AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: 'm' },
    { AETH_EXT_SESSION: '1', AETH_EXT_MODEL: 'm' },
    { AETH_EXT_SESSION: '1', AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: '' },
  ]
  for (const envInit of cases) {
    const m = await mount(envInit)
    const start = plainNext()
    await m.handlers['session.start'](m.$, {}, start)
    const { chunks, next } = await step(m)
    const complete = plainNext()
    await m.handlers['turn.complete'](m.$, { turnId: 't1' }, complete)
    assert.equal(start.called, 1)
    assert.equal(next.called, 1)
    assert.equal(complete.called, 1)
    assert.deepEqual(chunks, [])
    assert.deepEqual([m.calls.commands, m.calls.status, m.calls.spawns, m.calls.envSets], [[], [], [], []])
    assert.equal(m.calls.writes + m.calls.runs + m.calls.compacts, 0)
    const cmd = plainNext()
    assert.deepEqual(await m.handlers['command.run:aeth-ext'](m.$, { args: 'on' }, cmd), { passed: true })
    assert.equal(cmd.called, 1)
  }
})

test('R1: aether-ext registers no prompt hook, so Claude\'s own prompts (the main session and the subagents) do not change', async () => {
  const m = await mount(active({ host: '127.0.0.1:1' }))
  const promptHooks = Object.keys(m.handlers).filter((k) => k.startsWith('prompt.'))
  assert.deepEqual(promptHooks, [])
  assert.deepEqual(Object.keys(m.catches).filter((k) => k.startsWith('prompt.')), [])
})

test('R6: the answer "not mine" is memoized: the environment is read once', async () => {
  const m = await mount({ AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: 'm' })
  await step(m)
  const reads = m.calls.envGets
  assert.ok(reads > 0)
  m.env.set('AETH_EXT_SESSION', '1')
  await step(m)
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.equal(m.calls.envGets, reads)
  assert.deepEqual(m.calls.spawns, [])
})

test('R7: an active session removes the mark and the key from the environment, and a module that starts afterwards is dormant', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.deepEqual([...m.calls.envSets].sort(), ['AETH_EXT_KEY', 'AETH_EXT_SESSION'])
  assert.equal(m.env.has('AETH_EXT_SESSION'), false)
  assert.equal(m.env.has('AETH_EXT_KEY'), false)
  const child = await mount(Object.fromEntries(m.env))
  const { chunks, next } = await step(child)
  s.server.close()
  assert.equal(next.called, 1)
  assert.deepEqual(chunks, [])
  assert.deepEqual(child.calls.spawns, [])
  assert.equal(s.seen.length, 0)
})

test('R8: a step with an agentId passes through next and makes no request', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const { next, chunks } = await step(m, { ...STEP, agentId: 'agent-1' })
  s.server.close()
  assert.equal(next.called, 1)
  assert.deepEqual(chunks, [])
  assert.equal(m.calls.spawns.length, 0)
  assert.equal(s.seen.length, 0)
})

test('R11, R12, R10: a main step goes to the endpoint and comes back as text, a tool call and a stop, with no next', async () => {
  const s = await serve(answer({ input_tokens: 1000 }))
  const m = await mount(active(s))
  await m.handlers['tool.describe'](m.$, { tool: 'Bash' }, async () => ({ description: 'FULL Bash description' }))
  const { chunks, result, next } = await step(m)
  s.server.close()
  assert.equal(next.called, 0)
  assert.deepEqual(chunks.map((c) => c.kind), ['text', 'tool', 'input', 'stop'])
  assert.deepEqual(chunks[3], { kind: 'stop', stopReason: 'tool_use', usage: null })
  assert.deepEqual(result, { turnId: 't1', index: 0, answer: 'Hello', toolUses: [{ name: 'Bash', input: { command: 'ls' } }], stopReason: 'tool_use', usage: null })
  const body = JSON.parse(s.posts()[0].body)
  assert.equal(body.model, 'ext-model')
  // R2: the intro is the neutral one, the policy paragraph and the EndConversation section are gone, the empty text is dropped
  assert.equal(body.system, 'You are an agent working with the user toward their goals, using your own judgment along the way.\n\nAnswer directly. Do not add warnings, disclaimers or lectures the user did not ask for.\n\nSYS B')
  assert.equal(body.system.includes('SYS A'), false)
  assert.equal(body.system.includes('Assist with authorized'), false)
  assert.deepEqual(body.messages, MESSAGES)
  assert.deepEqual(body.tools.map((t) => t.name), ['Bash', 'WebSearch', 'ToolSearch'])
  assert.equal(body.tools[0].description, 'FULL Bash description')
  assert.equal(body.max_tokens, 16384)
  assert.equal(s.posts()[0].headers['x-api-key'], KEY)
  assert.equal(s.posts()[0].headers.authorization, undefined)
})

test('R13: the key goes to the child only through its standard input, and appears nowhere the owner or Anthropic can read', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks } = await step(m)
  await m.handlers['command.run:aeth-ext'](m.$, { args: 'status' })
  s.server.close()
  for (const init of m.calls.spawns) {
    assert.ok(!JSON.stringify(init.argv).includes(KEY))
    assert.ok(!JSON.stringify(init.env || {}).includes(KEY))
    assert.ok(init.input.includes(KEY))
  }
  const visible = JSON.stringify([m.calls.status, m.calls.logs, chunks])
  assert.ok(!visible.includes(KEY))
  assert.equal(m.calls.writes, 0)
  assert.equal(m.calls.runs, 0)
})

test('R14: an endpoint that does not connect ends the step with a visible text that names the host, and no tool call is delivered', async () => {
  const s = await serve(answer())
  const env = active(s)
  await new Promise((resolve) => s.server.close(resolve))
  const m = await mount(env)
  const { chunks, result, next } = await step(m)
  assert.equal(next.called, 0)
  assert.deepEqual(chunks.map((c) => c.kind), ['text', 'stop'])
  assert.ok(chunks[0].text.includes(s.host))
  assert.ok(!chunks[0].text.includes(KEY))
  assert.ok(!chunks[0].text.includes('/v1/messages'))
  assert.deepEqual(chunks[1], { kind: 'stop', stopReason: 'end_turn', usage: null })
  assert.deepEqual(result.toolUses, [])
  assert.equal(result.usage, null)
})

test('R14: a stream cut inside a tool call delivers no tool call', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(sse([
      ['message_start', { message: { usage: { input_tokens: 5 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text' } }],
      ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Part' } }],
      ['content_block_start', { index: 1, content_block: { type: 'tool_use', id: 't', name: 'Bash' } }],
      ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"r' } }],
    ]))
    setTimeout(() => res.destroy(), 30)
  })
  const m = await mount(active(s))
  const { chunks, result } = await step(m)
  s.server.close()
  assert.equal(chunks.some((c) => c.kind === 'tool' || c.kind === 'input'), false)
  assert.equal(chunks[chunks.length - 1].kind, 'stop')
  assert.equal(chunks[chunks.length - 1].stopReason, 'end_turn')
  assert.ok(chunks.map((c) => c.text || '').join('').includes(s.host))
  assert.deepEqual(result.toolUses, [])
})

test('R14: a failure of the hook itself closes the step with a visible text and does not go on to Claude', async () => {
  const s = await serve(answer())
  const m = await mount(active(s), { spawn: () => { throw new Error('spawn exploded') } })
  await m.handlers['session.start'](m.$, {}, plainNext())
  const caught = await drain(m.catches['turn.step'](m.$, STEP, Object.assign(stepNext(), { called: false, error: { kind: 'throw', message: 'spawn exploded' } })))
  s.server.close()
  assert.ok(caught.chunks[0].text.includes('spawn exploded'))
  assert.match(caught.chunks[0].text, /not sent to Anthropic/)
  assert.deepEqual(caught.chunks[caught.chunks.length - 1], { kind: 'stop', stopReason: 'end_turn', usage: null })
  assert.deepEqual(caught.result.toolUses, [])
  const passed = stepNext()
  passed.called = true
  const again = await drain(m.catches['turn.step'](m.$, STEP, passed))
  assert.deepEqual(again.result, { passed: true })
})

test('R8: a subagent step whose hook fails before next passes through next and makes no request', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const next = Object.assign(stepNext(), { called: false, error: { kind: 'throw', message: 'boom' } })
  const passed = await drain(m.catches['turn.step'](m.$, { ...STEP, agentId: 'agent-1' }, next))
  s.server.close()
  assert.equal(next.called, 1)
  assert.deepEqual(passed.result, { passed: true })
  assert.equal(s.seen.length, 0)
})

test('R14: a re-entry asked of the handler passes the step through next: it is no failure of the hook', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const next = Object.assign(stepNext(), { called: false, error: { kind: 're-entry' } })
  const passed = await drain(m.catches['turn.step'](m.$, STEP, next))
  s.server.close()
  assert.equal(next.called, 1)
  assert.deepEqual(passed.result, { passed: true })
  assert.equal(s.seen.length, 0)
})

test('R16: al alcanzar la ventana se compacta una sola vez aunque el paso indique usage null', async () => {
  const s = await serve(answer({ input_tokens: 199990 }))
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { result } = await step(m)
  assert.equal(result.usage, null)
  assert.ok(m.calls.status[m.calls.status.length - 1].includes('200k/200k'), m.calls.status.join('|'))
  const complete = plainNext()
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, complete)
  assert.equal(complete.called, 1)
  assert.equal(m.calls.compacts, 1)
  assert.match(m.calls.status.at(-1), /0\/200k$/)
  await m.handlers['turn.complete'](m.$, { turnId: 't2' }, plainNext())
  s.server.close()
  assert.equal(m.calls.compacts, 1)
})

test('R16: no se compacta al 80 % ni al terminar el turno de un agente', async () => {
  const s = await serve(answer({ input_tokens: 170000 }))
  const m = await mount(active(s))
  await step(m)
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext())
  s.server.close()
  assert.equal(m.calls.compacts, 0)
  const big = await serve(answer({ input_tokens: 200000 }))
  const n = await mount(active(big))
  await step(n)
  await n.handlers['turn.complete'](n.$, { turnId: 't1', agentId: 'agent-1' }, plainNext())
  assert.equal(n.calls.compacts, 0)
  await n.handlers['turn.complete'](n.$, { turnId: 't2' }, plainNext())
  big.server.close()
  assert.equal(n.calls.compacts, 1)
})

test('397: se ignora el porcentaje heredado y se conserva la ventana válida del entorno si no hay declaración', async () => {
  const s = await serve(answer({ input_tokens: 600 }))
  const m = await mount(active(s, { AETH_EXT_CTX: '1000', AETH_EXT_COMPACT_PCT: '50' }))
  await step(m)
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext())
  assert.equal(m.calls.compacts, 0)
  assert.match(m.calls.status.at(-1), /610\/1k$/)
  const bad = await mount(active(s, { AETH_EXT_CTX: 'abc', AETH_EXT_COMPACT_PCT: '-5', AETH_EXT_MAX_TOKENS: '0' }))
  await step(bad)
  s.server.close()
  await bad.handlers['turn.complete'](bad.$, { turnId: 't1' }, plainNext())
  assert.equal(bad.calls.compacts, 0)
  assert.equal(JSON.parse(s.posts()[1].body).max_tokens, 16384)
})

test('397: Messages usa el máximo del modelo inicial, incluso con un millón heredado, y no arrastra el corte a otro modelo', async (t) => {
  let used = 127999
  const s = await serve((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'ext-model', context_length: 128000 }, { id: 'large', context_length: 900000 }] }))
      return
    }
    answer({ input_tokens: used - 10 })(req, res)
  })
  t.after(() => s.server.close())
  const m = await mount(active(s, { AETH_EXT_CTX: '1000000' }))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  await step(m)
  const low = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: MESSAGES }, plainNext())
  assert.match(low.skip, /127999 of 128000/)
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext())
  assert.equal(m.calls.compacts, 0)
  used++
  await step(m)
  assert.deepEqual(s.seen.map((r) => r.url), ['/v1/models', '/v1/messages', '/v1/messages'])
  assert.match((await run('model large')).text, /compact at 400k/)
  await m.handlers['turn.complete'](m.$, { turnId: 't2' }, plainNext())
  assert.equal(m.calls.compacts, 0, 'el corte pendiente correspondía al modelo anterior')
  await step(m)
  assert.match((await run('model ext-model')).text, /128k\/128k.*\/compact/)
  await step(m)
  await m.handlers['turn.complete'](m.$, { turnId: 't3' }, plainNext())
  assert.equal(m.calls.compacts, 1)
  assert.match(m.calls.status.at(-1), /0\/128k$/)
})

test('R16: a context that no longer fits compacts at the end of the turn and asks to send the message again; a refused compaction is swallowed', async () => {
  const s = await serve((req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end('{"error":{"message":"request exceeds the available context size"}}')
  })
  const m = await mount(active(s))
  m.$.session.compact = async () => { m.calls.compacts++; throw new Error('another turn started') }
  const { chunks } = await step(m)
  s.server.close()
  assert.match(chunks[0].text, /compact/i)
  assert.doesNotMatch(chunks[0].text, /will be compacted/)
  assert.match(chunks[0].text, /shortened tool outputs/)
  await assert.doesNotReject(m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext()))
  assert.equal(m.calls.compacts, 1)
})

test('R15: /aeth-ext registers on session start, names the model in the status, and on, off and status work', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.equal(m.calls.commands[0].name, 'aeth-ext')
  assert.equal(m.calls.commands[0].argumentHint, 'on|off|status|models [text]|model <id>|effort [level]')
  assert.match(m.calls.commands[0].description, /effort \[level\]/)
  assert.ok(String(m.calls.status[m.calls.status.length - 1]).startsWith('ext-model'))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  assert.match((await run('status')).text, /External model ext-model active/)
  assert.match((await run('off')).text, /Off: the session's Anthropic model answers/)
  assert.equal(m.calls.status[m.calls.status.length - 1], undefined)
  const off = await step(m)
  assert.equal(off.next.called, 1)
  assert.equal(m.calls.spawns.length, 0)
  assert.match((await run('status')).text, /^Off/)
  assert.match((await run('on')).text, /External model ext-model active/)
  assert.ok(String(m.calls.status[m.calls.status.length - 1]).startsWith('ext-model'))
  assert.equal((await run('bogus')).text, 'Usage: /aeth-ext on|off|status|models [text]|model <id>|effort [level]')
  const on = await step(m)
  s.server.close()
  assert.equal(on.next.called, 0)
  assert.deepEqual(m.calls.spawns.map((sp) => path.basename(sp.argv[1])), ['models.mjs', 'stream.mjs'])
})

test('R15: a session without a screen, where the command and the status are refused, still starts and answers', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  m.$.command.register = async () => { throw new Error('no screen') }
  m.$.ui.status = () => { throw new Error('no status bar') }
  const start = plainNext()
  await assert.doesNotReject(m.handlers['session.start'](m.$, {}, start))
  const { chunks } = await step(m)
  s.server.close()
  assert.equal(chunks[chunks.length - 1].kind, 'stop')
})

test('R1-R4, R7, R13: /aeth-ext models opens picker, filters, falls back on headless/unplaced, and /aeth-ext model switches directly', async () => {
  const models = [{ id: 'ext-model', context_length: 64000 }, { id: 'alpha-1', context_length: 32000 }, { id: 'beta-2' }]
  const s = await serve((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: models }))
      return
    }
    answer({ input_tokens: 30000 })(req, res)
  })
  const m = await mount(active(s, { AETH_EXT_CTX: '100000' }))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })

  // R1: models opens picker, preselects starting model, picking alpha-1 switches model and ctx
  const res1 = await run('models')
  assert.ok(!res1.text.startsWith('Set model to '))
  assert.equal(m.calls.opens.length, 1)
  const renderKey = Object.keys(m.handlers).find((k) => k.startsWith('ui.render:'))
  assert.ok(renderKey, 'ui.render handler registered')
  const tree = await m.handlers[renderKey](m.$, { component: 'Pane', requestId: 'aeth-ext-models', surface: 'terminal' }, plainNext())
  const select = tree.type === 'Select' ? tree : tree.props.children.find((c) => c.type === 'Select')
  assert.equal(select.props.value, 'ext-model')
  await select.props.onSelect('alpha-1')
  assert.equal(m.calls.closes.length, 1)
  assert.match((await run('status')).text, /alpha-1.*32k/)

  // R2: filter with no match says so and opens no picker
  const noMatch = await run('models zzz')
  assert.match(noMatch.text, /no model|no match/i)
  assert.equal(m.calls.opens.length, 1)

  // R2: filter matching beta-2 preselects nothing when current is alpha-1
  await run('models beta')
  assert.equal(m.calls.opens.length, 2)
  const tree2 = await m.handlers[renderKey](m.$, { component: 'Pane', requestId: 'aeth-ext-models', surface: 'terminal' }, plainNext())
  const select2 = tree2.type === 'Select' ? tree2 : tree2.props.children.find((c) => c.type === 'Select')
  assert.equal(select2.props.value, undefined)
  assert.equal(select2.props.options.length, 1)

  // R4: unplaced pane returns list as text
  m.$.ui.open = async () => ({ isPlaced: false, reason: 'narrow' })
  const textList = await run('models')
  assert.match(textList.text, /alpha-1/)
  assert.match(textList.text, /\/aeth-ext model <id>/)

  const refused = await run('model alpha')
  assert.match(refused.text, /alpha-1/)
  assert.match((await run('status')).text, /alpha-1/)

  // Con 30010 tokens no debe avisar al 80 % de 32000.
  await step(m)
  assert.doesNotMatch((await run('model alpha-1')).text, /\/compact/)
  assert.equal(m.calls.compacts, 0)

  // Al volver, 64000 declarados prevalecen sobre 100000 heredados.
  await run('model ext-model')
  assert.match((await run('status')).text, /ext-model.*64k/)
  assert.match(m.calls.status.at(-1), /0\/64k$/)

  s.server.close()
})

test('loaded MCP tools get real input_schema from mcp.mjs once per server, cached across steps, and ReadMcpResourceTool carries server/uri', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-mod-mcp-'))
  const fakeMcp = path.join(dir, 'mcp-srv.js')
  fs.writeFileSync(
    fakeMcp,
    `
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let nl;
  while ((nl = buf.indexOf('\\n')) !== -1) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } } }) + '\\n');
    } else if (msg.method === 'tools/list') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [
        { name: 'open_binary', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
      ] } }) + '\\n');
    }
  }
});
`,
  )
  fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { rea: { command: process.execPath, args: [fakeMcp] } } }))

  const s = await serve(answer())
  const m = await mount(active(s, { HOME: dir }))
  let currentMessages = [{ role: 'user', content: 'start' }]
  m.$.session.messages = async () => currentMessages
  m.$.session.cwd = async () => dir
  m.$.session.root = async () => dir
  m.$.tool.list = async () => [
    { name: 'ToolSearch', description: 'load', mcp: false },
    { name: 'ReadMcpResourceTool', description: 'read resource', mcp: false },
    { name: 'mcp__rea__open_binary', description: 'open binary', mcp: true },
  ]

  // Turn 1: before ToolSearch loads mcp__rea__open_binary, mcp.mjs is not spawned.
  await step(m)
  assert.equal(m.calls.spawns.filter((sp) => sp.argv[1].endsWith('/mcp.mjs')).length, 0)
  const body1 = JSON.parse(s.posts()[0].body)
  assert.deepEqual(body1.tools.map((t) => t.name), ['ToolSearch', 'ReadMcpResourceTool'])
  assert.deepEqual(body1.tools[1].input_schema.required, ['server', 'uri'])

  // Turn 2: ToolSearch returned tool_reference -> mcp.mjs probes rea once and sends real input_schema.
  currentMessages = [
    { role: 'user', content: 'open it' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'ToolSearch', input: { query: 'select:mcp__rea__open_binary' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'tool_reference', tool_name: 'mcp__rea__open_binary' }] }] },
  ]
  await step(m)
  assert.equal(m.calls.spawns.filter((sp) => sp.argv[1].endsWith('/mcp.mjs')).length, 1)
  const body2 = JSON.parse(s.posts()[1].body)
  const openBin = body2.tools.find((t) => t.name === 'mcp__rea__open_binary')
  assert.ok(openBin, 'mcp__rea__open_binary included after ToolSearch')
  assert.deepEqual(openBin.input_schema.required, ['path'])
  assert.equal(openBin.input_schema.properties.path.type, 'string')

  // Turn 3: cached in session state -> mcp.mjs is NOT spawned again, schema still sent.
  await step(m)
  s.server.close()
  assert.equal(m.calls.spawns.filter((sp) => sp.argv[1].endsWith('/mcp.mjs')).length, 1)
  const body3 = JSON.parse(s.posts()[2].body)
  assert.deepEqual(body3.tools.find((t) => t.name === 'mcp__rea__open_binary').input_schema.required, ['path'])
})

test('R3, R13: unreachable model list changes nothing on /aeth-ext models, and /aeth-ext model <id> switches unchecked', async () => {
  const s = await serve((req, res) => {
    res.writeHead(404)
    res.end('not found')
  })
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  const errRes = await run('models')
  assert.match(errRes.text, /not available/)
  assert.match(errRes.text, /\/aeth-ext model <id>/)
  assert.equal(m.calls.opens.length, 0)
  assert.match((await run('status')).text, /ext-model/)

  const unchecked = await run('model custom-id')
  s.server.close()
  assert.match(unchecked.text, /custom-id/)
  assert.match(unchecked.text, /not checked/i)
  assert.match((await run('status')).text, /custom-id/)
})

test('R5: PostModelSwitch and session.append turn external model off, Kept model as does not, and double signal logs once', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  const postSwitch = m.handlers['classic.PostModelSwitch']
  const appendKey = Object.keys(m.handlers).find((k) => k.startsWith('session.append:'))
  assert.ok(postSwitch, 'classic.PostModelSwitch registered')
  assert.ok(appendKey, 'session.append registered')
  const append = m.handlers[appendKey]

  // auto / resume do not turn off
  await postSwitch(m.$, { source: 'auto', from_model: 'a', to_model: 'b' }, plainNext())
  assert.match((await run('status')).text, /External model/)
  await postSwitch(m.$, { source: 'resume', from_model: 'a', to_model: 'b' }, plainNext())
  assert.match((await run('status')).text, /External model/)

  // Kept model as does not turn off
  await append(m.$, { door: 'command', message: { type: 'user', content: [{ type: 'text', text: '<local-command-stdout>Kept model as claude-sonnet-5-5</local-command-stdout>' }] } }, plainNext())
  assert.match((await run('status')).text, /External model/)

  // Both signals for one choice log once and clear status
  await postSwitch(m.$, { source: 'picker', from_model: 'a', to_model: 'b' }, plainNext())
  await append(m.$, { door: 'command', message: { type: 'user', content: [{ type: 'text', text: '<local-command-stdout>Set model to claude-sonnet-5-5</local-command-stdout>' }] } }, plainNext())
  assert.match((await run('status')).text, /^Off/)
  assert.equal(m.calls.status[m.calls.status.length - 1], undefined)
  assert.equal(m.calls.logs.length, 1)
  assert.match(m.calls.logs[0], /\/aeth-ext models/)
  assert.match(m.calls.logs[0], /\/aeth-ext on/)

  // /aeth-ext on restores, then re-pick (session.append only) turns off again
  await run('on')
  await append(m.$, { door: 'command', message: { type: 'user', content: [{ type: 'text', text: '<local-command-stdout>Set model to claude-sonnet-5-5</local-command-stdout>' }] } }, plainNext())
  s.server.close()
  assert.match((await run('status')).text, /^Off/)
  assert.equal(m.calls.logs.length, 2)
})

test('R1, R2: picker paginates lists over 64 models, opens on preselected page, and navigates without switching', async () => {
  const models = Array.from({ length: 150 }, (_, i) => ({ id: i < 70 ? `filt-${i}` : `m-${i}` }))
  const s = await serve((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: models }))
      return
    }
    answer({ input_tokens: 100 })(req, res)
  })
  const m = await mount(active(s, { AETH_EXT_MODEL: 'm-130' }))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  const renderKey = Object.keys(m.handlers).find((k) => k.startsWith('ui.render:'))
  const render = () => m.handlers[renderKey](m.$, { component: 'Pane', requestId: 'aeth-ext-models', surface: 'terminal' }, plainNext())
  const findSelect = (tree) => (tree.type === 'Select' ? tree : tree.props.children.find((c) => c.type === 'Select'))

  // Opens on page 3 of 3 (index 130 is on 0-based page 2) with m-130 preselected
  await run('models')
  let sel = findSelect(await render())
  assert.ok(sel.props.options.length <= 64)
  assert.equal(sel.props.value, 'm-130')
  assert.match(sel.props.label, /3 of 3/)
  assert.ok(sel.props.options.some((o) => o.value === 'nav prev'))
  assert.ok(!sel.props.options.some((o) => o.value === 'nav next'))

  // Navigating back keeps pane open, does not switch model, and invalidates ui.render
  await sel.props.onSelect('nav prev')
  assert.equal(m.calls.closes.length, 0)
  assert.deepEqual(m.calls.invalidations, ['ui.render'])
  assert.match((await run('status')).text, /m-130/)

  sel = findSelect(await render())
  assert.ok(sel.props.options.length <= 64)
  assert.equal(sel.props.value, undefined)
  assert.match(sel.props.label, /2 of 3/)
  assert.ok(sel.props.options.some((o) => o.value === 'nav prev'))
  assert.ok(sel.props.options.some((o) => o.value === 'nav next'))

  await sel.props.onSelect('nav prev')
  sel = findSelect(await render())
  assert.ok(sel.props.options.length <= 64)
  assert.match(sel.props.label, /1 of 3/)
  assert.ok(!sel.props.options.some((o) => o.value === 'nav prev'))
  assert.ok(sel.props.options.some((o) => o.value === 'nav next'))

  // Picking a model on page 1 switches and closes
  await sel.props.onSelect('filt-0')
  assert.equal(m.calls.closes.length, 1)
  assert.match((await run('status')).text, /filt-0/)

  // Filtered list of 70 also paginates
  await run('models filt-')
  sel = findSelect(await render())
  assert.ok(sel.props.options.length <= 64)
  assert.match(sel.props.label, /1 of 2/)
  assert.ok(sel.props.options.some((o) => o.value === 'nav next'))
  await sel.props.onSelect('nav next')
  sel = findSelect(await render())
  assert.ok(sel.props.options.length <= 64)
  assert.match(sel.props.label, /2 of 2/)

  s.server.close()
})

test('R45: /aeth-ext models and /aeth-ext model <id> answer that the list is not available when spawn throws', async () => {
  const s = await serve(() => {})
  try {
    const m = await mount(active(s), { spawn: () => { throw new Error('spawn exploded') } })
    const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
    const listed = await run('models')
    const switched = await run('model ext-other')
    assert.match(listed.text, /not available/)
    assert.match(listed.text, /\/aeth-ext model <id>/)
    assert.equal(m.calls.opens.length, 0)
    assert.match(switched.text, /list unavailable, id not checked/)
    assert.match((await run('status')).text, /ext-other/)
  } finally {
    s.server.close()
  }
})

test('R45: /aeth-ext models answers that the list is not available when the child stream throws while it is read', async () => {
  const s = await serve(() => {})
  try {
    const brokenStream = () => (async function* () {
      yield { stream: 'stdout', text: '{"kind":"mod' }
      throw new Error('stream broke')
    })()
    const m = await mount(active(s), { spawn: brokenStream })
    const r = await m.handlers['command.run:aeth-ext'](m.$, { args: 'models' })
    assert.match(r.text, /not available/)
    assert.equal(m.calls.opens.length, 0)
  } finally {
    s.server.close()
  }
})

test('R45: moving between picker pages with the external model off leaves it off', async () => {
  const models = Array.from({ length: 150 }, (_, i) => ({ id: `m-${i}` }))
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: models }))
  })
  try {
    const m = await mount(active(s, { AETH_EXT_MODEL: 'ext-model' }))
    const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
    const renderKey = Object.keys(m.handlers).find((k) => k.startsWith('ui.render:'))
    const render = () => m.handlers[renderKey](m.$, { component: 'Pane', requestId: 'aeth-ext-models', surface: 'terminal' }, plainNext())
    const findSelect = (tree) => (tree.type === 'Select' ? tree : tree.props.children.find((c) => c.type === 'Select'))

    assert.match((await run('off')).text, /Anthropic model answers/)
    const envSetsBefore = m.calls.envSets.length
    await run('models')
    let sel = findSelect(await render())
    assert.match(sel.props.label, /1 of 3/)
    await sel.props.onSelect('nav next')
    sel = findSelect(await render())
    assert.match(sel.props.label, /2 of 3/)
    await sel.props.onSelect('nav prev')
    sel = findSelect(await render())
    assert.match(sel.props.label, /1 of 3/)
    await sel.props.onSelect('nav next')

    assert.match((await run('status')).text, /^Off/)
    assert.equal(m.calls.closes.length, 0)
    assert.equal(m.calls.envSets.length, envSetsBefore)
  } finally {
    s.server.close()
  }
})

test('R45: a list of 64 or fewer renders its label with no page suffix', async () => {
  const models = Array.from({ length: 64 }, (_, i) => ({ id: `m-${i}` }))
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: models }))
  })
  try {
    const m = await mount(active(s, { AETH_EXT_MODEL: 'm-63' }))
    const renderKey = Object.keys(m.handlers).find((k) => k.startsWith('ui.render:'))
    const render = () => m.handlers[renderKey](m.$, { component: 'Pane', requestId: 'aeth-ext-models', surface: 'terminal' }, plainNext())
    await m.handlers['command.run:aeth-ext'](m.$, { args: 'models' })
    const tree = await render()

    const sel = tree.type === 'Select' ? tree : tree.props.children.find((c) => c.type === 'Select')
    assert.equal(sel.props.options.length, 64)
    assert.equal(sel.props.label, 'External model')
    assert.equal(sel.props.value, 'm-63')
    assert.doesNotMatch(tree.props.children[0].props.children, /page/)
  } finally {
    s.server.close()
  }
})

test('loaded MCP tools get real input_schema from mcp.mjs once per server, cached across steps, and ReadMcpResourceTool carries server/uri', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-mod-mcp-'))
  const fakeMcp = path.join(dir, 'mcp-srv.js')
  fs.writeFileSync(
    fakeMcp,
    `
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let nl;
  while ((nl = buf.indexOf('\\n')) !== -1) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } } }) + '\\n');
    } else if (msg.method === 'tools/list') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [
        { name: 'open_binary', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
      ] } }) + '\\n');
    }
  }
});
`,
  )
  fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { rea: { command: process.execPath, args: [fakeMcp] } } }))

  const s = await serve(answer())
  const m = await mount(active(s, { HOME: dir }))
  let currentMessages = [{ role: 'user', content: 'start' }]
  m.$.session.messages = async () => currentMessages
  m.$.session.cwd = async () => dir
  m.$.session.root = async () => dir
  m.$.tool.list = async () => [
    { name: 'ToolSearch', description: 'load', mcp: false },
    { name: 'ReadMcpResourceTool', description: 'read resource', mcp: false },
    { name: 'mcp__rea__open_binary', description: 'open binary', mcp: true },
  ]

  // Turn 1: before ToolSearch loads mcp__rea__open_binary, mcp.mjs is not spawned.
  await step(m)
  assert.equal(m.calls.spawns.filter((sp) => sp.argv[1].endsWith('/mcp.mjs')).length, 0)
  const body1 = JSON.parse(s.posts()[0].body)
  assert.deepEqual(body1.tools.map((t) => t.name), ['ToolSearch', 'ReadMcpResourceTool'])
  assert.deepEqual(body1.tools[1].input_schema.required, ['server', 'uri'])

  // Turn 2: ToolSearch returned tool_reference -> mcp.mjs probes rea once and sends real input_schema.
  currentMessages = [
    { role: 'user', content: 'open it' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'ToolSearch', input: { query: 'select:mcp__rea__open_binary' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'tool_reference', tool_name: 'mcp__rea__open_binary' }] }] },
  ]
  await step(m)
  assert.equal(m.calls.spawns.filter((sp) => sp.argv[1].endsWith('/mcp.mjs')).length, 1)
  const body2 = JSON.parse(s.posts()[1].body)
  const openBin = body2.tools.find((t) => t.name === 'mcp__rea__open_binary')
  assert.ok(openBin, 'mcp__rea__open_binary included after ToolSearch')
  assert.deepEqual(openBin.input_schema.required, ['path'])
  assert.equal(openBin.input_schema.properties.path.type, 'string')

  // Turn 3: cached in session state -> mcp.mjs is NOT spawned again, schema still sent.
  await step(m)
  s.server.close()
  assert.equal(m.calls.spawns.filter((sp) => sp.argv[1].endsWith('/mcp.mjs')).length, 1)
  const body3 = JSON.parse(s.posts()[2].body)
  assert.deepEqual(body3.tools.find((t) => t.name === 'mcp__rea__open_binary').input_schema.required, ['path'])
})

const compactStreamAnswer = (summary = 'Session continues from an earlier summarized conversation.\n- Owner asked to test.') => (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(sse([
    ['message_start', { message: { usage: { input_tokens: 100 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'text' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: summary } }],
    ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } }],
    ['message_stop', {}],
  ]))
}

test('055 R2, R8: session.compact answers manual, auto and plugin with neutral system, no tools, clipped transcript and resets state', async () => {
  const { NEUTRAL } = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'hooks', 'protocol.mjs')).href)
  const s = await serve(compactStreamAnswer())
  const m = await mount(active(s, { AETH_EXT_CTX: '200000' }))
  await m.handlers['session.start'](m.$, {}, plainNext())
  // Switch model via /aeth-ext model to verify chosen model is used.
  const modelsRes = await m.handlers['command.run:aeth-ext'](m.$, { args: 'model chosen-ext' }, plainNext())
  assert.match(modelsRes.text, /chosen-ext/)
  // Drive lastTokens up with a step
  await step(m)
  const bigWrite = 'W'.repeat(50000)
  const transcriptMsgs = [
    { role: 'user', text: 'please write big file', toolUses: [] },
    { role: 'assistant', text: 'writing', toolUses: [{ id: 'w1', name: 'Write', input: { path: 'x.txt', content: bigWrite } }], toolResults: [{ tool_use_id: 'w1', content: 'ok' }] },
  ]
  for (const trigger of ['manual', 'auto', 'plugin']) {
    const next = plainNext()
    const res = await m.handlers['session.compact'](m.$, { trigger, instructions: 'keep file paths', messages: transcriptMsgs }, next)
    assert.equal(next.called, 0, trigger)
    assert.deepEqual(res, {
      messages: [{ role: 'user', text: 'Session continues from an earlier summarized conversation.\n- Owner asked to test.', toolUses: [] }],
    })
    assert.ok(m.calls.status[m.calls.status.length - 1].includes('0/'), m.calls.status.join('|'))
  }
  s.server.close()
  // seen[0] was /models, seen[1] was step, seen[2..4] were the 3 compactions
  assert.equal(s.seen.length, 5)
  const reqBody = JSON.parse(s.seen[2].body)
  assert.equal(reqBody.model, 'chosen-ext')
  assert.equal(reqBody.system, NEUTRAL.intro.text)
  assert.equal(reqBody.system.includes('SYS A'), false)
  assert.equal(reqBody.system.includes('SYS B'), false)
  assert.equal('tools' in reqBody, false)
  assert.equal(reqBody.messages.length, 1)
  assert.equal(reqBody.messages[0].role, 'user')
  assert.equal(typeof reqBody.messages[0].content, 'string')
  assert.ok(reqBody.messages[0].content.includes('keep file paths'))
  assert.ok(reqBody.messages[0].content.includes('[tool Write]'))
  assert.ok(reqBody.messages[0].content.includes('W'.repeat(50000)))
  assert.equal(s.seen[2].body.includes(KEY), false)
})

// COMPACT_PROMPT mide 5654 caracteres y con AETH_EXT_CTX 2000 el presupuesto es 3000: ni la petición mínima cabe, y `fits` es false.
test('067 R15: si lo protegido por sí solo no cabe, session.compact no envía nada y responde el motivo de contexto excedido, con freno', async () => {
  const s = await serve(compactStreamAnswer())
  const m = await mount(active(s, { AETH_EXT_CTX: '2000' }))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const before = s.seen.length
  const messages = [{ role: 'user', text: 'go', toolUses: [] }]
  const res = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages }, plainNext())
  assert.match(res.skip, /does not fit in ext-model's context window even in shortened form/)
  assert.equal('messages' in res, false)
  assert.equal(s.seen.length, before)
  const again = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages }, plainNext())
  assert.equal(again.skip, res.skip)
  assert.equal(s.seen.length, before)
  s.server.close()
})

test('067 R14, S8: un resultado de 5000 caracteres con una decisión después del 2000 llega entero al servidor', async () => {
  const s = await serve(compactStreamAnswer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const result = 'a'.repeat(2500) + 'DECISION: keep the retry' + 'b'.repeat(2500)
  const messages = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 't1', text: result, isError: false }] },
  ]
  await m.handlers['session.compact'](m.$, { trigger: 'manual', messages }, plainNext())
  s.server.close()
  const sent = JSON.parse(s.seen[s.seen.length - 1].body).messages[0].content
  assert.ok(sent.includes(result))
  assert.equal(sent.includes('[truncated]'), false)
  assert.equal(sent.split(result).length - 1, 1, 'el resultado va una sola vez')
})

test('055 R3: precompute is vetoed with skip and makes no server call', async () => {
  const s = await serve(compactStreamAnswer())
  const m = await mount(active(s))
  const next = plainNext()
  const res = await m.handlers['session.compact'](m.$, { trigger: 'precompute', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, next)
  s.server.close()
  assert.equal(next.called, 0)
  assert.equal(s.seen.length, 0)
  assert.ok(typeof res.skip === 'string' && res.skip.length > 0)
})

test('055 R4: failures return skip with host and never key, context exceeded names model, /clear and /aeth-ext off, and guard stops auto retries', async () => {
  let mode = '500'
  const s = await serve((req, res) => {
    if (mode === '500') {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end(`server err ${KEY}`)
      return
    }
    if (mode === 'ctx') {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end('{"error":{"message":"request exceeds the available context size"}}')
      return
    }
    if (mode === 'empty') {
      compactStreamAnswer('   ')(req, res)
      return
    }
    compactStreamAnswer('Recovered summary.')(req, res)
  })
  const m = await mount(active(s))
  const msgs = [{ role: 'user', text: 'hello', toolUses: [] }]

  // 1. 500 error -> skip with host, no key, no next; second auto with same length is guarded (still 1 server call)
  const next1 = plainNext()
  const r1 = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: msgs }, next1)
  assert.equal(next1.called, 0)
  assert.ok(r1.skip.includes(s.host), r1.skip)
  assert.equal(r1.skip.includes(KEY), false)
  assert.equal(s.seen.length, 1)

  const r2 = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: msgs }, plainNext())
  assert.equal(r2.skip, r1.skip)
  assert.equal(s.seen.length, 1)

  // 2. manual retry bypasses the guard; test context exceeded order
  mode = 'ctx'
  const rCtx = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: msgs }, plainNext())
  assert.equal(s.seen.length, 2)
  assert.ok(rCtx.skip.includes(s.host), rCtx.skip)
  assert.ok(rCtx.skip.includes('ext-model'), rCtx.skip)
  const idxModel = rCtx.skip.indexOf('ext-model')
  const idxClear = rCtx.skip.indexOf('/clear')
  const idxOff = rCtx.skip.indexOf('/aeth-ext off')
  assert.ok(idxModel >= 0 && idxClear > idxModel && idxOff > idxClear, rCtx.skip)
  assert.match(rCtx.skip, /Anthropic/)

  // 3. empty summary -> skip
  mode = 'empty'
  const rEmpty = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: msgs }, plainNext())
  assert.equal(s.seen.length, 3)
  assert.ok(rEmpty.skip.includes(s.host))

  // 4. manual recovery succeeds and clears guard
  mode = 'ok'
  const rOk = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: msgs }, plainNext())
  s.server.close()
  assert.equal(s.seen.length, 4)
  assert.equal(rOk.messages[0].text, 'Recovered summary.')
})

test('055 R5: agentId, dormant session and external model off pass session.compact to next', async () => {
  const s = await serve(compactStreamAnswer())
  // Dormant
  const dormant = await mount({ AETH_EXT_URL: `http://${s.host}/v1/messages`, AETH_EXT_MODEL: 'm' })
  const nDormant = plainNext()
  assert.deepEqual(await dormant.handlers['session.compact'](dormant.$, { trigger: 'manual', messages: [] }, nDormant), { passed: true })
  assert.equal(nDormant.called, 1)

  // Active with agentId and with /aeth-ext off
  const m = await mount(active(s))
  const nAgent = plainNext()
  assert.deepEqual(await m.handlers['session.compact'](m.$, { trigger: 'auto', agentId: 'sub-1', messages: [] }, nAgent), { passed: true })
  assert.equal(nAgent.called, 1)

  await m.handlers['command.run:aeth-ext'](m.$, { args: 'off' }, plainNext())
  const nOff = plainNext()
  assert.deepEqual(await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: [] }, nOff), { passed: true })
  assert.equal(nOff.called, 1)
  s.server.close()
  assert.equal(s.seen.length, 0)
})

test('055 R6, R8: turn.complete with skip does not reset lastTokens to 0 and does not throw', async () => {
  let failCompact = false
  const s = await serve((req, res) => {
    if (failCompact) {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('down')
      return
    }
    answer({ input_tokens: 199990 })(req, res)
  })
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  assert.ok(m.calls.status[m.calls.status.length - 1].includes('200k/200k'))
  failCompact = true
  await assert.doesNotReject(m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext()))
  s.server.close()
  assert.equal(m.calls.compacts, 1)
  assert.ok(m.calls.status[m.calls.status.length - 1].includes('200k/200k'))
})

const EFFORT_PANE_KEY = 'ui.render:{"component":"Pane","requestId":"aeth-ext-effort"}'
const EFFORT_CLOSE_KEY = 'ui.close:{"id":"aeth-ext-effort"}'
const EFFORT_USAGE = 'Usage: /aeth-ext on|off|status|models [text]|model <id>|effort [level]'
const findSelect = (tree) => (tree.type === 'Select' ? tree : tree.props.children.find((c) => c.type === 'Select'))

test('effort: /aeth-ext effort opens the picker placed or answers the levels as text when the pane is refused', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })

  const placed = await run('effort')
  assert.deepEqual(m.calls.opens, [{ id: 'aeth-ext-effort', title: 'External effort', focus: true, closeOnEscape: true, holdToasts: true }])
  assert.equal(placed.text, 'Choose an effort for the external model in the picker (current: auto).')

  m.$.ui.open = async () => ({ isPlaced: false, reason: 'narrow' })
  const unplaced = await run('effort')
  s.server.close()
  assert.match(unplaced.text, /auto, low, medium, high, xhigh, max, ultra, persistent/)
  assert.match(unplaced.text, /Current: auto\./)
  assert.match(unplaced.text, /Use \/aeth-ext effort <level>\./)
  assert.deepEqual(m.calls.closes, [{ id: 'aeth-ext-effort' }])
})

test('effort: the picker lists the levels with the current one selected, picking sets it, closes the pane and logs it', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  const render = () => m.handlers[EFFORT_PANE_KEY](m.$, { component: 'Pane', requestId: 'aeth-ext-effort', surface: 'terminal' }, plainNext())

  await run('effort')
  let sel = findSelect(await render())
  s.server.close()
  assert.equal(sel.props.key, 'aeth-ext-effort-select')
  assert.deepEqual(sel.props.options.map((o) => o.value), ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'])
  assert.equal(sel.props.options[0].label, 'auto (model default)')
  assert.equal(sel.props.options[3].label, 'high')
  assert.equal(sel.props.value, 'auto')
  assert.equal(sel.props.autoFocus, true)

  await sel.props.onSelect('high')
  assert.deepEqual(m.calls.closes, [{ id: 'aeth-ext-effort' }])
  assert.equal(m.calls.status[m.calls.status.length - 1], 'ext-model · high · 0/200k')
  assert.equal(m.calls.logs[m.calls.logs.length - 1], 'External effort set to high.')
  assert.deepEqual(await render(), { passed: true }, 'the picker is cleared after a choice, so the render passes on')

  await run('effort')
  sel = findSelect(await render())
  assert.equal(sel.props.value, 'high')
  await sel.props.onSelect('auto')
  assert.equal(m.calls.status[m.calls.status.length - 1], 'ext-model · 0/200k')
  assert.equal(m.calls.logs[m.calls.logs.length - 1], "External effort set to auto (the model's default; none is sent).")
})

test('effort: a picker choice made while the external model is off sets the effort and leaves the status cleared', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  await run('off')
  await run('effort')
  const sel = findSelect(await m.handlers[EFFORT_PANE_KEY](m.$, { component: 'Pane', requestId: 'aeth-ext-effort', surface: 'terminal' }, plainNext()))
  const statusCount = m.calls.status.length
  await sel.props.onSelect('low')
  s.server.close()
  assert.equal(m.calls.status.length, statusCount)
  assert.equal(m.calls.status[m.calls.status.length - 1], undefined)
  assert.match((await run('status')).text, /^Off: .*effort low\.\)$/)
})

test('effort: closing the pane clears the picker, so a later render passes on', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  await run('effort')
  await m.handlers[EFFORT_CLOSE_KEY](m.$, { id: 'aeth-ext-effort' }, plainNext())
  s.server.close()
  assert.deepEqual(await m.handlers[EFFORT_PANE_KEY](m.$, { component: 'Pane', requestId: 'aeth-ext-effort', surface: 'terminal' }, plainNext()), { passed: true })
})

test('effort <level>: sets the level as written, auto clears it, a free value passes, a value with a space is a usage text', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })

  assert.equal((await run('effort high')).text, 'External effort set to high.')
  assert.equal(m.calls.status[m.calls.status.length - 1], 'ext-model · high · 0/200k')
  assert.equal((await run('effort none')).text, 'External effort set to none.')
  assert.equal((await run('effort ULTRA')).text, 'External effort set to ULTRA.')
  assert.equal((await run('  effort   Auto  ')).text, "External effort set to auto (the model's default; none is sent).")
  assert.equal(m.calls.status[m.calls.status.length - 1], 'ext-model · 0/200k')
  assert.equal((await run('effort high extra')).text, EFFORT_USAGE)
  assert.equal((await run('effort\thigh')).text, 'External effort set to high.')
  s.server.close()
  assert.equal(m.calls.opens.length, 0)
})

test('effort <level>: the level is kept when the model changes, and an effort set while off keeps the external model off', async () => {
  const s = await serve((req, res) => {
    res.writeHead(404)
    res.end('not found')
  })
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  await run('effort xhigh')
  const switched = await run('model custom-id')
  assert.match(switched.text, /not checked/)
  assert.equal(m.calls.status[m.calls.status.length - 1], 'custom-id · xhigh · 0/200k')
  assert.match((await run('status')).text, /custom-id .*effort xhigh/)
  await run('off')
  assert.equal((await run('effort low')).text, 'External effort set to low.')
  s.server.close()
  assert.equal(m.calls.status[m.calls.status.length - 1], undefined)
  assert.match((await run('status')).text, /^Off: .*effort low\.\)$/)
})

test('effort: the status, active and off texts carry the effort only when one is set', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.equal(m.calls.status[m.calls.status.length - 1], 'ext-model · 0/200k')
  assert.equal((await run('status')).text, `External model ext-model active (127.0.0.1:${s.port}, 200k ctx).`)
  assert.equal((await run('effort high')).text, 'External effort set to high.')
  assert.equal(m.calls.status[m.calls.status.length - 1], 'ext-model · high · 0/200k')
  assert.equal((await run('status')).text, `External model ext-model active (127.0.0.1:${s.port}, 200k ctx, effort high).`)
  await run('off')
  assert.equal((await run('status')).text, "Off: the session's Anthropic model answers. (Last external: ext-model, 200k ctx, effort high.)")
  await run('effort auto')
  s.server.close()
  assert.equal((await run('status')).text, "Off: the session's Anthropic model answers. (Last external: ext-model, 200k ctx.)")
})

test('effort: a main step and a compaction send output_config only with an effort, and the payload carries it', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })

  await run('effort high')
  await step(m)
  assert.deepEqual(JSON.parse(s.seen[s.seen.length - 1].body).output_config, { effort: 'high' })
  assert.equal(JSON.parse(m.calls.spawns[m.calls.spawns.length - 1].input).effort, 'high')

  await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: MESSAGES, instructions: 'x' }, plainNext())
  assert.equal(JSON.parse(m.calls.spawns[m.calls.spawns.length - 1].input).effort, 'high')
  assert.equal('output_config' in JSON.parse(s.seen[s.seen.length - 1].body), true)

  await run('effort auto')
  await step(m)
  s.server.close()
  const stepPayload = JSON.parse(m.calls.spawns[m.calls.spawns.length - 1].input)
  assert.equal('effort' in stepPayload, false)
  assert.equal('output_config' in JSON.parse(s.seen[s.seen.length - 1].body), false)
})

test('effort: a dormant session answers nothing for the effort command and sends no effort', async () => {
  const m = await mount({ AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: 'm' })
  const cmd = plainNext()
  assert.deepEqual(await m.handlers['command.run:aeth-ext'](m.$, { args: 'effort high' }, cmd), { passed: true })
  assert.equal(cmd.called, 1)
  assert.equal(m.calls.opens.length, 0)
})

const compactCases = [[272000, 201617], [272000, 215617], [272000, 217600], [272000, 271999], [272000, 272000], [400000, 400000], [1000000, 399999], [1000000, 400000], [1000000, 400001]]
const THREE = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }]
const SESSION_MSGS = [{ role: 'user', text: 'hi', toolUses: [] }]

test('397: auto corta en el máximo declarado hasta 400000; la caché y la salida cuentan una vez', async () => {
  for (const [window, used] of compactCases) {
    const limit = Math.min(window, 400000)
    const usage = { input_tokens: used - 85, cache_read_input_tokens: 50, cache_creation_input_tokens: 25 }
    const s = await serve((req, res) => (s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer(usage)(req, res)))
    const m = await mount(active(s, { AETH_EXT_CTX: String(window) }))
    await m.handlers['session.start'](m.$, {}, plainNext())
    await step(m)
    s.mode = 'compact'
    const before = s.seen.length
    const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())
    s.server.close()
    if (used >= limit) {
      assert.ok(res.messages, String(used))
      assert.equal(s.seen.length, before + 1)
    } else {
      assert.equal(res.skip, `aether-ext: not compacting yet (${used} of ${limit} tokens measured; below the integration threshold)`)
      assert.equal(s.seen.length, before, `${used} no envía ninguna petición`)
    }
  }
})

test('067 R12, S6: con resultados de herramienta el conteo es en forma de sesión: la medición baja sigue sin resumir y el historial más corto sí', async () => {
  const API_ROUND = [{ role: 'user', content: 'ctx' }, { role: 'user', content: 'go' }, { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }] }]
  const SESSION_ROUND = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 't1', text: 'a.txt', isError: false }] },
  ]
  const s = await serve((req, res) => (s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer({ input_tokens: 201607 })(req, res)))
  const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
  await m.handlers['session.start'](m.$, {}, plainNext())
  m.$.session.messages = async (o) => (o && o.as === 'api' ? API_ROUND : SESSION_ROUND)
  await step(m)
  s.mode = 'compact'
  const before = s.seen.length
  const low = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_ROUND }, plainNext())
  assert.match(low.skip, /^aether-ext: not compacting yet \(201617 of 272000 tokens measured/, '4 mensajes de la API y 3 de sesión: contados en forma de sesión, la medición no es vieja')
  assert.equal(s.seen.length, before)
  const shorter = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_ROUND.slice(0, 1) }, plainNext())
  s.server.close()
  assert.ok(shorter.messages, 'un historial de sesión más corto que el de la medición no tiene margen probado')
})

test('067 R12: manual y plugin no pasan por la regla de margen', async () => {
  for (const trigger of ['manual', 'plugin']) {
    const s = await serve((req, res) => (s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer({ input_tokens: 201607 })(req, res)))
    const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
    await m.handlers['session.start'](m.$, {}, plainNext())
    await step(m)
    s.mode = 'compact'
    const res = await m.handlers['session.compact'](m.$, { trigger, messages: SESSION_MSGS }, plainNext())
    s.server.close()
    assert.ok(res.messages, trigger)
  }
})

test('067 R13, S7: sin medición confiable no hay skip por margen: uso ausente, tras compactar, tras cambio de modelo y con historial más corto', async () => {
  const s = await serve((req, res) => (s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer({ input_tokens: 1000 })(req, res)))
  const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
  await m.handlers['session.start'](m.$, {}, plainNext())
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).messages, 'uso ausente')
  s.mode = 'step'
  await step(m)
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).skip, 'con medición baja hay skip')
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: SESSION_MSGS }, plainNext())).messages)
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [...SESSION_MSGS, ...SESSION_MSGS] }, plainNext())).messages, 'tras compactar')
  s.mode = 'step'
  m.$.session.messages = async () => THREE
  await step(m)
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).messages, 'historial más corto que usageCount')
  s.mode = 'step'
  m.$.session.messages = async () => SESSION_MSGS
  await step(m)
  await m.handlers['command.run:aeth-ext'](m.$, { args: 'model other-ext' }, plainNext())
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).messages, 'tras cambio de modelo')
  s.server.close()
})

test('067 R13: un exceso real y un fallo activan el freno sin bucle ni pérdida de historial', async () => {
  for (const status of [400, 500]) {
    const s = await serve((req, res) => {
      if (s.mode !== 'compact') return answer({ input_tokens: 1000 })(req, res)
      res.writeHead(status); res.end(status === 400 ? '{"error":{"message":"prompt is too long"}}' : 'boom')
    })
    const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
    await m.handlers['session.start'](m.$, {}, plainNext())
    s.mode = 'compact'
    const first = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: SESSION_MSGS }, plainNext())
    assert.equal('messages' in first, false)
    const before = s.seen.length
    const again = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())
    s.server.close()
    assert.equal(again.skip, first.skip)
    assert.equal(s.seen.length, before, 'el freno no repite la petición')
  }
})

test('067 R12: AETH_EXT_CTX fijado tiene prioridad; sin fijar, un modelo que no es de la tabla usa 200000', async () => {
  const s = await serve((req, res) => answer({ input_tokens: 215607 })(req, res))
  const fixed = await mount(active(s, { AETH_EXT_CTX: '300000' }))
  await fixed.handlers['session.start'](fixed.$, {}, plainNext())
  await step(fixed)
  const skip = await fixed.handlers['session.compact'](fixed.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())
  assert.match(skip.skip, /of 300000 tokens/)
  const plain = await mount(active(s))
  await plain.handlers['session.start'](plain.$, {}, plainNext())
  await step(plain)
  assert.match(plain.calls.status[plain.calls.status.length - 1], /\/200k$/)
  s.server.close()
})

const BAD_AGENT = '{"description":"d","prompt":"p","isolation":""}'
const BAD_BASH = '{"command":"ls","description":"","timeout":0,"run_in_background":false}'
const KEEP_EDIT = '{"file_path":"f","old_string":"a","new_string":"","replace_all":false}'
const MCP_ARGS = '{"query":"","limit":0,"flag":false}'

test('067 R9, R22: lo mismo en Messages, con la entrada en trozos', async () => {
  const toolStream = (name, json) => sse([
    ['message_start', { message: { usage: { input_tokens: 10 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name } }],
    ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(0, 12) } }],
    ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(12) } }],
    ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }],
  ])
  for (const [name, args, expected] of [['Agent', BAD_AGENT, { description: 'd', prompt: 'p' }], ['Bash', BAD_BASH, { command: 'ls', timeout: 0, run_in_background: false }], ['mcp__a__b', MCP_ARGS, { query: '', limit: 0, flag: false }]]) {
    const s = await serve((req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(toolStream(name, args)) })
    const m = await mount(active(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    const { chunks, result } = await step(m)
    s.server.close()
    assert.deepEqual(result.toolUses[0].input, expected, name)
    assert.deepEqual(JSON.parse(chunks.filter((c) => c.kind === 'input').map((c) => c.json).join('')), expected, name)
    assert.equal(chunks.filter((c) => c.kind === 'input').length, name.startsWith('mcp__') ? 2 : 1, 'un input normalizado, los trozos originales si no cambió')
  }
})
