#!/usr/bin/env node
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'

import { createSseDecoder, fixModelLine, isContextExceeded, mapEffort, sanitizeMessages, selectTools } from './protocol.mjs'
import { loadToolSchemas } from './schemas.mjs'

const BONSAI_URL = process.env.EREBUS_BONSAI_URL || 'http://127.0.0.1:18080/v1/messages'
const BONSAI_MODEL = process.env.EREBUS_BONSAI_MODEL || 'bonsai'
const MAX_TOKENS = Number(process.env.EREBUS_BONSAI_MAX_TOKENS || 16384)
// Solo el plugin la enciende: correr este archivo suelto nunca debe cargar el modelo en la GPU.
const AUTO_RELOAD = process.env.EREBUS_BONSAI_AUTO_RELOAD === '1'
const SERVER_BIN = process.env.EREBUS_BONSAI_SERVER_BIN || 'bonsai-server'
const STATE_DIR =
  process.env.EREBUS_BONSAI_STATE_DIR ||
  path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local/state'), 'erebus-bonsai-lead')

const INFLIGHT_FILE = path.join(STATE_DIR, 'in-flight', String(process.pid))
const ACTIVITY_FILE = path.join(STATE_DIR, 'last-activity')

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function touchActivity() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
    const tmp = `${ACTIVITY_FILE}.tmp.${process.pid}`
    fs.writeFileSync(tmp, `${Math.floor(Date.now() / 1000)}\n`, { mode: 0o600 })
    fs.renameSync(tmp, ACTIVITY_FILE)
  } catch {
    // Best-effort activity stamp.
  }
}

function markInFlight() {
  try {
    fs.mkdirSync(path.dirname(INFLIGHT_FILE), { recursive: true, mode: 0o700 })
    fs.writeFileSync(INFLIGHT_FILE, '', { mode: 0o600 })
  } catch {
    // Best-effort marker.
  }
  touchActivity()
}

function clearInFlight() {
  try {
    fs.unlinkSync(INFLIGHT_FILE)
  } catch {
    // Ignore if already removed.
  }
  touchActivity()
}

function appendLog(record) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
    fs.appendFileSync(path.join(STATE_DIR, 'steps.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 })
  } catch {
    // Logging is best-effort.
  }
}

function isLoopback(url) {
  return url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1'
}

function friendlyError(err, url) {
  const code = err && err.code
  if (code === 'ECONNREFUSED') {
    return (
      `El servidor local de Bonsai 2 no responde en ${url.host}. ` +
      'Arráncalo con: bonsai-server start (o cambia a Anthropic con /bonsai off).'
    )
  }
  return `No se pudo hablar con Bonsai 2 en ${url.host}: ${err && err.message ? err.message : String(err)}`
}

function ensureLocalServerReady(url) {
  return new Promise((resolve, reject) => {
    const port = url.port || '18080'
    const child = spawn(SERVER_BIN, ['start', '--quiet'], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, BONSAI_PORT: String(port), EREBUS_BONSAI_STATE_DIR: STATE_DIR },
    })
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c) => {
      stderr += c
    })
    child.on('error', (err) => reject(err))
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `bonsai-server start terminó con código ${code}`))
    })
  })
}

function sendOnce(url, bodyStr, input, toolsCount, messagesCount, reasoningEffort, startedAt) {
  return new Promise((resolve) => {
    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr),
          'anthropic-version': '2023-06-01',
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          let errText = ''
          res.setEncoding('utf8')
          res.on('data', (c) => {
            errText += c
          })
          res.on('end', () => {
            resolve({ ok: false, retryable: res.statusCode === 503, status: res.statusCode, errText })
          })
          return
        }

        const decoder = createSseDecoder(BONSAI_MODEL, emit)
        let ended = false
        res.setEncoding('utf8')
        res.on('data', (chunk) => decoder.feed(chunk))
        // Si el servidor se cae a media respuesta no llega 'end': sin esto el turno terminaría sin decir por qué.
        res.on('close', () => {
          if (!ended) resolve({ ok: false, retryable: false, err: new Error('el servidor local cortó la respuesta a la mitad') })
        })
        res.on('end', () => {
          ended = true
          const result = decoder.finish()
          if (result.error) {
            resolve({ ok: false, retryable: false, status: 200, errText: result.error })
            return
          }
          emit({ kind: 'final', ...result })
          appendLog({
            ts: new Date().toISOString(),
            turnId: input.turnId,
            index: input.index,
            effortRequested: input.effort || null,
            reasoningEffort,
            toolsCount,
            messagesCount,
            elapsedMs: Date.now() - startedAt,
            stopReason: result.stopReason,
            usage: result.usage,
            toolNamesCalled: result.toolUses.map((t) => t.name),
          })
          resolve({ ok: true })
        })
      },
    )

    req.on('error', (err) => {
      // ECONNRESET: el servidor se estaba descargando justo cuando llegó el turno.
      resolve({ ok: false, retryable: Boolean(err) && (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET'), err })
    })

    req.write(bodyStr)
    req.end()
  })
}

async function main() {
  const payloadPath = process.argv[2]
  if (!payloadPath) {
    emit({ kind: 'error', message: 'Falta el archivo de petición para Bonsai 2.' })
    process.exit(2)
  }

  const raw = fs.readFileSync(payloadPath, 'utf8')
  try {
    fs.unlinkSync(payloadPath)
  } catch {
    // Ignore cleanup race.
  }
  const input = JSON.parse(raw)
  const startedAt = Date.now()

  markInFlight()
  const onExit = () => clearInFlight()
  process.on('exit', onExit)
  process.on('SIGTERM', () => {
    clearInFlight()
    process.exit(143)
  })
  process.on('SIGINT', () => {
    clearInFlight()
    process.exit(130)
  })

  const schemas = loadToolSchemas(input.pluginRoot || '', STATE_DIR)
  const tools = selectTools(input.tools || [], input.messages).map((t) => ({
    name: t.name,
    description: t.description || '',
    input_schema: schemas.get(t.name) || { type: 'object', additionalProperties: true },
  }))

  const reasoningEffort = mapEffort(input.effort)
  const bodyObj = {
    model: BONSAI_MODEL,
    max_tokens: Number.isFinite(MAX_TOKENS) && MAX_TOKENS > 0 ? MAX_TOKENS : 16384,
    stream: true,
    system: fixModelLine(input.system || ''),
    messages: sanitizeMessages(input.messages, input.turnThinking || []),
    tools,
    chat_template_kwargs: {
      reasoning_effort: reasoningEffort,
      preserve_thinking: false,
    },
  }
  const bodyStr = JSON.stringify(bodyObj)
  const url = new URL(BONSAI_URL)

  let attempt = await sendOnce(url, bodyStr, input, tools.length, bodyObj.messages.length, reasoningEffort, startedAt)

  if (!attempt.ok && attempt.retryable && AUTO_RELOAD && isLoopback(url)) {
    emit({ kind: 'status', text: 'Bonsai 2 · cargando en GPU (~50 s)...' })
    try {
      await ensureLocalServerReady(url)
      touchActivity()
      emit({ kind: 'status', text: 'Bonsai 2 (AtomicChat) · pensando...' })
      attempt = await sendOnce(url, bodyStr, input, tools.length, bodyObj.messages.length, reasoningEffort, startedAt)
    } catch (reloadErr) {
      appendLog({
        ts: new Date().toISOString(),
        turnId: input.turnId,
        index: input.index,
        error: `auto-reload: ${reloadErr && reloadErr.message ? reloadErr.message : String(reloadErr)}`,
      })
      emit({
        kind: 'error',
        message: `No se pudo recargar Bonsai 2 en la GPU: ${reloadErr && reloadErr.message ? reloadErr.message : String(reloadErr)} (puedes cambiar a Anthropic con /bonsai off).`,
      })
      clearInFlight()
      process.exit(1)
    }
  }

  clearInFlight()

  if (!attempt.ok) {
    if (attempt.err) {
      appendLog({
        ts: new Date().toISOString(),
        turnId: input.turnId,
        index: input.index,
        error: String(attempt.err.message || attempt.err),
      })
      emit({ kind: 'error', message: friendlyError(attempt.err, url) })
    } else {
      appendLog({
        ts: new Date().toISOString(),
        turnId: input.turnId,
        index: input.index,
        status: attempt.status,
        error: String(attempt.errText || '').slice(0, 600),
      })
      const errText = String(attempt.errText || '')
      if (isContextExceeded(attempt.status, errText)) {
        emit({
          kind: 'error',
          contextExceeded: true,
          message:
            'La conversación ya no cabe en la ventana de Bonsai 2. La compacto al terminar este turno; después vuelve a mandar tu mensaje.',
        })
        process.exit(1)
      }
      const hint =
        attempt.status === 503
          ? 'Bonsai 2 todavía está cargando el modelo en la GPU; vuelve a intentarlo en unos segundos.'
          : `Bonsai 2 devolvió HTTP ${attempt.status}: ${errText.slice(0, 300)}`
      emit({ kind: 'error', message: hint })
    }
    process.exit(1)
  }
}

main().catch((err) => {
  clearInFlight()
  emit({ kind: 'error', message: String(err && err.message ? err.message : err) })
  process.exit(1)
})
