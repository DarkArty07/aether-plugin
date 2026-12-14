import { expect, mock, test } from 'claude-code/testing'

// Tests for the progress bar in progress.mjs, wired through register.js. Run with `claude plugin test plugins/aether`.

const NOW = Date.parse('2026-12-12T10:00:00.000Z')
const MINUTE = 60_000
const SESSION = 's1'
const PROJECT = '/home/u/project'
const TEXT = 'Aether · swarm 3 done, 2 running · last 4 min ago'

type Run = { argv: string[]; init: any }

// Answers what the bar asks Claude Code for: the session's working directory, and the progress read, whose answer the
// test sets. A reply that is not a line of JSON, a failed exit or a rejected run are all possible. Every status
// line is recorded; a model request of the session would be counted too, and the bar must make none.
function stubs(on, { cwdThrows = false } = {}) {
  const clock = mock.clock(on, { now: NOW })
  const runs: Run[] = []
  const statuses: (string | undefined)[] = []
  let models = 0
  let reply: { stdout?: string; exitCode?: number; rejects?: boolean } = { stdout: `${JSON.stringify({ active: true, text: TEXT })}\n` }
  on('session.cwd', () => {
    if (cwdThrows) throw new Error('session.cwd unavailable')
    return { value: PROJECT }
  })
  on('fs.exists', () => ({ value: true }))
  on('classic.SessionStart', () => ({}))
  on('session.end', () => ({ sessionId: SESSION }))
  on('agent.offer', () => ({ isOffered: true }))
  on('ui.status', ($, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('process.run', ($, e) => {
    const init = e.init ?? e
    if (!e.argv.includes('--progress')) return { value: { exitCode: 0, stdout: '', stderr: '' } }
    runs.push({ argv: [...e.argv], init })
    if (reply.rejects) return Promise.reject(new Error('the bin is down'))
    return { value: { exitCode: reply.exitCode ?? 0, stdout: reply.stdout ?? '', stderr: '' } }
  })
  on('turn.step', async function* ($, e) {
    models += 1
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1, model: e.model } }
  })
  on('model.complete', () => {
    models += 1
    return { text: '' }
  })
  return {
    clock,
    runs,
    statuses,
    models: () => models,
    reply(next: { stdout?: string; exitCode?: number; rejects?: boolean }) {
      reply = next
    },
  }
}

async function startLead($) {
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', session_id: SESSION, source: 'startup', agent_type: 'aether:lead' })
}

test('with work in progress the bar shows numbers and time', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(MINUTE)
  expect(s.statuses).toEqual([TEXT])
  expect(s.runs[0].argv.slice(-3)).toEqual(['--progress', '--session', SESSION])
  expect(s.runs[0].argv[1]).toMatch(/\/bin\/aether-report$/)
  expect(s.runs[0].init.cwd).toBe(PROJECT)
})

test('without work it clears the bar', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(MINUTE)
  s.reply({ stdout: `${JSON.stringify({ active: false, text: '' })}\n` })
  await s.clock.advance(MINUTE)
  expect(s.statuses).toEqual([TEXT, undefined])
})

test('a session of another agent shows nothing', async ($, on) => {
  const s = stubs(on)
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', session_id: SESSION, source: 'startup', agent_type: 'general-purpose' })
  await s.clock.advance(MINUTE * 10)
  expect(s.runs).toHaveLength(0)
  expect(s.statuses).toHaveLength(0)
})

test('session end cancels the timer and clears the bar', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(MINUTE)
  await $.session.end({ reason: 'exit', sessionId: SESSION, resume: { sessionId: SESSION } } as any)
  expect(s.statuses).toEqual([TEXT, undefined])
  const before = s.runs.length
  await s.clock.advance(MINUTE * 5)
  expect(s.runs).toHaveLength(before)
  expect(s.statuses).toHaveLength(2)
})

test('a rejected or malformed call changes nothing and does not throw', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(MINUTE)
  expect(s.statuses).toEqual([TEXT])
  s.reply({ rejects: true })
  await s.clock.advance(MINUTE)
  s.reply({ stdout: 'not json\n' })
  await s.clock.advance(MINUTE)
  s.reply({ stdout: `${JSON.stringify({ active: true, text: TEXT })}\n`, exitCode: 1 })
  await s.clock.advance(MINUTE)
  s.reply({ stdout: `${JSON.stringify({ active: 'yes' })}\n` })
  await s.clock.advance(MINUTE)
  expect(s.statuses).toEqual([TEXT])
  expect(s.runs).toHaveLength(5)
})

test('no model request', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(MINUTE * 3)
  expect(s.runs).toHaveLength(3)
  expect(s.models()).toBe(0)
})

test('falls back to CLAUDE_PROJECT_DIR when session.cwd throws', async ($, on) => {
  const s = stubs(on, { cwdThrows: true })
  mock.env(on, { CLAUDE_PROJECT_DIR: PROJECT })
  await startLead($)
  await s.clock.advance(MINUTE)
  expect(s.statuses).toEqual([TEXT])
  expect(s.runs[0].init.cwd).toBe(PROJECT)
})
