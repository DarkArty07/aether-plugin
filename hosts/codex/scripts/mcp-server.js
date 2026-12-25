#!/usr/bin/env node
'use strict'
// From aether-codex 67bc838, scripts/mcp-server.js, adapted to Codex CLI: the thread comes in _meta.

// Zero-dependency stdio MCP server (JSON-RPC 2.0) for aether-codex.
// Supports both newline-delimited JSON-RPC (standard MCP stdio) and Content-Length framed input.
// Never writes non-JSON-RPC output to stdout.

const path = require('node:path')
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const { TOOL_DEFINITIONS, callTool } = require(path.join(PLUGIN_ROOT, 'lib', 'mcp-tools.js'))

const SERVER_INFO = {
  name: 'aether-codex-mcp',
  version: readPluginVersion(),
}

function readPluginVersion() {
  try {
    return require(path.join(PLUGIN_ROOT, '.codex-plugin', 'plugin.json')).version || '0.1.0'
  } catch {
    return '0.1.0'
  }
}

let framedMode = false

function sendMessage(msg) {
  const json = JSON.stringify(msg)
  if (framedMode) {
    const len = Buffer.byteLength(json, 'utf8')
    process.stdout.write(`Content-Length: ${len}\r\n\r\n${json}`)
  } else {
    process.stdout.write(`${json}\n`)
  }
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: '2.0', id, result })
}

function sendError(id, code, message) {
  sendMessage({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
}

async function handleRequest(req) {
  if (!req || typeof req !== 'object') return
  const { id, method, params } = req
  const isNotification = id === undefined || id === null

  if (method === 'notifications/initialized' || method === 'initialized') return

  if (method === 'initialize') {
    const protocolVersion = (params && typeof params.protocolVersion === 'string' && params.protocolVersion) || '2024-11-05'
    sendResult(id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
    })
    return
  }

  if (method === 'ping') {
    if (!isNotification) sendResult(id, {})
    return
  }

  if (method === 'tools/list') {
    sendResult(id, { tools: TOOL_DEFINITIONS })
    return
  }

  if (method === 'tools/call') {
    const toolName = params && params.name
    const toolArgs = (params && params.arguments) || {}
    if (typeof toolName !== 'string' || !toolName) {
      sendError(id, -32602, 'tools/call missing tool name')
      return
    }
    try {
      const data = await callTool(toolName, toolArgs, {
        env: process.env,
        cwd: null,
        threadId: (params && params._meta && params._meta.threadId) || null,
        pluginRoot: PLUGIN_ROOT,
      })
      sendResult(id, {
        content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
        isError: Boolean(data && typeof data === 'object' && data.ok === false && data.error),
      })
    } catch (err) {
      sendResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }) }],
        isError: true,
      })
    }
    return
  }

  if (!isNotification) {
    sendError(id, -32601, `method not found: ${String(method)}`)
  }
}

let buffer = Buffer.alloc(0)
let queue = Promise.resolve()

function enqueue(rawJson) {
  queue = queue.then(async () => {
    let req
    try {
      req = JSON.parse(rawJson)
    } catch {
      sendError(null, -32700, 'Parse error')
      return
    }
    await handleRequest(req)
  }).catch((err) => {
    process.stderr.write(`mcp-server error: ${err && err.stack ? err.stack : err}\n`)
  })
}

function drainBuffer() {
  while (buffer.length > 0) {
    const textStart = buffer.toString('utf8', 0, Math.min(buffer.length, 32))
    if (/^Content-Length:\s*\d+/i.test(textStart)) {
      framedMode = true
      const sepIdx = buffer.indexOf('\r\n\r\n')
      if (sepIdx === -1) return
      const header = buffer.slice(0, sepIdx).toString('utf8')
      const m = /Content-Length:\s*(\d+)/i.exec(header)
      if (!m) {
        buffer = buffer.slice(sepIdx + 4)
        continue
      }
      const len = Number(m[1])
      const total = sepIdx + 4 + len
      if (buffer.length < total) return
      const body = buffer.slice(sepIdx + 4, total).toString('utf8')
      buffer = buffer.slice(total)
      enqueue(body)
    } else {
      const nlIdx = buffer.indexOf('\n')
      if (nlIdx === -1) return
      const line = buffer.slice(0, nlIdx).toString('utf8').trim()
      buffer = buffer.slice(nlIdx + 1)
      if (line) enqueue(line)
    }
  }
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  drainBuffer()
})

process.stdin.on('end', () => {
  const rest = buffer.toString('utf8').trim()
  if (rest) enqueue(rest)
})
