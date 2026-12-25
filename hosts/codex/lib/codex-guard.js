'use strict'

// The guard of Codex CLI: it names Codex's tools as the core's guard knows them and asks it.
// Family: host.

const path = require('node:path')
const { isObject } = require('./common.js')
const guard = require('./guard.js')

const SHELL = new Set(['Bash', 'shell', 'exec_command', 'shell_command'])
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const PATCH = new Set(['apply_patch', 'ApplyPatch'])
const READ_ONLY_ROLES = new Set(['judge', 'supervisor', 'reviewer', 'mapper', 'skill-scout', 'skill-reviewer'])

// The files a patch names, or null when it cannot be told.
function patchFiles(toolInput) {
  const text = typeof toolInput === 'string' ? toolInput : toolInput && (toolInput.command || toolInput.patch || toolInput.input)
  if (typeof text !== 'string') return null
  const files = [...text.matchAll(/^\*\*\* (?:Add File|Delete File|Update File|Move to): (.+?)\s*$/gm)].map((m) => m[1])
  return files.length ? files : null
}

const commandOf = (toolInput) => {
  const command = isObject(toolInput) ? toolInput.command || toolInput.cmd : toolInput
  return Array.isArray(command) ? command.join(' ') : command
}

// The role of the caller: the Lead's own thread names no agent.
function roleOf(input, env) {
  const named = String(input.agent_type || env.AETHER_ROLE || '').replace(/^aether[:-]/, '')
  if (named) return named
  return input.agent_id ? 'subagent' : 'lead'
}

function decide(input, { env = process.env } = {}) {
  const role = roleOf(input, env)
  const cwd = input.cwd || process.cwd()
  const name = input.tool_name || ''
  const base = { session_id: input.session_id, cwd, agent_type: `aether:${role === 'lead' ? 'lead' : role}` }
  if (name === 'spawn_agent') return { reason: 'Aether: delegate with the aether_delegate MCP tool, or aether_flow for the design and the swarm, not with spawn_agent.' }
  if (EDITS.has(name) || PATCH.has(name)) {
    if (READ_ONLY_ROLES.has(role)) return { reason: `In Aether mode the read-only role ${role} cannot write or edit files.` }
    const files = PATCH.has(name) ? patchFiles(input.tool_input) : [input.tool_input?.file_path]
    if (!files || files.some((file) => !file)) return { reason: 'Aether: this edit names no file that can be checked.' }
    for (const file of files) {
      const denial = guard.decide({ ...base, tool_name: 'Edit', tool_input: { file_path: path.resolve(cwd, file) } }, env)
      if (denial) return denial
    }
    return null
  }
  if (SHELL.has(name)) {
    const command = commandOf(input.tool_input)
    if (typeof command !== 'string') return { reason: 'Aether: this call names no command that can be checked.' }
    return guard.decideBash({ ...base, tool_name: 'Bash', tool_input: { command } }, env)
  }
  return null
}

module.exports = { decide, patchFiles, commandOf, roleOf, SHELL, EDITS, PATCH }
