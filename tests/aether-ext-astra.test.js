'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const http = require('node:http')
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

function serve(handler) {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      handler(req, res)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, port: server.address().port, host: `127.0.0.1:${server.address().port}` })))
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

const MODEL = 'gpt-6.3-astra'
const rsse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const item = (i, it) => ['response.output_item.done', { output_index: i, item: it }]
const completed = (usage = { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } }) => ['response.completed', { response: { usage, output: [] } }]
const REASONING = { type: 'reasoning', id: 'rs_1', encrypted_content: 'OPAQUE-ENC-1', summary: [] }
const COMMENT = { type: 'message', id: 'msg_1', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'I will look.' }] }
const CALL_A = { type: 'function_call', id: 'fc_1', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' }
const CALL_B = { type: 'function_call', id: 'fc_2', call_id: 'call_B', name: 'Read', arguments: '{"file_path":"/x"}' }
const FINAL = { type: 'message', id: 'msg_2', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'All done.' }] }

// Un servidor que atiende /v1/models y /v1/responses; cada POST toma el siguiente turno de `turns` (lista de listas de eventos).
async function astra(turns, { owner = 'aether-router' } = {}) {
  const queue = [...turns]
  const s = await serve((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: owner, context_length: 872000 }, { id: 'ext-model' }] }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(rsse(queue.shift() || [item(0, FINAL), completed()]))
  })
  s.posts = () => s.seen.filter((r) => r.method === 'POST')
  return s
}
const astraEnv = (s, extra = {}) => ({ AETH_EXT_SESSION: '1', AETH_EXT_URL: `http://${s.host}/v1/messages`, AETH_EXT_MODEL: MODEL, AETH_EXT_KEY: KEY, HOME: '/home/u', ...extra })
const FIRST = [item(0, REASONING), item(1, COMMENT), item(2, CALL_A), item(3, CALL_B), completed()]

test('067 R6: Astra en el destino compatible va por /v1/responses con Bearer y el cuerpo del contrato', async () => {
  const s = await astra([FIRST])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks, result } = await step(m)
  s.server.close()
  const post = s.posts()[0]
  assert.equal(post.url, '/v1/responses')
  assert.equal(post.headers.authorization, `Bearer ${KEY}`)
  assert.equal(post.headers['x-api-key'], undefined)
  const body = JSON.parse(post.body)
  assert.equal(body.store, false)
  assert.deepEqual(body.include, ['reasoning.encrypted_content'])
  assert.equal('max_output_tokens' in body, false)
  assert.equal(result.stopReason, 'tool_use')
  assert.deepEqual(result.toolUses.map((t) => t.name), ['Bash', 'Read'])
  assert.deepEqual(chunks.filter((c) => c.kind === 'tool').map((c) => c.name), ['Bash', 'Read'])
})

test('067 R6, R22, S10: cualquier otro destino, otro modelo, URL sin /messages o lista que falla usa Messages sin cambios', async () => {
  const cases = [
    { owner: 'someone-else' },
    { owner: 'aether-router', model: 'ext-model' },
    { owner: 'aether-router', url: (s) => `http://${s.host}/v1/chat` },
  ]
  for (const c of cases) {
    const s = await astra([], { owner: c.owner })
    const env = astraEnv(s, { AETH_EXT_MODEL: c.model || MODEL })
    if (c.url) env.AETH_EXT_URL = c.url(s)
    const m = await mount(env)
    await m.handlers['session.start'](m.$, {}, plainNext())
    await step(m).catch(() => {})
    s.server.close()
    for (const post of s.posts()) {
      assert.notEqual(post.url, '/v1/responses')
      assert.equal(post.headers.authorization, undefined)
    }
  }
})

test('067 R6, R22: una lista que falla usa Messages sin Authorization y se consulta de nuevo en el siguiente paso', async () => {
  const MESSAGES_OK = rsse([
    ['message_start', { message: { usage: { input_tokens: 10 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'hi' } }],
    ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }],
  ])
  const failing = await serve((req, res) => {
    if (req.method === 'GET') { res.writeHead(500); res.end('boom'); return }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(MESSAGES_OK)
  })
  const m = await mount(astraEnv(failing))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  await step(m, { ...STEP, index: 1 })
  failing.server.close()
  assert.equal(failing.seen.filter((r) => r.method === 'GET').length, 2)
  const posts = failing.seen.filter((r) => r.method === 'POST')
  assert.equal(posts.length, 2)
  for (const post of posts) {
    assert.equal(post.url, '/v1/messages')
    assert.equal(post.headers.authorization, undefined)
    assert.equal(post.headers['x-api-key'], KEY)
  }
})

test('067 R6, R5: tras un GET 500 y una lista válida, el paso siguiente va por Responses y el anterior por Messages, uno por paso', async () => {
  const MESSAGES_OK = rsse([
    ['message_start', { message: { usage: { input_tokens: 10 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'hi' } }],
    ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }],
  ])
  let gets = 0
  const s = await serve((req, res) => {
    if (req.method === 'GET') {
      gets++
      if (gets === 1) { res.writeHead(500); res.end('boom'); return }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: 'aether-router' }] }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(req.url === '/v1/responses' ? rsse([item(0, FINAL), completed()]) : MESSAGES_OK)
  })
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  assert.deepEqual(s.seen.map((r) => `${r.method} ${r.url}`), ['GET /v1/models', 'POST /v1/messages', 'GET /v1/models', 'POST /v1/responses'])
  assert.equal(s.seen[1].headers.authorization, undefined)
  assert.equal(s.seen[3].headers.authorization, `Bearer ${KEY}`)
})

test('067 R6, P7: con el catálogo bien leído el reconocimiento se hace una vez por sesión y modelo', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  assert.equal(s.seen.filter((r) => r.method === 'GET').length, 1)
})

test('067 R19, S11: max explícito llega como reasoning.effort y auto no envía esfuerzo', async () => {
  const s = await astra([FIRST, FIRST])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  await m.handlers['command.run:aeth-ext'](m.$, { args: 'effort max' }, plainNext())
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const [auto, max] = s.posts().map((p) => JSON.parse(p.body))
  assert.deepEqual(auto.reasoning, {})
  assert.deepEqual(max.reasoning, { effort: 'max' })
})

test('067 R5, R20: un corte después de enviar la petición no la repite; la clave llega al origen configurado y a ningún otro', async () => {
  const cut = await serve((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: 'aether-router' }] })); return }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(rsse([item(0, CALL_A)]))
    res.destroy()
  })
  const m = await mount(astraEnv(cut))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks, result } = await step(m)
  cut.server.close()
  assert.equal(cut.seen.filter((r) => r.method === 'POST').length, 1)
  assert.equal(result.toolUses.length, 0)
  assert.equal(chunks.some((c) => c.kind === 'tool'), false)
  // Dos orígenes con la misma clave: cada servidor recibe solo las peticiones de su propia sesión.
  const a = await astra([FIRST, FIRST])
  const b = await astra([FIRST])
  const ma = await mount(astraEnv(a))
  const mb = await mount(astraEnv(b))
  await ma.handlers['session.start'](ma.$, {}, plainNext())
  await mb.handlers['session.start'](mb.$, {}, plainNext())
  await step(ma)
  await step(ma, { ...STEP, index: 1 })
  await step(mb)
  a.server.close(); b.server.close()
  assert.equal(a.posts().length, 2)
  assert.equal(b.posts().length, 1)
  for (const post of [...a.posts(), ...b.posts()]) assert.equal(post.headers.authorization, `Bearer ${KEY}`)
  assert.equal(a.seen.filter((r) => r.method === 'GET').length, 1)
  assert.equal(b.seen.filter((r) => r.method === 'GET').length, 1)
})

test('067 R5, R20: un 401 da un solo texto de error sin la clave y una sola petición', async () => {
  const s = await serve((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: 'aether-router' }] })); return }
    res.writeHead(401); res.end(`bad key ${KEY}`)
  })
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks } = await step(m)
  s.server.close()
  assert.equal(s.seen.filter((r) => r.method === 'POST').length, 1)
  assert.equal(chunks.filter((c) => c.kind === 'text').length, 1)
  assert.equal(JSON.stringify(chunks).includes(KEY), false)
  assert.equal(m.calls.logs.join('|').includes(KEY), false)
})

test('067 R7, R20: output_item.done cuenta aunque el evento terminal no repita los elementos', async () => {
  const s = await astra([[item(0, COMMENT), item(1, CALL_A), ['response.completed', { response: { usage: { input_tokens: 5, output_tokens: 5 }, output: [] } }]]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { result } = await step(m)
  s.server.close()
  assert.equal(result.answer, 'I will look.')
  assert.deepEqual(result.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
})

test('067 R6: la utilización de Responses alimenta lastTokens sin contar los cacheados dos veces', async () => {
  const s = await astra([FIRST])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  s.server.close()
  assert.match(m.calls.status[m.calls.status.length - 1], /120\//)
})

test('067 R6, R15: session.compact de Astra va por /v1/responses con un solo mensaje de usuario, sin estado y con el sistema neutral', async () => {
  const SUMMARY = { type: 'message', id: 'msg_s', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Session continues from an earlier summarized conversation.' }] }
  const s = await astra([FIRST, [item(0, SUMMARY), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  const res = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
  s.server.close()
  assert.ok(res.messages)
  const post = s.posts()[1]
  assert.equal(post.url, '/v1/responses')
  assert.equal(post.headers.authorization, `Bearer ${KEY}`)
  const body = JSON.parse(post.body)
  assert.equal(body.input.length, 1)
  assert.equal(body.input[0].role, 'user')
  assert.equal(JSON.stringify(body.input).includes('encrypted_content'), false)
  assert.equal(body.instructions.includes('SYS A'), false)
  assert.equal('tools' in body, false)
})

const USER = { role: 'user', content: 'list the files' }
const ASSISTANT_1 = { role: 'assistant', content: [{ type: 'text', text: 'I will look.' }, { type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }, { type: 'tool_use', id: 'call_B', name: 'Read', input: { file_path: '/x' } }] }
const RESULTS_1 = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }, { type: 'tool_result', tool_use_id: 'call_B', content: 'hello' }] }
const ASSISTANT_2 = { role: 'assistant', content: [{ type: 'text', text: 'All done.' }] }
const setHistory = (m, history) => { m.$.session.messages = async () => history }
const inputOf = (post) => JSON.parse(post.body).input

async function twoTurns(s, extra = {}) {
  const m = await mount(astraEnv(s, extra))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  const first = await step(m)
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
  const second = await step(m, { ...STEP, index: 1 })
  return { m, first, second }
}

test('067 R1, S1: la segunda petición lleva los elementos cifrados originales en orden, con fases e identificadores, y cada llamada con su resultado', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  await twoTurns(s)
  s.server.close()
  const second = inputOf(s.posts()[1])
  assert.deepEqual(second.slice(1), [
    REASONING, COMMENT, CALL_A, CALL_B,
    { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' },
    { type: 'function_call_output', call_id: 'call_B', output: 'hello' },
  ])
  assert.equal(second[0].role, 'user')
})

test('067 R1, S1: la tercera petición, tras una respuesta final, conserva los dos turnos con sus fases', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()], [item(0, FINAL), completed()]])
  const { m } = await twoTurns(s)
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1, ASSISTANT_2, { role: 'user', content: 'thanks' }])
  await step(m, { ...STEP, index: 2 })
  s.server.close()
  const third = inputOf(s.posts()[2])
  assert.deepEqual(third.slice(1, 7), [REASONING, COMMENT, CALL_A, CALL_B, third[5], third[6]])
  assert.deepEqual(third[7], FINAL)
  assert.equal(third[third.length - 1].content[0].text, 'thanks')
})

test('067 R3, A7: el valor opaco no sale por lo que cede turn.step, ni por el resultado, los registros, el estado ni los archivos', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  const { m, first, second } = await twoTurns(s)
  s.server.close()
  for (const out of [first.chunks, first.result, second.chunks, second.result, m.calls.logs, m.calls.status, m.calls.commands]) {
    assert.equal(JSON.stringify(out).includes('OPAQUE-ENC-1'), false)
    assert.equal(JSON.stringify(out).includes('encrypted_content'), false)
    assert.equal(JSON.stringify(out).includes('"items"'), false)
  }
  assert.equal(m.calls.writes, 0)
})

test('067 R4, S2: dos ramas del mismo hilo no se prestan estado: la rama distinta envía solo lo visible', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  await step(m)
  const branch = [{ role: 'user', content: 'a different question' }, ASSISTANT_1, RESULTS_1]
  setHistory(m, branch)
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const second = inputOf(s.posts()[1])
  assert.equal(JSON.stringify(second).includes('OPAQUE-ENC-1'), false)
  assert.deepEqual(second.filter((i) => i.type === 'function_call').map((i) => i.call_id), ['call_A', 'call_B'])
})

test('067 R4, S3: un estado ausente o que no coincide no inventa nada', async () => {
  const s = await astra([[item(0, COMMENT), item(1, CALL_A), completed()], [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  await step(m)
  const rewritten = { role: 'assistant', content: [{ type: 'text', text: 'REWRITTEN BY HOST' }, { type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }] }
  setHistory(m, [USER, rewritten, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }] }])
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const input = inputOf(s.posts()[1])
  assert.equal(input.some((i) => i.type === 'reasoning' || i.phase), false)
  assert.deepEqual(input.slice(1), [{ role: 'assistant', content: 'REWRITTEN BY HOST' }, { type: 'function_call', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' }, { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' }])
})

test('067 R4: un paso sin final (error o corte) no registra estado', async () => {
  const s = await astra([[item(0, REASONING), item(1, CALL_A)], [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  await step(m)
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  assert.equal(JSON.stringify(inputOf(s.posts()[1])).includes('OPAQUE-ENC-1'), false)
})

test('067 R4: la compactación, el cambio de modelo y un reinicio no arrastran estado', async () => {
  const SUMMARY = { type: 'message', id: 'msg_s', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Session continues from an earlier summarized conversation.' }] }
  for (const reset of ['compact', 'switch', 'restart']) {
    const turns = reset === 'compact' ? [FIRST, [item(0, SUMMARY), completed()], [item(0, FINAL), completed()]] : [FIRST, [item(0, FINAL), completed()]]
    const s = await astra(turns)
    let m = await mount(astraEnv(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    setHistory(m, [USER])
    await step(m)
    if (reset === 'compact') {
      const res = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
      assert.ok(res.messages)
    } else if (reset === 'switch') {
      await m.handlers['command.run:aeth-ext'](m.$, { args: 'model ext-model' }, plainNext())
      await m.handlers['command.run:aeth-ext'](m.$, { args: `model ${MODEL}` }, plainNext())
    } else {
      m = await mount(astraEnv(s))
      await m.handlers['session.start'](m.$, {}, plainNext())
    }
    setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
    await step(m, { ...STEP, index: 1 })
    s.server.close()
    const last = s.posts()[s.posts().length - 1]
    assert.equal(JSON.stringify(inputOf(last)).includes('OPAQUE-ENC-1'), false, reset)
  }
})

test('067 R17, S9: la petición real lleva la imagen de un mensaje y la de un resultado de herramienta, y el texto del documento', async () => {
  const s = await astra([[item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
  const jpg = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'CCCC' } }
  setHistory(m, [
    { role: 'user', content: [{ type: 'text', text: 'look' }, png, { type: 'document', title: 'n', source: { type: 'text', media_type: 'text/plain', data: 'DOC BODY' } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_A', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: [{ type: 'text', text: 'pic' }, jpg] }] },
  ])
  await step(m)
  s.server.close()
  const input = inputOf(s.posts()[0])
  assert.ok(input[0].content.some((c) => c.image_url === 'data:image/png;base64,AAAA'))
  assert.ok(input[0].content.some((c) => c.text === 'DOC BODY'))
  assert.ok(input.find((i) => i.type === 'function_call_output').output.some((c) => c.image_url === 'data:image/jpeg;base64,CCCC'))
})

test('067 R18, A4: un documento base64 y una imagen de formato no admitido dan el aviso exacto, en la petición y en el registro, sin cortar el turno', async () => {
  const s = await astra([[item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [{ role: 'user', content: [
    { type: 'document', title: 'spec.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBER' } },
    { type: 'image', source: { type: 'base64', media_type: 'image/bmp', data: 'BBBB' } },
  ] }])
  const { chunks, result } = await step(m)
  s.server.close()
  const DOC = '[aether-ext notice: the document "spec.pdf" (application/pdf) was not sent: only text documents reach this model.]'
  const IMG = '[aether-ext notice: an image of type image/bmp was not sent: only png, jpeg, gif and webp images reach this model.]'
  const texts = inputOf(s.posts()[0])[0].content.map((c) => c.text)
  assert.ok(texts.includes(DOC) && texts.includes(IMG))
  assert.ok(m.calls.logs.includes(DOC) && m.calls.logs.includes(IMG))
  assert.equal(m.calls.logs.filter((l) => l === DOC).length, 1)
  assert.equal(chunks.some((c) => c.kind === 'text' && c.text.includes('aether-ext notice')), false)
  assert.equal(result.stopReason, 'end_turn')
})

test('067 R4: una interrupción del paso tras su primer elemento no registra estado', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  const gen = m.handlers['turn.step'](m.$, STEP, stepNext())
  await gen.next()
  await gen.return()
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  assert.equal(JSON.stringify(inputOf(s.posts()[1])).includes('OPAQUE-ENC-1'), false)
})

test('067 R11, R12: Astra muestra 272k como cifra prudente, anuncia 872k sin prometerlo, y AETH_EXT_CTX tiene prioridad', async () => {
  const s = await astra([])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.match(m.calls.status[m.calls.status.length - 1], /272k/)
  const text = (await m.handlers['command.run:aeth-ext'](m.$, { args: 'status' }, plainNext())).text
  assert.match(text, /272k/)
  assert.match(text, /advertised max 872k, effective window not verified/)
  const switched = (await m.handlers['command.run:aeth-ext'](m.$, { args: `model ${MODEL}` }, plainNext())).text
  assert.match(switched, /272k/)
  assert.doesNotMatch(switched, /\(872k ctx\)/)
  m.$.ui.open = async () => ({ isPlaced: false })
  const listed = (await m.handlers['command.run:aeth-ext'](m.$, { args: 'models' }, plainNext())).text
  assert.match(listed, /gpt-6\.3-astra \(872k\)/)
  const fixed = await mount(astraEnv(s, { AETH_EXT_CTX: '300000' }))
  await fixed.handlers['session.start'](fixed.$, {}, plainNext())
  assert.match(fixed.calls.status[fixed.calls.status.length - 1], /300k/)
  s.server.close()
})

test('067 R12, S6: con Astra (272000) el umbral es 217600 en auto y en el aviso propio', async () => {
  const s = await astra([[item(0, FINAL), completed({ input_tokens: 201617, output_tokens: 0, input_tokens_details: { cached_tokens: 0 } })]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  const before = s.posts().length
  const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [USER] }, plainNext())
  assert.match(res.skip, /^aether-ext: not compacting yet \(201617 of 217600 tokens measured; below the integration threshold\)/)
  assert.equal(s.posts().length, before)
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext())
  assert.equal(m.calls.compacts, 0, 'el aviso propio de turn.complete no compactó: su umbral es 217600 y no 200000')
  const over = await astra([[item(0, FINAL), completed({ input_tokens: 218000, output_tokens: 0, input_tokens_details: { cached_tokens: 0 } })]])
  const n = await mount(astraEnv(over))
  await n.handlers['session.start'](n.$, {}, plainNext())
  await step(n)
  await n.handlers['turn.complete'](n.$, { turnId: 't1' }, plainNext())
  assert.equal(n.calls.compacts, 1, 'con 218000, por encima del umbral, sí compacta una vez')
  s.server.close()
  over.server.close()
})

test('067 R14, R15, S8: la petición de compactación que llega al servidor lleva entero un resultado de 5000 caracteres', async () => {
  const s = await astra([[item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const result = 'a'.repeat(2500) + 'DECISION: keep the retry' + 'b'.repeat(2500)
  const messages = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 't1', text: result, isError: false }] },
  ]
  await m.handlers['session.compact'](m.$, { trigger: 'manual', messages }, plainNext())
  s.server.close()
  const post = s.posts()[0]
  assert.equal(post.url, '/v1/responses')
  const body = JSON.parse(post.body)
  assert.equal(body.input.length, 1)
  assert.ok(body.input[0].content[0].text.includes(result))
  assert.equal(body.input[0].content[0].text.includes('[truncated]'), false)
  assert.equal(JSON.stringify(body.input).includes('encrypted_content'), false)
  assert.equal(body.instructions.includes('SYS A'), false)
})

test('067 R13, R22: con Astra, un exceso real y un fallo activan el freno sin bucle ni pérdida de historial', async () => {
  for (const status of [400, 500]) {
    const s = await serve((req, res) => {
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: 'aether-router', context_length: 872000 }] })); return }
      if (s.mode === 'compact') { res.writeHead(status); res.end(status === 400 ? '{"error":{"message":"prompt is too long"}}' : 'boom'); return }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(rsse([item(0, FINAL), completed({ input_tokens: 1000, output_tokens: 1, input_tokens_details: { cached_tokens: 0 } })]))
    })
    const m = await mount(astraEnv(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    s.mode = 'compact'
    const first = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
    assert.equal('messages' in first, false, String(status))
    assert.equal(s.seen.filter((r) => r.method === 'POST' && r.url === '/v1/responses').length, 1)
    const before = s.seen.length
    const again = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
    s.server.close()
    assert.equal(again.skip, first.skip, String(status))
    assert.equal(s.seen.length, before, 'el freno no repite la petición')
  }
})

test('067 R13, S7: con Astra, un uso viejo (historial más corto que el de la medición) no hace skip por margen', async () => {
  const SUMMARY = { type: 'message', id: 'msg_s', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Session continues from an earlier summarized conversation.' }] }
  const s = await astra([[item(0, FINAL), completed({ input_tokens: 201617, output_tokens: 1, input_tokens_details: { cached_tokens: 0 } })], [item(0, SUMMARY), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
  await step(m)
  const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
  s.server.close()
  assert.ok(res.messages, 'la medición viene de 3 mensajes y la petición trae 1: no hay margen probado')
  assert.equal(s.posts().length, 2)
})

test('067 R12, S6: con Astra y resultados de herramienta, el conteo en forma de sesión no vuelve vieja la medición', async () => {
  const s = await astra([[item(0, FINAL), completed({ input_tokens: 201617, output_tokens: 0, input_tokens_details: { cached_tokens: 0 } })]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const SESSION_ROUND = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'call_A', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 'call_A', text: 'a.txt', isError: false }] },
  ]
  m.$.session.messages = async (o) => (o && o.as === 'api' ? [{ role: 'user', content: 'ctx' }, USER, ASSISTANT_1, RESULTS_1] : SESSION_ROUND)
  await step(m)
  const before = s.posts().length
  const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_ROUND }, plainNext())
  s.server.close()
  assert.match(res.skip, /^aether-ext: not compacting yet \(201617 of 217600 tokens measured/)
  assert.equal(s.posts().length, before)
})

const BAD_AGENT = '{"description":"d","prompt":"p","isolation":""}'
const BAD_BASH = '{"command":"ls","description":"","timeout":0,"run_in_background":false}'
const KEEP_EDIT = '{"file_path":"f","old_string":"a","new_string":"","replace_all":false}'
const MCP_ARGS = '{"query":"","limit":0,"flag":false}'

test('067 R9, S4, S5: en Responses los vacíos de Agent, Read y Bash no llegan, y los con significado, MCP y otras claves sí', async () => {
  const cases = [
    ['Agent', BAD_AGENT, { description: 'd', prompt: 'p' }],
    ['Read', '{"file_path":"/a","pages":""}', { file_path: '/a' }],
    ['Bash', BAD_BASH, { command: 'ls', timeout: 0, run_in_background: false }],
    ['Edit', KEEP_EDIT, { file_path: 'f', old_string: 'a', new_string: '', replace_all: false }],
    ['mcp__a__b', MCP_ARGS, { query: '', limit: 0, flag: false }],
  ]
  for (const [name, args, expected] of cases) {
    const call = { type: 'function_call', id: 'fc', call_id: 'c1', name, arguments: args }
    const s = await astra([[item(0, call), completed()]])
    const m = await mount(astraEnv(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    const { chunks, result } = await step(m)
    s.server.close()
    assert.deepEqual(result.toolUses[0].input, expected, name)
    const json = chunks.filter((c) => c.kind === 'input').map((c) => c.json).join('')
    assert.deepEqual(JSON.parse(json), expected, name)
  }
})

test('067 R9: argumentos que no son JSON siguen dando el error de hoy y ninguna llamada', async () => {
  const call = { type: 'function_call', id: 'fc', call_id: 'c1', name: 'Bash', arguments: '{"command":"ls","timeout":' }
  const s = await astra([[item(0, call), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks, result } = await step(m)
  s.server.close()
  assert.equal(result.toolUses.length, 0)
  assert.equal(chunks.some((c) => c.kind === 'tool' || c.kind === 'input'), false)
  assert.equal(chunks.filter((c) => c.kind === 'text').length, 1)
})

test('067 R1, R9: tras limpiar isolation vacío, la segunda petición sigue llevando los elementos originales y sus argumentos tal como el modelo los escribió', async () => {
  const AGENT_CALL = { type: 'function_call', id: 'fc_9', call_id: 'call_G', name: 'Agent', arguments: BAD_AGENT }
  const s = await astra([[item(0, REASONING), item(1, AGENT_CALL), completed()], [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  const first = await step(m)
  assert.deepEqual(first.result.toolUses[0].input, { description: 'd', prompt: 'p' })
  setHistory(m, [
    USER,
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_G', name: 'Agent', input: first.result.toolUses[0].input }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_G', content: 'done' }] },
  ])
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const second = inputOf(s.posts()[1])
  assert.deepEqual(second.slice(1, 3), [REASONING, AGENT_CALL])
  assert.equal(second[2].arguments, BAD_AGENT)
  assert.deepEqual(second[3], { type: 'function_call_output', call_id: 'call_G', output: 'done' })
})
