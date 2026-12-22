#!/usr/bin/env node
// The child that reads the endpoint's model list. Reads one JSON payload on standard input
// ({ url, key?, timeoutMs?, maxBytes? }) and writes one JSON line on standard output:
// { kind: 'models', models } or { kind: 'error', message }.
import http from 'node:http'
import https from 'node:https'

import { clampModelsLimits, modelsUrlFrom, redact, sanitizeModels } from './protocol.mjs'

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function fail(message) {
  emit({ kind: 'error', message })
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

function scrub(text, key, urls) {
  let out = redact(text, key)
  for (const url of urls) {
    if (!url) continue
    const pieces = []
    if (url.search.length > 0) pieces.push(url.search, url.search.slice(1))
    if (url.pathname !== '/') pieces.push(url.pathname)
    for (const piece of pieces) {
      if (piece.length > 0) out = out.split(piece).join('***')
    }
  }
  return out
}

function fetchModels(url, origUrl, key, { timeoutMs, maxBytes }) {
  return new Promise((resolve) => {
    const clean = (text) => scrub(text, key, [url, origUrl])
    let settled = false
    let req = null
    let timer = null
    const done = (result) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(result)
    }

    const headers = {}
    if (typeof key === 'string' && key.length > 0) {
      headers['x-api-key'] = key
      headers.authorization = `Bearer ${key}`
    }

    const transport = url.protocol === 'https:' ? https : http
    timer = setTimeout(() => {
      if (req) req.destroy()
      done({ ok: false, message: clean(`request timed out after ${timeoutMs} ms`) })
    }, timeoutMs)

    req = transport.request(url, { method: 'GET', headers, agent: false }, (res) => {
      const code = res.statusCode || 0
      if (code >= 300 && code < 400) {
        res.destroy()
        done({ ok: false, message: clean(`endpoint answered with a redirect (${code})`) })
        return
      }
      if (code !== 200) {
        res.destroy()
        done({ ok: false, message: clean(`endpoint answered ${code}`) })
        return
      }
      const chunks = []
      let total = 0
      res.on('data', (chunk) => {
        total += chunk.length
        if (total > maxBytes) {
          res.destroy()
          req.destroy()
          done({ ok: false, message: 'model list exceeded the 2 MB limit' })
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        if (settled) return
        let parsed
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          done({ ok: false, message: 'model list is not valid JSON' })
          return
        }
        const sanitized = sanitizeModels(parsed)
        if (!sanitized.ok) {
          const msg =
            sanitized.reason === 'invalid_shape'
              ? 'model list has no data array'
              : 'model list has no usable model id'
          done({ ok: false, message: msg })
          return
        }
        done({ ok: true, models: sanitized.models })
      })
      res.on('error', (err) => {
        done({ ok: false, message: clean(`connection error (${err.code || 'error'})`) })
      })
      // A response that closes before its end is a cut answer: fail now, not at the timeout (as stream.mjs does).
      res.on('close', () => {
        if (!res.complete) done({ ok: false, message: clean('endpoint closed the model list before its end') })
      })
    })

    req.on('error', (err) => {
      done({ ok: false, message: clean(`cannot connect (${err.code || 'error'})`) })
    })
    req.end()
  })
}

async function main() {
  let input
  try {
    input = JSON.parse(await readAll())
  } catch {
    fail('the request on standard input is not valid JSON')
    return
  }
  if (!input || typeof input !== 'object' || typeof input.url !== 'string') {
    fail('the request has no url')
    return
  }
  let origUrl = null
  try {
    origUrl = new URL(input.url)
  } catch {
    origUrl = null
  }
  const url = modelsUrlFrom(input.url)
  if (!url) {
    fail('the Messages URL path does not end in /messages')
    return
  }
  // A user and a password in the url are never sent, as in stream.mjs: Node would make an Authorization header of them.
  url.username = ''
  url.password = ''
  const key = typeof input.key === 'string' && input.key.length > 0 ? input.key : undefined
  const limits = clampModelsLimits(input.timeoutMs, input.maxBytes)
  const outcome = await fetchModels(url, origUrl, key, limits)
  if (outcome.ok) {
    emit({ kind: 'models', models: outcome.models })
    return
  }
  fail(outcome.message)
}

main().catch(() => fail('the model list request could not be made'))
