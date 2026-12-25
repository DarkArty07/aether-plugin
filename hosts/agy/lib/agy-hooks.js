'use strict'

// Lifecycle hook dispatcher for Antigravity CLI (camelCase JSON stdin/stdout, exit 0 always).
// Handles SessionStart, PreToolUse, PostToolUse, PreInvocation, PostInvocation, and Stop
// with role isolation (--role lead|writer|examiner|implementer|readonly).
// Family: none.
// Taken from aether-agy 67bc838, lib/agy-hooks.js.

const fs = require('node:fs')
const path = require('node:path')
const { isObject, readJsonOrNull, writeFileAtomic } = require('./common.js')
const { dataDir: getDataDir } = require('./run.js')
const guard = require('./agy-guard.js')
const agySpend = require('./agy-spend.js')
const quotabrake = require('./agy-quotabrake.js')
const continuityHook = require('./continuity-hook.js')
const continuityPosttool = require('./continuity-posttool.js')
const continuityStore = require('./continuity-store.js')
const memory = require('./memory.js')
const observeHook = require('./observe-hook.js')
const observeDigest = require('./observe-digest.js')
const sessionStart = require('./session-start.js')

const TOOL_NAME_MAP = {
  write_file: 'Write',
  edit_file: 'Edit',
  read_file: 'Read',
  run_command: 'Bash',
  schedule: 'ScheduleWakeup',
}

function invocationFile(dataDir, sessionId) {
  return path.join(dataDir, 'invocations', `${sessionId}.json`)
}

function pendingNoticeFile(dataDir, sessionId) {
  return path.join(dataDir, 'pending-notices', `${sessionId}.json`)
}

function queueNotice(dataDir, sessionId, text) {
  if (!sessionId || typeof text !== 'string' || !text.trim()) return
  const file = pendingNoticeFile(dataDir, sessionId)
  const prev = readJsonOrNull(file)
  const list = Array.isArray(prev) ? prev : []
  if (!list.includes(text)) list.push(text)
  writeFileAtomic(file, `${JSON.stringify(list)}\n`)
}

function drainNotices(dataDir, sessionId) {
  if (!sessionId) return []
  const file = pendingNoticeFile(dataDir, sessionId)
  const prev = readJsonOrNull(file)
  try {
    fs.rmSync(file, { force: true })
  } catch {}
  return Array.isArray(prev) ? prev.filter((x) => typeof x === 'string' && x.trim() !== '') : []
}


// Identical limits for both Aether readers. Count UTF-8 bytes without
// splitting a code point. Keep a visible marker if either limit applies.
function memoryExcerpt(entry) {
  const text = entry.content
  const over = Buffer.byteLength(text, 'utf8') > 25000
  if (!entry.truncated && !over) return text
  const marker = '\n[Aether: índice parcial. Consulta el archivo original si hace falta.]'
  const limit = 25000 - Buffer.byteLength(marker)
  let used = 0, end = 0
  for (const char of text) {
    used += Buffer.byteLength(char)
    if (used > limit) break
    end += char.length
  }
  return text.slice(0, end) + marker
}

function buildSharedMemorySummary(cwd, env) {
  try {
    const res = memory.readSharedMemory({ cwd, env, maxLines: 200 })
    const sections = []
    if (res.owner.exists && res.owner.content.trim()) {
      sections.push(`### Owner Memory (${res.owner.path})\n${memoryExcerpt(res.owner).trim()}`)
    }
    if (res.project.exists && res.project.content.trim()) {
      sections.push(`### Project Memory (${res.project.path})\n${memoryExcerpt(res.project).trim()}`)
    }
    return sections.join('\n\n')
  } catch {
    return ''
  }
}

function handleSessionStart(input, { role, dataDir, env, cwd, pluginRoot, now }) {
  if (role !== 'lead') return {}
  const sessionId = input.conversationId || input.session_id
  if (!sessionId) return {}

  const captured = []
  const captureStdout = { write: (chunk) => captured.push(String(chunk)) }
  const synthetic = { session_id: sessionId, agent_type: 'aether:lead', source: 'startup', cwd }
  const effectiveEnv = { ...env, AETHER_DATA_DIR: dataDir, AETHER_PLUGIN_ROOT: pluginRoot, AETHER_HARNESS: 'agy' }

  try {
    sessionStart.main({ input: synthetic, part: null, env: effectiveEnv, cwd, stdout: captureStdout, now })
  } catch {}

  const messages = []
  for (const chunk of captured) {
    try {
      const parsed = JSON.parse(chunk)
      const addCtx = parsed?.hookSpecificOutput?.additionalContext
      if (typeof addCtx === 'string' && addCtx.trim()) messages.push(addCtx.trim())
    } catch {}
  }

  try {
    const parts = sessionStart.bootstrapParts(pluginRoot)
    for (const part of parts) {
      if (part?.context) messages.push(part.context)
    }
  } catch {}

  const memText = buildSharedMemorySummary(cwd, effectiveEnv)
  if (memText) messages.push(memText)

  if (Number.isInteger(input.initialNumSteps) || true) {
    try {
      writeFileAtomic(invocationFile(dataDir, sessionId), `${JSON.stringify({ lastNumSteps: 1, updatedAt: now() })}\n`)
    } catch {}
  }

  if (messages.length === 0) return {}
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: messages.join('\n\n'),
          metadata: { source: 'aether-session-start', plugin: 'aether-agy' },
        },
      },
    ],
  }
}

function handlePreToolUse(input, { role, dataDir, env }) {
  try {
    const denial = guard.decideAgy(input, { role, dataDir, env })
    if (denial && denial.reason) {
      return { decision: 'deny', reason: denial.reason }
    }
    return { decision: 'allow' }
  } catch (err) {
    return {
      decision: 'deny',
      reason: `aether-guard internal error (fail-closed): ${err && err.message ? err.message : String(err)}`,
    }
  }
}

function handlePostToolUse(input, { role, dataDir, env, cwd, now }) {
  if (role !== 'lead') return {}
  const sessionId = input.conversationId || input.session_id
  if (!sessionId) return {}
  const tc = isObject(input.toolCall) ? input.toolCall : {}
  const rawName = tc.name || ''
  const mappedName = TOOL_NAME_MAP[rawName] || rawName
  const args = isObject(tc.args) ? tc.args : {}
  const toolInput = {
    file_path: args.Path ?? args.file_path,
    command: args.CommandLine ?? args.command,
    prompt: args.Prompt ?? args.prompt,
  }

  if (typeof input.error === 'string' && input.error.trim() !== '') {
    try {
      observeHook.handleHook(
        { hook_event_name: 'PostToolUseFailure', session_id: sessionId, cwd, tool_name: mappedName, error: input.error },
        { dataDir, env, now: now() },
      )
    } catch {}
  }

  // run_command names its own folder in Cwd; without it the command runs in the session's.
  const commandCwd = typeof args.Cwd === 'string' && args.Cwd !== '' ? path.resolve(cwd, args.Cwd) : cwd
  const failed = typeof input.error === 'string' && input.error.trim() !== ''
  let extra = null
  try {
    const ctx = { dataDir, env, now: now(), home: env.HOME }
    const res = continuityPosttool.posttool({ session_id: sessionId, cwd, command_cwd: commandCwd, failed, tool_name: mappedName, tool_input: toolInput }, ctx)
    if (res && typeof res.additionalContext === 'string' && res.additionalContext.trim() !== '') {
      extra = res.additionalContext.trim()
    }
  } catch {}

  if (!extra) return {}
  if (typeof input.result === 'string' && input.result.trim() !== '') {
    return { overwriteResult: `${input.result}\n\n${extra}` }
  }
  queueNotice(dataDir, sessionId, extra)
  return {}
}

function handlePreInvocation(input, { role, dataDir, env, cwd, now }) {
  if (role !== 'lead') return {}
  const sessionId = input.conversationId || input.session_id
  if (!sessionId) return {}

  const steps = []
  const invFile = invocationFile(dataDir, sessionId)
  const prev = readJsonOrNull(invFile) || {}
  const curSteps = Number.isInteger(input.initialNumSteps) ? input.initialNumSteps : null
  const prevSteps = Number.isInteger(prev.lastNumSteps) ? prev.lastNumSteps : null

  // Heuristic compaction re-injection (agy has no PreCompact/PostCompact hooks).
  if (curSteps !== null && prevSteps !== null && prevSteps > 4 && curSteps < prevSteps) {
    try {
      const ctx = { dataDir, env, now: now(), home: env.HOME }
      continuityHook.handle('precompact', { session_id: sessionId, cwd, trigger: 'heuristic' }, ctx)
      observeHook.handleHook({ hook_event_name: 'PreCompact', session_id: sessionId, cwd, trigger: 'heuristic' }, { dataDir, env, now: now() })
    } catch {}
    let noteSummary = ''
    try {
      const note = continuityStore.readNote(continuityStore.continuityDir({ cwd, env }), sessionId)
      if (note && note.lastMessage) noteSummary = ` Last continuity message: ${String(note.lastMessage).slice(0, 300)}`
    } catch {}
    steps.push({
      systemMessage: {
        systemMessage: `Aether compaction recovery: follow using-aether rules (use aether_delegate for tasks and aether_flow for the design and the swarm; respect guard and quota brake).${noteSummary}`,
        metadata: { source: 'aether-compaction-heuristic' },
      },
    })
  }

  if (curSteps !== null) {
    try {
      writeFileAtomic(invFile, `${JSON.stringify({ lastNumSteps: curSteps, updatedAt: now() })}\n`)
    } catch {}
  }

  for (const msg of drainNotices(dataDir, sessionId)) {
    steps.push({ systemMessage: { systemMessage: msg, metadata: { source: 'aether-posttool-notice' } } })
  }
  return steps.length > 0 ? { injectSteps: steps } : {}
}

// The Lead's own thread is in no meter on agy: each close of a turn meters its transcript. It never fails a hook.
function meterSpend(input, { dataDir, env }) {
  try {
    agySpend.ingest({ dataDir, session: input.conversationId || input.session_id, transcript: input.transcriptPath, env })
  } catch {}
}

function handlePostInvocation(input, { role, dataDir, env, now, exec }) {
  if (role !== 'lead') return {}
  const sessionId = input.conversationId || input.session_id
  if (!sessionId) return {}
  meterSpend(input, { dataDir, env })
  const res = quotabrake.evaluatePostInvocation({
    dataDir,
    sessionId,
    modelName: input.modelName || '',
    env,
    now,
    exec,
  })
  if (res.triggered && Array.isArray(res.injectSteps)) {
    return { injectSteps: res.injectSteps }
  }
  return {}
}

const TRANSCRIPT_CHUNK_BYTES = 64 * 1024
const TRANSCRIPT_MAX_SCAN_BYTES = 16 * 1024 * 1024
const TRANSCRIPT_MAX_LINE_BYTES = 4 * 1024 * 1024
const STOP_TRANSCRIPT_SCAN = Symbol('STOP_TRANSCRIPT_SCAN')

function resolveTranscriptCandidates(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== 'string') return []
  const dir = path.dirname(transcriptPath)
  const base = path.basename(transcriptPath)
  const candidates = [transcriptPath]
  if (base === 'transcript_full.jsonl') candidates.push(path.join(dir, 'transcript.jsonl'))
  else if (base === 'transcript.jsonl') candidates.push(path.join(dir, 'transcript_full.jsonl'))
  return candidates
}

function inspectTranscriptLine(line) {
  let rec
  try {
    rec = JSON.parse(line)
  } catch {
    return null
  }
  if (!isObject(rec)) return null
  if (rec.type === 'USER_INPUT') return STOP_TRANSCRIPT_SCAN
  if (rec.type === 'PLANNER_RESPONSE' && rec.source === 'MODEL') {
    if (Array.isArray(rec.tool_calls) && rec.tool_calls.length > 0) return null
    if (typeof rec.content === 'string' && rec.content.trim() !== '') {
      return rec.content.trim()
    }
  }
  return null
}

// Scans a JSONL transcript backwards in chunks so large files do not slow down Stop.
function extractLastAssistantMessageFromFile(filePath) {
  let fd
  try {
    fd = fs.openSync(filePath, 'r')
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || stat.size === 0) return null

    let pos = stat.size
    let bytesScanned = 0
    let carry = Buffer.alloc(0)

    while (pos > 0 && bytesScanned < TRANSCRIPT_MAX_SCAN_BYTES) {
      const toRead = Math.min(TRANSCRIPT_CHUNK_BYTES, pos, TRANSCRIPT_MAX_SCAN_BYTES - bytesScanned)
      pos -= toRead
      bytesScanned += toRead

      const chunk = Buffer.allocUnsafe(toRead)
      const n = fs.readSync(fd, chunk, 0, toRead, pos)
      const slice = n === toRead ? chunk : chunk.subarray(0, n)
      const buf = carry.length > 0 ? Buffer.concat([slice, carry]) : slice

      let processBuf
      if (pos > 0) {
        const firstNl = buf.indexOf(0x0a)
        if (firstNl === -1) {
          carry = buf.length > TRANSCRIPT_MAX_LINE_BYTES ? Buffer.alloc(0) : buf
          continue
        }
        carry = buf.subarray(0, firstNl)
        processBuf = buf.subarray(firstNl + 1)
      } else {
        carry = Buffer.alloc(0)
        processBuf = buf
      }

      let end = processBuf.length
      while (end > 0) {
        const nl = processBuf.lastIndexOf(0x0a, end - 1)
        const start = nl === -1 ? 0 : nl + 1
        if (start < end) {
          const line = processBuf.toString('utf8', start, end).trim()
          if (line) {
            const found = inspectTranscriptLine(line)
            if (found === STOP_TRANSCRIPT_SCAN) return null
            if (typeof found === 'string') return found
          }
        }
        if (nl === -1) break
        end = nl
      }
    }
    return null
  } catch {
    return null
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd)
      } catch {}
    }
  }
}

function readLastAssistantMessage(transcriptPath) {
  for (const file of resolveTranscriptCandidates(transcriptPath)) {
    try {
      if (!fs.statSync(file).isFile()) continue
    } catch {
      continue
    }
    return extractLastAssistantMessageFromFile(file)
  }
  return null
}

function handleStop(input, { role, dataDir, env, cwd, now }) {
  if (role !== 'lead') return {}
  const sessionId = input.conversationId || input.session_id
  if (!sessionId) return {}
  meterSpend(input, { dataDir, env })

  const ctx = { dataDir, env, now: now(), home: env.HOME }
  const lastMessage = readLastAssistantMessage(input.transcriptPath)
  const msgPatch = lastMessage ? { last_assistant_message: lastMessage } : {}
  // One Stop delivers one message: the brake's goes first, and a Stop that already continued delivers none. The reminders of
  // continuity are asked for only when they can be delivered, so none is marked as told without reaching the Lead.
  const brake = input.continuationActive ? null : quotabrake.isBrakeActive(dataDir, sessionId, now)
  const brakeSpeaks = Boolean(brake && !quotabrake.hasScheduledWakeup(input.transcriptPath, brake.triggeredAt))
  let continuityOut = null
  try {
    if (input.terminationReason === 'ERROR') {
      continuityHook.handle('stopfailure', { session_id: sessionId, cwd, error: input.error || 'ERROR', ...msgPatch }, ctx)
      observeHook.handleHook({ hook_event_name: 'StopFailure', session_id: sessionId, cwd, error: input.error || 'ERROR' }, { dataDir, env, now: now() })
    } else {
      continuityOut = continuityHook.handle('stop', { session_id: sessionId, cwd, ...msgPatch }, { ...ctx, notify: !input.continuationActive && !brakeSpeaks })
      if (!input.continuationActive) {
        observeDigest.digestSession(dataDir, sessionId)
      }
    }
  } catch {}

  if (!input.continuationActive) {
    if (brakeSpeaks) {
      return {
        decision: 'continue',
        reason: `Aether quota brake is active (${brake.bucket} at ${Math.round(brake.remaining * 100)}%). Save state and invoke schedule(DurationSeconds=${brake.waitSeconds}, Prompt="Resume after quota reset") before ending.`,
      }
    }
    if (continuityOut && typeof continuityOut.additionalContext === 'string' && continuityOut.additionalContext.trim() !== '') {
      return {
        decision: 'continue',
        reason: continuityOut.additionalContext.trim(),
      }
    }
  }
  return {}
}

function handle(input, { role = 'lead', env = process.env, pluginRoot = path.resolve(__dirname, '..'), dataDir = null, now = Date.now, exec } = {}) {
  if (!isObject(input)) return {}
  const event = input.hookEventName || input.hook_event_name || ''
  const resolvedEnv = { ...env, AETHER_PLUGIN_ROOT: pluginRoot, AETHER_HARNESS: 'agy' }
  const resolvedDataDir = dataDir || getDataDir(resolvedEnv, pluginRoot)
  const cwd = typeof input.cwd === 'string' && input.cwd !== '' ? input.cwd : process.cwd()
  const opts = { role, dataDir: resolvedDataDir, env: resolvedEnv, cwd, pluginRoot, now, exec }

  if (event === 'SessionStart') return handleSessionStart(input, opts)
  if (event === 'PreToolUse') return handlePreToolUse(input, opts)
  if (event === 'PostToolUse') return handlePostToolUse(input, opts)
  if (event === 'PreInvocation') return handlePreInvocation(input, opts)
  if (event === 'PostInvocation') return handlePostInvocation(input, opts)
  if (event === 'Stop') return handleStop(input, opts)
  return {}
}

module.exports = { handle }
