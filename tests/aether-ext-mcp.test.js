'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const PLUGIN_ROOT = path.join(__dirname, '..', 'plugins', 'aether-ext')
const MCP_FILE = path.join(PLUGIN_ROOT, 'hooks', 'mcp.mjs')
const PROTOCOL_FILE = path.join(PLUGIN_ROOT, 'hooks', 'protocol.mjs')

const loadMcp = () => import(pathToFileURL(MCP_FILE).href)
const loadProtocol = () => import(pathToFileURL(PROTOCOL_FILE).href)
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ext-mcp-'))

function writeFakeStdioServer(dir, { framing = 'ndjson', paginate = false, delayMs = 0 } = {}) {
  const script = path.join(dir, 'fake-mcp.js')
  const code = `
const framing = ${JSON.stringify(framing)};
const paginate = ${JSON.stringify(paginate)};
const delayMs = ${JSON.stringify(delayMs)};
function send(obj) {
  const json = JSON.stringify(obj);
  if (framing === 'lsp') {
    process.stdout.write('Content-Length: ' + Buffer.byteLength(json) + '\\r\\n\\r\\n' + json);
  } else {
    process.stdout.write(json + '\\n');
  }
}
if (framing === 'ndjson') process.stdout.write('startup banner not json\\n');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\\n')) !== -1) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      setTimeout(() => send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0' } } }), delayMs);
    } else if (msg.method === 'tools/list') {
      const cursor = msg.params && msg.params.cursor;
      if (paginate && !cursor) {
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [{ name: 'open_binary', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }],
            nextCursor: 'page-2',
          },
        });
      } else if (paginate && cursor === 'page-2') {
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [{ name: 'read_bytes', inputSchema: { type: 'object', properties: { address: { type: 'string' }, length: { type: 'integer' } }, required: ['address'] } }],
          },
        });
      } else {
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [
              { name: 'open_binary', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
              { name: 'ping.now', inputSchema: { type: 'object' } },
            ],
          },
        });
      }
    }
  }
});
`
  fs.writeFileSync(script, code)
  return script
}

test('parseMcpServer extracts the server segment from Claude Code MCP tool names', async () => {
  const { parseMcpServer } = await loadProtocol()
  assert.equal(parseMcpServer('mcp__rea__open_binary'), 'rea')
  assert.equal(parseMcpServer('mcp__plugin_foo_bar__ping'), 'plugin_foo_bar')
  assert.equal(parseMcpServer('mcp__rea__a__b'), 'rea')
  assert.equal(parseMcpServer('Bash'), null)
  assert.equal(parseMcpServer('mcp____tool'), null)
  assert.equal(parseMcpServer('mcp__srv__'), null)
  assert.equal(parseMcpServer('mcp__only'), null)
})

test('expandEnv expands ${VAR} and ${VAR:-default} safely', async () => {
  const { expandEnv } = await loadMcp()
  const env = { A: 'alpha', EMPTY: '' }
  assert.equal(expandEnv('${A}/bin', env), 'alpha/bin')
  assert.equal(expandEnv('${MISSING:-fallback}', env), 'fallback')
  assert.equal(expandEnv('${EMPTY:-fallback}', env), 'fallback')
  assert.equal(expandEnv('${MISSING}', env), '')
})

test('loadMcpServerConfigs resolves plugin, user, project .mcp.json and local overrides in precedence order', async () => {
  const { loadMcpServerConfigs } = await loadMcp()
  const base = tmp()
  const home = path.join(base, 'home')
  const configDir = path.join(home, '.claude')
  const pluginDir = path.join(configDir, 'plugins', 'cache', 'mkt', 'my-plug', '1.0.0')
  const root = path.join(base, 'repo')
  const sub = path.join(root, 'packages', 'app')
  fs.mkdirSync(path.join(pluginDir, '.claude-plugin'), { recursive: true })
  fs.mkdirSync(sub, { recursive: true })

  fs.writeFileSync(
    path.join(configDir, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: { 'my-plug@mkt': [{ installPath: pluginDir }] } }),
  )
  fs.writeFileSync(
    path.join(pluginDir, '.mcp.json'),
    JSON.stringify({ mcpServers: { bus: { command: '${CLAUDE_PLUGIN_ROOT}/bin/bus', args: ['serve'] } } }),
  )
  fs.writeFileSync(
    path.join(home, '.claude.json'),
    JSON.stringify({
      mcpServers: {
        shared: { command: '/usr/bin/user-shared' },
        localwin: { command: '/usr/bin/user-local' },
      },
      projects: {
        [sub]: {
          mcpServers: {
            localwin: { command: '/usr/bin/project-local-override' },
          },
        },
      },
    }),
  )
  fs.writeFileSync(
    path.join(root, '.mcp.json'),
    JSON.stringify({
      mcpServers: {
        rea: { command: '${BIN_DIR:-/opt}/rea', args: ['mcp'] },
        shared: { command: '/usr/bin/project-shared' },
        localwin: { command: '/usr/bin/project-mcp-json' },
      },
    }),
  )

  const configs = loadMcpServerConfigs({ cwd: sub, root, home, configDir, env: { BIN_DIR: '/srv' } })
  assert.equal(configs.get('plugin_my-plug_bus').command, `${pluginDir}/bin/bus`)
  assert.equal(configs.get('rea').command, '/srv/rea')
  assert.equal(configs.get('shared').command, '/usr/bin/project-shared')
  assert.equal(configs.get('localwin').command, '/usr/bin/project-local-override')
})

test('discoverMcpSchemas queries stdio MCP servers with pagination, LSP framing, and schema sanitization', async () => {
  const { discoverMcpSchemas } = await loadMcp()
  const dir = tmp()
  const pagedScript = writeFakeStdioServer(dir, { framing: 'ndjson', paginate: true })
  const lspDir = tmp()
  const lspScript = writeFakeStdioServer(lspDir, { framing: 'lsp', paginate: false })
  fs.writeFileSync(
    path.join(dir, '.mcp.json'),
    JSON.stringify({
      mcpServers: {
        rea: { command: process.execPath, args: [pagedScript] },
        lsp: { command: process.execPath, args: [lspScript] },
      },
    }),
  )

  const { schemas, probed } = await discoverMcpSchemas({ servers: ['rea', 'lsp', 'missing'], cwd: dir, home: tmp(), timeoutMs: 4000 })
  assert.deepEqual(probed, ['rea', 'lsp', 'missing'])
  assert.deepEqual(schemas.mcp__rea__open_binary.required, ['path'])
  assert.equal(schemas.mcp__rea__open_binary.properties.path.type, 'string')
  assert.deepEqual(schemas.mcp__rea__read_bytes.required, ['address'])
  assert.equal(schemas.mcp__rea__read_bytes.properties.length.type, 'integer')
  assert.deepEqual(schemas.mcp__lsp__open_binary.required, ['path'])
  // Normalized tool name ("ping.now" -> "ping_now") and guaranteed properties: {} for empty objects.
  assert.deepEqual(schemas.mcp__lsp__ping_now, { type: 'object', properties: {} })
})

test('queryStdioServer fails soft on timeout without hanging', async () => {
  const { queryStdioServer } = await loadMcp()
  const dir = tmp()
  const slow = writeFakeStdioServer(dir, { delayMs: 5000 })
  const t0 = Date.now()
  const tools = await queryStdioServer({ command: process.execPath, args: [slow] }, { cwd: dir, timeoutMs: 250 })
  assert.deepEqual(tools, [])
  assert.ok(Date.now() - t0 < 2500, 'timeout returned promptly')
})

test('discoverMcpSchemas queries Streamable HTTP MCP servers with JSON, SSE, session id and pagination', async () => {
  const { discoverMcpSchemas } = await loadMcp()
  const seenSessions = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (req.headers['mcp-session-id']) seenSessions.push(req.headers['mcp-session-id'])
      if (body.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-42' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } } }))
      } else if (body.method === 'notifications/initialized') {
        res.writeHead(202)
        res.end()
      } else if (body.method === 'tools/list') {
        const cursor = body.params && body.params.cursor
        if (!cursor) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          const payload = JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              tools: [{ name: 'search_docs', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }],
              nextCursor: 'p2',
            },
          })
          res.end(`event: message\ndata: ${payload}\n\n`)
        } else {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              tools: [{ name: 'fetch_item', inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] } }],
            },
          }))
        }
      }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const dir = tmp()
  fs.writeFileSync(
    path.join(dir, '.mcp.json'),
    JSON.stringify({ mcpServers: { docs: { type: 'http', url: `http://127.0.0.1:${port}/mcp` } } }),
  )

  const { schemas } = await discoverMcpSchemas({ servers: ['docs'], cwd: dir, home: tmp(), timeoutMs: 4000 })
  server.close()

  assert.ok(seenSessions.includes('sess-42'))
  assert.deepEqual(schemas.mcp__docs__search_docs.required, ['query'])
  assert.deepEqual(schemas.mcp__docs__fetch_item.required, ['id'])
})

test('mcp.mjs CLI reads stdin JSON, prints one NDJSON schemas line, and writes no files', async () => {
  const dir = tmp()
  const home = tmp()
  const script = writeFakeStdioServer(dir)
  fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { rea: { command: process.execPath, args: [script] } } }))

  const out = await new Promise((resolve) => {
    const child = cp.spawn(process.execPath, [MCP_FILE], { cwd: home, env: { PATH: process.env.PATH, HOME: home, TMPDIR: home } })
    let stdout = ''
    child.stdout.on('data', (c) => (stdout += c))
    child.stdin.end(JSON.stringify({ servers: ['rea'], cwd: dir, home, timeoutMs: 4000 }))
    child.on('close', (code) => resolve({ code, lines: stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }))
  })

  assert.equal(out.code, 0)
  assert.equal(out.lines.length, 1)
  assert.equal(out.lines[0].kind, 'schemas')
  assert.deepEqual(out.lines[0].schemas.mcp__rea__open_binary.required, ['path'])
  assert.deepEqual(fs.readdirSync(home), [])
})
