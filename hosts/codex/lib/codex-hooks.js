'use strict'

// The hooks of Codex CLI for an Aether thread. A thread is Aether's when the launcher opened it or a message of the
// owner names the `using-aether` skill; in any other thread every hook answers {} and writes nothing.
// Family: host.

const fs = require('node:fs')
const path = require('node:path')
const { writeFileAtomic, readJsonOrNull } = require('./common.js')
const { dataDir: getDataDir } = require('./run.js')
const sessionLib = require('./session.js')
const sessionStart = require('./session-start.js')
const continuityHook = require('./continuity-hook.js')
const continuityPosttool = require('./continuity-posttool.js')
const memory = require('./memory.js')
const guard = require('./codex-guard.js')
const spend = require('./codex-spend.js')

const ACTIVATES = /\$(?:aether-codex:)?(?:using-aether|aether)\b/

const threadFile = (dataDir, id) => path.join(dataDir, 'codex-threads', `${path.basename(String(id))}.json`)

// What the MCP server cannot learn by itself: the folder of each Aether thread. `latest` is the last one seen.
function recordThread(dataDir, session, cwd) {
  fs.mkdirSync(path.join(dataDir, 'codex-threads'), { recursive: true })
  const body = JSON.stringify({ session, cwd })
  writeFileAtomic(threadFile(dataDir, session), body)
  writeFileAtomic(threadFile(dataDir, 'latest'), body)
}
const readThread = (dataDir, id = null) => readJsonOrNull(threadFile(dataDir, id || 'latest'))

const context = (hookEventName, additionalContext) => ({ hookSpecificOutput: { hookEventName, additionalContext } })

// The bootstrap, the notes of session start and the shared memory, as one context.
function activate(input, { dataDir, env, cwd, pluginRoot, now }) {
  const texts = []
  const stdout = { write: (chunk) => texts.push(String(chunk)) }
  const lead = { session_id: input.session_id, agent_type: 'aether:lead', source: input.source || 'startup', cwd }
  sessionLib.markSession(dataDir, input.session_id, now, { opsInMod: false })
  try {
    sessionStart.main({ input: lead, part: null, env, cwd, stdout, now })
  } catch {}
  const notes = texts.flatMap((chunk) => {
    try {
      return [JSON.parse(chunk)?.hookSpecificOutput?.additionalContext].filter(Boolean)
    } catch {
      return []
    }
  })
  try {
    notes.push(...sessionStart.bootstrapParts(pluginRoot).map((part) => part.context).filter(Boolean))
  } catch {}
  try {
    const shared = memory.readSharedMemory({ cwd, env, maxLines: 200 })
    for (const [title, entry] of [['Owner Memory', shared.owner], ['Project Memory', shared.project]]) {
      if (entry.exists && entry.content.trim()) notes.push(`### ${title} (${entry.path})\n${entry.content.trim()}`)
    }
  } catch {}
  return notes.join('\n\n')
}

function handle(input, { env = process.env, pluginRoot = path.resolve(__dirname, '..'), dataDir = null, now = Date.now() } = {}) {
  const event = input && input.hook_event_name
  const session = input && input.session_id
  if (!event || !session) return {}
  const cwd = input.cwd || process.cwd()
  const run = { ...env, AETHER_PLUGIN_ROOT: pluginRoot, AETHER_HARNESS: 'codex' }
  const data = dataDir || getDataDir(run, pluginRoot)
  const subagent = Boolean(input.agent_id || input.agent_type)
  const known = sessionLib.isAetherSession(data, session)
  const starts = !subagent && ((event === 'SessionStart' && env.AETHER_CODEX_LEAD === '1') ||
    (event === 'UserPromptSubmit' && !known && ACTIVATES.test(String(input.prompt || ''))))
  if (!known && !starts) return {}

  if (event === 'PreToolUse') {
    const denial = guard.decide(input, { env: run })
    return denial ? { hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: denial.reason } } : {}
  }
  if (subagent) return {}
  recordThread(data, session, cwd)
  if (starts || event === 'SessionStart') {
    const text = activate(input, { dataDir: data, env: run, cwd, pluginRoot, now })
    return text ? context(event, text) : {}
  }
  if (event === 'PostToolUse') {
    const name = input.tool_name
    const call = guard.PATCH.has(name)
      ? { tool_name: 'Edit', tool_input: { file_path: path.resolve(cwd, (guard.patchFiles(input.tool_input) || ['.'])[0]) } }
      : guard.SHELL.has(name)
        ? { tool_name: 'Bash', tool_input: { command: guard.commandOf(input.tool_input) } }
        : { tool_name: name, tool_input: input.tool_input }
    const res = continuityPosttool.posttool({ session_id: session, cwd, prompt_id: input.turn_id, ...call }, { dataDir: data, env: run, now, home: env.HOME })
    return res ? context(event, res.additionalContext) : {}
  }
  const note = { session_id: session, cwd, last_assistant_message: input.last_assistant_message }
  const continuity = { env: run, home: env.HOME, now, dataDir: data }
  if (event === 'PreCompact') continuityHook.handle('precompact', note, continuity)
  if (event === 'Stop' || event === 'SessionEnd') {
    try {
      spend.ingest({ dataDir: data, session, transcript: input.transcript_path, env: run })
    } catch {}
    const res = continuityHook.handle(event.toLowerCase(), note, continuity)
    if (res && res.additionalContext) return { systemMessage: res.additionalContext }
  }
  return {}
}

module.exports = { handle, readThread, recordThread }
