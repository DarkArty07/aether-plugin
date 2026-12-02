'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const FILE = path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'schemas.mjs')
const load = () => import(pathToFileURL(FILE).href)

const TOOLS = `declare module 'claude-code' {
  interface BuiltinToolInputs {
    Bash: {
      /** The command to run */
      command: string
      timeout?: number
      mode?: "plain" | "login"
    }
    Empty: {}
  }
}
`
const MCP = `declare module 'claude-code' {
  interface McpToolInputs {
    "mcp__srv__ask": {
      question: string
      limit?: number
    }
  }
}
`

function types(root, tools, mcp) {
  fs.mkdirSync(path.join(root, '.claude-plugin', 'types', 'claude-code-tools'), { recursive: true })
  fs.writeFileSync(path.join(root, '.claude-plugin', 'types', 'claude-code-tools', 'index.d.ts'), tools)
  if (mcp) {
    fs.mkdirSync(path.join(root, '.claude-plugin', 'types', 'claude-code-mcp'), { recursive: true })
    fs.writeFileSync(path.join(root, '.claude-plugin', 'types', 'claude-code-mcp', 'index.d.ts'), mcp)
  }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ext-schemas-'))
const files = (dir) => fs.readdirSync(dir, { recursive: true }).sort()

test('the tool types of the plugin itself become JSON Schemas, with required and enums', async () => {
  const { loadToolSchemas } = await load()
  const root = tmp()
  types(root, TOOLS, MCP)
  const schemas = loadToolSchemas(root, '')
  const bash = schemas.get('Bash')
  assert.equal(bash.type, 'object')
  assert.deepEqual(bash.required, ['command'])
  assert.equal(bash.properties.command.type, 'string')
  assert.equal(bash.properties.timeout.type, 'number')
  assert.deepEqual(bash.properties.mode, { type: 'string', enum: ['plain', 'login'] })
  assert.equal(schemas.get('Empty').type, 'object')
  assert.deepEqual(schemas.get('mcp__srv__ask').required, ['question'])
})

test('without its own types the newest generated types of another plugin in the cache are used', async () => {
  const { loadToolSchemas } = await load()
  const config = tmp()
  const old = path.join(config, 'plugins', 'cache', 'mkt', 'other', '1.0.0')
  const fresh = path.join(config, 'plugins', 'cache', 'mkt', 'third', '2.0.0')
  types(old, TOOLS.replace('Bash', 'OldTool'))
  types(fresh, TOOLS.replace('Bash', 'NewTool'))
  const past = new Date(Date.now() - 86400000)
  fs.utimesSync(path.join(old, '.claude-plugin', 'types', 'claude-code-tools', 'index.d.ts'), past, past)
  const schemas = loadToolSchemas(path.join(tmp(), 'no-types'), config)
  assert.ok(schemas.has('NewTool'))
  assert.equal(schemas.has('OldTool'), false)
})

test('with no types anywhere only ToolSearch has a schema', async () => {
  const { loadToolSchemas } = await load()
  const schemas = loadToolSchemas(tmp(), tmp())
  assert.deepEqual([...schemas.keys()], ['ToolSearch'])
  assert.deepEqual(schemas.get('ToolSearch').required, ['query'])
  assert.equal(schemas.get('Bash'), undefined)
  assert.doesNotThrow(() => loadToolSchemas('', ''))
})

test('reading the types writes nothing', async () => {
  const { loadToolSchemas } = await load()
  const root = tmp()
  const config = tmp()
  types(root, TOOLS, MCP)
  const before = [files(root), files(config)]
  loadToolSchemas(root, config)
  assert.deepEqual([files(root), files(config)], before)
})

test('the source names no machine path and no cache file', () => {
  const source = fs.readFileSync(FILE, 'utf8')
  assert.doesNotMatch(source, /\/home\/|claude-aether|mcp-schemas|homedir/)
  assert.doesNotMatch(source, /router/i)
})
