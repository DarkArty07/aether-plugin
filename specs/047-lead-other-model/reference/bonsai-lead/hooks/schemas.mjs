import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function splitTopLevelUnion(typeStr) {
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

export function tsTypeToJsonSchema(raw) {
  const t = raw.trim().replace(/;$/, '').trim()
  if (t === 'string') return { type: 'string' }
  if (t === 'number') return { type: 'number' }
  if (t === 'boolean') return { type: 'boolean' }
  if (t === 'unknown' || t === 'any') return {}
  if (t === 'string[]') return { type: 'array', items: { type: 'string' } }
  if (t === 'number[]') return { type: 'array', items: { type: 'number' } }
  if (t === 'boolean[]') return { type: 'array', items: { type: 'boolean' } }
  if (t === '{}') return { type: 'object', additionalProperties: true }

  const union = splitTopLevelUnion(t)
  if (union.length > 1) {
    const literals = union.filter((p) => /^"[^"]*"$/.test(p) || /^'[^']*'$/.test(p))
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

  if (t.startsWith('Array<') && t.endsWith('>')) {
    const inner = t.slice(6, -1).trim()
    if (inner.startsWith('{')) return { type: 'array', items: parseObjectBody(inner.slice(1, -1)) }
    return { type: 'array', items: tsTypeToJsonSchema(inner) }
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    return parseObjectBody(t.slice(1, -1))
  }
  return {}
}

export function parseObjectBody(body) {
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
        const schema = tsTypeToJsonSchema(typeText)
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

export function parseInterfaceMap(src, interfaceName) {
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
        map.set(toolName, parseObjectBody(blockLines.join('\n')))
        i++
        continue
      }
    }
    i++
  }
  return map
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeJsonAtomic(file, obj) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const tmp = `${file}.tmp.${process.pid}`
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch {
    // Cache writes are best-effort.
  }
}

export function loadToolSchemas(pluginRoot, stateDir) {
  const schemas = new Map()
  const builtinCandidates = [
    pluginRoot ? path.join(pluginRoot, '.claude-plugin/types/claude-code-tools/index.d.ts') : '',
    path.join(os.homedir(), '.local/share/claude-aether/aether-models/.claude-plugin/types/claude-code-tools/index.d.ts'),
  ].filter(Boolean)

  for (const file of builtinCandidates) {
    if (fs.existsSync(file)) {
      const src = fs.readFileSync(file, 'utf8')
      for (const [k, v] of parseInterfaceMap(src, 'BuiltinToolInputs')) schemas.set(k, v)
      break
    }
  }

  const cacheFile = stateDir ? path.join(stateDir, 'mcp-schemas.json') : null
  const cachedMcp = cacheFile ? readJsonSafe(cacheFile) : null
  if (cachedMcp && typeof cachedMcp === 'object') {
    for (const [k, v] of Object.entries(cachedMcp)) {
      if (v && typeof v === 'object') schemas.set(k, v)
    }
  }

  const mcpCandidates = [
    pluginRoot ? path.join(pluginRoot, '.claude-plugin/types/claude-code-mcp/index.d.ts') : '',
    path.join(os.homedir(), '.local/share/claude-aether/aether-models/.claude-plugin/types/claude-code-mcp/index.d.ts'),
  ].filter(Boolean)

  const freshMcp = {}
  for (const file of mcpCandidates) {
    if (!fs.existsSync(file)) continue
    const src = fs.readFileSync(file, 'utf8')
    const parsed = parseInterfaceMap(src, 'McpToolInputs')
    if (parsed.size > 0) {
      for (const [k, v] of parsed) {
        schemas.set(k, v)
        freshMcp[k] = v
      }
      break
    }
  }
  if (cacheFile && Object.keys(freshMcp).length > 0) {
    writeJsonAtomic(cacheFile, { ...(cachedMcp && typeof cachedMcp === 'object' ? cachedMcp : {}), ...freshMcp })
  }

  if (!schemas.has('ToolSearch')) {
    schemas.set('ToolSearch', {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Query to find deferred tools or select:<tool_name>' },
        max_results: { type: 'number', description: 'Maximum number of tools to return' },
      },
      required: ['query'],
    })
  }
  return schemas
}
