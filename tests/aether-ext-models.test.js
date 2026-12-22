'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const MODELS = path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'models.mjs')
const KEY = 'sk-ext-secret-123'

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

function run(input, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-models-'))
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [MODELS], { cwd: home, env: { PATH: process.env.PATH, HOME: home, TMPDIR: home, ...env } })
    let out = ''
    child.stdout.on('data', (c) => (out += c))
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input))
    child.on('close', (code) => resolve({ code, home, raw: out, lines: out.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }))
  })
}

function assertFailedCleanly(r, { leaks = [KEY, '/v1/messages', '/v1/models', 'secretquery'] } = {}) {
  assert.equal(r.code, 1)
  assert.equal(r.lines.length, 1, r.raw)
  assert.equal(r.lines[0].kind, 'error')
  for (const leak of leaks) assert.ok(!r.raw.includes(leak), `leaked ${leak} in ${r.raw}`)
  return r.lines[0]
}

test('key arrives in x-api-key and authorization: Bearer, and no Anthropic env credential leaks', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'm1', context_length: 128000 }, { id: 'm2' }] }))
  })
  const r = await run(
    { url: `http://${s.host}/v1/messages?q=secretquery`, key: KEY },
    { ANTHROPIC_API_KEY: 'sk-ant-AAA', ANTHROPIC_AUTH_TOKEN: 'tok-BBB', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-CCC' },
  )
  s.server.close()
  assert.equal(r.code, 0)
  assert.equal(r.lines.length, 1)
  assert.deepEqual(r.lines[0], { kind: 'models', models: [{ id: 'm1', context_length: 128000 }, { id: 'm2' }] })
  assert.equal(s.seen[0].method, 'GET')
  assert.equal(s.seen[0].url, '/v1/models?q=secretquery')
  assert.equal(s.seen[0].headers['x-api-key'], KEY)
  assert.equal(s.seen[0].headers.authorization, `Bearer ${KEY}`)
  const headersStr = JSON.stringify(s.seen[0].headers)
  for (const secret of ['sk-ant-AAA', 'tok-BBB', 'oauth-CCC']) assert.ok(!headersStr.includes(secret), secret)
})

test('redirect: a 302 to a second server does not contact the second server and leaks nothing', async () => {
  const second = await serve((req, res) => {
    res.writeHead(200)
    res.end('{"data":[{"id":"should-not-see"}]}')
  })
  const first = await serve((req, res) => {
    res.writeHead(302, { location: `http://${second.host}/steal?k=${KEY}&q=secretquery` })
    res.end()
  })
  const r = await run({ url: `http://${first.host}/v1/messages?q=secretquery`, key: KEY })
  first.server.close()
  second.server.close()
  assert.equal(second.seen.length, 0)
  const err = assertFailedCleanly(r)
  assert.match(err.message, /redirect/i)
})

test('origin: a path starting with // asks the first server, keeps query and trims trailing slash', async () => {
  const second = await serve((req, res) => {
    res.writeHead(200)
    res.end('{"data":[{"id":"wrong-host"}]}')
  })
  const first = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"data":[{"id":"right-host"}]}')
  })
  const r = await run({ url: `http://${first.host}//${second.host}/v1/messages///?q=secretquery#frag`, key: KEY })
  first.server.close()
  second.server.close()
  assert.equal(r.code, 0)
  assert.equal(second.seen.length, 0)
  assert.equal(first.seen.length, 1)
  assert.equal(first.seen[0].url, `//${second.host}/v1/models?q=secretquery`)
  assert.deepEqual(r.lines[0], { kind: 'models', models: [{ id: 'right-host' }] })
})

test('timeout: a server that never answers fails under a lowered timeoutMs', async () => {
  const sockets = new Set()
  const server = http.createServer((req) => {
    sockets.add(req.socket)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${server.address().port}`
  const r = await run({ url: `http://${host}/v1/messages`, key: KEY, timeoutMs: 80 })
  for (const sock of sockets) sock.destroy()
  server.close()
  const err = assertFailedCleanly(r)
  assert.match(err.message, /timed out|timeout/i)
})

test('cap: an answer over 2 MB under the default limit ends in an error', async () => {
  const big = 'x'.repeat(2 * 1024 * 1024 + 512)
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(`{"data":[{"id":"m1","pad":"${big}"}]}`)
  })
  const r = await run({ url: `http://${s.host}/v1/messages`, key: KEY, maxBytes: 10 * 1024 * 1024 })
  s.server.close()
  const err = assertFailedCleanly(r)
  assert.match(err.message, /2 MB|too large|exceeded/i)
})

test('401 echoing key, path and query leaks none of them, and 404 reports status without body', async () => {
  const s401 = await serve((req, res) => {
    res.writeHead(401, { 'content-type': 'text/plain' })
    res.end(`bad key ${KEY} at /v1/models?q=secretquery`)
  })
  const r401 = await run({ url: `http://${s401.host}/v1/messages?q=secretquery`, key: KEY })
  s401.server.close()
  const e401 = assertFailedCleanly(r401)
  assert.match(e401.message, /401/)

  const s404 = await serve((req, res) => {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('SECRET_BODY_SHOULD_NOT_APPEAR')
  })
  const r404 = await run({ url: `http://${s404.host}/v1/messages`, key: KEY })
  s404.server.close()
  const e404 = assertFailedCleanly(r404, { leaks: ['SECRET_BODY_SHOULD_NOT_APPEAR', KEY, '/v1/messages', '/v1/models'] })
  assert.match(e404.message, /404/)
})

test('refused connection, path without /messages, non-JSON, missing data, and no usable id', async () => {
  // Refused connection on a closed port
  const probe = await serve(() => {})
  const closedHost = probe.host
  await new Promise((resolve) => probe.server.close(resolve))
  const rConn = await run({ url: `http://${closedHost}/v1/messages?q=secretquery`, key: KEY })
  assertFailedCleanly(rConn)

  // Path without /messages makes no request
  const s = await serve(() => {})
  const rPath = await run({ url: `http://${s.host}/v1/chat/completions`, key: KEY })
  s.server.close()
  assert.equal(s.seen.length, 0)
  assertFailedCleanly(rPath, { leaks: [KEY, '/v1/chat/completions'] })

  // Not JSON
  const sNotJson = await serve((req, res) => { res.writeHead(200); res.end('<html>oops</html>') })
  const rNotJson = await run({ url: `http://${sNotJson.host}/v1/messages`, key: KEY })
  sNotJson.server.close()
  assertFailedCleanly(rNotJson)

  // No data array
  const sNoData = await serve((req, res) => { res.writeHead(200); res.end('{"models":[]}') })
  const rNoData = await run({ url: `http://${sNoData.host}/v1/messages`, key: KEY })
  sNoData.server.close()
  assertFailedCleanly(rNoData)

  // No usable id
  const sEmpty = await serve((req, res) => { res.writeHead(200); res.end('{"data":[{"id":"bad id"}]}') })
  const rEmpty = await run({ url: `http://${sEmpty.host}/v1/messages`, key: KEY })
  sEmpty.server.close()
  assertFailedCleanly(rEmpty)
})

test('R45: fetchModels fails at once when a 200 answer is cut before it completes', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': 4096 })
    res.write('{"data":[{"id":"m1"')
    setTimeout(() => req.socket.destroy(), 20)
  })
  const started = Date.now()
  const r = await run({ url: `http://${s.host}/v1/messages`, key: KEY })
  const elapsed = Date.now() - started
  s.server.close()
  const err = assertFailedCleanly(r)
  assert.ok(elapsed < 5000, `the cut answer took ${elapsed} ms; it should fail at once, not at the timeout`)
  assert.match(err.message, /cut|closed|connection/i)
})

// Node da a una respuesta cortada un error además de su cierre, y con el error basta para que el lector termine: la
// prueba de arriba pasa sin la guarda del cierre. Esta precarga calla ese error en el hijo y deja solo el cierre.
function silentCut() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ext-silent-cut-')), 'preload.cjs')
  fs.writeFileSync(file, `'use strict'
const { IncomingMessage } = require('node:http')
const emit = IncomingMessage.prototype.emit
IncomingMessage.prototype.emit = function (name, ...args) {
  return name === 'error' ? false : emit.call(this, name, ...args)
}
`)
  return { NODE_OPTIONS: `--require "${file}"` }
}

test('333: una respuesta 200 cortada que no da error de flujo falla por su cierre, sin esperar al límite de tiempo', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': 4096 })
    res.write('{"data":[{"id":"m1"')
    setTimeout(() => req.socket.destroy(), 20)
  })
  const r = await run({ url: `http://${s.host}/v1/messages`, key: KEY, timeoutMs: 3000 }, silentCut())
  s.server.close()
  assert.equal(assertFailedCleanly(r).message, 'endpoint closed the model list before its end')
})

test('331: el usuario y la contraseña de la URL no se envían al pedir la lista de modelos, con clave o sin ella', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"data":[{"id":"m1"}]}')
  })
  const url = `http://ext-user:ext-pass@${s.host}/v1/messages`
  const open = await run({ url })
  const keyed = await run({ url, key: KEY })
  s.server.close()
  for (const r of [open, keyed]) assert.deepEqual(r.lines, [{ kind: 'models', models: [{ id: 'm1' }] }])
  assert.equal(s.seen[0].headers.authorization, undefined)
  assert.equal(s.seen[1].headers.authorization, `Bearer ${KEY}`)
})

test('067 R6: el hijo de modelos entrega owned_by de cada fila', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'gpt-6.3-astra', owned_by: 'aether-router', context_length: 872000 }, { id: 'm2' }] }))
  })
  const r = await run({ url: `http://${s.host}/v1/messages`, key: KEY })
  s.server.close()
  assert.deepEqual(r.lines, [{ kind: 'models', models: [{ id: 'gpt-6.3-astra', context_length: 872000, owned_by: 'aether-router' }, { id: 'm2' }] }])
})

for (const status of [302, 404]) {
  test('a ' + status + ' with an unfinished body releases the model reader (#423)', async (t) => {
    let expired = false
    const s = await serve((req, res) => {
      res.writeHead(status, { 'content-type': 'text/plain' })
      res.write(KEY)
      const stop = setTimeout(() => {
        expired = true
        res.destroy()
      }, 3000)
      res.once('close', () => clearTimeout(stop))
    })
    t.after(() => s.server.close())
    const result = await run({ url: 'http://' + s.host + '/v1/messages', key: KEY, timeoutMs: 500 })
    assert.match(assertFailedCleanly(result).message, new RegExp(String(status)))
    assert.equal(expired, false, 'the client should close the socket before the server gives up')
  })
}
