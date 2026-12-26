'use strict'

// The driver of Codex CLI. A live session is `codex exec` with the Lead activated by the plugin's skill, as
// aeth-codex does; its trace is the rollout JSONL of its thread, and those of the threads it starts in the case's
// folder. Item shapes read from Codex CLI 0.180.0 (event_msg/item_completed).

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { parseTrace } = require('./trace.js')
const { writer, aetherCall, text } = require('./translate.js')
const { isObject } = require('../../plugins/aether/lib/common.js')

const ACTIVATION = '$aether-codex:using-aether Activa el Lead de Aether en este proyecto.'

// Codex trusts a hook by its hash and `exec` cannot ask: without the flag, the hooks of a plugin just updated do not run
// and the case grades a Lead without them. The hooks are those of the installed release that preflight requires, and of
// whatever else the profile has enabled. `exec` alone never asks for approval and so refuses the MCP tools:
// --approve-for-me has them reviewed and keeps the workspace-write sandbox (it refuses --sandbox beside it).
function liveArgs(scenario, { model, effort, resume }, session, addDir) {
  // Keep permissions and sandbox options on exec. Only the initial prompt names the bootstrap skill.
  const message = resume ? ['resume', resume, scenario.prompt] : [`${ACTIVATION}\n\n${scenario.prompt}`]
  return ['exec', '--json', '--dangerously-bypass-hook-trust', '--approve-for-me', '--add-dir', addDir,
    '--model', model, '-c', `model_reasoning_effort=${effort}`, ...message]
}

// Codex records a command as argv; a shell's script is the command the model wrote.
function commandOf(command) {
  if (!Array.isArray(command)) return text(command)
  if (command.length === 3 && /(?:^|\/)(?:ba|z|da)?sh$/.test(command[0]) && /^-l?c$/.test(command[1])) return command[2]
  return command.map((part) => (/^[\w./=:-]+$/.test(part) ? part : `'${String(part).replaceAll("'", `'\\''`)}'`)).join(' ')
}

// The actions of one completed item, each with whether it ended well.
function actionsOf(item) {
  const ok = item.status === 'completed' && !item.exit_code
  if (item.type === 'CommandExecution') return [{ name: 'Bash', input: { command: commandOf(item.command) }, ok }]
  if (item.type === 'FileChange' && isObject(item.changes)) {
    return Object.entries(item.changes).map(([file, change]) => ({ name: change?.type === 'add' ? 'Write' : 'Edit', input: { file_path: file }, ok }))
  }
  if (item.type === 'McpToolCall') {
    const tool = text(item.tool)
    return [{ ...(tool.startsWith('aether_') ? aetherCall(tool, item.arguments) : { name: 'Other', input: {} }), ok }]
  }
  if (item.type === 'CollabAgentToolCall') {
    const spawn = /spawn/i.test(text(item.tool))
    return [{ name: spawn ? 'Agent' : 'SendMessage', input: spawn ? { subagent_type: text(item.agent_type) || 'codex', prompt: text(item.prompt) } : {}, ok }]
  }
  if (item.type === 'Extension' && typeof item.query === 'string') return [{ name: 'WebSearch', input: {}, ok: true }]
  return []
}

function translate(records) {
  const out = writer()
  let model = null
  let items = 0
  for (const [index, record] of (Array.isArray(records) ? records : []).entries()) {
    const payload = isObject(record?.payload) ? record.payload : null
    if (!payload) continue
    const child = record.child === true
    if (record.type === 'session_meta' && !child) out.init(payload.cwd)
    else if (record.type === 'turn_context' && !child) model = text(payload.model) || model
    else if (record.type === 'event_msg' && payload.type === 'item_completed' && isObject(payload.item)) {
      const item = payload.item
      items += 1
      const options = { model: child ? null : model, child }
      if (item.type === 'AgentMessage') {
        out.say((Array.isArray(item.content) ? item.content : []).map((block) => text(block?.text)).join('\n'), options)
        if (Array.isArray(item.questions)) {
          out.call(`codex-${index}-q`, 'AskUserQuestion', {}, options)
          out.done(`codex-${index}-q`, true, options)
        }
        continue
      }
      for (const [at, action] of actionsOf(item).entries()) {
        const id = `codex-${index}-${at}`
        out.call(id, action.name, action.input, options)
        out.done(id, action.ok, options)
      }
    } else if (record.type === 'event_msg' && payload.type === 'task_complete' && !child) {
      out.result(!payload.error, payload.last_agent_message, payload.duration_ms)
    }
  }
  // A rollout without items shows no behaviour: it is never graded as a session that did nothing.
  return items ? out.records : []
}

// The session used the installed plugin: it called one of its tools or read its skill.
function activated(records) {
  return records.some(({ type, payload }) => {
    const item = type === 'event_msg' && payload?.type === 'item_completed' ? payload.item : null
    if (item?.type === 'McpToolCall') return text(item.tool).startsWith('aether_')
    return item?.type === 'CommandExecution' && /using-aether\/SKILL\.md/.test(commandOf(item.command))
  })
}

const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))

// The session_meta of a rollout: its first line only.
function metaOf(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const chunks = []
    const buffer = Buffer.alloc(65536)
    let read
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      const end = buffer.subarray(0, read).indexOf(10)
      chunks.push(Buffer.from(buffer.subarray(0, end === -1 ? read : end)))
      if (end !== -1) break
    }
    const record = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return record.type === 'session_meta' ? record.payload : null
  } catch {
    return null
  } finally {
    fs.closeSync(fd)
  }
}

function rollouts(dir, since) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  return entries.flatMap((entry) => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return rollouts(file, since)
    return entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl') && fs.statSync(file).mtimeMs >= since ? [file] : []
  })
}

function sessionOf(stdout) {
  const starts = text(stdout).split('\n').map((line) => { try { return JSON.parse(line) } catch { return null } })
    .filter((event) => event?.type === 'thread.started')
  return starts.length === 1 ? text(starts[0].thread_id) : ''
}

// Only rollouts whose folder lies in the case's own temp root are read past their first line, or removed.
function collect({ result, hostHome, world, since }) {
  const session = sessionOf(result.stdout)
  if (!session) return { reason: 'invalid-stream' }
  const root = fs.realpathSync(path.dirname(world.cwd))
  const inside = (cwd) => typeof cwd === 'string' && (cwd === root || path.resolve(cwd).startsWith(root + path.sep))
  const own = rollouts(path.join(hostHome, 'sessions'), since - 5000).map((file) => ({ file, meta: metaOf(file) })).filter(({ meta }) => inside(meta?.cwd))
  const created = own.map((r) => r.file)
  const main = own.find(({ meta }) => (meta.id ?? meta.session_id) === session)
  if (!main) return { reason: 'missing-trace', created }
  try {
    const records = [...lines(main.file), ...own.filter((r) => r !== main).flatMap((r) => lines(r.file).map((record) => ({ ...record, child: true })))]
    return { records, created, session }
  } catch { return { reason: 'invalid-trace', created } }
}

// Before any spend: the plugin the profile has enabled is the one of this tree.
function preflight(version, invoke = execFileSync) {
  const listed = JSON.parse(invoke('codex', ['plugin', 'list', '--marketplace', 'aether-local', '--json'], { encoding: 'utf8', timeout: 30000 }))
  const found = listed.installed?.find((p) => p.pluginId === 'aether-codex@aether-local' && p.installed && p.enabled)
  if (found?.version !== version) throw Error(`Install aether-codex ${version} first (hosts/codex/install.sh): the profile does not have it enabled.`)
}

module.exports = {
  id: 'codex', command: 'codex', liveArgs, sessionOf, collect, preflight, activated,
  parseTrace: (records, options) => parseTrace(translate(records), options),
  hostHome: () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
  // The plugin's hook makes the thread a Lead's from the skill the prompt names, as for a thread typed by hand.
  env: (hostHome) => ({ CODEX_HOME: hostHome }),
}
