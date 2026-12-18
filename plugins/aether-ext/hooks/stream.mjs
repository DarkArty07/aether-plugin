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

// One POST of the request. Resolves once, with { ok: true, final } or { ok: false, message, contextExceeded }.
// Every event of a 200 stream goes to emitLine as it arrives.
function sendRequest(url, key, bodyStr, emitLine) {
  return new Promise((resolve) => {
    const host = url.host
    const clean = (text) => scrub(text, key, url)
    let settled = false
    let responded = false
    const done = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyStr),
      'anthropic-version': '2023-06-01',
    }
    if (typeof key === 'string' && key.length > 0) headers['x-api-key'] = key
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
            contextExceeded: isContextExceeded(res.statusCode, body),
            status: res.statusCode,
          })
        })
        return
      }
      const decoder = createSseDecoder(emitLine)
      res.setEncoding('utf8')
      res.on('data', (chunk) => decoder.feed(chunk))
      res.on('end', () => {
        const result = decoder.finish()
        if (result && result.error) done({ ok: false, message: clean(`${host}: ${result.error}`), contextExceeded: isContextExceeded(res.statusCode, result.error) })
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
  const body = {
    model: input.model,
    max_tokens: positiveInteger(input.maxTokens, DEFAULT_MAX_TOKENS),
    stream: true,
    system: trimmed.system,
    messages: sanitizeMessages(input.messages, input.model, { images: Boolean(rules && rules.images) }),
  }
  if (tools.length > 0) body.tools = tools
  // The reasoning effort of the Messages API. Without one the body has no output_config key at all.
  if (typeof input.effort === 'string' && input.effort.length > 0) body.output_config = { effort: input.effort }
  const bodyStr = JSON.stringify(body)

  const key = typeof input.key === 'string' && input.key.length > 0 ? input.key : undefined
  const outcome = await sendRequest(url, key, bodyStr, emit)
  if (outcome.ok) {
    emit({ kind: 'final', ...outcome.final })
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
