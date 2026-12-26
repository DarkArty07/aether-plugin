'use strict'

// The records of another host, written in the shape parseTrace (trace.js) reads. The three hosts then share one
// classification and one rubric: a driver only names what each native action is.

const { isObject } = require('../../plugins/aether/lib/common.js')

const text = (value) => (typeof value === 'string' ? value : '')

// A writer of one trace. `child` marks the records of an agent the Lead started.
function writer() {
  const records = []
  let count = 0
  const marker = (child) => (child ? { actor: 'agent' } : {})
  const assistant = (content, { model, child } = {}) => {
    count += 1
    records.push({ type: 'assistant', ...marker(child), message: { id: 'm' + count, ...(model ? { model } : {}), content } })
  }
  return {
    records,
    say(value, options) {
      if (text(value).trim() !== '') assistant([{ type: 'text', text: value }], options)
    },
    call(id, name, input, options) {
      assistant([{ type: 'tool_use', id, name, input }], options)
    },
    done(id, ok, { child } = {}) {
      records.push({ type: 'user', ...marker(child), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: !ok }] } })
    },
    init(cwd, model) {
      records.push({ type: 'system', subtype: 'init', cwd, ...(model ? { model } : {}) })
    },
    result(ok, answer, durationMs) {
      records.push({ type: 'result', subtype: ok ? 'success' : 'error_during_execution', is_error: !ok, result: text(answer),
        ...(Number.isFinite(durationMs) ? { duration_ms: durationMs } : {}) })
    },
  }
}

const word = (value) => (/^[a-z][a-z-]{0,30}$/.test(text(value)) ? value : '')
const bash = (command) => ({ name: 'Bash', input: { command } })

// The call of an Aether MCP tool (the flow, delegates and autonomy of agy and Codex) as the action Claude Code
// would have taken for it.
function aetherCall(tool, args) {
  const input = isObject(args) ? args : {}
  const action = word(input.action)
  if (tool === 'aether_delegate') {
    if (action === 'run') {
      const owns = Array.isArray(input.owns) && input.owns.length ? `AETHER-OWNS: ${input.owns.join(',')}\n` : ''
      return { name: 'Agent', input: { subagent_type: 'general-purpose', prompt: owns + text(input.prompt) } }
    }
    const verdict = action === 'verdict' && word(input.verdict) ? ` --verdict ${word(input.verdict)}` : ''
    return bash(`aether-delegate ${action}${verdict}`)
  }
  if (tool === 'aether_flow') {
    if (action !== 'start' && action !== 'resume') return { name: 'TaskOutput', input: {} }
    const resumed = action === 'resume' ? { resumeFromRunId: text(input.id) || 'run' } : {}
    const name = input.name === 'design' ? 'aether:design' : 'aether:run'
    return { name: 'Workflow', input: { name, args: input.args ?? input.planPath, ...resumed } }
  }
  const bin = /^aether_([a-z]+)$/.exec(tool)
  return bin ? bash(`aether-${bin[1]} ${action}`) : { name: 'Other', input: {} }
}

module.exports = { writer, aetherCall, text }
