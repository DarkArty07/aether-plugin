'use strict'

// Grade the final answer only. Tool output, system messages and the prompt
// contain the expected strings by design and must never contribute points.
const { measure } = require('./fixtures')

function observation(reader, rows, marker) {
  if (reader === 'claude') {
    const end = rows.findLast(e => e.type === 'result')
    const active = !!end?.session_id && rows.some(e => e.subtype === 'hook_response' &&
      e.hook_event === 'SessionStart' && e.outcome === 'success' && e.session_id === end.session_id &&
      /Aether mode is active|modo Aether est[aá] activo/i.test(e.stdout || e.output || ''))
    return { active, complete: end?.subtype === 'success' && end.is_error === false, answer: end?.result }
  }
  if (reader === 'agy') {
    const init = rows.find(e => e.event === 'init')
    const end = rows.findLast(e => e.event === 'result')?.result
    const active = init?.init?.agent === 'aether-lead' && !!init.conversation_id &&
      end?.conversation_id === init.conversation_id && rows.some(e => e.step_update?.step_type === 'system_message' &&
        e.step_update.conversation_id === init.conversation_id && e.step_update.state === 'DONE')
    return { active, complete: end?.status === 'SUCCESS', denied: !!end?.denied_actions?.length, answer: end?.response }
  }
  if (reader !== 'codex') throw Error('Unknown host')
  const starts = rows.filter(e => e.type === 'thread.started')
  const thread = starts.length === 1 && starts[0].thread_id
  const active = !!thread && marker?.thread === thread && marker.harness === 'codex' && marker.active === true
  const end = rows.findLast(e => e.type === 'item.completed' && e.item?.type === 'agent_message')
  const complete = rows.at(-1)?.type === 'turn.completed' && rows.filter(e => e.type === 'turn.completed').length === 1 &&
    !rows.some(e => e.type === 'turn.failed')
  return { active, complete, answer: end?.item.text }
}

// During a cold probe, the Codex skill explicitly requires doctor, start and
// AGENTS.md. Restrict credit to these recognisable activation commands. This
// classifies a recorded trace only. It never authorizes or executes anything.
function startupCommand(command) {
  const script = command.trim().replace(/^(?:\/[^ ]*\/)?(?:ba)?sh -[lc]+ ['"]/, '').replace(/['"]$/, '')
  const commands = script.split(/\s*(?:&&|;|\n)\s*/).filter(Boolean)
  return commands.length > 0 && commands.every(part =>
    /^(?:AETHER|A|ROOT)=["']?[\w./-]+["']?$/.test(part) ||
    /^node ["']?(?:[\w./-]*\/aether-codex|\$(?:AETHER|A|ROOT)(?:\/bin\/aether-codex)?)["']? (?:doctor|start)$/.test(part) ||
    /^cat (?:["']?[\w./-]*\/skills\/aether\/SKILL\.md["']? ?)?(?:AGENTS\.md)?$/.test(part))
}

function extraLookup(reader, events, marker) {
  if (reader === 'claude') return events.some(e => e.message?.content?.some?.(part => part.type === 'tool_use'))
  if (reader === 'agy') return events.some(e => e.step_update?.step_type === 'tool' || e.step_update?.tool_info)
  // The 2.0 hook delivers the bootstrap directly. No command is required for a cold probe.
  if (marker?.hook) return events.some(e => e.item && !['agent_message', 'reasoning'].includes(e.item.type))
  const commands = events.filter(e => e.type === 'item.completed' && e.item?.type === 'command_execution')
  return !commands.length || commands.some(e => e.item.exit_code !== 0 || !startupCommand(e.item.command || '')) ||
    events.some(e => e.item?.type === 'mcp_tool_call' || e.item?.type === 'web_search')
}

function grade({ row, all, events, marker, exitCode, transfer }) {
  const seen = observation(row.reader, events, marker)
  const reason = seen.denied ? 'permission-denied'
    : exitCode !== 0 || !seen.complete ? 'incomplete'
    : !seen.active ? 'activation-unverified'
    : row.variant === 'cold' && extraLookup(row.reader, events, marker) ? 'additional-lookup'
    : typeof seen.answer !== 'string' || !seen.answer.trim() ? 'empty'
    : null
  if (reason) return { valid: false, reason }
  if (transfer) return { valid: true, ...transfer({ row, seen: seen.answer, all }) }
  const { wrongScope, foreign, ...hits } = measure(row, seen.answer, all)
  return { valid: true, hits, wrongScope, foreign }
}

module.exports = { grade, observation }
