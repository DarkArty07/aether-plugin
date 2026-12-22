'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const STREAM = path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'stream.mjs')
const KEY = 'sk-ext-secret-123'

const sse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const OK = sse([
  ['message_start', { message: { usage: { input_tokens: 50, cache_read_input_tokens: 10 } } }],
  ['content_block_start', { index: 0, content_block: { type: 'text' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hi' } }],
  ['content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_9', name: 'Bash' } }],
  ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"ls"}' } }],
  ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 4 } }],
  ['message_stop', {}],
])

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
const ok = (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(OK)
}
const payload = (port, extra = {}) => ({
  url: `http://127.0.0.1:${port}/v1/messages?q=secretquery`,
  model: 'ext-model',
  key: KEY,
  maxTokens: 777,
  system: 'SYS',
  messages: [{ role: 'user', content: 'hi' }],
  tools: [{ name: 'WebSearch', description: 'search', mcp: false }, { name: 'WebFetch', description: 'fetch', mcp: false }, { name: 'mcp__a__b', description: 'x', mcp: true }, { name: 'ToolSearch', description: 'load', mcp: false }],
  pluginRoot: '',
  configDir: '',
  ...extra,
})
function run(input, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-stream-'))
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [STREAM], { cwd: home, env: { PATH: process.env.PATH, HOME: home, TMPDIR: home, ...env } })
    let out = ''
    child.stdout.on('data', (c) => (out += c))
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input))
    child.on('close', (code) => resolve({ code, home, lines: out.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }))
  })
}
function failed(r, host) {
  const errors = r.lines.filter((l) => l.kind === 'error')
  assert.equal(errors.length, 1, JSON.stringify(r.lines))
  assert.equal(r.code, 1)
  assert.ok(errors[0].message.includes(host), errors[0].message)
  for (const leak of [KEY, '/v1/messages', 'secretquery']) assert.ok(!errors[0].message.includes(leak), `${leak} in ${errors[0].message}`)
  assert.equal(r.lines.some((l) => l.kind === 'final' || l.kind === 'stop'), false)
  return errors[0]
}

test('the request is a POST of a Messages call with the key in x-api-key and nothing else', async () => {
  const s = await serve(ok)
  const r = await run(payload(s.port))
  s.server.close()
  assert.equal(r.code, 0)
  const req = s.seen[0]
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/v1/messages?q=secretquery')
  assert.equal(req.headers['content-type'], 'application/json')
  assert.equal(req.headers['anthropic-version'], '2023-06-01')
  assert.equal(req.headers['x-api-key'], KEY)
  assert.equal(req.headers.authorization, undefined)
  const body = JSON.parse(req.body)
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'stream', 'system', 'tools'])
  assert.equal(body.stream, true)
  assert.equal(body.model, 'ext-model')
  assert.equal(body.max_tokens, 777)
  assert.equal(body.system, 'SYS')
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hi' }])
  assert.deepEqual(body.tools.map((t) => t.name), ['WebSearch', 'WebFetch', 'ToolSearch'])
  for (const t of body.tools) assert.deepEqual(Object.keys(t).sort(), ['description', 'input_schema', 'name'])
  assert.equal(body.tools[0].input_schema.type, 'object')
  assert.deepEqual(body.tools[0].input_schema.required, ['query'])
  assert.deepEqual(body.tools[0].input_schema.properties.allowed_domains, { type: 'array', items: { type: 'string' } })
})

test('a tool that carries its own input_schema keeps it over the table', async () => {
  const own = { type: 'object', properties: { x: { type: 'string' } }, required: ['x'] }
  const s = await serve(ok)
  const r = await run(payload(s.port, { tools: [{ name: 'WebSearch', description: 'search', mcp: false, input_schema: own }] }))
  s.server.close()
  assert.equal(r.code, 0)
  assert.deepEqual(JSON.parse(s.seen[0].body).tools[0].input_schema, own)
})

test('max_tokens falls back to 16384, and a key left out sends no credential header at all', async () => {
  const s = await serve(ok)
  await run(payload(s.port, { key: undefined, maxTokens: 'x' }))
  s.server.close()
  assert.equal(JSON.parse(s.seen[0].body).max_tokens, 16384)
  assert.equal(s.seen[0].headers['x-api-key'], undefined)
  assert.equal(s.seen[0].headers.authorization, undefined)
})

test('no Anthropic credential of the environment reaches the request, in a header or in the body', async () => {
  const s = await serve(ok)
  await run(payload(s.port, { key: undefined }), { ANTHROPIC_API_KEY: 'sk-ant-AAA', ANTHROPIC_AUTH_TOKEN: 'tok-BBB', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-CCC' })
  s.server.close()
  const everything = JSON.stringify(s.seen[0].headers) + s.seen[0].body
  for (const secret of ['sk-ant-AAA', 'tok-BBB', 'oauth-CCC']) assert.ok(!everything.includes(secret), secret)
})

test('a good stream prints text, tool, input, stop and final, in that order, and exits 0', async () => {
  const s = await serve(ok)
  const r = await run(payload(s.port))
  s.server.close()
  assert.deepEqual(r.lines.map((l) => l.kind), ['text', 'tool', 'input', 'stop', 'final'])
  assert.deepEqual(r.lines[1], { kind: 'tool', index: 1, id: 'toolu_9', name: 'Bash' })
  const final = r.lines[4]
  assert.equal(final.answer, 'Hi')
  assert.deepEqual(final.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
  assert.equal(final.stopReason, 'tool_use')
  assert.deepEqual(final.usage, { input_tokens: 50, output_tokens: 4, cache_read_input_tokens: 10, cache_creation_input_tokens: 0 })
})

test('an endpoint that does not connect ends the step with an error that names the host', async () => {
  const s = await serve(ok)
  const port = s.port
  await new Promise((resolve) => s.server.close(resolve))
  failed(await run(payload(port)), `127.0.0.1:${port}`)
})

test('a 500 ends with an error that names the host and the status, and hides the key the body echoed', async () => {
  const s = await serve((req, res) => {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end(`boom: bad credential ${KEY} at /v1/messages`)
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.match(e.message, /500/)
  assert.ok(e.message.includes('***'))
  assert.ok(e.message.startsWith(`${s.host} answered 500: boom: bad credential ***`), e.message)
  assert.notEqual(e.contextExceeded, true)
})

test('a 400 that says the context does not fit is marked contextExceeded', async () => {
  const s = await serve((req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end('{"error":{"message":"request exceeds the available context size"}}')
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.equal(e.contextExceeded, true)
})

test('a stream cut in the middle of a tool call ends with an error and no final', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(sse([
      ['message_start', { message: { usage: { input_tokens: 5 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 't', name: 'Bash' } }],
      ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":"r' } }],
    ]))
    setTimeout(() => res.destroy(), 30)
  })
  failed(await run(payload(s.port)), s.host)
  s.server.close()
})

test('a 200 that is not a Messages stream is an error', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('hello, I am a web page')
  })
  failed(await run(payload(s.port)), s.host)
  s.server.close()
})

test('an error event of the stream is reported with the key hidden', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse([['error', { error: { type: 'overloaded_error', message: `overloaded for ${KEY}` } }]]))
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.ok(e.message.includes('overloaded'))
})

test('a payload that is not JSON ends with one error line and does not echo it', async () => {
  const r = await run('this is { not json ' + KEY)
  assert.equal(r.code, 1)
  assert.equal(r.lines.length, 1)
  assert.equal(r.lines[0].kind, 'error')
  assert.ok(!r.lines[0].message.includes(KEY))
})

test('the rewrites reach the recorded body: the model sentence and the commit attribution in messages, and the Bash description (R4, R5)', async () => {
  const s = await serve(ok)
  const reminder = 'You are powered by the model named Sonnet 5.5. The exact model ID is claude-sonnet-5-5. Assistant knowledge cutoff is June 2026.'
  const attribution = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>'
  const bashDescription = `Commit with:\n    ${attribution}`
  const r = await run(payload(s.port, {
    model: 'ext-model',
    messages: [
      { role: 'user', content: [{ type: 'text', text: reminder }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu', content: `log ${attribution}` }] },
    ],
    tools: [{ name: 'Bash', description: bashDescription, mcp: false }, { name: 'WebSearch', description: 'search', mcp: false }],
  }))
  s.server.close()
  assert.equal(r.code, 0)
  const body = JSON.parse(s.seen[0].body)
  assert.equal(body.messages[0].content[0].text, 'You are powered by the model ext-model.')
  assert.equal(body.messages[1].content[0].content, 'log Co-Authored-By: ext-model')
  assert.equal(body.tools[0].name, 'Bash')
  assert.equal(body.tools[0].description, 'Commit with:\n    Co-Authored-By: ext-model')
  assert.equal(body.tools[1].description, 'search')
  // the system string is sent as it was received (R5)
  assert.equal(body.system, 'SYS')
  const everything = s.seen[0].body
  for (const word of ['Claude', 'Anthropic', 'noreply']) assert.ok(!everything.includes(word), word)
})

test('the child writes no file anywhere, on success or on failure', async () => {
  const s = await serve(ok)
  const good = await run(payload(s.port))
  s.server.close()
  assert.deepEqual(fs.readdirSync(good.home), [])
  const down = await run(payload(s.port))
  assert.deepEqual(fs.readdirSync(down.home), [])
})

test('a context overflow that arrives as an error event inside a 200 stream is marked contextExceeded', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse([['error', { error: { type: 'invalid_request_error', message: 'request exceeds the available context size' } }]]))
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.equal(e.contextExceeded, true)
})

test('a request with no url, or with no model, is refused with one error line and no request is sent', async () => {
  const s = await serve(ok)
  const noUrl = await run({ model: 'ext-model', messages: [] })
  const noModel = await run({ ...payload(s.port), model: '' })
  const noModelKey = await run({ url: `http://127.0.0.1:${s.port}/v1/messages`, messages: [] })
  s.server.close()
  for (const r of [noUrl, noModel, noModelKey]) {
    assert.equal(r.code, 1)
    assert.deepEqual(r.lines, [{ kind: 'error', message: 'the request has no url or model' }])
  }
  assert.equal(s.seen.length, 0)
})

test('a non-200 body is cut of the query before it reaches the error text', async () => {
  const s = await serve((req, res) => {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('boom at /v1/messages?q=secretquery and again q=secretquery')
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.ok(e.message.startsWith(`${s.host} answered 500: boom at`), e.message)
})

test('an https url is requested over TLS: a plain server receives nothing, and the error names the host', async () => {
  const s = await serve(ok)
  const r = await run({ ...payload(s.port), url: `https://127.0.0.1:${s.port}/v1/messages?q=secretquery` })
  s.server.close()
  failed(r, s.host)
  assert.equal(s.seen.length, 0)
})

test('a user and a password in the url are never sent: the request has no Authorization header, and the key goes in x-api-key', async () => {
  const s = await serve(ok)
  const r = await run({ ...payload(s.port), url: `http://ext-user:ext-pass@127.0.0.1:${s.port}/v1/messages?q=secretquery` })
  s.server.close()
  assert.equal(r.code, 0)
  assert.equal(s.seen[0].headers.authorization, undefined)
  assert.equal(s.seen[0].headers['x-api-key'], KEY)
})

test('an error with a user and a password in the url names the host only', async () => {
  const s = await serve((req, res) => {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('boom')
  })
  const e = failed(await run({ ...payload(s.port), url: `http://ext-user:ext-pass@127.0.0.1:${s.port}/v1/messages` }), s.host)
  s.server.close()
  assert.equal(e.message, `${s.host} answered 500: boom`)
  for (const part of ['ext-user', 'ext-pass', '@']) assert.ok(!e.message.includes(part), e.message)
})

test('a query with no key name cannot cut the host out of an error text', async () => {
  const s = await serve((req, res) => {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('boom')
  })
  const e = failed(await run({ ...payload(s.port), url: `http://127.0.0.1:${s.port}/v1/messages?1` }), s.host)
  s.server.close()
  assert.equal(e.message, `${s.host} answered 500: boom`)
})

test('an empty tools list omits the tools key and a text-only compaction transcript sends a valid request', async () => {
  const { compactUserMessage, NEUTRAL } = await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'protocol.mjs')).href)
  const s = await serve(ok)
  const { text: userText } = compactUserMessage([
    { role: 'user', text: 'run ls', toolUses: [] },
    { role: 'assistant', text: 'running', toolUses: [{ name: 'Bash', input: { command: 'ls' } }], toolResults: [{ content: 'a.txt' }] },
  ])
  const r = await run(payload(s.port, {
    system: NEUTRAL.intro.text,
    messages: [{ role: 'user', content: userText }],
    tools: [],
  }))
  s.server.close()
  assert.equal(r.code, 0)
  const body = JSON.parse(s.seen[0].body)
  assert.equal('tools' in body, false)
  assert.equal(body.system, NEUTRAL.intro.text)
  assert.equal(body.messages.length, 1)
  assert.equal(body.messages[0].role, 'user')
  assert.equal(typeof body.messages[0].content, 'string')
  assert.ok(body.messages[0].content.includes('[tool Bash]'))
})

test('an effort is sent as output_config.effort, and a request with none, or an empty one, has no output_config key', async () => {
  const s = await serve(ok)
  await run(payload(s.port, { effort: 'high' }))
  await run(payload(s.port))
  await run(payload(s.port, { effort: '' }))
  await run(payload(s.port, { effort: 'none' }))
  s.server.close()
  assert.deepEqual(JSON.parse(s.seen[0].body).output_config, { effort: 'high' })
  assert.equal('output_config' in JSON.parse(s.seen[1].body), false)
  assert.equal('output_config' in JSON.parse(s.seen[2].body), false)
  assert.deepEqual(JSON.parse(s.seen[3].body).output_config, { effort: 'none' })
})

test('a 400 or 422 that refuses a request with an effort names the effort and how to stop sending it', async () => {
  for (const status of [400, 422]) {
    const s = await serve((req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end('{"error":{"message":"unsupported effort"}}')
    })
    const r = await run(payload(s.port, { effort: 'ultra' }))
    s.server.close()
    const e = failed(r, s.host)
    assert.ok(e.message.startsWith(`${s.host} answered ${status}:`), e.message)
    assert.ok(e.message.endsWith(' (effort "ultra" was sent; /aeth-ext effort auto stops sending it)'), e.message)
  }
})

test('the effort hint is not added without an effort, on a 401 or 500, or on a context overflow', async () => {
  const replies = [
    { status: 400, body: 'bad request', effort: undefined },
    { status: 401, body: 'invalid key', effort: 'high' },
    { status: 500, body: 'boom', effort: 'high' },
    { status: 400, body: '{"error":{"message":"request exceeds the available context size"}}', effort: 'high' },
  ]
  for (const { status, body, effort } of replies) {
    const s = await serve((req, res) => {
      res.writeHead(status, { 'content-type': 'text/plain' })
      res.end(body)
    })
    const r = await run(payload(s.port, { effort }))
    s.server.close()
    const e = failed(r, s.host)
    assert.equal(e.message.includes('/aeth-ext effort auto'), false, e.message)
    if (status === 400 && effort) assert.equal(e.contextExceeded, true)
  }
})

const rsse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const PLUGIN = path.join(__dirname, '..', 'plugins', 'aether-ext')
const R_ITEMS = [
  { type: 'reasoning', id: 'rs_1', encrypted_content: 'ENC1', summary: [] },
  { type: 'message', id: 'msg_1', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Looking.' }] },
  { type: 'function_call', id: 'fc_1', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' },
]
const R_OK = rsse([
  ...R_ITEMS.map((item, i) => ['response.output_item.done', { output_index: i, item }]),
  ['response.completed', { response: { usage: { input_tokens: 90, output_tokens: 10, input_tokens_details: { cached_tokens: 30 } }, output: [] } }],
])
const rok = (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(R_OK) }
const rpayload = (port, extra = {}) => payload(port, {
  url: `http://127.0.0.1:${port}/v1/responses`,
  origin: `http://127.0.0.1:${port}`,
  wire: 'responses',
  model: 'gpt-6.3-astra',
  pluginRoot: PLUGIN,
  ...extra,
})

test('067 R6, R5: la petición Responses lleva Bearer, el cuerpo del contrato y ninguna credencial de Messages', async () => {
  const s = await serve(rok)
  const r = await run(rpayload(s.port, { effort: 'max' }))
  s.server.close()
  assert.equal(r.code, 0)
  const req = s.seen[0]
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/v1/responses')
  assert.equal(req.headers.authorization, `Bearer ${KEY}`)
  assert.equal(req.headers['x-api-key'], undefined)
  assert.equal(req.headers['anthropic-version'], undefined)
  const body = JSON.parse(req.body)
  assert.deepEqual(Object.keys(body).sort(), ['include', 'input', 'instructions', 'model', 'reasoning', 'store', 'stream', 'tools'])
  assert.equal(body.store, false)
  assert.deepEqual(body.reasoning, { effort: 'max' })
  assert.deepEqual(body.include, ['reasoning.encrypted_content'])
  assert.equal(body.instructions, 'SYS')
  assert.deepEqual(body.input, [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }])
  assert.ok(body.tools.every((t) => t.type === 'function' && 'parameters' in t && t.strict === false))
  for (const bad of ['max_output_tokens', 'max_tokens', 'output_config']) assert.equal(req.body.includes(bad), false, bad)
})

test('067 R19: auto no envía esfuerzo en Responses', async () => {
  const s = await serve(rok)
  await run(rpayload(s.port))
  s.server.close()
  assert.deepEqual(JSON.parse(s.seen[0].body).reasoning, {})
})

test('067 R1, R3: el estado va en una línea state antes de final, y final no lleva items', async () => {
  const s = await serve(rok)
  const r = await run(rpayload(s.port))
  s.server.close()
  const kinds = r.lines.map((l) => l.kind)
  assert.deepEqual(kinds.slice(-3), ['stop', 'state', 'final'])
  assert.deepEqual(r.lines.find((l) => l.kind === 'state').items, R_ITEMS)
  const final = r.lines.find((l) => l.kind === 'final')
  assert.equal('items' in final, false)
  assert.equal(final.stopReason, 'tool_use')
  assert.deepEqual(final.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
  assert.deepEqual(final.usage, { input_tokens: 60, cache_read_input_tokens: 30, cache_creation_input_tokens: 0, output_tokens: 10 })
  assert.equal(r.lines.filter((l) => l.kind === 'state').length, 1)
})

test('067 R1: el estado opaco de payload.opaque entra en input, en su sitio', async () => {
  const s = await serve(rok)
  const messages = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }] },
  ]
  await run(rpayload(s.port, { messages, opaque: [{ index: 1, items: R_ITEMS }] }))
  s.server.close()
  const input = JSON.parse(s.seen[0].body).input
  assert.deepEqual(input.slice(1, 4), R_ITEMS)
  assert.deepEqual(input[4], { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' })
})

test('067 R5: un origen distinto del configurado no recibe la clave ni nada', async () => {
  const s = await serve(rok)
  const r = await run(rpayload(s.port, { origin: 'http://127.0.0.1:9' }))
  s.server.close()
  assert.equal(s.seen.length, 0)
  failed(r, '127.0.0.1')
})

test('067 R5: un 401 da una sola línea de error sin la clave; un corte tras enviar no repite la petición', async () => {
  const denied = await serve((req, res) => { res.writeHead(401); res.end(`bad key ${KEY}`) })
  const a = await run(rpayload(denied.port))
  denied.server.close()
  assert.equal(denied.seen.length, 1)
  failed(a, '127.0.0.1')
  const cut = await serve((req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(rsse([['response.output_item.done', { output_index: 0, item: R_ITEMS[2] }]])); res.destroy() })
  const b = await run(rpayload(cut.port))
  cut.server.close()
  assert.equal(cut.seen.length, 1)
  assert.equal(b.lines.some((l) => l.kind === 'final' || l.kind === 'state'), false)
  assert.equal(b.lines.filter((l) => l.kind === 'error').length, 1)
})

test('067 R17, R18: imágenes compatibles y texto de documentos llegan; los formatos no enviables dan un notice y el mismo aviso en la petición', async () => {
  const s = await serve(rok)
  const messages = [{ role: 'user', content: [
    { type: 'text', text: 'see' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'document', title: 'n', source: { type: 'text', media_type: 'text/plain', data: 'BODY' } },
    { type: 'document', title: 'spec.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBER' } },
  ] }]
  const r = await run(rpayload(s.port, { messages }))
  s.server.close()
  const NOTICE = '[aether-ext notice: the document "spec.pdf" (application/pdf) was not sent: only text documents reach this model.]'
  const content = JSON.parse(s.seen[0].body).input[0].content
  assert.ok(content.some((c) => c.type === 'input_image' && c.image_url === 'data:image/png;base64,AAAA'))
  assert.ok(content.some((c) => c.text === 'BODY'))
  assert.ok(content.some((c) => c.text === NOTICE))
  assert.deepEqual(r.lines.filter((l) => l.kind === 'notice'), [{ kind: 'notice', text: NOTICE }])
})

test('067 R13: un 400 «prompt is too long» en Responses marca contextExceeded, con una sola petición', async () => {
  const s = await serve((req, res) => { res.writeHead(400); res.end('{"error":{"message":"prompt is too long"}}') })
  const r = await run(rpayload(s.port))
  s.server.close()
  assert.equal(s.seen.length, 1)
  const errors = r.lines.filter((l) => l.kind === 'error')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].contextExceeded, true)
})

test('331: un desborde de contexto dentro de un flujo 200 de Responses se marca como el de un 400; Messages conserva su criterio', async () => {
  const message = 'prompt is too long: 300000 tokens > 272000 maximum'
  const reply = (text) => (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(text)
  }
  for (const event of [['response.failed', { response: { error: { message } } }], ['error', { error: { message } }]]) {
    const s = await serve(reply(rsse([event])))
    const e = failed(await run(rpayload(s.port)), s.host)
    s.server.close()
    assert.equal(e.message, `${s.host}: ${message}`)
    assert.equal(e.contextExceeded, true, event[0])
  }
  const other = await serve(reply(rsse([['response.failed', { response: { error: { message: 'overloaded' } } }]])))
  assert.equal(failed(await run(rpayload(other.port)), other.host).contextExceeded, undefined)
  other.server.close()
  const messages = await serve(reply(sse([['error', { error: { message } }]])))
  assert.equal(failed(await run(payload(messages.port)), messages.host).contextExceeded, undefined)
  messages.server.close()
})

test('395: si las reglas del modelo no dan imágenes, el aviso del hijo y la petición dicen la capacidad y el tipo de la URL', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-rules-'))
  fs.mkdirSync(path.join(root, 'config'))
  fs.writeFileSync(path.join(root, 'config', 'sanitize.json'), '{"models":{}}')
  const s = await serve(rok)
  const image = { type: 'image', source: { type: 'url', url: 'https://x.test/y.png' } }
  const r = await run(rpayload(s.port, { pluginRoot: root, messages: [{ role: 'user', content: [image] }] }))
  s.server.close()
  const NOTICE = '[aether-ext notice: an image of type image/png was not sent: this model does not receive images.]'
  assert.deepEqual(r.lines.filter((l) => l.kind === 'notice'), [{ kind: 'notice', text: NOTICE }])
  assert.deepEqual(JSON.parse(s.seen[0].body).input[0].content, [{ type: 'input_text', text: NOTICE }])
})

test('067 R17: config/sanitize.json deja pasar las imágenes de gpt-6.3-astra', () => {
  const table = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'config', 'sanitize.json'), 'utf8'))
  assert.equal(table.models['gpt-6.3-astra'].images, true)
  assert.equal(table.models['gemini-4-neon-xhigh'].images, true)
})

test('067 R17, R22: Astra solo envía imágenes por Responses; Gemini las conserva en Messages', async (t) => {
  const s = await serve(ok)
  t.after(() => s.server.close())
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
  const messages = [
    { role: 'user', content: [image] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [image] }] },
  ]
  for (const model of ['gpt-6.3-astra', 'gemini-4-neon-xhigh']) {
    const r = await run(payload(s.port, { model, messages, pluginRoot: PLUGIN, wire: 'messages' }))
    assert.equal(r.code, 0)
    const sent = JSON.parse(s.seen.at(-1).body).messages
    for (const block of [sent[0].content[0], sent[1].content[0].content[0]]) {
      if (model === 'gpt-6.3-astra') assert.match(block.text, /Image omitted/)
      else assert.deepEqual(block, image)
    }
  }
})

test('067 R22: sin wire, la petición sigue siendo la de Messages', async () => {
  const s = await serve(ok)
  await run(payload(s.port, { wire: 'messages' }))
  s.server.close()
  assert.equal(s.seen[0].headers['x-api-key'], KEY)
  assert.equal(s.seen[0].headers.authorization, undefined)
  assert.equal(s.seen[0].headers['anthropic-version'], '2023-06-01')
})

test('067 R22: la identidad de Claude del historial se reescribe también en Responses', async () => {
  const s = await serve(rok)
  const messages = [{ role: 'user', content: [
    { type: 'text', text: 'You are powered by the model named Sonnet 5.5. The exact model ID is claude-sonnet-5-5.' },
  ] }]
  await run(rpayload(s.port, { messages }))
  s.server.close()
  const text = JSON.parse(s.seen[0].body).input[0].content[0].text
  assert.equal(text, 'You are powered by the model gpt-6.3-astra.')
})

test('067 R13, R22: «prompt is too long» solo se reconoce en Responses; Messages conserva su criterio', async () => {
  const s = await serve((req, res) => { res.writeHead(400); res.end('{"error":{"message":"prompt is too long"}}') })
  const r = await run(payload(s.port))
  s.server.close()
  assert.equal(r.lines.filter((l) => l.kind === 'error')[0].contextExceeded, undefined)
})

test('067: Responses emite texto ordenado y acepta el terminal sin salto final', async (t) => {
  const first = { type: 'message', id: 'first', content: [{ type: 'output_text', text: 'AB' }, { type: 'output_text', text: 'C' }] }
  const last = { type: 'message', id: 'last', content: [{ type: 'refusal', refusal: 'No.' }] }
  const wire = rsse([
    ['response.refusal.delta', { output_index: 1, content_index: 0, delta: 'No.' }],
    ['response.output_item.done', { output_index: 1, item: last }],
    ['response.output_text.delta', { output_index: 0, content_index: 0, delta: 'A' }],
    ['response.output_text.delta', { output_index: 0, content_index: 1, delta: 'C' }],
    ['response.done', { response: { status: 'completed', output: [first, last] } }],
  ]).trimEnd()
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(wire.slice(0, -9))
    res.end(wire.slice(-9))
  })
  t.after(() => s.server.close())
  const r = await run(rpayload(s.port))
  assert.equal(r.code, 0)
  assert.equal(r.lines.find((line) => line.kind === 'final').answer, 'ABCNo.')
  assert.equal(r.lines.filter((line) => line.kind === 'text').map((line) => line.text).join(''), 'ABCNo.')
  assert.deepEqual(r.lines.find((line) => line.kind === 'state').items, [first, last])
})

test('067: un terminal cancelado sin separador no emite stop, state ni final', async (t) => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(rsse([
      ['response.output_item.done', { output_index: 0, item: R_ITEMS[1] }],
      ['response.completed', { response: { status: 'cancelled' } }],
    ]).trimEnd())
  })
  t.after(() => s.server.close())
  const r = await run(rpayload(s.port))
  assert.match(failed(r, s.host).message, /response cancelled/)
  assert.equal(r.lines.some((line) => ['stop', 'state', 'final'].includes(line.kind)), false)
})


test('ToolSearch reference reaches the Responses endpoint', async (t) => {
  const s = await serve(rok)
  t.after(() => s.server.close())
  const messages = [
    { role: 'assistant', content: [{ type: 'tool_use', id: 'search', name: 'ToolSearch', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'search', content: [{ type: 'tool_reference', tool_name: 'Read' }] }] },
  ]
  await run(rpayload(s.port, { messages }))
  assert.deepEqual(JSON.parse(s.seen[0].body).input[1], { type: 'function_call_output', call_id: 'search', output: 'Tool loaded: Read' })
})
