import { expect, mock, test } from 'claude-code/testing'
import { crossingsOf, initialBrakeState } from './quota-brake.mjs'

// Tests for the quota brake in quota-brake.mjs + register.js. Run with `claude plugin test plugins/aether`.

// The five-hour window after its reset: the reading the resume waits for.
const RESET_READING = [{ kind: 'five_hour', percentUsed: 2, resetsAt: '2026-10-21T17:00:00.000Z' }]
const USAGE = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 }
const NOW = Date.parse('2026-10-21T10:00:00.000Z')
const RESET = '2026-10-21T12:00:00.000Z'
const RESUME = '2026-10-21T12:02:00.000Z'
const RUN = 'auto-20261021-095000-aaaa'
const SETTINGS = { threshold: 95, push: false, openRun: RUN, brakeOff: false, paused: null, notified: { five_hour: null, seven_day: null } }
const PAUSED = { recorded: true, paused: true, run: RUN, resetsAt: RESET, resumeAt: RESUME }

type Run = { argv: string[] }

// Answers what the brake asks Claude Code for: settings and crossings come from `aether-autonomy` by process,
// the windows from `session.usage`, and every side effect is kept.
function stubs(on, { marked = true, settings = SETTINGS as any, crossing = PAUSED as any, notifyFails = false, noChannel = false, notifyThrows = false, usageThrows = false, crossingFails = false, submitMode = 'normal' } = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME: '/home/u', AETHER_DATA_DIR: '/home/u/aether-data' })
  const writes: { path: string; text: string }[] = []
  const runs: Run[] = []
  const notes: { text: string; opts: any }[] = []
  const prompts: any[] = []
  let sessionUsage: any = { rateLimits: [] }
  let usageFails = usageThrows
  let settingsThrows = false
  on('session.id', () => ({ value: 's1' }))
  on('session.version', () => ({ value: { version: '2.1.296', base: '2.1.296', builtAt: '2026-10-09T00:00:00Z' } }))
  on('fs.list', () => ({ value: [] }))
  on('fs.exists', ($, e) => ({ value: marked === true && e.path.endsWith('/sessions/s1.json') }))
  on('fs.write', ($, e) => { writes.push({ path: e.path, text: e.text }); return { value: undefined } })
  on('classic.SessionStart', () => ({}))
  on('turn.complete', () => ({ text: '' }))
  on('session.end', () => ({ sessionId: 's1' }))
  on('agent.offer', () => ({ isOffered: true }))
  on('turn.step', async function* ($, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: { ...USAGE, model: e.model } }
  })
  on('process.run', ($, e) => {
    runs.push({ argv: [...e.argv] })
    const verb = e.argv[2]
    if (settingsThrows && verb === 'brake-settings') throw new Error('settings timed out')
    if (crossingFails && verb === 'brake-crossing') return { value: { exitCode: 1, stdout: '', stderr: 'the bin is down' } }
    return { value: { exitCode: 0, stdout: JSON.stringify(verb === 'brake-settings' ? settings : crossing) + '\n', stderr: '' } }
  })
  on('session.usage', () => {
    if (usageFails) throw new Error('usage broke')
    return { value: sessionUsage }
  })
  on('ui.notify', ($, e) => { if (notifyThrows) throw new Error('notify broke'); notes.push({ text: e.text, opts: e.opts ?? e.init ?? e }); return { value: noChannel ? { isSent: false, reason: 'no-channel' } : notifyFails ? { isSent: false, reason: 'disabled' } : { isSent: true, channel: 'test' } } })
  on('prompt.submit', ($, e) => {
    prompts.push(e)
    if (submitMode === 'pending' && prompts.length === 1) return new Promise(() => {})
    if (submitMode === 'reject') return Promise.reject(new Error('submit failed'))
    if (submitMode === 'throw') throw new Error('submit failed')
    return { text: e.text }
  })
  return {
    clock, writes, runs, notes, prompts,
    setLimits(rateLimits: any) { sessionUsage = { rateLimits } },
    setUsageFails(fails: boolean) { usageFails = fails },
    setSettingsThrows(throws: boolean) { settingsThrows = throws },
    crossingRuns: () => runs.filter((r) => r.argv[2] === 'brake-crossing'),
  }
}

async function step($, fields: Record<string, unknown> = {}) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-5', messageCount: 1, ...fields })
  let s = await stream.next()
  while (s.done !== true) s = await stream.next()
  return s.value
}

test('a pending brake prompt does not hold the step or prevent the wake-up', async ($, on) => {
  const s = stubs(on, { submitMode: 'pending' })
  s.setLimits([{ kind: 'five_hour', percentUsed: 96.5, resetsAt: RESET }])
  const result = await Promise.race([step($).then(() => 'returned'), new Promise(resolve => setTimeout(() => resolve('blocked'), 10000))])
  expect(result).toBe('returned')
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(2)
})

test('a rejected prompt does not disrupt the step', async ($, on) => {
  const s = stubs(on, { submitMode: 'reject' })
  s.setLimits([{ kind: 'five_hour', percentUsed: 96.5, resetsAt: RESET }])
  expect((await step($)).answer).toBe('ok')
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(2)
})

test('a synchronously thrown prompt does not disrupt the step', async ($, on) => {
  const s = stubs(on, { submitMode: 'throw' })
  s.setLimits([{ kind: 'five_hour', percentUsed: 96.5, resetsAt: RESET }])
  expect((await step($)).answer).toBe('ok')
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(2)
})

for (const submitMode of ['pending', 'reject', 'throw']) {
  test(`a resume hour already past does not hold or disrupt the step (${submitMode})`, async ($, on) => {
    const resumeAt = new Date(NOW - 1000).toISOString()
    const s = stubs(on, { submitMode, settings: { ...SETTINGS, paused: { run: RUN, resetsAt: RESET, resumeAt } } })
    const result = await Promise.race([step($).then(() => 'returned'), new Promise(resolve => setTimeout(() => resolve('blocked'), 10000))])
    expect(result).toBe('returned')
    expect(s.prompts).toHaveLength(1)
    expect(s.prompts[0].text).toContain('has reset')
  })
}

test('a five-hour crossing warns once, records the pause and wakes the Lead after the reset', async ($, on) => {
  const s = stubs(on)
  s.setLimits([{ kind: 'five_hour', percentUsed: 96.5, resetsAt: RESET }])
  await step($)
  expect(s.notes.map((n) => n.text)).toEqual(['La ventana de 5 horas de Claude llegó al 96.5% (umbral 95%) y se reinicia a las ' + RESET + '.'])
  expect(s.notes[0].opts).toMatchObject({ title: 'Aether: freno de cuota' })
  expect(s.crossingRuns().map((r) => r.argv)).toEqual([
    ['node', expect.stringContaining('/bin/aether-autonomy'), 'brake-crossing', '--kind', 'five_hour', '--percent', '96.5', '--resets-at', RESET, '--threshold', '95', '--notify', 'sent', '--session', 's1'],
  ])
  expect(s.prompts.map((p) => p.text)).toEqual([
    `Aether quota brake: the five_hour window is at 96.5% (threshold 95%) and resets at ${RESET}. Autonomous run ${RUN} is now paused by the quota brake until ${RESUME}. Stop every running workflow, delegate task and lane call of this run now (TaskStop, aether-lane stop), then run aether-autonomy quota-brake: it saves each in-flight swarm, records the pause and pushes when its permission covers it. Start nothing new. Do not end the run: it resumes by itself after the reset.`,
  ])
  expect(s.prompts.every((p) => p.asUser === undefined)).toBe(true)
  // The same reading, and one just under the threshold after it: no second warning, no second recording.
  await step($)
  s.setLimits([{ kind: 'five_hour', percentUsed: 94.9, resetsAt: RESET }])
  await step($)
  expect(s.notes).toHaveLength(1)
  expect(s.crossingRuns()).toHaveLength(1)
  // The resume hour comes: the plugin's own message, once.
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts.map((p) => p.text)).toContain(
    `Aether quota brake: the five_hour window has reset and autonomous run ${RUN} was paused until ${RESUME}. Read the run's diary, run aether-autonomy status, and when its stop is no longer quota, relaunch the same swarm run from the saved branches (aether-plan compile --run with the same id, as the diary's Estado says) and continue the run.`,
  )
})

test('crossingsOf crosses exactly at the threshold, ignores spend_limit and a missing reading, and crosses again after a dip', async () => {
  let state = initialBrakeState(null)
  assertBounds(state)
  let out = crossingsOf([], 95, state)
  expect(out.crossings).toEqual([])
  out = crossingsOf([{ kind: 'five_hour', percentUsed: 94.9, resetsAt: RESET }], 95, state)
  expect(out.crossings).toEqual([])
  out = crossingsOf([{ kind: 'five_hour', percentUsed: 95, resetsAt: RESET }, { kind: 'spend_limit', percentUsed: 100, resetsAt: RESET }], 95, out.state)
  expect(out.crossings).toEqual([{ kind: 'five_hour', percentUsed: 95, resetsAt: RESET }])
  out = crossingsOf([{ kind: 'five_hour', percentUsed: 99, resetsAt: RESET }], 95, out.state)
  expect(out.crossings).toEqual([])
  out = crossingsOf([{ kind: 'five_hour', percentUsed: 50, resetsAt: RESET }], 95, out.state)
  out = crossingsOf([{ kind: 'five_hour', percentUsed: 98, resetsAt: RESET }], 95, out.state)
  expect(out.crossings).toHaveLength(1)
  // Already warned in an earlier session with the same reset does not warn again. The pause is not this function's decision.
  state = initialBrakeState({ notified: { five_hour: RESET, seven_day: null } })
  expect(crossingsOf([{ kind: 'five_hour', percentUsed: 99, resetsAt: RESET }], 95, state).crossings).toEqual([])

  function assertBounds(value: any) {
    expect(value).toEqual({ five_hour: { above: false, resetsAt: null }, seven_day: { above: false, resetsAt: null } })
  }
})

test('a run opened while the five-hour window is already over the threshold pauses without a second warning', async ($, on) => {
  const settings = { ...SETTINGS, openRun: null, paused: null, notified: { five_hour: null, seven_day: null } }
  const crossing: any = { recorded: false, paused: false, reason: 'no-run' }
  const s = stubs(on, { settings, crossing })
  s.setLimits([{ kind: 'five_hour', percentUsed: 96, resetsAt: RESET }])
  await step($)
  expect(s.notes).toHaveLength(1)
  expect(s.prompts).toEqual([])
  const settingsCalls = () => s.runs.filter((r) => r.argv[2] === 'brake-settings').length
  expect(settingsCalls()).toBe(1)
  expect(s.crossingRuns()).toHaveLength(1)
  settings.openRun = RUN
  Object.assign(crossing, { recorded: true, paused: true, run: RUN, resetsAt: RESET, resumeAt: RESUME })
  delete crossing.reason
  await s.clock.advance(60_000)
  await step($)
  expect(s.notes).toHaveLength(1)
  expect(settingsCalls()).toBe(2)
  expect(s.crossingRuns()).toHaveLength(2)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(`Autonomous run ${RUN} is now paused by the quota brake until ${RESUME}`)
  expect(s.prompts[0].asUser).toBeUndefined()
  await step($)
  expect(s.notes).toHaveLength(1)
  expect(settingsCalls()).toBe(2)
  expect(s.crossingRuns()).toHaveLength(2)
})

test('several steps with no open run ask for settings at most once per interval', async ($, on) => {
  const settings = { ...SETTINGS, openRun: null, paused: null }
  const s = stubs(on, { settings, crossing: { recorded: false, paused: false, reason: 'no-run' } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 96, resetsAt: RESET }])
  const settingsCalls = () => s.runs.filter((r) => r.argv[2] === 'brake-settings').length
  await step($)
  await step($)
  await step($)
  expect(settingsCalls()).toBe(1)
  expect(s.prompts).toEqual([])
  await s.clock.advance(60_000)
  await step($)
  expect(settingsCalls()).toBe(2)
  await step($)
  expect(settingsCalls()).toBe(2)
})

test('a run already open in a window warned earlier still pauses, and does not warn again', async ($, on) => {
  const s = stubs(on, {
    settings: { ...SETTINGS, openRun: RUN, paused: null, notified: { five_hour: RESET, seven_day: null } },
  })
  s.setLimits([{ kind: 'five_hour', percentUsed: 96, resetsAt: RESET }])
  await step($)
  expect(s.notes).toEqual([])
  expect(s.crossingRuns()).toHaveLength(1)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].asUser).toBeUndefined()
})

test('the weekly window and a Lead session with no open run only warn', async ($, on) => {
  const s = stubs(on, { crossing: { recorded: false, paused: false, reason: 'no-run' } })
  s.setLimits([{ kind: 'seven_day', percentUsed: 96, resetsAt: RESET }])
  await step($)
  expect(s.notes.map((n) => n.text)).toEqual([`La ventana semanal de Claude llegó al 96% (umbral 95%) y se reinicia a las ${RESET}. Es solo un aviso: nada se detiene.`])
  expect(s.crossingRuns()[0].argv).toContain('seven_day')
  expect(s.prompts).toEqual([])
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.notes).toHaveLength(2)
  expect(s.prompts).toEqual([])
})

test('a crossing with the brake off still warns once and stops nothing', async ($, on) => {
  const s = stubs(on, { crossing: { recorded: true, paused: false, brakeOff: true, run: RUN, quote: 'sigue hasta acabar aunque se acabe la cuota' } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  await step($)
  expect(s.notes).toHaveLength(1)
  expect(s.crossingRuns()).toHaveLength(1)
  expect(s.prompts).toEqual([])
})

test('a refused notice still records the pause and the resume', async ($, on) => {
  const s = stubs(on, { notifyFails: true })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.crossingRuns()[0].argv.join(' ')).toContain('--notify failed --notify-reason disabled')
  expect(s.prompts).toHaveLength(1)
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(2)
})

test('R29: with no brakepush channel the crossing is reported as shown on screen, and the pause still goes on', async ($, on) => {
  const s = stubs(on, { noChannel: true })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.notes).toHaveLength(1)
  expect(s.crossingRuns()[0].argv.join(' ')).toContain('--notify sent --notify-reason screen')
  expect(s.crossingRuns()[0].argv.join(' ')).not.toContain('no-channel')
  expect(s.prompts).toHaveLength(1)
})

test('a paused run from an earlier session rearms its resume on the first step', async ($, on) => {
  const s = stubs(on, { settings: { ...SETTINGS, paused: { run: RUN, resetsAt: RESET, resumeAt: RESUME, percentUsed: 97 } } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.prompts).toEqual([])
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain('the five_hour window has reset')
})

test('a session that is not the Lead sees nothing of the brake', async ($, on) => {
  const s = stubs(on, { marked: false })
  s.setLimits([{ kind: 'five_hour', percentUsed: 99, resetsAt: RESET }])
  await step($)
  await $.turn.complete({ turnId: 't', answer: 'ok', durationMs: 1, isAborted: false, usage: null })
  expect(s.runs).toEqual([])
  expect(s.notes).toEqual([])
  expect(s.prompts).toEqual([])
  expect(s.writes).toEqual([])
})

test('a settings call that fails leaves the brake inert and the step untouched', async ($, on) => {
  const s = stubs(on, { settings: null })
  s.setLimits([{ kind: 'five_hour', percentUsed: 99, resetsAt: RESET }])
  const value = await step($)
  expect(value.answer).toBe('ok')
  expect(s.notes).toEqual([])
  expect(s.prompts).toEqual([])
  // One settings attempt only, never one per step.
  await step($)
  expect(s.runs.filter((r) => r.argv[2] === 'brake-settings')).toHaveLength(1)
})

test('a usage() that throws leaves the step intact and does nothing', async ($, on) => {
  const s = stubs(on, { usageThrows: true })
  s.setLimits([{ kind: 'five_hour', percentUsed: 99, resetsAt: RESET }])
  const value = await step($)
  expect(value.answer).toBe('ok')
  expect(s.notes).toEqual([])
  expect(s.crossingRuns()).toEqual([])
  expect(s.prompts).toEqual([])
})

test('a notice that throws is recorded as failed with the reason error, and the pause still goes on', async ($, on) => {
  const s = stubs(on, { notifyThrows: true })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  const value = await step($)
  expect(value.answer).toBe('ok')
  expect(s.crossingRuns()[0].argv.join(' ')).toContain('--notify failed --notify-reason error')
  expect(s.prompts).toHaveLength(1)
})

test('a brake-crossing that fails leaves the step intact, submits no stop and is tried again on the next step', async ($, on) => {
  const s = stubs(on, { crossingFails: true })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  const value = await step($)
  expect(value.answer).toBe('ok')
  expect(s.prompts).toEqual([])
  expect(s.crossingRuns()).toHaveLength(1)
  await step($)
  expect(s.crossingRuns()).toHaveLength(2)
  expect(s.notes).toHaveLength(1)
})

test('a duplicate answer to a session that had not seen the pause tells its Lead once and arms the resume', async ($, on) => {
  const s = stubs(on, { crossing: { ...PAUSED, duplicate: true } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(`Autonomous run ${RUN} is now paused by the quota brake until ${RESUME}`)
  await step($)
  expect(s.prompts).toHaveLength(1)
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(2)
  expect(s.prompts[1].text).toContain('the five_hour window has reset')
})

test('a duplicate answer to a session that already knows the pause submits no second stop', async ($, on) => {
  const s = stubs(on, { settings: { ...SETTINGS, paused: { run: RUN, resetsAt: RESET, resumeAt: RESUME, percentUsed: 97 } }, crossing: { ...PAUSED, duplicate: true } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.prompts).toEqual([])
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain('the five_hour window has reset')
})

test('an answer for a session with no run of its own arms nothing and prompts nothing', async ($, on) => {
  const s = stubs(on, { crossing: { recorded: true, paused: false, run: null, reason: 'no-run', runs: [{ run: RUN, paused: true }] } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.prompts).toEqual([])
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toEqual([])
})

test('an answer for a session with no run of its own does not hide the hour: a run opened later in the window is paused', async ($, on) => {
  const settings = { ...SETTINGS, openRun: null }
  const crossing: any = { recorded: true, paused: false, run: null, reason: 'no-run', runs: [{ run: RUN, paused: true }] }
  const s = stubs(on, { settings, crossing })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.crossingRuns()).toHaveLength(1)
  expect(s.prompts).toEqual([])
  settings.openRun = RUN
  Object.assign(crossing, PAUSED)
  delete crossing.reason
  await s.clock.advance(60000)
  await step($)
  expect(s.crossingRuns()).toHaveLength(2)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(`Autonomous run ${RUN} is now paused by the quota brake until ${RESUME}`)
})

test('a resume hour that has already passed submits the resume at once', async ($, on) => {
  const past = '2026-10-21T09:00:00.000Z'
  const s = stubs(on, { crossing: { ...PAUSED, resumeAt: past } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  // The resume is armed before the brake's prompt is submitted (issue 124), so the resume line comes first.
  expect(s.prompts.map((p) => p.text.includes('has reset'))).toEqual([true, false])
})

test('steps that overlap settle one crossing: one settings call, one notice, one recording', async ($, on) => {
  const s = stubs(on)
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await Promise.all([step($), step($), step($)])
  expect(s.runs.filter((r) => r.argv[2] === 'brake-settings')).toHaveLength(1)
  expect(s.notes).toHaveLength(1)
  expect(s.crossingRuns()).toHaveLength(1)
  expect(s.prompts).toHaveLength(1)
})

test('a paused run continued in a restarted session arms its resume on recheck without repeating the stop prompt', async ($, on) => {
  const settings: any = { ...SETTINGS, openRun: null, paused: null, notified: { five_hour: RESET, seven_day: null } }
  const s = stubs(on, { settings })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  expect(s.notes).toEqual([])
  expect(s.crossingRuns()).toEqual([])
  expect(s.prompts).toEqual([])
  settings.openRun = RUN
  settings.paused = { run: RUN, resetsAt: RESET, resumeAt: RESUME, percentUsed: 97 }
  await s.clock.advance(60_000)
  await step($)
  expect(s.crossingRuns()).toEqual([])
  expect(s.prompts).toEqual([])
  await s.clock.advance(60_000)
  await step($)
  expect(s.runs.filter((r) => r.argv[2] === 'brake-settings')).toHaveLength(2)
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW - 120_000)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain('the five_hour window has reset')
  expect(s.prompts[0].text).toContain(RUN)
})

// R30: the resume of a paused run comes by itself when the quota is back. Each hypothesis of the plan has its test first.
const HOUR = 60 * 60 * 1000
const PAUSE_SETTINGS = { ...SETTINGS, paused: { run: RUN, resetsAt: RESET, resumeAt: RESUME, percentUsed: 97 }, lastPause: { resumeAt: RESUME, resumed: null } }
const RESUMED_TEXT = 'the five_hour window has reset'

test('R30: the timer lost by a restart is re-armed from the settings and resumes at resumeAt', async ($, on) => {
  // A session that starts after the pause was recorded (the first one's timer is gone) asks the settings and arms the resume.
  const s = stubs(on, { settings: PAUSE_SETTINGS })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await s.clock.advance(10 * 60 * 1000)
  await step($)
  expect(s.prompts).toEqual([])
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW - 10 * 60 * 1000)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(RESUMED_TEXT)
  expect(s.prompts[0].text).toContain(RUN)
})

test('R30: three pauses at once each get their resume', async ($, on) => {
  const crossing: any = { ...PAUSED }
  const s = stubs(on, { settings: { ...SETTINGS, openRun: RUN }, crossing })
  const windows = [
    { resetsAt: '2026-10-21T12:00:00.000Z', resumeAt: '2026-10-21T12:02:00.000Z' },
    { resetsAt: '2026-10-21T17:00:00.000Z', resumeAt: '2026-10-21T17:02:00.000Z' },
    { resetsAt: '2026-10-21T22:00:00.000Z', resumeAt: '2026-10-21T22:02:00.000Z' },
  ]
  for (const window of windows) {
    s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: window.resetsAt }])
    Object.assign(crossing, { resetsAt: window.resetsAt, resumeAt: window.resumeAt })
    await step($)
  }
  expect(s.crossingRuns()).toHaveLength(3)
  s.setLimits([])
  for (const [index, window] of windows.entries()) {
    await s.clock.advance(Date.parse(window.resumeAt) - (index === 0 ? NOW : Date.parse(windows[index - 1].resumeAt)))
    expect(s.prompts.filter((p) => p.text.includes(RESUMED_TEXT))).toHaveLength(index + 1)
    expect(s.prompts.at(-1).text).toContain(window.resumeAt)
  }
})

test('R30: a resumeAt already past resumes at once', async ($, on) => {
  const past = '2026-10-21T09:00:00.000Z'
  const s = stubs(on, { crossing: { ...PAUSED, resumeAt: past } })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  // The resume is armed before the brake's prompt is submitted (issue 124), so the resume line comes first.
  expect(s.prompts.map((p) => p.text.includes(RESUMED_TEXT))).toEqual([true, false])
})

test('R30: when the quota is still over the threshold at resumeAt the run re-arms one hour later and resumes when the reading drops', async ($, on) => {
  const s = stubs(on, { settings: PAUSE_SETTINGS })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: '2026-10-21T17:00:00.000Z' }])
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toEqual([])
  await s.clock.advance(HOUR)
  expect(s.prompts).toEqual([])
  await s.clock.advance(HOUR)
  s.setLimits([{ kind: 'five_hour', percentUsed: 40, resetsAt: '2026-10-21T17:00:00.000Z' }])
  await s.clock.advance(HOUR)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(RESUMED_TEXT)
  // Once resumed, no further check and no further prompt.
  const calls = s.runs.length
  await s.clock.advance(3 * HOUR)
  expect(s.prompts).toHaveLength(1)
  expect(s.runs.length).toBe(calls)
})

test('R30: an idle session keeping a stale reading whose resetsAt has passed resumes at resumeAt', async ($, on) => {
  const s = stubs(on, { settings: PAUSE_SETTINGS })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(RESUMED_TEXT)
})

test('R30: the re-check stops when the run ends or moves to another session (a pause resumed by hand)', async ($, on) => {
  const settings: any = { ...PAUSE_SETTINGS }
  const s = stubs(on, { settings })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  // The owner's continue in another session moves the run there: this session no longer holds an open run.
  settings.openRun = null
  await s.clock.advance(Date.parse(RESUME) - NOW)
  const calls = () => s.runs.filter((r) => r.argv[2] === 'brake-settings').length
  const before = calls()
  s.setLimits([{ kind: 'five_hour', percentUsed: 40, resetsAt: '2026-10-21T17:00:00.000Z' }])
  await s.clock.advance(3 * HOUR)
  expect(s.prompts).toEqual([])
  expect(calls()).toBe(before)
})

test('R30: a usage read that fails at resumeAt still resumes the run', async ($, on) => {
  const s = stubs(on, { settings: PAUSE_SETTINGS })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  s.setUsageFails(true)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(RESUMED_TEXT)
})

async function faultsOf(writes: { path: string; text: string }[]) {
  await new Promise((resolve) => setTimeout(resolve, 0))
  const records = writes.filter((w) => w.path.includes('/observe/faults/'))
  return records.length === 0 ? [] : JSON.parse(records[records.length - 1].text).faults
}

test('R30: a failed brake-settings call at resumeAt is recorded with recordFault and the usage check and resume go on', async ($, on) => {
  const s = stubs(on, { settings: PAUSE_SETTINGS })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  s.setSettingsThrows(true)
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(RESUMED_TEXT)
  expect(await faultsOf(s.writes)).toContainEqual({ time: Date.parse(RESUME), source: 'register.brake-settings-recheck', class: 'settings-unreadable' })
})

test('R30: a restarted Lead session arms its resume at SessionStart without waiting for a turn', async ($, on) => {
  const s = stubs(on, { settings: PAUSE_SETTINGS })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', session_id: 's1', source: 'resume', agent_type: 'aether:lead' })
  expect(s.prompts).toEqual([])
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toHaveLength(1)
  expect(s.prompts[0].text).toContain(RESUMED_TEXT)
  expect(s.prompts[0].text).toContain(RUN)
})

test('R30: the re-check stops when the pause is resumed by hand in the same session', async ($, on) => {
  const settings: any = { ...PAUSE_SETTINGS, lastPause: { resumeAt: RESUME, resumed: null } }
  const s = stubs(on, { settings })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: '2026-10-21T17:00:00.000Z' }])
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toEqual([])
  settings.paused = null
  settings.lastPause = { resumeAt: RESUME, resumed: '2026-10-21T12:10:00.000Z' }
  const calls = () => s.runs.filter((r) => r.argv[2] === 'brake-settings').length
  s.setLimits(RESET_READING)
  await s.clock.advance(HOUR)
  const afterStop = calls()
  await s.clock.advance(3 * HOUR)
  expect(s.prompts).toEqual([])
  expect(calls()).toBe(afterStop)
})

test('R30: the re-check stops when a newer pause replaces its resumeAt', async ($, on) => {
  const settings: any = { ...PAUSE_SETTINGS, lastPause: { resumeAt: RESUME, resumed: null } }
  const s = stubs(on, { settings })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: '2026-10-21T17:00:00.000Z' }])
  await s.clock.advance(Date.parse(RESUME) - NOW)
  expect(s.prompts).toEqual([])
  settings.lastPause = { resumeAt: '2026-10-21T17:02:00.000Z', resumed: null }
  const calls = () => s.runs.filter((r) => r.argv[2] === 'brake-settings').length
  s.setLimits(RESET_READING)
  await s.clock.advance(HOUR)
  const afterStop = calls()
  await s.clock.advance(3 * HOUR)
  expect(s.prompts).toEqual([])
  expect(calls()).toBe(afterStop)
})

test('R30: the re-check stops when brakeOff is true', async ($, on) => {
  const settings: any = { ...PAUSE_SETTINGS, lastPause: { resumeAt: RESUME, resumed: null } }
  const s = stubs(on, { settings })
  s.setLimits([{ kind: 'five_hour', percentUsed: 97, resetsAt: RESET }])
  await step($)
  settings.brakeOff = true
  settings.paused = null
  const calls = () => s.runs.filter((r) => r.argv[2] === 'brake-settings').length
  s.setLimits(RESET_READING)
  await s.clock.advance(Date.parse(RESUME) - NOW)
  const afterStop = calls()
  await s.clock.advance(3 * HOUR)
  expect(s.prompts).toEqual([])
  expect(calls()).toBe(afterStop)
})
