'use strict'

// Spec 054, Task 26 (R39, R40): a refusal by the owner's account ends a call with status `account`, and marks its pair
// for ACCOUNT_MARK_MINUTES (lib/router-slow.js), on the three call paths: a delegate, a swarm lane call and a design
// seat. The texts are the issues' own, as data. The harness is the fake agy of tests/fixtures or an injected runDelegate;
// no real harness is called and no quota is spent.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir, makeRepo } = require('./helpers.js')

// Exercise the 1.0.0 routing scenarios with a reachable external Judge and Reviewer.
// Latest-catalog coverage lives in neon-placement and levels.
process.env.AETHER_PAIRS_CONFIG = require.resolve('./fixtures/pairs-1.0.0.json')
const fx = require('./lane-fixtures.js')
const chain = require('../plugins/aether/lib/delegate-chain.js')
const { runDelegate } = require('../plugins/aether/lib/delegate-calls.js')
const laneCalls = require('../plugins/aether/lib/lane-calls.js')
const work = require('../plugins/aether/lib/lane-work.js')
const laneMarks = require('../plugins/aether/lib/lane-marks.js')
const slow = require('../plugins/aether/lib/router-slow.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const lanes = require('../plugins/aether/lib/lanes.js')

const HOUR = 3600 * 1000
const MIN = 60 * 1000
const DISABLED = 'This service has been disabled in this account for violation of Terms of Service'
const AGY_QUOTA = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 163h22m27s.'
const MUSE_402 = 'API error 402 [request_id=0f1e2d3c-7191-4936-98d3-000000000000]: Billing verification failed. Billing Issue. To use this API key, your team needs to resolve a billing issue first.'
const NO_USAGE = { input: 0, output: 0, thinking: 0, cacheRead: 0 }
const IMPLEMENT = 'task-1-1-implement'
const FEATURE = 'specs/001-demo'
const APPROVE = JSON.stringify({ verdict: 'approve', findings: [], openQuestions: [] })
const flags = (digest) => ['--role', 'implementer', '--task', 'task-1', '--model', 'gemini-4-hydrogen', '--effort', 'xhigh', '--digest', digest]

// The pair the swarm and the delegate of the tests call, as the pairs table names it.
const HYDROGEN = { id: 'agy/gemini-4-hydrogen@xhigh', harness: 'agy', model: 'gemini-4-hydrogen', effort: 'xhigh' }
const liveAt = (dataDir, pair, at) => slow.slowPairIds(dataDir, [pair], at).length > 0

// The fake agy reads its script from the prompt; its log and state live in the lane fixture's directory.
function useFakeAgy(t) {
  const env = fx.laneEnv(t)
  for (const key of ['AETHER_FAKE_AGY_LOG', 'AETHER_FAKE_AGY_STATE', 'AETHER_FAKE_AGY_QUOTA_FILE']) {
    const saved = process.env[key]
    process.env[key] = env[key]
    t.after(() => {
      if (saved === undefined) delete process.env[key]
      else process.env[key] = saved
    })
  }
  return env
}

// A runDelegate that answers from a script, one outcome per call, and moves the clock by the outcome's duration.
function setup(t, script) {
  const dataDir = tempDir(t, 'aether-account-data-')
  const clock = { t: Date.parse('2026-12-10T12:00:00Z') }
  const calls = []
  const runCall = async (input) => {
    calls.push(input)
    const wanted = script[calls.length - 1]
    if (!wanted) throw new Error(`attempt ${calls.length} was not expected`)
    const outcome = { status: 'ok', text: '', detail: '', durationMs: 5000, usage: { ...NO_USAGE }, quotaSpent: [], timedOut: false, ...wanted }
    clock.t += outcome.durationMs
    return { ...outcome, harness: input.harness, modelArg: `${input.rung.model}-${input.rung.effort}`, text: outcome.status === 'ok' ? 'found it' : '' }
  }
  const CONFIG = { harnesses: { agy: { groups: { hydrogen: {}, claude: {} } }, grok: { groups: { grok: {} } } } }
  const run = (primary, alternates) => chain.runChain(
    { cwd: dataDir, id: 'c-account', session: 's1', external: { id: 'c-account', session: 's1', ...primary, task: { description: 'audit', prompt: 'Audit.' }, alternates }, config: CONFIG, dataDir },
    { runDelegate: runCall, now: () => clock.t },
  )
  const outcomes = () => log.readEntries(dataDir, { task: 'c-account' }).filter((e) => e.kind === 'outcome')
  return { dataDir, clock, calls, run, outcomes }
}

const ARGON = { harness: 'agy', rung: { model: 'gemini-4-argon', effort: 'high', group: 'gemini' } }
const ARGON_PAIR = { id: 'argon', harness: 'agy', model: 'gemini-4-argon', effort: 'high' }
const GROK = { harness: 'grok', rung: { model: 'grok-4.7', effort: 'high', group: 'grok' } }

test('R39: a delegate whose agy call is refused with "disabled in this account" ends with status account, its class and the reason', async (t) => {
  const env = useFakeAgy(t)
  const repo = makeRepo(t)
  const config = JSON.parse(fs.readFileSync(env.AETHER_LANES_CONFIG, 'utf8'))
  const rung = { model: 'gemini-4-hydrogen', effort: 'medium', group: 'hydrogen' }
  const out = await runDelegate({
    cwd: repo.dir,
    id: `d-account-${process.pid}`,
    harness: 'agy',
    rung,
    task: { description: 'audit the retry wrapper', prompt: `Audit.\nFAKE-AGY: exit-error ${DISABLED}\nFAKE-AGY: exit-code 1` },
    config,
    dataDir: env.AETHER_DATA_DIR,
  })
  assert.equal(out.status, 'account', out.detail)
  assert.equal(out.accountClass, 'disabled', 'R40: the result carries the class')
  assert.match(out.detail, /This service has been disabled in this account/, 'R40: and the text of the reason')
  assert.deepEqual(out.usage, { input: 0, output: 0, thinking: 0, cacheRead: 0 }, 'a refusal at the start used nothing')
})

test('R39: the chain marks the refused pair for 24 h, carries the class in the result, and the mark lapses at 25 h', async (t) => {
  const s = setup(t, [{ status: 'account', detail: DISABLED, accountClass: 'disabled' }, { status: 'ok' }])
  const out = await s.run(ARGON, [GROK])
  assert.equal(out.ok, true)
  assert.equal(out.accountClass, undefined, 'the last call answered: it has no class')
  const [first, second] = s.outcomes()
  assert.deepEqual([first.status, first.accountClass], ['account', 'disabled'])
  assert.equal(first.markedUntil - first.time, 24 * 60 * MIN, 'the mark lasts ACCOUNT_MARK_MINUTES, not the 60 minutes of a quota refusal')
  assert.equal(second.status, 'ok')
  assert.equal(second.markedUntil, null)
  assert.equal(liveAt(s.dataDir, ARGON_PAIR, s.clock.t + 23 * HOUR), true, 'still marked at +23 h')
  assert.equal(liveAt(s.dataDir, ARGON_PAIR, s.clock.t + 25 * HOUR), false, 'chosen again after the mark expires (+25 h)')
})

test('R39: a refused pair is not tried again in the same chain, even as an alternate', async (t) => {
  const s = setup(t, [{ status: 'account', detail: DISABLED, accountClass: 'disabled' }, { status: 'ok' }])
  const out = await s.run(ARGON, [ARGON, GROK])
  assert.equal(out.ok, true)
  assert.deepEqual(s.calls.map((c) => c.harness), ['agy', 'grok'], 'the same pair is left out, the next pair answers')
})

test('a quota text still ends with status quota, a billing 402 with its billing mark, and neither marks the pair as an account', async (t) => {
  const quota = setup(t, [{ status: 'quota', detail: AGY_QUOTA }, { status: 'ok' }])
  await quota.run(ARGON, [GROK])
  assert.equal(quota.outcomes()[0].status, 'quota')
  assert.equal(quota.outcomes()[0].accountClass, undefined)
  assert.equal(liveAt(quota.dataDir, ARGON_PAIR, quota.clock.t), false, 'a quota refusal marks its group, not the pair')

  const billing = setup(t, [{ status: 'quota', detail: MUSE_402, billing: { message: MUSE_402 } }, { status: 'ok' }])
  await billing.run(ARGON, [GROK])
  assert.equal(billing.outcomes()[0].status, 'quota')
  assert.equal(laneMarks.readBillingMark(billing.dataDir, 'agy').reason, 'billing')
  assert.equal(liveAt(billing.dataDir, ARGON_PAIR, billing.clock.t), false, 'a billing refusal marks the harness, not the pair')
})

test('a plain failure still ends with status failed and writes no mark', async (t) => {
  const s = setup(t, [{ status: 'failed', detail: 'exit 1: some failure' }, { status: 'ok' }])
  await s.run(ARGON, [GROK])
  const [first] = s.outcomes()
  assert.equal(first.status, 'failed')
  assert.equal(first.markedUntil, null)
  assert.equal(liveAt(s.dataDir, ARGON_PAIR, s.clock.t), false)
})

test('R39: a swarm call refused for its account ends with status account, marks its pair, and the next pick leaves the pair out', (t) => {
  const env = fx.laneEnv(t)
  const { args } = fx.laneRun(t)
  const digest = fx.writePrompt(args, IMPLEMENT, ['You are implementing task-1.', `FAKE-AGY: exit-error ${DISABLED}`, 'FAKE-AGY: exit-code 1'].join('\n'))
  assert.equal(fx.lane(args, 'start', [IMPLEMENT, ...flags(digest)], env).json.started, true)
  const done = fx.waitDone(args, IMPLEMENT, env)
  assert.equal(done.status, 'account', done.detail)
  assert.equal(done.accountClass, 'disabled', 'R40: the result carries the class')
  assert.match(done.detail, /disabled in this account/, 'R40: and the text of the reason')
  const entry = lanes.readLog(env.AETHER_DATA_DIR).find((item) => item.kind === 'call' && item.call === IMPLEMENT)
  assert.deepEqual([entry.status, entry.accountClass], ['account', 'disabled'], 'R40: the call log line carries the class')
  assert.equal(liveAt(env.AETHER_DATA_DIR, HYDROGEN, Date.now() + 23 * HOUR), true, 'the pair is marked for 24 h')
  assert.equal(liveAt(env.AETHER_DATA_DIR, HYDROGEN, Date.now() + 25 * HOUR), false)
  assert.equal(laneMarks.liveMark(env.AETHER_DATA_DIR, 'agy', 'hydrogen'), null, 'an account refusal marks no group dry')
  const pick = fx.lane(args, 'pick', ['task-1-2-implement', '--role', 'implementer', '--model', 'sonnet', '--effort', 'xhigh'], env).json
  const why = Object.fromEntries(pick.candidates.map((c) => [c.id, c.why]))
  assert.equal(why[HYDROGEN.id], 'excluded', 'the next pick does not choose the refused pair')
})

test('R39: a design seat whose pair is refused for its account ends with status account and marks the pair', (t) => {
  const repo = makeRepo(t)
  fs.mkdirSync(`${repo.dir}/${FEATURE}`, { recursive: true })
  fs.writeFileSync(`${repo.dir}/${FEATURE}/spec.md`, '# Demo\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'spec')
  const DAY = 24 * HOUR
  const quota = {
    'Gemini Models': [0.9, 0.9, null, new Date(Date.now() + 2 * DAY).toISOString()],
    'Claude and GPT models': [0.9, 0.9, null, new Date(Date.now() + 3 * DAY).toISOString()],
  }
  const env = fx.laneEnv(t, { quota })
  const pair = { id: 'neon', harness: 'agy', model: 'gemini-4-neon', effort: 'low' }
  const first = seatRound(repo, env, `Write.\nFAKE-AGY: exit-error ${DISABLED}\nFAKE-AGY: exit-code 1\n`)
  assert.equal(first.status, 4, JSON.stringify(first.json))
  assert.equal(first.json.failed, 'account')
  assert.equal(first.json.model, 'gemini-4-neon')
  assert.equal(first.json.accountClass, 'disabled', 'R40: the seat reply carries the class')
  assert.match(first.json.detail, /disabled in this account/, 'R40: and the text of the reason')
  const entry = lanes.readLog(env.AETHER_DATA_DIR).find((item) => item.kind === 'call' && item.seat === 'writer')
  assert.deepEqual([entry.status, entry.accountClass], ['account', 'disabled'], 'R40: the seat log line carries the class')
  assert.equal(liveAt(env.AETHER_DATA_DIR, pair, Date.now() + 23 * HOUR), true, 'the seat marks its pair for 24 h')
  assert.equal(liveAt(env.AETHER_DATA_DIR, pair, Date.now() + 25 * HOUR), false)

  const second = seatRound(repo, env, 'Write.\n')
  const why = Object.fromEntries(second.json.decision.candidates.map((c) => [c.id, c.why]))
  assert.equal(why['agy/gemini-4-neon@low'], 'excluded', 'the second seat round skips the marked pair')
  assert.notEqual(second.json.decision.picked?.id, 'agy/gemini-4-neon@low')
})

// A seat round of the Writer through the bin, as lib/lane-refusal.test.js runs it.
function seatRound(repo, env, input) {
  const base = { ...process.env }
  for (const name of ['AETHER_SUPERDELEGATION', 'AETHER_LANE_HARNESSES', 'CLAUDE_ENV_FILE']) delete base[name]
  const r = spawnSync(process.execPath, [fx.LANE_BIN, 'seat', 'writer', '--session', 's1', '--feature', FEATURE], { cwd: repo.dir, input, encoding: 'utf8', env: { ...base, ...env } })
  return { status: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop()) }
}

const FAKE_CODEX = path.join(__dirname, 'fixtures', 'fake-codex.js')
const CODEX_RATE_LIMITS = path.join(__dirname, 'fixtures', 'codex', 'rate-limits.json')
const STDIN_NOTICE = 'Reading additional input from stdin...\n'
const TERRA_PAIR = { id: 'codex/gpt-6.1-terra@low', harness: 'codex', model: 'gpt-6.1-terra', effort: 'low' }

function codexEnv(t, script, mutate = null) {
  fs.chmodSync(FAKE_CODEX, 0o755)
  const env = fx.laneEnv(t, { mutate: (config) => { config.harnesses.codex.command = FAKE_CODEX; if (mutate) mutate(config) } })
  const dir = path.dirname(env.AETHER_DATA_DIR)
  const limitsFile = path.join(dir, 'rate-limits.json')
  fs.writeFileSync(limitsFile, fs.readFileSync(CODEX_RATE_LIMITS, 'utf8'))
  const vars = {
    AETHER_FAKE_CODEX_SCRIPT: JSON.stringify(script),
    AETHER_FAKE_CODEX_RATE_LIMITS: limitsFile,
    AETHER_FAKE_CODEX_STATE: path.join(dir, 'codex-state'),
    AETHER_FAKE_CODEX_LOG: path.join(dir, 'codex.log'),
  }
  for (const [key, value] of Object.entries(vars)) {
    const saved = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (saved === undefined) delete process.env[key]
      else process.env[key] = saved
    })
  }
  return { ...env, ...vars }
}

test('R38/R40: a codex delegate failure with stdin notice on stderr and a non-billing error on stdout is failed with the stdout cause, not account stdin', async (t) => {
  const env = codexEnv(t, {
    exit: 1,
    stderr: STDIN_NOTICE,
    stdout: `${JSON.stringify({ type: 'error', message: 'stream disconnected before completion' })}\n`,
  })
  const repo = makeRepo(t)
  const config = JSON.parse(fs.readFileSync(env.AETHER_LANES_CONFIG, 'utf8'))
  const out = await runDelegate({
    cwd: repo.dir,
    id: `d-codex-fail-${process.pid}`,
    harness: 'codex',
    rung: { model: 'gpt-6.1-terra', effort: 'low', group: 'codex' },
    task: { description: 'audit', prompt: 'Audit.' },
    config,
    dataDir: env.AETHER_DATA_DIR,
  })
  assert.equal(out.status, 'failed', out.detail)
  assert.equal(out.accountClass, undefined, 'no account class when stdout states another error')
  assert.match(out.detail, /stream disconnected before completion/, 'R40: stdout cause reaches recorded detail')
  assert.equal(liveAt(env.AETHER_DATA_DIR, TERRA_PAIR, Date.now()), false, 'no account mark is written')
})

test('R38: a codex delegate failure with only the stdin notice still ends with status account and class stdin', async (t) => {
  const env = codexEnv(t, {
    exit: 1,
    stderr: STDIN_NOTICE,
    stdout: '',
  })
  const repo = makeRepo(t)
  const config = JSON.parse(fs.readFileSync(env.AETHER_LANES_CONFIG, 'utf8'))
  const out = await runDelegate({
    cwd: repo.dir,
    id: `d-codex-stdin-${process.pid}`,
    harness: 'codex',
    rung: { model: 'gpt-6.1-terra', effort: 'low', group: 'codex' },
    task: { description: 'audit', prompt: 'Audit.' },
    config,
    dataDir: env.AETHER_DATA_DIR,
  })
  assert.equal(out.status, 'account', out.detail)
  assert.equal(out.accountClass, 'stdin')
  assert.match(out.detail, /Reading additional input from stdin/)
})

test('R38/R40: a codex swarm call with stdin notice on stderr and a non-billing error on stdout is failed with the stdout cause and no account mark', (t) => {
  const env = {
    ...codexEnv(t, {
      exit: 1,
      stderr: STDIN_NOTICE,
      stdout: `${JSON.stringify({ type: 'turn.failed', error: { message: 'stream disconnected before completion' } })}\n`,
    }),
    AETHER_LANE_HARNESSES: 'codex',
  }
  const { args } = fx.laneRun(t)
  const digest = fx.writePrompt(args, IMPLEMENT, 'You are implementing task-1.')
  const codexFlags = ['--role', 'implementer', '--task', 'task-1', '--model', 'gpt-6.1-terra', '--effort', 'low', '--digest', digest]
  assert.equal(fx.lane(args, 'start', [IMPLEMENT, ...codexFlags], env).json.started, true)
  const done = fx.waitDone(args, IMPLEMENT, env)
  assert.equal(done.status, 'failed', done.detail)
  assert.equal(done.accountClass, undefined)
  assert.match(done.detail, /stream disconnected before completion/, 'R40: stdout cause reaches recorded detail')
  assert.equal(liveAt(env.AETHER_DATA_DIR, TERRA_PAIR, Date.now()), false, 'no account mark is written')
})

test('R38: a codex swarm call with only the stdin notice still ends with status account and class stdin', (t) => {
  const env = {
    ...codexEnv(t, {
      exit: 1,
      stderr: STDIN_NOTICE,
      stdout: '',
    }),
    AETHER_LANE_HARNESSES: 'codex',
  }
  const { args } = fx.laneRun(t)
  const digest = fx.writePrompt(args, IMPLEMENT, 'You are implementing task-1.')
  const codexFlags = ['--role', 'implementer', '--task', 'task-1', '--model', 'gpt-6.1-terra', '--effort', 'low', '--digest', digest]
  assert.equal(fx.lane(args, 'start', [IMPLEMENT, ...codexFlags], env).json.started, true)
  const done = fx.waitDone(args, IMPLEMENT, env)
  assert.equal(done.status, 'account', done.detail)
  assert.equal(done.accountClass, 'stdin')
  assert.equal(liveAt(env.AETHER_DATA_DIR, TERRA_PAIR, Date.now() + 23 * HOUR), true, 'the pair is marked for 24 h')
})

test('R38/R40: a codex design seat with stdin notice on stderr and a non-billing error on stdout is failed with the stdout cause and no account mark', (t) => {
  const repo = makeRepo(t)
  fs.mkdirSync(`${repo.dir}/${FEATURE}`, { recursive: true })
  fs.writeFileSync(`${repo.dir}/${FEATURE}/spec.md`, '# Demo\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'spec')
  const env = codexEnv(
    t,
    {
      exit: 1,
      stderr: STDIN_NOTICE,
      stdout: `${JSON.stringify({ type: 'error', message: 'stream disconnected before completion' })}\n`,
    },
    (config) => {
      config.harnesses.agy.command = '/nowhere/agy'
      config.harnesses.codex.models['gpt-6.1-terra'].roles.push('writer')
    },
  )
  const r = spawnSync(
    process.execPath,
    [fx.LANE_BIN, 'seat', 'writer', '--session', 's1', '--feature', FEATURE],
    { cwd: repo.dir, input: 'Write.\n', encoding: 'utf8', env: { ...process.env, ...env, AETHER_LANE_HARNESSES: 'codex' } },
  )
  const out = JSON.parse(r.stdout.trim().split('\n').pop())
  assert.equal(r.status, 4, JSON.stringify(out))
  assert.equal(out.failed, 'failed')
  assert.equal(out.accountClass, undefined)
  assert.match(out.detail, /stream disconnected before completion/, 'R40: stdout cause reaches recorded detail')
  assert.equal(liveAt(env.AETHER_DATA_DIR, TERRA_PAIR, Date.now()), false, 'no account mark is written')
})

function slowCodexCommand(t, stdoutText, stderrText) {
  const dir = tempDir(t, 'aether-slow-codex-')
  const script = path.join(dir, 'codex-slow.js')
  fs.writeFileSync(
    script,
    `#!/usr/bin/env node
'use strict'
process.on('SIGTERM', () => process.exit(143))
process.stderr.write(${JSON.stringify(stderrText)})
process.stdout.write(${JSON.stringify(stdoutText)})
setTimeout(() => process.exit(0), 30000)
`,
  )
  fs.chmodSync(script, 0o755)
  return script
}

test('R38: a codex swarm call killed at its limit with stdin notice on stderr and thread/turn events on stdout is failed, not account', async (t) => {
  const stdoutEvents = `${JSON.stringify({ type: 'thread.started', thread_id: 't1' })}\n${JSON.stringify({ type: 'turn.started' })}\n`
  const slowCmd = slowCodexCommand(t, stdoutEvents, STDIN_NOTICE)
  const env = {
    ...fx.laneEnv(t, { mutate: (config) => { config.harnesses.codex.command = slowCmd } }),
    AETHER_LANE_HARNESSES: 'codex',
  }
  const saved = new Map()
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key])
    process.env[key] = value
  }
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const { args } = fx.laneRun(t)
  const { workdir } = work.prepareImplementer(args.repoRoot, args.runId, 'task-1')
  fx.writePrompt(args, IMPLEMENT, 'You are implementing task-1.')
  const dir = path.join(args.runDir, 'lanes', IMPLEMENT)
  fs.writeFileSync(
    path.join(dir, 'call.json'),
    `${JSON.stringify({
      runId: args.runId,
      call: IMPLEMENT,
      role: 'implementer',
      task: 'task-1',
      harness: 'codex',
      model: 'gpt-6.1-terra',
      laneModel: 'gpt-6.1-terra',
      level: 'low',
      group: 'codex',
      effort: 'low',
      timeoutSeconds: 1,
      workdir,
      quotaBefore: null,
      session: null,
      startedAt: Date.now(),
    })}\n`,
  )
  await laneCalls.runCall(args.repoRoot, args.runId, IMPLEMENT, { graceSeconds: 0 })
  const done = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'))
  assert.equal(done.status, 'failed', done.detail)
  assert.equal(done.accountClass, undefined)
  assert.match(done.detail, /exit (?:137|143)/)
  assert.equal(liveAt(env.AETHER_DATA_DIR, TERRA_PAIR, Date.now() + 2 * HOUR), false, 'killed call leaves no 24 h account mark')
})

test('R38: a codex design seat killed at its limit with stdin notice on stderr and thread/turn events on stdout is failed, not account', (t) => {
  const repo = makeRepo(t)
  fs.mkdirSync(`${repo.dir}/${FEATURE}`, { recursive: true })
  fs.writeFileSync(`${repo.dir}/${FEATURE}/spec.md`, '# Demo\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'spec')
  const stdoutEvents = `${JSON.stringify({ type: 'thread.started', thread_id: 't1' })}\n${JSON.stringify({ type: 'turn.started' })}\n`
  const env = codexEnv(
    t,
    {
      exit: 143,
      stderr: STDIN_NOTICE,
      stdout: stdoutEvents,
    },
    (config) => {
      config.harnesses.agy.command = '/nowhere/agy'
      config.harnesses.codex.models['gpt-6.1-terra'].roles.push('writer')
      config.harnesses.codex.timeouts.writer = 1
    },
  )
  const r = spawnSync(
    process.execPath,
    [fx.LANE_BIN, 'seat', 'writer', '--session', 's1', '--feature', FEATURE],
    { cwd: repo.dir, input: 'Write.\n', encoding: 'utf8', env: { ...process.env, ...env, AETHER_LANE_HARNESSES: 'codex' } },
  )
  const out = JSON.parse(r.stdout.trim().split('\n').pop())
  assert.equal(r.status, 4, JSON.stringify(out))
  assert.equal(out.timedOut, true)
  assert.equal(out.failed, 'failed')
  assert.equal(out.accountClass, undefined)
  assert.equal(liveAt(env.AETHER_DATA_DIR, TERRA_PAIR, Date.now()), false, 'no account mark is written')
})
