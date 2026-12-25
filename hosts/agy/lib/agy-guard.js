'use strict'

// The guard of Antigravity CLI: its hook input in the core's terms, and the restrictions only agy needs (read-only
// roles, direct subagents, the quota brake). Every other rule is the core's lib/guard.js.
// Taken from aether-agy 67bc838, lib/guard.js (normalizeAgyInput to decideAgy), without its copy of the core guard.

const fs = require('node:fs')
const path = require('node:path')
const { isObject } = require('./common.js')
const { dataDir: getDataDir } = require('./run.js')
const {
  commandSegments, redirectTargets, lineShape, decide, decideBash,
  gitCall, gitRuns, namedOf, wrapperWrites, GIT_READS, FIND_WRITE_ACTIONS,
} = require('./guard.js')

const LEAD = 'aether:lead'
const WRITER = 'aether:writer'
const EXAMINER = 'aether:examiner'
const ROLE_TO_AGENT = {
  lead: LEAD,
  writer: WRITER,
  examiner: EXAMINER,
  implementer: 'aether:implementer',
  readonly: 'aether:readonly',
}
const PARETO_GUARDED_AGENTS = new Set([
  'aether-implementer',
  'aether-writer',
  'aether-judge',
  'aether-examiner',
  'aether-supervisor',
  'aether-reviewer',
])

function normalizeAgyInput(raw, role = 'lead') {
  const tc = raw && isObject(raw.toolCall) ? raw.toolCall : {}
  const name = raw.tool_name || tc.name || ''
  const args = raw.tool_input || (isObject(tc.args) ? tc.args : {})
  const sessionId = raw.session_id || raw.conversationId || ''
  const agentType = raw.agent_type || ROLE_TO_AGENT[role] || LEAD
  const cwd = raw.cwd || ''

  if (name === 'write_file' || name === 'Write') {
    return { tool_name: 'Write', tool_input: { file_path: args.Path ?? args.file_path, content: args.Content ?? args.content }, session_id: sessionId, agent_type: agentType, cwd }
  }
  if (name === 'edit_file' || name === 'Edit') {
    return { tool_name: 'Edit', tool_input: { file_path: args.Path ?? args.file_path }, session_id: sessionId, agent_type: agentType, cwd }
  }
  if (name === 'run_command' || name === 'Bash') {
    return { tool_name: 'Bash', tool_input: { command: args.CommandLine ?? args.command, Cwd: args.Cwd }, session_id: sessionId, agent_type: agentType, cwd }
  }
  return { tool_name: name, tool_input: args, session_id: sessionId, agent_type: agentType, cwd }
}

function decideInvokeSubagent(args) {
  const entries = Array.isArray(args?.Subagents) ? args.Subagents : [args]
  for (const item of entries) {
    if (!isObject(item)) continue
    const typeName = String(item.TypeName || item.type_name || '').trim()
    const model = String(item.Model || item.model || '').trim()
    if (PARETO_GUARDED_AGENTS.has(typeName)) {
      return {
        reason: `Aether Pareto gate: use the aether_delegate MCP tool, or aether_flow for the design and the swarm, instead of calling invoke_subagent(${typeName}) directly.`,
      }
    }
    if (model && model !== 'inherit') {
      return {
        reason: `Aether Pareto gate: do not select model "${model}" manually via invoke_subagent; use aether_delegate so the Pareto ladder and superdelegation choose the rung.`,
      }
    }
  }
  return null
}

const READONLY_PLAIN_COMMANDS = new Set(['grep', 'ls', 'cat', 'head', 'tail', 'wc'])
const RG_EXEC_OPTIONS = /^--(?:pre|pre-glob|hostname-bin)(?:=|$)/
const GIT_EXEC_BEFORE = /^--exec-path(?:=|$)/
const AETHER_WT_READ_VERBS = new Set(['diff', 'status'])
// This plugin's bin/ and its scripts that still run while the quota brake is on. A script is allowed by the file it is
// (isQuotaBrakeScript), never by its name alone.
const PLUGIN_BIN = path.resolve(__dirname, '../bin')
const QUOTA_BRAKE_SCRIPTS = new Set(['aether-continuity', 'aether-autonomy', 'aether-report', 'aether-config', 'aether-memory'])
const READONLY_ALLOWED_MSG = 'grep, rg, find, ls, cat, head, tail, wc, read-only git subcommands, aether-wt diff/status'

function hasPrefixOptionOrAssignment(segment, named) {
  const prefix = segment.slice(0, segment.length - named.length)
  return prefix.some((word) => word.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
}

function isSafeReadonlyGit(named) {
  const git = gitCall(named)
  if (!git || !GIT_READS.has(git.sub) || gitRuns(named, git)) return false
  const before = named.slice(1, named.length - git.args.length - 1)
  if (before.some((word) => GIT_EXEC_BEFORE.test(word))) return false
  return !git.args.some((arg) => arg === '--ext-diff')
}

function isReadonlyAllowedSegment(segment) {
  const named = namedOf(segment)
  if (named.length === 0 || hasPrefixOptionOrAssignment(segment, named)) return false
  const [cmd, ...args] = named
  if (READONLY_PLAIN_COMMANDS.has(cmd)) return true
  if (cmd === 'rg') return !args.some((arg) => RG_EXEC_OPTIONS.test(arg))
  if (cmd === 'find') return !args.some((arg) => FIND_WRITE_ACTIONS.has(arg))
  if (cmd === 'git') return isSafeReadonlyGit(named)
  if (cmd === 'aether-wt') return AETHER_WT_READ_VERBS.has(args[0])
  return false
}

function decideReadonlyBash(command) {
  const deny = {
    reason: `In Aether mode read-only roles may only run read-only commands (${READONLY_ALLOWED_MSG}) without output redirection (except /dev/null), command substitution, or write/exec options.`,
  }
  if (typeof command !== 'string' || command.trim() === '') return deny
  const shape = lineShape(command)
  if (shape.substitution || shape.readWriteRedir || shape.unbalanced) return deny
  const segments = commandSegments(command)
  if (segments.length === 0) return deny
  for (const segment of segments) {
    if (segment.nested || !isReadonlyAllowedSegment(segment)) return deny
    const writes = [...redirectTargets(segment), ...wrapperWrites(segment)]
    if (writes.some((target) => target !== '/dev/null')) return deny
  }
  return null
}

// Whether the script that node is given is one of QUOTA_BRAKE_SCRIPTS of this plugin (issue #26): read from here, the
// folder the command runs in, and through its links, as node reads it, it is a file directly inside the plugin's bin/. A
// path that cannot be told is not one: a file that is not there, a word that the shell still expands (a ~, a variable or a
// wildcard), or a relative path when the folder is not known.
function isQuotaBrakeScript(script, here) {
  if (typeof script !== 'string' || script === '' || script.startsWith('-') || /^~|[$*?[{]/.test(script)) return false
  if (!path.isAbsolute(script) && !path.isAbsolute(here)) return false
  try {
    const file = fs.realpathSync(path.isAbsolute(script) ? script : path.resolve(fs.realpathSync(here), script))
    return path.dirname(file) === fs.realpathSync(PLUGIN_BIN) && QUOTA_BRAKE_SCRIPTS.has(path.basename(file))
  } catch {
    return false
  }
}

function isQuotaBrakeAllowedSegment(segment, here) {
  const named = namedOf(segment)
  if (named.length === 0 || hasPrefixOptionOrAssignment(segment, named)) return false
  // A program or a wrapper given by its path is read by its name (namedOf), so it can be any file with that name.
  if (segment.slice(0, segment.length - named.length + 1).some((word) => word.includes('/'))) return false
  const [cmd, ...args] = named
  if (cmd === 'git') {
    const git = gitCall(named)
    if (!git || git.sub !== 'status' || gitRuns(named, git)) return false
    const before = named.slice(1, named.length - git.args.length - 1)
    return !before.some((word) => GIT_EXEC_BEFORE.test(word))
  }
  if (cmd === 'node') return isQuotaBrakeScript(args[0], here)
  return false
}

function isQuotaBrakeAllowedBash(command, here) {
  if (typeof command !== 'string' || command.trim() === '') return false
  const shape = lineShape(command)
  if (shape.substitution || shape.readWriteRedir || shape.unbalanced) return false
  const segments = commandSegments(command)
  if (segments.length === 0) return false
  for (const segment of segments) {
    if (segment.nested) return false
    if (redirectTargets(segment).length > 0 || wrapperWrites(segment).length > 0) return false
    if (!isQuotaBrakeAllowedSegment(segment, here)) return false
  }
  return true
}

// The folder a run_command runs in: its own Cwd when it names one, else the session's folder. '' when it is not known.
function folderOfCommand(args, cwd) {
  const own = typeof args?.Cwd === 'string' ? args.Cwd : ''
  if (own === '') return cwd
  if (path.isAbsolute(own)) return own
  return path.isAbsolute(cwd) ? path.resolve(cwd, own) : ''
}

function isQuotaBrakeBlockedTool(name, args, cwd = '') {
  if (['write_file', 'Write', 'edit_file', 'Edit', 'invoke_subagent', 'run_workflow'].includes(name)) return true
  if (name === 'call_mcp_tool') {
    const tool = String(args?.ToolName || '')
    const inner = isObject(args?.Arguments) ? args.Arguments : {}
    if (tool === 'aether_delegate' && ['status', 'list'].includes(String(inner.action || ''))) return false
    if (['aether_delegate', 'aether_plan', 'aether_wt'].includes(tool)) return true
  }
  if (name.startsWith('mcp_') && (name.endsWith('_aether_delegate') || name.endsWith('_aether_plan') || name.endsWith('_aether_wt'))) {
    if (name.endsWith('_aether_delegate') && ['status', 'list'].includes(String(args?.action || ''))) return false
    return true
  }
  if (name === 'run_command' || name === 'Bash') {
    const cmd = String(args?.CommandLine ?? args?.command ?? '').trim()
    if (!isQuotaBrakeAllowedBash(cmd, folderOfCommand(args, cwd))) {
      return true
    }
  }
  return false
}

function decideAgy(raw, { role = 'lead', dataDir = getDataDir(), env = process.env } = {}) {
  const norm = normalizeAgyInput(raw, role)
  const { isBrakeActive } = require('./agy-quotabrake.js')
  const brake = isBrakeActive(dataDir, norm.session_id)
  if (brake && isQuotaBrakeBlockedTool(norm.tool_name === 'Write' ? 'write_file' : norm.tool_name === 'Edit' ? 'edit_file' : norm.tool_name === 'Bash' ? 'run_command' : norm.tool_name, norm.tool_input, norm.cwd)) {
    return {
      reason: `Aether quota brake is active (${brake.bucket} at ${Math.round(brake.remaining * 100)}%, resets ${brake.resetTime || 'soon'}). Save state and call schedule(DurationSeconds=${brake.waitSeconds}) instead of starting new work.`,
    }
  }
  if (role === 'readonly' && (norm.tool_name === 'Write' || norm.tool_name === 'Edit')) {
    return { reason: 'In Aether mode read-only roles (Judge, Supervisor, Reviewer) cannot write or edit files.' }
  }
  if (role === 'readonly' && norm.tool_name === 'Bash') {
    const roBashRefusal = decideReadonlyBash(norm.tool_input?.command)
    if (roBashRefusal) return roBashRefusal
  }
  if (norm.tool_name === 'invoke_subagent') {
    const subRefusal = decideInvokeSubagent(norm.tool_input)
    if (subRefusal) return subRefusal
  }
  if (norm.tool_name === 'Bash') return decideBash(norm, env)
  return decide(norm, env)
}

module.exports = { decideAgy, normalizeAgyInput }
