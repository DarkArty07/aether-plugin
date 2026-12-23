import { expect, mock, test } from 'claude-code/testing'

// Tests for the mark timer in awake.mjs, wired through register.js. Run with `claude plugin test plugins/aether`.

const NOW = Date.parse('2026-12-12T10:00:00.000Z')
const MINUTE = 60_000
const SESSION = 's1'
const PROJECT = '/home/u/project'
// A session's working directory that was deleted, as when the Lead's shell stays inside a removed worktree.
const GONE = '/home/u/worktree-gone'

type Run = { argv: string[]; init: any }

// Answers what the timer asks Claude Code for: the session's working directory and the bin's run, which is
// recorded. A model request of the session would be counted too; the timer must make none.
function stubs(on, { runFails = false, sessionCwdMissing = false, cwdThrows = false } = {}) {
  const clock = mock.clock(on, { now: NOW })
  const runs: Run[] = []
  let models = 0
  on('session.cwd', () => {
    if (cwdThrows) throw new Error('session.cwd unavailable')
    return { value: sessionCwdMissing ? GONE : PROJECT }
  })
  // The beat asks whether the session's cwd exists: every directory does, except GONE.
  on('fs.exists', ($, e) => ({ value: e.path !== GONE }))
  if (sessionCwdMissing || cwdThrows) mock.env(on, { HOME: '/home/u', CLAUDE_PROJECT_DIR: PROJECT })
  on('classic.SessionStart', () => ({}))
  on('session.end', () => ({ sessionId: SESSION }))
  on('agent.offer', () => ({ isOffered: true }))
  on('process.run', ($, e) => {
    runs.push({ argv: [...e.argv], init: e.init ?? e })
    if (runFails) return Promise.reject(new Error('the bin is down'))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('turn.step', async function* ($, e) {
    models += 1
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1, model: e.model } }
  })
  on('model.complete', () => {
    models += 1
    return { text: '' }
  })
  return { clock, runs, models: () => models }
}

async function startLead($) {
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', session_id: SESSION, source: 'startup', agent_type: 'aether:lead' })
}

// The beats among the bin runs: the Lead's SessionStart also runs the quota brake's own settings call, which is not a beat.
function beatsOf(runs: Run[]) {
  return runs.filter((run) => run.argv[run.argv.length - 3] === 'beat')
}

test('a Lead session beats on start and every minute', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(0)
  const beats = beatsOf(s.runs)
  expect(beats).toHaveLength(1)
  expect(beats[0].argv.slice(-3)).toEqual(['beat', '--session', SESSION])
  expect(beats[0].argv[1]).toMatch(/\/bin\/aether-autonomy$/)
  await s.clock.advance(MINUTE * 3)
  expect(beatsOf(s.runs)).toHaveLength(4)
  expect(beatsOf(s.runs).every((run) => run.argv.slice(-3).join(' ') === `beat --session ${SESSION}`)).toBe(true)
})

test('a session of another agent arms nothing', async ($, on) => {
  const s = stubs(on)
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', session_id: SESSION, source: 'startup', agent_type: 'general-purpose' })
  await s.clock.advance(MINUTE * 10)
  expect(beatsOf(s.runs)).toHaveLength(0)
})

test('session end cancels the timer', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(0)
  await $.session.end({ reason: 'exit', sessionId: SESSION, resume: { sessionId: SESSION } } as any)
  const before = beatsOf(s.runs).length
  await s.clock.advance(MINUTE * 5)
  expect(beatsOf(s.runs)).toHaveLength(before)
})

test('the timer makes no model request', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await s.clock.advance(MINUTE * 3)
  expect(s.models()).toBe(0)
})

test('a failing beat does not throw, and the timer keeps going', async ($, on) => {
  const s = stubs(on, { runFails: true })
  await startLead($)
  await s.clock.advance(0)
  await s.clock.advance(MINUTE * 3)
  expect(beatsOf(s.runs)).toHaveLength(4)
})

// #357 (spec 056, final review 3): a beat in a deleted session cwd used to fail in silence, and the next good beat
// then counted the gap as suspension. It runs in the project root instead, as the ops commands do (opsCwd).
test('a beat whose session cwd no longer exists runs in the project root', async ($, on) => {
  const s = stubs(on, { sessionCwdMissing: true })
  await startLead($)
  await s.clock.advance(0)
  await s.clock.advance(MINUTE)
  const beats = beatsOf(s.runs)
  expect(beats).toHaveLength(2)
  expect(beats.map((run) => run.init.cwd)).toEqual([PROJECT, PROJECT])
})

test('a second start of the same session keeps one timer', async ($, on) => {
  const s = stubs(on)
  await startLead($)
  await startLead($)
  await s.clock.advance(0)
  expect(beatsOf(s.runs)).toHaveLength(2)
  await s.clock.advance(MINUTE)
  expect(beatsOf(s.runs)).toHaveLength(3)
})

test('a throwing session.cwd still beats from CLAUDE_PROJECT_DIR (#365)', async ($, on) => {
  const s = stubs(on, { cwdThrows: true })
  await startLead($)
  await s.clock.advance(0)
  expect(beatsOf(s.runs).map(run => run.init.cwd)).toEqual([PROJECT])
  expect(s.models()).toBe(0)
})
