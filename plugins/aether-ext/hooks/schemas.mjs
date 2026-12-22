import fs from 'node:fs'
import path from 'node:path'

export { NOT_APPLICABLE, normalizeToolInput } from './tool-input.mjs'

const BUILTIN_TYPES = 'claude-code-tools'
const MCP_TYPES = 'claude-code-mcp'

const string = { type: 'string' }
const number = { type: 'number' }
const boolean = { type: 'boolean' }
const strings = { type: 'array', items: { type: 'string' } }
const obj = (properties, required = []) =>
  required.length > 0 ? { type: 'object', properties, required } : { type: 'object', properties }

// The input schemas of Claude Code's core builtin tools. They are used only for a tool that the generated
// types do not declare (an installed plugin cache has none), so that a model whose chat template needs
// `properties` still receives the tool's arguments.
export const BUILTIN_TOOL_SCHEMAS = {
  Bash: obj({ command: string, description: string, timeout: number, run_in_background: boolean }, ['command']),
  Read: obj({ file_path: string, offset: number, limit: number, pages: string }, ['file_path']),
  Edit: obj({ file_path: string, old_string: string, new_string: string, replace_all: boolean }, ['file_path', 'old_string', 'new_string']),
  Write: obj({ file_path: string, content: string }, ['file_path', 'content']),
  Grep: obj(
    {
      pattern: string,
      path: string,
      glob: string,
      type: string,
      output_mode: string,
      multiline: boolean,
      head_limit: number,
      offset: number,
      '-i': boolean,
      '-n': boolean,
      '-A': number,
      '-B': number,
      '-C': number,
      context: number,
    },
    ['pattern'],
  ),
  Glob: obj({ pattern: string, path: string }, ['pattern']),
  Agent: obj(
    {
      description: string,
      prompt: string,
      subagent_type: string,
      model: string,
      run_in_background: boolean,
      isolation: { type: 'string', enum: ['worktree', 'remote'] },
      name: string,
    },
    ['description', 'prompt'],
  ),
  Skill: obj({ skill: string, args: string }, ['skill']),
  WebSearch: obj({ query: string, allowed_domains: strings, blocked_domains: strings }, ['query']),
  WebFetch: obj({ url: string, prompt: string }, ['url', 'prompt']),
  NotebookEdit: obj({ notebook_path: string, new_source: string, cell_id: string, cell_type: string, edit_mode: string }, ['notebook_path', 'new_source']),
  AskUserQuestion: obj({ questions: { type: 'array' } }, ['questions']),
  TaskStop: obj({ task_id: string }, ['task_id']),
  Monitor: obj({ description: string, command: string, timeout_ms: number, persistent: boolean }, ['description']),
  SendMessage: obj({ to: string, message: string, summary: string }, ['to']),
  EnterPlanMode: obj({}),
  ExitPlanMode: obj({}),
  EnterWorktree: obj({ name: string, path: string }),
  ExitWorktree: obj({ action: string, discard_changes: boolean }, ['action']),
  CronCreate: obj({ cron: string, prompt: string, recurring: boolean }, ['cron', 'prompt']),
  CronDelete: obj({ id: string }, ['id']),
  CronList: obj({}),
  ScheduleWakeup: obj({ delaySeconds: number, reason: string, prompt: string, stop: boolean, noop: boolean }),
  PushNotification: obj({ message: string, title: string, status: string }, ['message']),
  SendUserFile: obj({ files: strings, caption: string, status: string, display: string }, ['files']),
  ListMcpResourcesTool: obj({ server: string }),
  ReadMcpResourceTool: obj({ server: string, uri: string }, ['server', 'uri']),
  ReadMcpResourceDirTool: obj({ server: string, uri: string }, ['server', 'uri']),
  RefreshMcpTools: obj({ server: string }),
  Workflow: obj({
    script: string,
    name: string,
    scriptPath: string,
    args: {},
    resumeFromRunId: string,
    title: string,
    description: string,
  }),
  TodoWrite: obj(
    {
      todos: {
        type: 'array',
        items: obj(
          {
            content: string,
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            activeForm: string,
          },
          ['content', 'status', 'activeForm'],
        ),
      },
    },
    ['todos'],
  ),
  TaskCreate: obj(
    {
      subject: string,
      description: string,
      activeForm: string,
      metadata: { type: 'object', additionalProperties: true },
    },
    ['subject', 'description'],
  ),
  TaskUpdate: obj(
    {
      taskId: string,
      status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'deleted'] },
      subject: string,
      description: string,
      activeForm: string,
      addBlocks: strings,
      addBlockedBy: strings,
      owner: string,
      metadata: { type: 'object', additionalProperties: true },
    },
    ['taskId'],
  ),
  TaskGet: obj({ taskId: string }, ['taskId']),
  TaskList: obj({}),
  RemoteTrigger: obj(
    {
      action: string,
      trigger_id: string,
      session_id: string,
      cursor: string,
      body: { type: 'object', additionalProperties: true },
    },
    ['action'],
  ),
  ReportFindings: obj({ level: string, findings: { type: 'array' } }, ['findings']),
  Artifact: obj({
    action: string,
    file_path: string,
    title: string,
    description: string,
    label: string,
    url: string,
    limit: number,
    scope: string,
    force: boolean,
  }),
  ToolSearch: obj(
    {
      query: { type: 'string', description: 'Query to find deferred tools or select:<tool_name>' },
      max_results: { type: 'number', description: 'Maximum number of tools to return' },
    },
    ['query'],
  ),
}

const isStringLiteral = (type) => /^"[^"]*"$/.test(type) || /^'[^']*'$/.test(type)

// The members of a union, split at its top-level bars. In the built-in tool types a comment is copied without reading
// it: an apostrophe in the comment of a nested member opens no literal. The MCP types keep the split they always had.
function splitTopLevelUnion(typeStr, opts) {
  const parts = []
  let depth = 0
  let cur = ''
  let quote = null
  for (let i = 0; i < typeStr.length; i++) {
    const ch = typeStr[i]
    if (quote) {
      cur += ch
      if (ch === quote && typeStr[i - 1] !== '\\') quote = null
      continue
    }
    if (opts.builtin === true && typeStr.startsWith('/*', i)) {
      const close = typeStr.indexOf('*/', i + 2)
      const next = close === -1 ? typeStr.length : close + 2
      cur += typeStr.slice(i, next)
      i = next - 1
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
      continue
    }
    if (ch === '{' || ch === '[' || ch === '<' || ch === '(') depth++
    else if (ch === '}' || ch === ']' || ch === '>' || ch === ')') depth--
    if (ch === '|' && depth === 0) {
      parts.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

// Only the built-in tool types (`opts.builtin`) drop the `undefined` members of a union before deciding: an
// optional argument is written `"a" | "b" | undefined` there, and it means "a or absent", not "anything".
function unionSchema(union) {
  const literals = union.filter(isStringLiteral)
  if (literals.length === union.length) {
    return { type: 'string', enum: literals.map((s) => s.slice(1, -1)) }
  }
  if (union.every((p) => p === 'string' || /^"[^"]*"$/.test(p))) {
    return { type: 'string' }
  }
  if (union.some((p) => p.startsWith('Array<') || p.endsWith('[]'))) {
    return { type: 'array' }
  }
  return {}
}

// The T of `T[]`, without the parentheses that a union needs there.
function elementType(list) {
  const element = list.slice(0, -2).trim()
  return element.startsWith('(') && element.endsWith(')') ? element.slice(1, -1) : element
}

export function tsTypeToJsonSchema(raw, opts = {}) {
  const t = raw.trim().replace(/;$/, '').trim()
  if (t === 'string') return { type: 'string' }
  if (t === 'number') return { type: 'number' }
  if (t === 'boolean') return { type: 'boolean' }
  if (t === 'unknown' || t === 'any') return {}
  if (t === 'string[]') return { type: 'array', items: { type: 'string' } }
  if (t === 'number[]') return { type: 'array', items: { type: 'number' } }
  if (t === 'boolean[]') return { type: 'array', items: { type: 'boolean' } }
  if (t === '{}') return { type: 'object', additionalProperties: true }

  const union = splitTopLevelUnion(t, opts)
  if (union.length > 1) {
    const members = opts.builtin === true ? union.filter((p) => p !== 'undefined') : union
    if (members.length === 0) return {}
    if (members.length === 1) return tsTypeToJsonSchema(members[0], opts)
    return unionSchema(members)
  }

  // What dropping `undefined` can leave alone, in the built-in types only: one literal (a string is an enum of one value,
  // a number or a boolean only its type) and `T[]` of any T. An MCP schema with either of them stays as it was.
  if (opts.builtin === true) {
    if (isStringLiteral(t)) return { type: 'string', enum: [t.slice(1, -1)] }
    if (t === 'true' || t === 'false') return { type: 'boolean' }
    if (/^-?\d+(?:\.\d+)?$/.test(t)) return { type: 'number' }
    if (t.endsWith('[]')) return { type: 'array', items: tsTypeToJsonSchema(elementType(t), opts) }
  }

  if (t.startsWith('Array<') && t.endsWith('>')) {
    const inner = t.slice(6, -1).trim()
    if (inner.startsWith('{')) return { type: 'array', items: parseObjectBody(inner.slice(1, -1), opts) }
    return { type: 'array', items: tsTypeToJsonSchema(inner, opts) }
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    return parseObjectBody(t.slice(1, -1), opts)
  }
  return {}
}

export function parseObjectBody(body, opts = {}) {
  const properties = {}
  const required = []
  const lines = body.split('\n')
  let pendingDoc = ''
  let i = 0
  let baseIndent = null

  const countDelta = (s) => {
    let d = 0
    for (const ch of s) {
      if (ch === '{' || ch === '<' || ch === '[') d++
      else if (ch === '}' || ch === '>' || ch === ']') d--
    }
    return d
  }

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      i++
      continue
    }
    const indent = line.length - line.trimStart().length
    if (baseIndent === null) baseIndent = indent

    if (indent === baseIndent && trimmed.startsWith('/**')) {
      let doc = trimmed
      while (!doc.includes('*/') && i + 1 < lines.length) {
        i++
        doc += ' ' + lines[i].trim()
      }
      pendingDoc = doc
        .replace(/^\/\*\*\s*/, '')
        .replace(/\s*\*\/$/, '')
        .replace(/^\s*\*\s?/gm, '')
        .trim()
      i++
      continue
    }

    if (indent === baseIndent) {
      const m = /^([A-Za-z0-9_$"'@-]+)(\??):\s*(.*)$/.exec(trimmed)
      if (m) {
        const key = m[1].replace(/^["']|["']$/g, '')
        const optional = m[2] === '?'
        let typeText = m[3]
        let balance = countDelta(typeText)
        while (balance > 0 && i + 1 < lines.length) {
          i++
          typeText += '\n' + lines[i]
          balance += countDelta(lines[i])
        }
        const schema = tsTypeToJsonSchema(typeText, opts)
        if (pendingDoc) schema.description = pendingDoc
        properties[key] = schema
        if (!optional) required.push(key)
        pendingDoc = ''
        i++
        continue
      }
    }
    i++
  }

  const out = { type: 'object', properties }
  if (required.length > 0) out.required = required
  return out
}

export function parseInterfaceMap(src, interfaceName, opts = {}) {
  const map = new Map()
  const marker = `interface ${interfaceName} {`
  const start = src.indexOf(marker)
  if (start === -1) return map
  const lines = src.slice(start + marker.length).split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (/^  \}$/.test(line)) break
    const m = /^    ([A-Za-z0-9_$"'@-]+):\s*(.*)$/.exec(line)
    if (m) {
      const toolName = m[1].replace(/^["']|["']$/g, '')
      const rest = m[2].trim()
      if (rest === '{}') {
        map.set(toolName, { type: 'object', properties: {} })
        i++
        continue
      }
      if (rest === '{') {
        const blockLines = []
        i++
        while (i < lines.length && !/^    \}$/.test(lines[i])) {
          blockLines.push(lines[i])
          i++
        }
        map.set(toolName, parseObjectBody(blockLines.join('\n'), opts))
        i++
        continue
      }
    }
    i++
  }
  return map
}

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

// The newest generated types of any plugin in the config directory's cache,
// by the file's modification time.
function newestCachedTypes(configDir, typesDir) {
  if (!configDir) return null
  const cache = path.join(configDir, 'plugins', 'cache')
  let newest = null
  for (const market of listDirs(cache)) {
    for (const plugin of listDirs(path.join(cache, market))) {
      for (const version of listDirs(path.join(cache, market, plugin))) {
        const file = path.join(cache, market, plugin, version, '.claude-plugin', 'types', typesDir, 'index.d.ts')
        if (!fs.existsSync(file)) continue
        const mtime = fs.statSync(file).mtimeMs
        if (!newest || mtime > newest.mtime) newest = { file, mtime }
      }
    }
  }
  return newest ? newest.file : null
}

// The plugin's own generated types first, then the newest cached copy.
function generatedTypesFile(pluginRoot, configDir, typesDir) {
  if (pluginRoot) {
    const own = path.join(pluginRoot, '.claude-plugin', 'types', typesDir, 'index.d.ts')
    if (fs.existsSync(own)) return own
  }
  return newestCachedTypes(configDir, typesDir)
}

export function loadToolSchemas(pluginRoot, configDir) {
  const schemas = new Map()

  const builtinFile = generatedTypesFile(pluginRoot, configDir, BUILTIN_TYPES)
  if (builtinFile) {
    const src = fs.readFileSync(builtinFile, 'utf8')
    for (const [name, schema] of parseInterfaceMap(src, 'BuiltinToolInputs', { builtin: true })) schemas.set(name, schema)
  }

  const mcpFile = generatedTypesFile(pluginRoot, configDir, MCP_TYPES)
  if (mcpFile) {
    const src = fs.readFileSync(mcpFile, 'utf8')
    for (const [name, schema] of parseInterfaceMap(src, 'McpToolInputs')) schemas.set(name, schema)
  }

  // The generated types win; the built-in fallback fills only the tools they do not declare.
  for (const [name, schema] of Object.entries(BUILTIN_TOOL_SCHEMAS)) {
    if (!schemas.has(name)) schemas.set(name, structuredClone(schema))
  }
  return schemas
}
