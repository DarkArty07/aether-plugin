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

test('with no types anywhere the builtin tools still have properties and required (issue 337)', async () => {
  const { loadToolSchemas } = await load()
  const schemas = loadToolSchemas(tmp(), tmp())
  const expect = {
    Bash: ['command'],
    Read: ['file_path'],
    Edit: ['file_path', 'old_string', 'new_string'],
    Write: ['file_path', 'content'],
    Grep: ['pattern'],
    Glob: ['pattern'],
    ToolSearch: ['query'],
    ReadMcpResourceTool: ['server', 'uri'],
    ReadMcpResourceDirTool: ['server', 'uri'],
    TodoWrite: ['todos'],
    TaskCreate: ['subject', 'description'],
    TaskUpdate: ['taskId'],
    TaskGet: ['taskId'],
  }
  for (const [name, required] of Object.entries(expect)) {
    const schema = schemas.get(name)
    assert.equal(schema.type, 'object', name)
    assert.ok(schema.properties && typeof schema.properties === 'object', `${name} has properties`)
    assert.deepEqual(schema.required, required, name)
    for (const key of required) assert.ok(key in schema.properties, `${name}.${key}`)
  }
  assert.equal(schemas.get('ListMcpResourcesTool').properties.server.type, 'string')
  assert.equal(schemas.get('Workflow').properties.scriptPath.type, 'string')
  assert.deepEqual(schemas.get('TaskList'), { type: 'object', properties: {} })
  assert.equal(schemas.get('Bash').properties.run_in_background.type, 'boolean')
  assert.equal(schemas.get('Grep').properties['-A'].type, 'number')
  assert.deepEqual(schemas.get('EnterPlanMode'), { type: 'object', properties: {} })
  assert.equal(schemas.get('Unknown'), undefined)
  assert.doesNotThrow(() => loadToolSchemas('', ''))
})

test('the builtin fallback is copied per call, so no caller can change another', async () => {
  const { loadToolSchemas } = await load()
  const first = loadToolSchemas(tmp(), tmp())
  first.get('Bash').properties.command.type = 'number'
  first.get('Bash').required.push('extra')
  const second = loadToolSchemas(tmp(), tmp())
  assert.equal(second.get('Bash').properties.command.type, 'string')
  assert.deepEqual(second.get('Bash').required, ['command'])
})

test('a generated builtin type overrides the builtin fallback of the same tool', async () => {
  const { loadToolSchemas } = await load()
  const root = tmp()
  types(root, TOOLS, MCP)
  const bash = loadToolSchemas(root, '').get('Bash')
  assert.deepEqual(Object.keys(bash.properties).sort(), ['command', 'mode', 'timeout'])
  assert.equal('description' in bash.properties, false)
  assert.deepEqual(bash.required, ['command'])
  assert.equal(loadToolSchemas(root, '').get('Read').required[0], 'file_path')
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

test('067 R8: Agent.isolation admite ausencia, worktree y remote, y no es obligatorio', async () => {
  const { BUILTIN_TOOL_SCHEMAS } = await load()
  const agent = BUILTIN_TOOL_SCHEMAS.Agent
  assert.deepEqual(agent.properties.isolation, { type: 'string', enum: ['worktree', 'remote'] })
  assert.deepEqual(agent.required, ['description', 'prompt'])
})

test('067 R8: en tipos de builtins una unión con undefined no se vuelve {} y los opcionales con ? siguen fuera de required', async () => {
  const { tsTypeToJsonSchema, loadToolSchemas } = await load()
  assert.deepEqual(tsTypeToJsonSchema('"worktree" | "remote" | undefined', { builtin: true }), { type: 'string', enum: ['worktree', 'remote'] })
  assert.deepEqual(tsTypeToJsonSchema('string | undefined', { builtin: true }), { type: 'string' })
  const root = tmp()
  types(root, `declare module 'claude-code' {
  interface BuiltinToolInputs {
    Agent: {
      description: string
      prompt: string
      isolation?: "worktree" | "remote" | undefined
    }
  }
}
`)
  const agent = loadToolSchemas(root, '').get('Agent')
  assert.deepEqual(agent.required, ['description', 'prompt'])
  assert.deepEqual(agent.properties.isolation, { type: 'string', enum: ['worktree', 'remote'] })
})

test('067 R9: normalizeToolInput quita solo los vacíos que no aplican', async () => {
  const { normalizeToolInput } = await load()
  assert.deepEqual(normalizeToolInput('Agent', { description: 'd', prompt: 'p', isolation: '' }), { description: 'd', prompt: 'p' })
  assert.deepEqual(normalizeToolInput('Agent', { description: 'd', prompt: 'p', isolation: 'worktree' }), { description: 'd', prompt: 'p', isolation: 'worktree' })
  assert.deepEqual(normalizeToolInput('Read', { file_path: '/a', pages: '' }), { file_path: '/a' })
  assert.deepEqual(normalizeToolInput('Read', { file_path: '/a', pages: '1-3' }), { file_path: '/a', pages: '1-3' })
  assert.deepEqual(
    normalizeToolInput('Bash', { command: 'ls', description: '', timeout: 0, run_in_background: false }),
    { command: 'ls', timeout: 0, run_in_background: false },
  )
  assert.deepEqual(
    normalizeToolInput('Bash', { command: 'ls', description: 'list', timeout: 5000, run_in_background: true }),
    { command: 'ls', description: 'list', timeout: 5000, run_in_background: true },
  )
})

test('067 R9, R10: false, 0 y cadena vacía con significado, otras herramientas y mcp__ pasan sin cambios y por la misma referencia', async () => {
  const { normalizeToolInput } = await load()
  const edit = { file_path: 'f', old_string: 'a', new_string: '', replace_all: false }
  assert.equal(normalizeToolInput('Edit', edit), edit)
  const grep = { pattern: 'x', context: 0, multiline: false, path: '' }
  assert.equal(normalizeToolInput('Grep', grep), grep)
  const mcp = { query: '', limit: 0, flag: false, isolation: '', pages: '' }
  assert.equal(normalizeToolInput('mcp__srv__ask', mcp), mcp)
  const clean = { command: 'ls' }
  assert.equal(normalizeToolInput('Bash', clean), clean)
  assert.equal(normalizeToolInput('Bash', null), null)
  assert.deepEqual(normalizeToolInput('Unknown', { a: '' }), { a: '' })
})

test('067 R9: tool-input.mjs no importa nada y no lee archivos', () => {
  const source = fs.readFileSync(path.join(path.dirname(FILE), 'tool-input.mjs'), 'utf8')
  assert.doesNotMatch(source, /^\s*import\b/m)
  assert.doesNotMatch(source, /node:|require\(|readFile|process\./)
})

test('067 R10: el esquema de una herramienta MCP llega tal como se generó, también con uniones que traen undefined o null', async () => {
  const { loadToolSchemas, tsTypeToJsonSchema } = await load()
  const root = tmp()
  types(root, TOOLS, MCP)
  const ask = loadToolSchemas(root, '').get('mcp__srv__ask')
  assert.deepEqual(ask, { type: 'object', properties: { question: { type: 'string' }, limit: { type: 'number' } }, required: ['question'] })
  const mcpRoot = tmp()
  types(mcpRoot, TOOLS, `declare module 'claude-code' {
  interface McpToolInputs {
    "mcp__srv__pick": {
      limit?: number | null
      mode?: "a" | "b" | undefined
    }
  }
}
`)
  const pick = loadToolSchemas(mcpRoot, '').get('mcp__srv__pick')
  assert.deepEqual(pick, { type: 'object', properties: { limit: {}, mode: {} } }, 'el esquema MCP sale como hoy: ni null ni undefined se reinterpretan')
  assert.deepEqual(tsTypeToJsonSchema('number | null'), {})
  assert.deepEqual(tsTypeToJsonSchema('number | null', { builtin: true }), {}, 'null queda fuera de alcance incluso en builtins')
})
