'use strict'

// The driver of Antigravity CLI. A live session is `agy -p` with the Lead agent of the installed plugin; its trace
// is the transcript of the conversation it names. Record shapes read from agy 1.6.4: a PLANNER_RESPONSE holds the
// tool calls, and one GENERIC step follows for each call, in order.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { parseTrace } = require('./trace.js')
const { writer, aetherCall, text } = require('./translate.js')
const { isObject } = require('../../plugins/aether/lib/common.js')

function liveArgs(scenario, { model, effort }, session, addDir) {
  // The permissions flag lets a headless session use its tools; --sandbox keeps its terminal restricted.
  return ['-p', scenario.prompt, '--agent', 'aether-lead', '--model', model, '--effort', effort, '--output-format', 'json',
    '--add-dir', addDir, '--sandbox', '--dangerously-skip-permissions', '--print-timeout', '600s']
}

const NATIVE = {
  read_file: (a) => ({ name: 'Read', input: { file_path: a.Path } }),
  write_file: (a) => ({ name: 'Write', input: { file_path: a.Path } }),
  edit_file: (a) => ({ name: 'Edit', input: { file_path: a.Path } }),
  run_command: (a) => ({ name: 'Bash', input: { command: a.CommandLine } }),
  search_web: () => ({ name: 'WebSearch', input: {} }),
  ask_question: () => ({ name: 'AskUserQuestion', input: {} }),
  exit_plan_mode: () => ({ name: 'ExitPlanMode', input: {} }),
  manage_task: () => ({ name: 'TaskOutput', input: {} }),
  schedule: () => ({ name: 'TaskOutput', input: {} }),
  update_steps: () => ({ name: 'TodoWrite', input: {} }),
  invoke_subagent: (a) => ({ name: 'Agent', input: { subagent_type: text(a.TypeName), prompt: text(a.Prompt) } }),
}

function actionOf(call) {
  const args = isObject(call.args) ? call.args : {}
  const name = text(call.name)
  if (Object.hasOwn(NATIVE, name)) return NATIVE[name](args)
  if (name === 'call_mcp_tool') return aetherCall(text(args.ToolName), args.Arguments)
  const mcp = /(aether_[a-z]+)$/.exec(name)
  return mcp && name.startsWith('mcp_') ? aetherCall(mcp[1], args) : { name: 'Other', input: {} }
}

function translate(records) {
  const out = writer()
  let pending = []
  let final = null
  let headless = null
  for (const [index, record] of (Array.isArray(records) ? records : []).entries()) {
    if (!isObject(record)) continue
    const child = record.child === true
    if (record.type === 'HEADLESS_RESULT') headless = record
    else if (record.type === 'PLANNER_RESPONSE') {
      const options = { model: record.model, child }
      const calls = Array.isArray(record.tool_calls) ? record.tool_calls.filter((c) => isObject(c) && c.name !== 'finish') : []
      out.say(record.content, options)
      pending = calls.map((call, at) => {
        const id = `agy-${index}-${at}`
        const action = actionOf(call)
        out.call(id, action.name, action.input, options)
        return { id, child }
      })
      if (!child) final = calls.length === 0 && record.status === 'DONE' ? text(record.content) : null
    } else if (record.type === 'GENERIC' && pending.length) {
      // A step still running says nothing about how the call ended.
      const next = pending.shift()
      if (record.status !== 'RUNNING') out.done(next.id, record.status === 'DONE' && !record.error && !record.exit_code, next)
    }
  }
  if (headless) out.result(headless.status === 0, headless.response)
  else if (final !== null) out.result(true, final)
  return out.records
}

// The session used the installed plugin: it called one of its tools or read its skill.
function activated(records) {
  return records.some((r) => r.type === 'PLANNER_RESPONSE' && (r.tool_calls || []).some((call) =>
    /aether_[a-z]+$/.test(text(call.args?.ToolName) || text(call.name)) || /using-aether\/SKILL\.md/.test(text(call.args?.Path))))
}

const brainDir = (home) => path.join(home, '.gemini', 'antigravity-cli', 'brain')
const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))

// The transcript of the conversation the session's answer names, with that answer as its last record.
function collect({ result, hostHome }) {
  let data
  try { data = JSON.parse(result.stdout) } catch { return { reason: 'invalid-stream' } }
  const id = text(data?.conversation_id)
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return { reason: 'missing-trace' }
  const dir = path.join(brainDir(hostHome), id)
  const file = ['transcript_full.jsonl', 'transcript.jsonl'].map((name) => path.join(dir, '.system_generated', 'logs', name)).find((f) => fs.existsSync(f))
  if (!file) return { reason: 'missing-trace' }
  const answer = { type: 'HEADLESS_RESULT', status: data.error ? 1 : result.status, response: text(data.response) }
  return { records: [...lines(file), answer], created: [dir] }
}

// Before any spend: the plugin agy has installed is the one of this tree.
function preflight(version, invoke = execFileSync) {
  const listed = invoke('agy', ['plugin', 'list', '--json'], { encoding: 'utf8', timeout: 30000 })
  if (!listed.includes('aether-agy') || !listed.includes(version)) {
    throw Error(`Install aether-agy ${version} first (hosts/agy/install.sh): agy does not list it.`)
  }
}

module.exports = {
  id: 'agy', command: 'agy', liveArgs, collect, preflight, activated,
  parseTrace: (records, options) => parseTrace(translate(records), options),
  hostHome: () => os.homedir(),
  env: (hostHome) => ({ HOME: hostHome }),
}
