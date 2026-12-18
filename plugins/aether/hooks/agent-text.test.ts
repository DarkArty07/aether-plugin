import { expect, mock, test } from 'claude-code/testing'
import { withoutSpawnRule } from './agent-text.mjs'

// Issues 145 and 377: conflicting delegation guidance in Claude Code's Agent description.
// Run them with `claude plugin test plugins/aether`.

const RULE =
  '**Do not spawn agents unless the user asks.** Each spawn starts cold and re-derives context you already have — it\'s the expensive path on this plan. ' +
  'A task with "multiple angles," "thorough," or several parts is not a request to spawn; handle it inline with your own tools. ' +
  'Only use this tool when the user explicitly says to use a subagent, or names one of the available agent types.'
const COVER = ' This does not cover the `Explore` agent type where it is listed and you have no WebFetch tool of your own.'
const HEAD = 'Launch a new agent to handle complex, multi-step tasks. Each agent type has specific capabilities and tools available to it.'
const TAIL = 'Available agent types for the Agent tool:\n- general-purpose: General-purpose agent'
const WITH_RULE = `${HEAD}\n${RULE}\n\n${TAIL}`
const WITHOUT_RULE = `${HEAD}\n\n${TAIL}`

const COST = 'A fresh agent costs more than it looks.'
const INLINE = "Do the work yourself when it is a handful of tool calls or a lookup whose target you already know; don't delegate a check you could run inline."
const DOUBT = "When in doubt, don't spawn."
const TRADEOFFS = 'Both handoffs can lose detail, so give the agent the context it needs.'
const REVIEW = 'Once a delegated review starts, wait for the result.'
const WHEN_TO_USE = '## When to use'
const EXAMPLE = ['~~~text', 'Example:', COST, INLINE, DOUBT, '~~~'].join('\n')
const PRESERVED = ['## Permissions', 'The available tools depend on the permission mode.', TAIL, '- local-review: ' + DOUBT].join('\n')
const CURRENT = [HEAD, WHEN_TO_USE, COST + ' ' + TRADEOFFS, INLINE + ' ' + REVIEW + ' ' + DOUBT, EXAMPLE, PRESERVED].join('\n\n')
const CURRENT_PATCHED = [HEAD, WHEN_TO_USE, TRADEOFFS, REVIEW, EXAMPLE, PRESERVED].join('\n\n')

// Answers what the hook asks Claude Code for: the session's id, its marker, and the engine's own description.
function stubs(on, { marked = true } = {}) {
  const invalidated: string[] = []
  mock.clock(on, { now: Date.parse('2026-12-15T00:00:00.000Z') })
  mock.env(on, { HOME: '/home/u', AETHER_DATA_DIR: '/home/u/aether-data' })
  on('session.id', () => ({ value: 's1' }))
  on('fs.exists', ($, e) => ({ value: marked && e.path.endsWith('/sessions/s1.json') }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('tool.describe', ($, e) => ({ description: e.description }))
  on('ui.invalidate', ($, e) => {
    invalidated.push(e.event)
    return { value: undefined }
  })
  on('classic.SessionStart', () => ({}))
  return invalidated
}

test('withoutSpawnRule takes the paragraph out, with or without the sentence that follows it', () => {
  expect(withoutSpawnRule(WITH_RULE)).toBe(WITHOUT_RULE)
  expect(withoutSpawnRule(`${HEAD}\n${RULE}${COVER}\n\n${TAIL}`)).toBe(WITHOUT_RULE)
  expect(withoutSpawnRule(`${HEAD}\n${RULE}`)).toBe(HEAD)
})

test('withoutSpawnRule leaves a description without the paragraph, and a value that is not text, as they are', () => {
  expect(withoutSpawnRule(WITHOUT_RULE)).toBe(WITHOUT_RULE)
  expect(withoutSpawnRule(undefined)).toBe(undefined)
})

test('withoutSpawnRule removes the 2.1.348 directives and keeps adjacent guidance, examples and permissions', () => {
  expect(withoutSpawnRule(CURRENT)).toBe(CURRENT_PATCHED)
  expect(withoutSpawnRule(CURRENT_PATCHED)).toBe(CURRENT_PATCHED)
})

test('withoutSpawnRule also handles directives on their own lines with CRLF endings', () => {
  const text = [HEAD, WHEN_TO_USE, COST, TRADEOFFS, INLINE, REVIEW, DOUBT, PRESERVED.replace(/\n/g, '\r\n')].join('\r\n')
  const expected = [HEAD, WHEN_TO_USE, TRADEOFFS, REVIEW, PRESERVED.replace(/\n/g, '\r\n')].join('\r\n')
  expect(withoutSpawnRule(text)).toBe(expected)
})

test('withoutSpawnRule leaves similar prose and the available agent types alone', () => {
  const text = [HEAD, 'Documentation: ' + COST, WHEN_TO_USE, 'When in doubt, confirm the task with the owner.',
    '> ' + DOUBT, TAIL, '- local-review: ' + COST, INLINE, DOUBT].join('\n')
  expect(withoutSpawnRule(text)).toBe(text)
})

test('in an Aether session the Agent description loses the paragraph', async ($, on) => {
  stubs(on)
  const out = await $.tool.describe({ tool: 'Agent', description: WITH_RULE })
  expect(out.description).toBe(WITHOUT_RULE)
})

test('in a plain session the Agent description is the engine\'s', async ($, on) => {
  stubs(on, { marked: false })
  const out = await $.tool.describe({ tool: 'Agent', description: WITH_RULE })
  expect(out.description).toBe(WITH_RULE)
})

test('the 2.1.348 hook neutralizes the guidance when the Lead starts and leaves ordinary sessions alone', async ($, on) => {
  const invalidated = stubs(on, { marked: false })
  const before = await $.tool.describe({ tool: 'Agent', description: CURRENT })
  expect(before.description).toBe(CURRENT)
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', agent_type: 'aether:lead' })
  expect(invalidated).toEqual(['tool.describe'])
  const after = await $.tool.describe({ tool: 'Agent', description: CURRENT })
  expect(after.description).toBe(CURRENT_PATCHED)
  const bash = await $.tool.describe({ tool: 'Bash', description: CURRENT })
  expect(bash.description).toBe(CURRENT)
})

test('another tool\'s description is not touched', async ($, on) => {
  stubs(on)
  const out = await $.tool.describe({ tool: 'Bash', description: WITH_RULE })
  expect(out.description).toBe(WITH_RULE)
})

test('a description kept before the Lead\'s SessionStart is asked for again when it arrives', async ($, on) => {
  const invalidated = stubs(on, { marked: false })
  const first = await $.tool.describe({ tool: 'Agent', description: WITH_RULE })
  expect(first.description).toBe(WITH_RULE)
  expect(invalidated).toEqual([])
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', agent_type: 'aether:lead' })
  expect(invalidated).toEqual(['tool.describe'])
  const again = await $.tool.describe({ tool: 'Agent', description: WITH_RULE })
  expect(again.description).toBe(WITHOUT_RULE)
})
