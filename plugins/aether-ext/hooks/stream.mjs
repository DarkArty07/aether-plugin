#!/usr/bin/env node
// The child that makes one Messages request for the external Lead. It reads one JSON payload on
// standard input and writes NDJSON events on standard output: text, tool, input, then stop and final
// on success, or one error line. It writes no file, keeps no log and reads no configuration variable.
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'

import { createSseDecoder, isContextExceeded, neutralText, redact, sanitizeMessages, selectTools, trimSystem } from './protocol.mjs'
import { loadToolSchemas } from './schemas.mjs'
import { RESPONSES_MODEL, buildResponsesBody, createResponsesDecoder, toResponsesInput } from './responses.mjs'

const DEFAULT_MAX_TOKENS = 16384
const EXCERPT_CHARS = 300

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function fail(message, extra = {}) {
  emit({ kind: 'error', message, ...extra })
  process.exitCode = 1
}

function readAll() {
  return new Promise((resolve, reject) => {
    const chunks = []
    process.stdin.on('data', (c) => chunks.push(c))
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}

function positiveInteger(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
}

// Removes the key and the endpoint's path and query from a text, so that no message carries them. The host is kept
// whole: a short query piece (such as "1") is cut out of the text around the host, never out of the host itself.
function scrub(text, key, url) {
  const secrets = [key]
  if (url.search.length > 0) secrets.push(url.search, url.search.slice(1))
  if (url.pathname !== '/') secrets.push(url.pathname)
  return String(text)
    .split(url.host)
    .map((part) => secrets.reduce((out, secret) => redact(out, secret), part))
    .join(url.host)
}

// The Responses endpoint words a window overflow as "prompt is too long"; Messages keeps the check it has.
function isResponsesContextExceeded(status, text) {
  return isContextExceeded(status, text) || (status !== 503 && /prompt is too long/i.test(String(text || '')))
}

// The history of a Responses request names the external model, as sanitizeMessages does for Messages.
function neutralHistory(messages, model) {
  const neutralContent = (content) => {
    if (typeof content === 'string') return neutralText(content, model)
    if (!Array.isArray(content)) return content
    return content.map((c) => {
      if (!c || typeof c !== 'object') return c
      if (c.type === 'text') return { ...c, text: neutralText(c.text, model) }
      if (c.type === 'tool_result') return { ...c, content: neutralContent(c.content) }
      return c
    })
  }
  return messages.map((m) => (m && typeof m === 'object' ? { ...m, content: neutralContent(m.content) } : m))
}

// The headers of one request. Messages sends the key in x-api-key; Responses sends it as a Bearer token.
function requestHeaders(wire, key, bodyStr) {
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(bodyStr),
  }
  if (wire === 'responses') {
    if (typeof key === 'string' && key.length > 0) headers.Authorization = `Bearer ${key}`
    return headers
  }
  headers['anthropic-version'] = '2023-06-01'
  if (typeof key === 'string' && key.length > 0) headers['x-api-key'] = key
  return headers
}

// One POST of the request. Resolves once, with { ok: true, final } or { ok: false, message, contextExceeded }.
// Every event of a 200 stream goes to emitLine as it arrives.
function sendRequest(url, key, bodyStr, emitLine, wire) {
  return new Promise((resolve) => {
    const host = url.host
    const clean = (text) => scrub(text, key, url)
    // The overflow check of the wire, for a refused request and for an error that arrives inside a 200 stream.
    const overflows = wire === 'responses' ? isResponsesContextExceeded : isContextExceeded
    let settled = false
    let responded = false
    const done = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const headers = requestHeaders(wire, key, bodyStr)
    const transport = url.protocol === 'https:' ? https : http
    // A fresh connection per request: nothing stays open after the answer.
    const req = transport.request(url, { method: 'POST', headers, agent: false }, (res) => {
      responded = true
      res.on('error', cutStream)
      if (res.statusCode !== 200) {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (body += c))
        res.on('end', () => {
          const excerpt = clean(body).slice(0, EXCERPT_CHARS)
          done({
            ok: false,
            message: clean(`${host} answered ${res.statusCode}: ${excerpt}`),
            contextExceeded: overflows(res.statusCode, body),
            status: res.statusCode,
          })
        })
        return
      }
      const decoder = wire === 'responses' ? createResponsesDecoder(emitLine) : createSseDecoder(emitLine)
      res.setEncoding('utf8')
      res.on('data', (chunk) => decoder.feed(chunk))
      res.on('end', () => {
        const result = decoder.finish()
        if (result && result.error) done({ ok: false, message: clean(`${host}: ${result.error}`), contextExceeded: overflows(res.statusCode, result.error) })
        else done({ ok: true, final: result })
      })
    })
    const cutStream = () => done({ ok: false, message: clean(`${host} cut the stream`) })
    // A response that closes before its end, or fails in the middle, is a cut stream.
    req.on('error', (err) => {
      if (responded) cutStream()
      else done({ ok: false, message: clean(`cannot connect to ${host} (${err.code || 'error'})`) })
    })
    req.on('close', () => {
      if (responded) cutStream()
    })
    req.end(bodyStr)
  })
}

// The trimming rules of one model, from config/sanitize.json of the plugin. No file, no rule: nothing is trimmed.
function rulesFor(pluginRoot, model) {
  try {
    const file = path.join(pluginRoot || path.join(path.dirname(new URL(import.meta.url).pathname), '..'), 'config', 'sanitize.json')
    const table = JSON.parse(fs.readFileSync(file, 'utf8'))
    const rules = table && table.models && table.models[model]
    return rules && typeof rules === 'object' ? rules : null
  } catch {
    return null
  }
}

async function main() {
  let input
  try {
    input = JSON.parse(await readAll())
  } catch {
    fail('the request on standard input is not valid JSON')
    return
  }
  if (!input || typeof input !== 'object' || typeof input.url !== 'string' || typeof input.model !== 'string' || input.model.length === 0) {
    fail('the request has no url or model')
    return
  }
  let url
  try {
    url = new URL(input.url)
  } catch {
    fail('the url of the request is not a valid URL')
    return
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('the url of the request must be http or https')
    return
  }
  // A user and a password in the url are never sent: the key travels in x-api-key only.
  url.username = ''
  url.password = ''

  const schemas = loadToolSchemas(input.pluginRoot || '', input.configDir || '')
  const tools = selectTools(input.tools, input.messages).map((t) => ({
    name: t.name,
    description: neutralText(t.description || '', input.model),
    input_schema: t.input_schema || schemas.get(t.name) || { type: 'object', additionalProperties: true },
  }))
  const rules = rulesFor(input.pluginRoot, input.model)
  const trimmed = trimSystem(input.system || '', rules)
  if (trimmed.removed > 0) emit({ kind: 'trim', model: input.model, bytes: trimmed.removed })
  const wire = input.wire === 'responses' ? 'responses' : 'messages'
  const key = typeof input.key === 'string' && input.key.length > 0 ? input.key : undefined
  let bodyStr
  if (wire === 'responses') {
    // The key goes only to the configured origin: a request to any other origin is never made.
    if (typeof input.origin !== 'string' || url.origin !== input.origin) {
      fail(`${url.host} is not the configured origin`)
      return
    }
    const history = Array.isArray(input.messages) ? neutralHistory(input.messages, input.model) : []
    const converted = toResponsesInput(history, { model: input.model, images: Boolean(rules && rules.images), opaque: input.opaque || [] })
    for (const text of converted.notices) emit({ kind: 'notice', text })
    bodyStr = JSON.stringify(buildResponsesBody({ model: input.model, instructions: trimmed.system, input: converted.input, tools, effort: input.effort }))
  } else {
    const body = {
      model: input.model,
      max_tokens: positiveInteger(input.maxTokens, DEFAULT_MAX_TOKENS),
      stream: true,
      system: trimmed.system,
      // La capacidad de imágenes de Astra solo se confirmó para Responses, no para su ruta de respaldo.
      messages: sanitizeMessages(input.messages, input.model, { images: input.model !== RESPONSES_MODEL && Boolean(rules?.images) }),
    }
    if (tools.length > 0) body.tools = tools
    // The reasoning effort of the Messages API. Without one the body has no output_config key at all.
    if (typeof input.effort === 'string' && input.effort.length > 0) body.output_config = { effort: input.effort }
    bodyStr = JSON.stringify(body)
  }

  const outcome = await sendRequest(url, key, bodyStr, emit, wire)
  if (outcome.ok) {
    // Responses: the opaque state goes out as its own line, before final, which then carries no items.
    const { items, ...final } = outcome.final
    if (wire === 'responses') emit({ kind: 'state', items })
    emit({ kind: 'final', ...final })
    return
  }
  // An endpoint that refuses the effort (400 or 422) is told which effort was sent and how to stop sending it.
  let message = outcome.message
  if (input.effort && (outcome.status === 400 || outcome.status === 422) && !outcome.contextExceeded) {
    message += ` (effort "${input.effort}" was sent; /aeth-ext effort auto stops sending it)`
  }
  fail(message, outcome.contextExceeded ? { contextExceeded: true } : {})
}

main().catch(() => fail('the request could not be made'))
