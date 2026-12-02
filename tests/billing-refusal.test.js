'use strict'

// Spec 048 Part C: a harness whose owner stopped paying refuses its calls for billing. The refusal is recognized in
// its words (lib/billing-refusal.js), leaves one harness-wide mark with no expiry (lib/lane-marks.js), moves the call on
// at once, makes superdelegation pass every pair of the harness as `unpaid`, and the session start says so until
// `aether-lane billing-clear` removes the mark. No network and no real harness: the fake agy and the Codex parser only.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN, makeRepo, tempDir } = require('./helpers.js')
const fx = require('./lane-fixtures.js')
const { billingRefusal, billingIn } = require('../plugins/aether/lib/billing-refusal.js')
const { quotaRefusal, refusalIn } = require('../plugins/aether/lib/quota-refusal.js')
const laneMarks = require('../plugins/aether/lib/lane-marks.js')
const { createCodex } = require('../plugins/aether/lib/harness/codex.js')
const { choose } = require('../plugins/aether/lib/superdelegation.js')
const pairs = require('../plugins/aether/lib/pairs.js')
const { main: laneMain } = require('../plugins/aether/lib/lane-command.js')
const { formatReport } = require('../plugins/aether/lib/lane-quota.js')
const { main: sessionStart } = require('../plugins/aether/lib/session-start.js')
const { runDelegate } = require('../plugins/aether/lib/delegate-calls.js')

// The texts of the 2026-12-01 evidence (the owner's real calls), as the harnesses wrote them.
const CODEX_MESSAGE = "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account."
const CODEX_STDOUT = [
  '{"type":"error","message":"The \'gpt-6.2-sol\' model is not supported when using Codex with a ChatGPT account."}',
  '{"type":"turn.failed","error":{"message":"The \'gpt-6.2-sol\' model is not supported when using Codex with a ChatGPT account."}}',
].join('\n')
const CODEX_STDERR = 'Reading additional input from stdin...\n'
const MUSE_402 = 'API error 402 [request_id=0f1e2d3c-7191-4936-98d3-000000000000]: Billing verification failed. Billing Issue. To use this API key, your team needs to resolve a billing issue first.'
const AGY_QUOTA = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 163h22m27s.'
const MUSE_RETIRED = 'muse failed: model `muse-wonder-full-1.0` does not exist or you lack access'
const AETHER = { hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', agent_type: 'aether:lead' }
const APPROVE = JSON.stringify({ verdict: 'approve', findings: [], openQuestions: [] })
const IMPLEMENT = 'task-1-1-implement'
const FEATURE = 'specs/001-demo'
const flags = (digest) => ['--role', 'implementer', '--task', 'task-1', '--model', 'gemini-4-hydrogen', '--effort', 'xhigh', '--digest', digest]

test('the classifier recognizes the billing wordings and leaves the quota and the plain failures alone', () => {
  assert.equal(billingRefusal(MUSE_402).message, MUSE_402)
  assert.equal(billingRefusal(CODEX_STDOUT.split('\n')[1]).message, CODEX_MESSAGE, 'the message inside the JSON event, not the JSON')
  assert.equal(billingRefusal(CODEX_STDOUT.split('\n')[0]).message, CODEX_MESSAGE)
  for (const text of ['payment required', 'billing issue', 'insufficient credits', 'insufficient balance', 'subscription expired', 'subscription inactive', 'subscription canceled']) {
    assert.ok(billingRefusal(`error: ${text}`), text)
  }
  assert.equal(billingRefusal(`API error 402 billing: ${'x'.repeat(400)}`).message.length, 300, 'the message is cut to 300 characters')
  assert.equal(billingRefusal(AGY_QUOTA), null, 'agy\'s quota is a quota, not billing')
  assert.equal(billingRefusal('API error 429 [request_id=r]: rate limited'), null, 'a bare 429 is not billing')
  assert.equal(billingRefusal(MUSE_RETIRED), null, 'a retired model is a plain failure')
  assert.equal(billingRefusal(''), null)
  assert.equal(billingRefusal(undefined), null)
  assert.deepEqual(billingIn(AGY_QUOTA, null, MUSE_402), { message: MUSE_402 }, 'billingIn reads the texts in order')
  assert.equal(billingIn(AGY_QUOTA, MUSE_RETIRED), null)
  assert.ok(refusalIn(AGY_QUOTA), 'the quota refusal is still a quota refusal')
  assert.equal(quotaRefusal(MUSE_402), null, 'a billing 402 is not a quota refusal')
})

test('the Codex adapter carries the message of its stdout into the error of a failed call', () => {
  const codex = createCodex({ command: 'codex' })
  const parsed = codex.parse({ stdout: CODEX_STDOUT, stderr: CODEX_STDERR, exitCode: 1 }, { required: [] })
  assert.equal(parsed.clean, false)
  assert.equal(parsed.reason, 'exit 1: Reading additional input from stdin...', 'the reason stays what parseRun gives')
  assert.equal(parsed.error, CODEX_MESSAGE, 'the message of the turn.failed event is the error')
  assert.deepEqual(billingIn(parsed.reason, parsed.error), { message: CODEX_MESSAGE })
  const plain = codex.parse({ stdout: '', stderr: 'boom\n', exitCode: 2 }, { required: [] })
  assert.equal(plain.reason, 'exit 2: boom', 'a failure with no message on stdout keeps stderr\'s first line')
})

test('a billing mark is harness-wide, has no expiry, is kept at its first date, and quota readers never read it', (t) => {
  const dataDir = tempDir(t, 'aether-billing-marks-')
  assert.equal(laneMarks.readBillingMark(dataDir, 'codex'), null)
  const first = laneMarks.markBilling(dataDir, { harness: 'codex', message: CODEX_MESSAGE, now: Date.parse('2026-12-01T10:00:00Z') })
  assert.deepEqual(first, { harness: 'codex', at: '2026-12-01T10:00:00.000Z', message: CODEX_MESSAGE, reason: 'billing' })
  const again = laneMarks.markBilling(dataDir, { harness: 'codex', message: 'other', now: Date.parse('2026-12-09T10:00:00Z') })
  assert.deepEqual(again, first, 'a second refusal keeps the first mark')
  assert.deepEqual(laneMarks.billingMarks(dataDir).map((mark) => mark.harness), ['codex'])
  assert.deepEqual(laneMarks.liveMarks(dataDir, Date.now()), [], 'a billing mark is no quota mark')
  assert.deepEqual(laneMarks.clearBilling(dataDir, 'codex'), first, 'clearing says what it removed')
  assert.equal(laneMarks.readBillingMark(dataDir, 'codex'), null)
  assert.equal(laneMarks.clearBilling(dataDir, 'codex'), null, 'a second clear finds nothing')
})

test('superdelegation passes every pair of a billing-marked harness as unpaid, before its quota, and keeps the others', () => {
  const table = pairs.loadPairs().pairs
  const reference = { model: 'opus', effort: 'high' }
  const harnessesOf = (billing) => ({ agy: { installed: true, groups: {}, ...(billing ? { billing } : {}) }, codex: { installed: true, groups: {} } })
  const open = choose({ pairs: table, reference, harnesses: harnessesOf(null), role: 'implementer' })
  assert.ok(open.candidates.some((c) => c.harness === 'agy' && c.why !== 'unpaid'), 'agy is open before any mark')
  const paid = choose({ pairs: table, reference, harnesses: harnessesOf({ harness: 'agy', at: '2026-12-01T10:00:00.000Z', message: MUSE_402, reason: 'billing' }), role: 'implementer' })
  const agy = paid.candidates.filter((c) => c.harness === 'agy')
  assert.ok(agy.length > 0)
  assert.ok(agy.every((c) => c.why === 'unpaid' && c.outcome === 'passed'), JSON.stringify(agy))
  assert.ok(!paid.candidates.some((c) => c.harness === 'agy' && c.outcome === 'picked'))
  assert.ok(paid.candidates.filter((c) => c.harness === 'codex').every((c) => c.why !== 'unpaid'), 'the other harnesses are not touched')
})

test('a swarm call that agy refuses for billing leaves the mark, ends as quota without a dry group, and the next choice passes agy as unpaid', (t) => {
  const env = fx.laneEnv(t)
  const { args } = fx.laneRun(t)
  const digest = fx.writePrompt(args, IMPLEMENT, ['You are implementing task-1.', `FAKE-AGY: exit-error ${MUSE_402}`, 'FAKE-AGY: exit-code 1'].join('\n'))
  assert.equal(fx.lane(args, 'start', [IMPLEMENT, ...flags(digest)], env).json.started, true)
  const done = fx.waitDone(args, IMPLEMENT, env)
  assert.equal(done.status, 'quota', done.detail)
  const mark = laneMarks.readBillingMark(env.AETHER_DATA_DIR, 'agy')
  assert.equal(mark.reason, 'billing')
  assert.match(mark.message, /Billing verification failed/)
  assert.equal(laneMarks.liveMark(env.AETHER_DATA_DIR, 'agy', 'hydrogen'), null, 'no group is marked dry for a billing refusal')
  const pick = fx.lane(args, 'pick', ['task-1-2-implement', '--role', 'implementer', '--model', 'opus', '--effort', 'high'], env).json
  const agy = pick.candidates.filter((c) => c.harness === 'agy')
  assert.ok(agy.length > 0)
  assert.ok(agy.every((c) => c.why === 'unpaid'), JSON.stringify(agy))
})

test('a delegate call that agy refuses for billing ends as quota with the billing message, and uses nothing', async (t) => {
  const env = fx.laneEnv(t)
  for (const key of ['AETHER_FAKE_AGY_LOG', 'AETHER_FAKE_AGY_STATE', 'AETHER_FAKE_AGY_QUOTA_FILE']) {
    const saved = process.env[key]
    process.env[key] = env[key]
    t.after(() => {
      if (saved === undefined) delete process.env[key]
      else process.env[key] = saved
    })
  }
  const config = JSON.parse(fs.readFileSync(env.AETHER_LANES_CONFIG, 'utf8'))
  const repo = makeRepo(t)
  const rung = { model: 'gemini-4-hydrogen', effort: 'medium', group: 'hydrogen' }
  const out = await runDelegate({
    cwd: repo.dir,
    id: `d-billing-${process.pid}`,
    harness: 'agy',
    rung,
    task: { description: 'audit the retry wrapper', prompt: `Audit.\nFAKE-AGY: exit-error ${MUSE_402}\nFAKE-AGY: exit-code 1` },
    config,
    dataDir: env.AETHER_DATA_DIR,
  })
  assert.equal(out.status, 'quota', out.detail)
  assert.equal(out.billing.message, MUSE_402.slice(0, 300))
  assert.deepEqual(out.usage, { input: 0, output: 0, thinking: 0, cacheRead: 0 }, 'a billing refusal at the start used nothing')
})

test('a design seat round that agy refuses for billing moves on at once, and the next round does not call agy', (t) => {
  const repo = makeRepo(t)
  fs.mkdirSync(path.join(repo.dir, FEATURE), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, FEATURE, 'spec.md'), '# Demo\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'spec')
  const env = fx.laneEnv(t)
  const seat = (input) => {
    const base = { ...process.env }
    for (const name of ['AETHER_SUPERDELEGATION', 'AETHER_LANE_HARNESSES', 'CLAUDE_ENV_FILE']) delete base[name]
    const { spawnSync } = require('node:child_process')
    const r = spawnSync(process.execPath, [fx.LANE_BIN, 'seat', 'writer', '--session', 's1', '--feature', FEATURE], { cwd: repo.dir, input, encoding: 'utf8', env: { ...base, ...env } })
    return { status: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop()) }
  }
  const first = seat(`Write.\nFAKE-AGY: exit-error ${MUSE_402}\nFAKE-AGY: exit-code 1\n`)
  assert.equal(first.status, 4, JSON.stringify(first.json))
  assert.equal(first.json.failed, 'quota')
  assert.equal(laneMarks.readBillingMark(env.AETHER_DATA_DIR, 'agy').reason, 'billing')
  const callsBefore = fx.agyTurns(env).length
  const second = seat(`Write.\nFAKE-AGY: answer ${APPROVE}\n`)
  assert.notEqual(second.status, 0, JSON.stringify(second.json))
  assert.equal(fx.agyTurns(env).length, callsBefore, 'the next round passes agy as unpaid and calls it no more')
})

test('aether-lane billing-clear removes the mark and says what it removed, and quota shows the date while the mark holds', async (t) => {
  const dataDir = tempDir(t, 'aether-billing-cli-')
  const env = { AETHER_DATA_DIR: dataDir }
  let out = ''
  const stdout = { write: (s) => { out += s } }
  laneMarks.markBilling(dataDir, { harness: 'agy', message: MUSE_402, now: Date.parse('2026-12-01T10:00:00Z') })
  const report = formatReport({
    time: '2026-12-02T10:00:00.000Z',
    reserve: 0.05,
    harnesses: { agy: { command: 'agy', path: '/usr/bin/agy', installed: true, version: '1.5.21', groups: {}, billing: laneMarks.readBillingMark(dataDir, 'agy') } },
  })
  assert.match(report, /agy \(1\.5\.21, \/usr\/bin\/agy\)\n {2}sin pago desde 2026-12-01 \(«API error 402/)
  await laneMain(['billing-clear', 'agy'], { cwd: dataDir, env, stdout })
  assert.match(out, /^agy: billing mark cleared \(sin pago desde 2026-12-01, «API error 402/)
  assert.equal(laneMarks.readBillingMark(dataDir, 'agy'), null)
  out = ''
  await laneMain(['billing-clear', 'agy'], { cwd: dataDir, env, stdout })
  assert.equal(out, 'agy: no billing mark, nothing to clear\n')
  await assert.rejects(laneMain(['billing-clear'], { cwd: dataDir, env, stdout }), /usage: aether-lane billing-clear <harness>/)
})

test('session start shows the billing line while the mark holds and the harness is in the option, and not after the clear', (t) => {
  const dataDir = tempDir(t, 'aether-billing-start-')
  laneMarks.markBilling(dataDir, { harness: 'codex', message: CODEX_MESSAGE, now: Date.parse('2026-12-01T10:00:00Z') })
  const start = (env) => {
    let output = ''
    sessionStart({ input: { ...AETHER, session_id: `s-${Math.random()}` }, env: { CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: dataDir, CLAUDE_ENV_FILE: path.join(dataDir, 'env.sh'), ...env }, cwd: dataDir, stdout: { write: (s) => { output += s } } })
    return JSON.parse(output)
  }
  const line = `Aether: codex sin pago desde 2026-12-01 («${CODEX_MESSAGE}»). No se usa hasta que corras aether-lane billing-clear codex o lo quites de la opción harnesses.`
  const on = start({ CLAUDE_PLUGIN_OPTION_HARNESSES: 'agy,codex', LANG: 'es_ES.UTF-8' })
  assert.ok(on.systemMessage.includes(line), 'on the screen at startup')
  assert.ok(on.hookSpecificOutput.additionalContext.includes(line), 'in the context')
  const english = start({ CLAUDE_PLUGIN_OPTION_HARNESSES: 'agy,codex', LANG: 'en_US.UTF-8' })
  assert.ok(english.systemMessage.includes(`Aether: codex unpaid since 2026-12-01 ("${CODEX_MESSAGE}")`))
  const out = start({ CLAUDE_PLUGIN_OPTION_HARNESSES: 'agy', LANG: 'es_ES.UTF-8' })
  assert.ok(!out.hookSpecificOutput.additionalContext.includes('sin pago'), 'a harness out of the option gets no line')
  laneMarks.clearBilling(dataDir, 'codex')
  const cleared = start({ CLAUDE_PLUGIN_OPTION_HARNESSES: 'agy,codex', LANG: 'es_ES.UTF-8' })
  assert.ok(!cleared.hookSpecificOutput.additionalContext.includes('sin pago'), 'no line after the clear')
  assert.ok(!cleared.systemMessage.includes('sin pago'))
})
