#!/usr/bin/env node
// Discovers real JSON Schemas for MCP tools by querying the configured MCP servers' `tools/list`.
// Reads one JSON payload on standard input ({ servers, cwd?, root?, home?, configDir?, timeoutMs? })
// and writes one JSON line on standard output: { kind: 'schemas', schemas, probed }.
// Writes no file and keeps no log.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PROTOCOL_VERSION = '2024-11-05'
const DEFAULT_TIMEOUT_MS = 15000
const MIN_TIMEOUT_MS = 200
const MAX_TIMEOUT_MS = 30000
const MAX_PAGES = 20
const MAX_HTTP_BYTES = 8 * 1024 * 1024
const OUTSIDE_NAME_CHARS = /[^A-Za-z0-9_-]/g

export function normalizeMcpName(name) {
  return String(name ?? '').replace(OUTSIDE_NAME_CHARS, '_')
}

export function expandEnv(value, env = process.env) {
  if (typeof value !== 'string') return value
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, key, fallback) => {
    const val = env && env[key]
    if (val !== undefined && val !== '') return String(val)
    return fallback !== undefined ? fallback : ''
  })
}

function expandConfig(raw, env) {
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  if (typeof raw.type === 'string') out.type = raw.type
  if (typeof raw.command === 'string') out.command = expandEnv(raw.command, env)
  if (Array.isArray(raw.args)) out.args = raw.args.map((a) => expandEnv(String(a), env))
  if (typeof raw.cwd === 'string') out.cwd = expandEnv(raw.cwd, env)
  if (typeof raw.url === 'string') out.url = expandEnv(raw.url, env)
  if (raw.env && typeof raw.env === 'object') {
    out.env = {}
    for (const [k, v] of Object.entries(raw.env)) {
      if (v !== undefined && v !== null) out.env[k] = expandEnv(String(v), env)
    }
  }
  if (raw.headers && typeof raw.headers === 'object') {
    out.headers = {}
    for (const [k, v] of Object.entries(raw.headers)) {
      if (v !== undefined && v !== null) out.headers[k] = expandEnv(String(v), env)
    }
  }
  return out
}

function readJson(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function registerServers(target, servers, env, prefix = '') {
  if (!servers || typeof servers !== 'object') return
  for (const [name, raw] of Object.entries(servers)) {
    const cfg = expandConfig(raw, env)
    if (!cfg) continue
    if (!cfg.command && !cfg.url) continue
    const key = prefix ? `${prefix}${normalizeMcpName(name)}` : normalizeMcpName(name)
    target.set(key, cfg)
  }
}

function pluginEntriesFromInstalled(configDir) {
  const installed = readJson(path.join(configDir, 'plugins', 'installed_plugins.json'))
  if (!installed || !installed.plugins || typeof installed.plugins !== 'object') return []
  const entries = []
  for (const [pluginKey, installs] of Object.entries(installed.plugins)) {
    const list = Array.isArray(installs) ? installs : []
    const last = list[list.length - 1]
    if (!last || typeof last.installPath !== 'string' || !last.installPath) continue
    const pluginName = pluginKey.split('@')[0]
    entries.push({ pluginName, installPath: last.installPath })
  }
  return entries
}

function loadPluginServers(target, configDir, env) {
  if (!configDir) return
  for (const { pluginName, installPath } of pluginEntriesFromInstalled(configDir)) {
    const pluginEnv = { ...env, CLAUDE_PLUGIN_ROOT: installPath }
    const prefix = `plugin_${normalizeMcpName(pluginName)}_`
    const mcpFile = readJson(path.join(installPath, '.mcp.json'))
    if (mcpFile) {
      const map = mcpFile.mcpServers && typeof mcpFile.mcpServers === 'object' ? mcpFile.mcpServers : mcpFile
      registerServers(target, map, pluginEnv, prefix)
    }
    const manifest = readJson(path.join(installPath, '.claude-plugin', 'plugin.json'))
    if (manifest && manifest.mcpServers && typeof manifest.mcpServers === 'object') {
      registerServers(target, manifest.mcpServers, pluginEnv, prefix)
    }
  }
}

function projectDirs(cwd, root) {
  const dirs = []
  const add = (dir) => {
    if (typeof dir !== 'string' || !dir) return
    const resolved = path.resolve(dir)
    if (!dirs.includes(resolved)) dirs.push(resolved)
  }
  if (root) add(root)
  if (cwd) {
    // Walk ancestors between root and cwd when cwd is nested inside root.
    const resolvedCwd = path.resolve(cwd)
    const resolvedRoot = root ? path.resolve(root) : ''
    if (resolvedRoot && resolvedCwd.startsWith(resolvedRoot + path.sep)) {
      const chain = []
      let cur = resolvedCwd
      while (cur && cur.length > resolvedRoot.length) {
        chain.push(cur)
        const parent = path.dirname(cur)
        if (parent === cur) break
        cur = parent
      }
      for (const dir of chain.reverse()) add(dir)
    } else {
      add(resolvedCwd)
    }
  }
  return dirs
}

export function loadMcpServerConfigs({ cwd = '', root = '', home = '', configDir = '', env = process.env } = {}) {
  const configs = new Map()
  const resolvedConfigDir = configDir || (home ? path.join(home, '.claude') : '')

  // 1. Installed plugin MCP servers (lowest precedence).
  loadPluginServers(configs, resolvedConfigDir, env)

  // 2. User-level mcpServers from ~/.claude.json (and <configDir>/.claude.json if different).
  const stateFiles = []
  if (home) stateFiles.push(path.join(home, '.claude.json'))
  if (resolvedConfigDir) {
    const alt = path.join(resolvedConfigDir, '.claude.json')
    if (!stateFiles.includes(alt)) stateFiles.push(alt)
  }
  const stateDocs = stateFiles.map((f) => readJson(f)).filter(Boolean)
  for (const doc of stateDocs) {
    registerServers(configs, doc.mcpServers, env)
  }

  // 3. Project .mcp.json files (from root down to cwd).
  const dirs = projectDirs(cwd, root)
  for (const dir of dirs) {
    const projMcp = readJson(path.join(dir, '.mcp.json'))
    if (projMcp) registerServers(configs, projMcp.mcpServers, env)
  }

  // 4. Local per-project mcpServers in ~/.claude.json (highest precedence).
  for (const doc of stateDocs) {
    if (!doc.projects || typeof doc.projects !== 'object') continue
    for (const dir of dirs) {
      const entry = doc.projects[dir]
      if (entry && typeof entry === 'object') registerServers(configs, entry.mcpServers, env)
    }
  }

  return configs
}

export function sanitizeInputSchema(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const copy = structuredClone(raw)
  if (typeof copy.type !== 'string') copy.type = 'object'
  if (copy.type === 'object' && (!copy.properties || typeof copy.properties !== 'object' || Array.isArray(copy.properties))) {
    copy.properties = {}
  }
  return copy
}

function createJsonRpcReader(onMessage) {
  let buf = Buffer.alloc(0)
  return function feed(chunk) {
    buf = Buffer.concat([buf, chunk])
    while (buf.length > 0) {
      // Skip leading ASCII whitespace/newlines between frames.
      let start = 0
      while (start < buf.length && (buf[start] === 0x0a || buf[start] === 0x0d || buf[start] === 0x20 || buf[start] === 0x09)) start++
      if (start > 0) buf = buf.subarray(start)
      if (buf.length === 0) break

      // Content-Length framing (LSP-style).
      if (buf.subarray(0, 15).toString('ascii').toLowerCase().startsWith('content-length:')) {
        const sep = buf.indexOf('\r\n\r\n')
        const sepLen = sep >= 0 ? 4 : 2
        const headerEnd = sep >= 0 ? sep : buf.indexOf('\n\n')
        if (headerEnd < 0) break
        const header = buf.subarray(0, headerEnd).toString('ascii')
        const match = /content-length:\s*(\d+)/i.exec(header)
        if (!match) {
          buf = buf.subarray(headerEnd + sepLen)
          continue
        }
        const len = Number(match[1])
        const bodyStart = headerEnd + sepLen
        if (buf.length < bodyStart + len) break
        const body = buf.subarray(bodyStart, bodyStart + len).toString('utf8')
        buf = buf.subarray(bodyStart + len)
        try {
          const parsed = JSON.parse(body)
          if (parsed && typeof parsed === 'object') onMessage(parsed)
        } catch {
          // Ignore malformed frames.
        }
        continue
      }

      // Newline-delimited JSON framing (MCP stdio standard).
      const nl = buf.indexOf(0x0a)
      if (nl < 0) break
      const line = buf.subarray(0, nl).toString('utf8').trim()
      buf = buf.subarray(nl + 1)
      if (!line) continue
      try {
        const parsed = JSON.parse(line)
        if (parsed && typeof parsed === 'object') onMessage(parsed)
      } catch {
        // Ignore non-JSON log lines printed to stdout.
      }
    }
  }
}

export function queryStdioServer(cfg, { cwd = '', timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  return new Promise((resolve) => {
    let settled = false
    let child = null
    let timer = null
    const pending = new Map()
    let nextId = 1

    const signalTree = (proc, sig) => {
      if (process.platform !== 'win32' && typeof proc.pid === 'number' && proc.pid > 0) {
        try {
          process.kill(-proc.pid, sig)
          return
        } catch {
          // Fall back to signaling the direct child.
        }
      }
      try {
        proc.kill(sig)
      } catch {
        // Ignore kill errors.
      }
    }

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (!child) return
      const proc = child
      child = null
      try {
        if (proc.stdin && !proc.stdin.destroyed) proc.stdin.end()
      } catch {
        // Ignore close errors.
      }
      try {
        if (proc.stdout && !proc.stdout.destroyed) proc.stdout.destroy()
      } catch {
        // Ignore close errors.
      }
      if (proc.exitCode === null && !proc.killed) {
        signalTree(proc, 'SIGTERM')
        const killer = setTimeout(() => {
          if (proc.exitCode === null) signalTree(proc, 'SIGKILL')
        }, 500)
        if (typeof killer.unref === 'function') killer.unref()
      }
      if (typeof proc.unref === 'function') proc.unref()
    }

    const done = (tools) => {
      if (settled) return
      settled = true
      for (const { reject } of pending.values()) reject(new Error('closed'))
      pending.clear()
      cleanup()
      resolve(tools)
    }

    try {
      const spawnOpts = {
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...env, ...(cfg.env || {}) },
        detached: process.platform !== 'win32',
      }
      const workDir = cfg.cwd || cwd
      if (workDir && fs.existsSync(workDir)) spawnOpts.cwd = workDir
      child = spawn(cfg.command, Array.isArray(cfg.args) ? cfg.args : [], spawnOpts)
    } catch {
      done([])
      return
    }

    timer = setTimeout(() => done([]), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()

    const feed = createJsonRpcReader((msg) => {
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve: res } = pending.get(msg.id)
        pending.delete(msg.id)
        res(msg)
      }
    })

    child.stdout.on('data', (chunk) => feed(chunk))
    child.on('error', () => done([]))
    child.on('close', () => done([]))
    child.stdin.on('error', () => {})

    const rpc = (method, params) =>
      new Promise((res, rej) => {
        if (settled || !child || !child.stdin || child.stdin.destroyed) {
          rej(new Error('closed'))
          return
        }
        const id = nextId++
        pending.set(id, { resolve: res, reject: rej })
        try {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
        } catch (err) {
          pending.delete(id)
          rej(err)
        }
      })

    const notify = (method, params) => {
      if (settled || !child || !child.stdin || child.stdin.destroyed) return
      try {
        const msg = params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params }
        child.stdin.write(JSON.stringify(msg) + '\n')
      } catch {
        // Ignore write errors.
      }
    }

    ;(async () => {
      try {
        const init = await rpc('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'aether-ext', version: '1.0.0' },
        })
        if (!init || init.error) {
          done([])
          return
        }
        notify('notifications/initialized')
        const tools = []
        let cursor = undefined
        for (let page = 0; page < MAX_PAGES; page++) {
          const params = cursor ? { cursor } : {}
          const resp = await rpc('tools/list', params)
          if (!resp || resp.error || !resp.result || !Array.isArray(resp.result.tools)) break
          tools.push(...resp.result.tools)
          cursor = typeof resp.result.nextCursor === 'string' && resp.result.nextCursor ? resp.result.nextCursor : undefined
          if (!cursor) break
        }
        done(tools)
      } catch {
        done([])
      }
    })()
  })
}

function parseHttpJsonRpc(bodyText, contentType, expectedId) {
  if (/text\/event-stream/i.test(contentType || '')) {
    const lines = bodyText.split(/\r?\n/)
    let dataLines = []
    let fallback = null
    const flush = () => {
      if (dataLines.length === 0) return null
      const raw = dataLines.join('\n')
      dataLines = []
      try {
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return null
        if (expectedId !== undefined && parsed.id === expectedId) return parsed
        if (fallback === null) fallback = parsed
      } catch {
        // Ignore non-JSON SSE events.
      }
      return null
    }
    for (const line of lines) {
      if (line === '') {
        const hit = flush()
        if (hit) return hit
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
    return flush() || fallback
  }
  try {
    const parsed = JSON.parse(bodyText)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function postJsonRpc(url, headers, bodyObj, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    let req = null
    let timer = null
    const done = (result) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(result)
    }

    const bodyStr = JSON.stringify(bodyObj)
    const reqHeaders = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'Content-Length': Buffer.byteLength(bodyStr),
      ...(headers || {}),
    }
    const transport = url.protocol === 'https:' ? https : http
    timer = setTimeout(() => {
      if (req) req.destroy()
      done({ ok: false })
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()

    req = transport.request(url, { method: 'POST', headers: reqHeaders, agent: false }, (res) => {
      const code = res.statusCode || 0
      const sessionId = typeof res.headers['mcp-session-id'] === 'string' ? res.headers['mcp-session-id'] : null
      const contentType = String(res.headers['content-type'] || '')
      if (code < 200 || code >= 300) {
        res.resume()
        done({ ok: false, status: code })
        return
      }
      const chunks = []
      let total = 0
      res.on('data', (chunk) => {
        total += chunk.length
        if (total > MAX_HTTP_BYTES) {
          res.destroy()
          req.destroy()
          done({ ok: false })
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        done({ ok: true, status: code, sessionId, message: parseHttpJsonRpc(text, contentType, bodyObj.id) })
      })
      res.on('error', () => done({ ok: false }))
    })
    req.on('error', () => done({ ok: false }))
    req.end(bodyStr)
  })
}

export async function queryHttpServer(cfg, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  let url
  try {
    url = new URL(cfg.url)
  } catch {
    return []
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return []

  const deadline = Date.now() + timeoutMs
  const remaining = () => Math.max(100, deadline - Date.now())
  const baseHeaders = { ...(cfg.headers || {}) }

  const init = await postJsonRpc(
    url,
    baseHeaders,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'aether-ext', version: '1.0.0' },
      },
    },
    remaining(),
  )
  if (!init.ok) return []

  const sessionHeaders = init.sessionId ? { ...baseHeaders, 'mcp-session-id': init.sessionId } : baseHeaders
  await postJsonRpc(url, sessionHeaders, { jsonrpc: '2.0', method: 'notifications/initialized' }, Math.min(2000, remaining()))

  const tools = []
  let cursor = undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const left = deadline - Date.now()
    if (left <= 50) break
    const id = page + 2
    const resp = await postJsonRpc(
      url,
      sessionHeaders,
      { jsonrpc: '2.0', id, method: 'tools/list', params: cursor ? { cursor } : {} },
      left,
    )
    if (!resp.ok || !resp.message || resp.message.error || !resp.message.result || !Array.isArray(resp.message.result.tools)) break
    tools.push(...resp.message.result.tools)
    cursor = typeof resp.message.result.nextCursor === 'string' && resp.message.result.nextCursor ? resp.message.result.nextCursor : undefined
    if (!cursor) break
  }
  return tools
}

function clampTimeout(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_TIMEOUT_MS
  return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.floor(raw)))
}

export async function discoverMcpSchemas({ servers = [], cwd = '', root = '', home = '', configDir = '', timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  const wanted = [...new Set((Array.isArray(servers) ? servers : []).filter((s) => typeof s === 'string' && s.length > 0))]
  if (wanted.length === 0) return { schemas: {}, probed: [] }

  const configs = loadMcpServerConfigs({ cwd, root, home, configDir, env })
  const limit = clampTimeout(timeoutMs)
  const schemas = {}

  await Promise.all(
    wanted.map(async (serverName) => {
      const cfg = configs.get(serverName) || configs.get(normalizeMcpName(serverName))
      if (!cfg) return
      let tools = []
      if (cfg.command) {
        tools = await queryStdioServer(cfg, { cwd: cwd || root, timeoutMs: limit, env })
      } else if (cfg.url) {
        tools = await queryHttpServer(cfg, { timeoutMs: limit })
      }
      for (const tool of tools) {
        if (!tool || typeof tool.name !== 'string' || !tool.name) continue
        const clean = sanitizeInputSchema(tool.inputSchema)
        if (!clean) continue
        schemas[`mcp__${serverName}__${normalizeMcpName(tool.name)}`] = clean
      }
    }),
  )

  return { schemas, probed: wanted }
}

function readAll() {
  return new Promise((resolve, reject) => {
    const chunks = []
    process.stdin.on('data', (c) => chunks.push(c))
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}

async function main() {
  let input
  try {
    input = JSON.parse(await readAll())
  } catch {
    process.stdout.write(JSON.stringify({ kind: 'schemas', schemas: {}, probed: [] }) + '\n')
    return
  }
  const result = await discoverMcpSchemas(input && typeof input === 'object' ? input : {})
  process.stdout.write(JSON.stringify({ kind: 'schemas', ...result }) + '\n')
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch(() => {
    process.stdout.write(JSON.stringify({ kind: 'schemas', schemas: {}, probed: [] }) + '\n')
  })
}
