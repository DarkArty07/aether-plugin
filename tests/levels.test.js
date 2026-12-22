'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile, tempDir, runBin } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')
const { loadLadder } = require('../plugins/aether/lib/ladder.js')
const { loadPairs } = require('../plugins/aether/lib/pairs.js')
const { choose } = require('../plugins/aether/lib/superdelegation.js')
const { validateLevels, levelFor, afterRejection, authorOf, reviewFor } = require('../plugins/aether/lib/levels.js')
const { routedChoice } = require('../plugins/aether/lib/lane-pick.js')
const { ladderCommand } = require('../plugins/aether/lib/wt-ladder.js')
const { delegatesReport } = require('../plugins/aether/lib/delegate-report.js')
const delegates = require('../plugins/aether/lib/delegate-task.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const lanes = require('../plugins/aether/config/lanes.json')
const { pairs } = loadPairs()
const law = loadLadder()
const names = ['agy', 'codex', 'grok', 'muse']
const open = list => Object.fromEntries(list.map(name => [name, { installed: true, groups: {} }]))
const level = (n, gain = null, table = pairs) => levelFor(law, table, law.rungs[n - 1].step, gain)
const base = (route, list, table = pairs) => ({
  pairs: table, lanes, reference: authorOf(table, route.fallback), role: 'implementer',
  harnesses: open(list), exclude: [], slow: [], authors: [], route,
})
const candidates = decision => decision.candidates.filter(c => !c.why).map(c => c.id)
const chooseAt = (n, list) => choose(base(level(n), list))

test('069: independent levels, role floors and native backups use the 5.6 catalog', () => {
  const steps = [1, 2, 3, 4, 5]
  assert.deepEqual(steps.map(n => level(n).minimum), [25, 35, 45, 53, 60])
  assert.deepEqual(steps.map(n => level(n).fallback), ['claude/haiku@high', 'claude/sonnet@high', 'claude/sonnet@high', 'claude/sonnet@high', 'claude/opus@high'])
  const best = name => steps.map(n => chooseAt(n, [name]).picked?.id ?? null)
  assert.deepEqual(best('agy'), ['agy/gemini-4-hydrogen@medium', 'agy/gemini-4-hydrogen@medium', 'agy/gemini-4-hydrogen@high', 'agy/gemini-4-neon@high', null])
  assert.deepEqual(best('codex'), ['codex/gpt-6.1-terra@low', 'codex/gpt-6.2-sol@low', 'codex/gpt-6.2-sol@medium', 'codex/gpt-6.2-sol@max', null])
  const dry = { installed: true, groups: { neon: { usable: false }, hydrogen: { usable: false }, claude: { usable: false } } }
  assert.equal(choose({ ...base(level(1), []), harnesses: { agy: dry } }).picked, null)
  assert.equal(choose({ ...base(level(1), []), harnesses: { codex: { installed: true, billing: true } } }).picked, null)
  assert.equal(chooseAt(1, names).candidates.find(c => c.id === 'muse/muse-spark-1.3@max').why, 'stale')
  const measured = pairs.filter(p => !p.estimateOf && p.costPerTaskUsd != null && p.checked === law.law.routing.measuredOn)
  assert.equal(measured.length, 48)
  assert.deepEqual(steps.map(n => candidates(choose(base(level(n, null, measured), names, measured))).length), [23, 17, 9, 3, 0])
  assert.deepEqual(steps.map(n => candidates(chooseAt(n, names)).length), [26, 18, 10, 3, 0])
})

test('069: all 80 comparisons preserve the external shortlist without Haiku or with a stronger Sonnet', () => {
  const changed = pairs.filter(p => p.model !== 'haiku').map(p => p.model === 'sonnet' ? { ...p, intelligence: p.intelligence + 10 } : p)
  for (let mask = 0; mask < 16; mask++) {
    const list = names.filter((name, i) => mask & (1 << i))
    for (let n = 1; n <= 5; n++) {
      const d = choose(base(level(n, null, changed), list, changed))
      assert.deepEqual(candidates(d), candidates(chooseAt(n, list)))
    }
  }
})

test('069: strict gain, explicit review, family exclusions and impossible review', () => {
  const writer = chooseAt(1, ['agy']).picked
  const next = level(2, afterRejection(law, writer))
  assert.equal(next.minimum, 38)
  assert.equal(choose(base(next, ['agy'])).picked.id, 'agy/gemini-4-neon@low')
  assert.equal(reviewFor(law, pairs, level(1), writer, 'xhigh').minimum, 57.4)
  const neon = authorOf(pairs, 'agy/gemini-4-neon@high')
  const decision = routedChoice({ ...base(level(3), names), authors: [neon.family] }, level(3), neon.id)
  assert.equal(decision.route.minimum, neon.intelligence)
  assert.equal(decision.picked, null)
  assert.ok(decision.native.intelligence >= neon.intelligence)
  assert.notEqual(decision.native.family, neon.family)
  assert.throws(() => routedChoice(base(level(2), names), level(2), neon.id), /does not match/)
  const blocked = routedChoice(base(level(5), names), level(5))
  assert.match(blocked.blocked, /no independent supervisor reaches 61.2/)
  assert.equal(blocked.native, null)
  assert.throws(() => level(5, 63.2), /no permitted native/)
  const bad = structuredClone(law)
  bad.law.routing.targets[2] = 35
  assert.throws(() => validateLevels(bad), /increasing/)
  assert.throws(() => levelFor(law, pairs.slice(1), law.rungs[1].step, null, next), /catalog changed/)
})

const settings = { lanes: true, harnesses: ['agy'], deadlines: { quotaMs: 1 } }
const prompt = { session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: 'AETHER-TASK: sample\nAETHER-OWNS: src/a.js\nImplement.' } }
const sample = { session: 's1', task: 'sample' }
function world(t) {
  const dataDir = tempDir(t, 'aether-levels-')
  let tick = 1000
  const pickPair = async (reference, route) => {
    const { picked, candidates } = choose({ ...base(route, ['agy']), reference })
    return { pick: picked, quota: candidates }
  }
  return { dataDir, cwd: dataDir, settings, pickPair, now: () => tick += 100 }
}

test('069: the result changes the next floor, with no silent catalog change on resume', async t => {
  const deps = world(t)
  const { dataDir } = deps
  const start = await delegates.begin(prompt, deps)
  assert.equal(start.external.pair.model, 'gemini-4-hydrogen')
  const actual = authorOf(pairs, 'agy/gemini-4-neon@low')
  log.appendEntry(dataDir, { ...sample, kind: 'result', attempt: 1, time: 1150, ok: true, pair: actual, points: actual.intelligence, checks: { ok: true } })
  await delegates.verdict({ ...sample, verdict: 'fix', findings: ['src/a.js: missing case'] }, deps)
  const denied = await delegates.begin(prompt, { ...deps, pairs: pairs.slice(1) })
  assert.match(denied.deny, /catalog changed/)
  const retry = await delegates.begin(prompt, deps)
  assert.equal(retry.kind, 'rise')
  const row = delegatesReport({ dataDir }).delegations[0]
  assert.equal(row.route.minimum, 40.8)
  assert.equal(row.route.level, 2)
  const samples = delegatesReport({ dataDir, levels: true }).samples
  assert.equal(samples[0].delivered, actual.id)
  assert.notEqual(samples[0].selected, actual.id)
  assert.equal(samples[0].findings, 1)
  assert.equal(samples[0].listPriceUsd, null)
  assert.equal(samples[1].delivered, null)
})

test('069: metering a rescue joins by session, task and launch, and reopens a provisional approval', t => {
  const { dataDir } = world(t)
  const write = (kind, time, extra) => log.appendEntry(dataDir, { ...sample, kind, attempt: 1, time, ...extra })
  write('launch', 100, { route: { ...level(1), role: 'reviewer' }, edits: false, launchKind: 'first', selected: 'codex/gpt-6.1-terra@low' })
  write('outcome', 110, { id: 'sample', launchAttempt: 1, harness: 'codex', model: 'gpt-6.1-terra', status: 'failed', usage: { input: 100 } })
  write('result', 120, { ok: false, status: 'failed' })
  write('answer', 140, {})
  write('verdict', 150, { verdict: 'approved', auto: true })
  const dir = path.join(dataDir, 'usage', 's1')
  fs.mkdirSync(dir, { recursive: true })
  const event = { agent: 'agent1', model: 'claude-haiku-5-5', input: 10, output: 5, cacheRead: 0, cacheWrite: 0, t: 125 }
  fs.writeFileSync(path.join(dir, '0.json'), JSON.stringify({
    agents: { agent1: { delegate: { task: 'sample', attempt: 1 } } },
    entries: [event, { ...event, agent: 'other' }],
  }))
  const read = () => delegatesReport({ dataDir, session: 's1', levels: true }).samples[0]
  const first = read()
  assert.equal(first.timeToApprovalMs, 50)
  assert.equal(first.firstTry, true)
  assert.equal(first.delivered, 'claude/haiku@high')
  assert.equal(first.calls.length, 2)
  assert.ok(first.listPriceUsd > 0 && first.listPriceUsd < 0.01)
  write('verdict', 220, { verdict: 'fix', cause: 'failed', input: { findings: [{ what: 'private' }] } })
  const revised = read()
  assert.equal(revised.firstTry, false)
  assert.equal(revised.reopened, true)
  assert.equal(revised.interventions, 1)
  assert.equal(revised.timeToApprovalMs, null)
  assert.ok(!JSON.stringify(revised).includes('private'))
  const bin = runBin(path.resolve('plugins/aether/bin/aether-report'), ['--delegates', '--levels', '--session', 's1'], dataDir, { CLAUDE_PLUGIN_DATA: dataDir, AETHER_DATA_DIR: dataDir })
  assert.equal(bin.status, 0, bin.stderr)
  assert.deepEqual(bin.json.samples[0], revised)
})

test('069: the workflow picks a writer and an independent supervisor through the persisted unit', async t => {
  const args = compile(makeRepo(t), plan([task(1)]))
  args.lanes = { superdelegation: true, harnesses: ['agy'], waits: { implementer: 3, supervisor: 2, reviewer: 2 } }
  fs.writeFileSync(path.join(args.runDir, 'graph.json'), JSON.stringify(args))
  const decisions = []
  const flow = await runWorkflow(args, { lane: async (call, fallback) => {
    if (call.command.verb !== 'pick' || !call.lane.task) return fallback(call)
    const f = call.lane
    const { route } = ladderCommand(args.repoRoot, args.runId, f.task)
    const input = { ...base(route, ['agy']), role: f.role, authors: f.author ? [f.author] : [] }
    const d = routedChoice(input, route, f.writer)
    decisions.push({ f, d })
    return { call: f.call, role: f.role, ...d }
  } })
  assert.equal(flow.error, null, flow.error?.stack)
  assert.equal(decisions.length, 2)
  assert.equal(decisions[1].f.writer, decisions[0].d.picked.id)
  assert.equal(decisions[1].d.route.minimum, 46)
  assert.notEqual((decisions[1].d.picked ?? decisions[1].d.native).family, decisions[0].d.picked.family)
  const record = JSON.parse(fs.readFileSync(path.join(args.runDir, 'ladder/task-1.json')))
  assert.equal(record.state.status, 'approved')
  assert.equal(record.history[0].author, decisions[0].d.picked.id)
  assert.equal(record.history[0].firstTry, true)
  assert.equal(record.history[0].supervisor.id, (decisions[1].d.picked ?? decisions[1].d.native).id)
})

test('069: the command reads the unit itself, rejects an invented writer and prices only linked calls', t => {
  const fx = require('./lane-fixtures.js')
  const { args } = fx.laneRun(t)
  args.lanes = { superdelegation: true, harnesses: ['agy'] }
  fs.writeFileSync(path.join(args.runDir, 'graph.json'), JSON.stringify(args))
  const env = fx.laneEnv(t, { quota: {
    'Gemini Models': [0.9, 0.9, null, new Date(Date.now() + 86400000).toISOString()],
    'Claude and GPT models': [0.9, 0.9, null, new Date(Date.now() + 172800000).toISOString()],
  } })
  const pick = flags => fx.lane(args, 'pick', flags, env)
  const first = pick(['task-1-1-implement', '--role', 'implementer', '--model', 'haiku', '--effort', 'high', '--task', 'task-1'])
  assert.equal(first.status, 0, first.stdout + first.stderr)
  assert.equal(first.json.route.minimum, 25)
  const writer = first.json.picked
  assert.equal(writer.id, 'agy/gemini-4-hydrogen@medium')
  const flags = ['task-1-1-supervise', '--role', 'supervisor', '--model', 'sonnet', '--effort', 'high', '--author', writer.family, '--task', 'task-1', '--writer']
  const second = pick([...flags, writer.id])
  assert.equal(second.status, 0, second.stdout + second.stderr)
  assert.equal(second.json.route.minimum, 46)
  assert.notEqual(second.json.picked?.family, writer.family)
  assert.notEqual(pick([...flags, 'claude/haiku@high']).status, 0)
  const dataDir = env.AETHER_DATA_DIR
  const lane = require('../plugins/aether/lib/lanes.js')
  const route = { ...level(1), role: 'implementer' }
  log.appendEntry(dataDir, { ...sample, attempt: 1, time: 1, kind: 'launch', route, edits: true, launchKind: 'first', selected: writer.id })
  log.appendEntry(dataDir, { ...sample, attempt: 1, time: 3, kind: 'result', laneRun: args.runId, ok: true, pair: writer, points: writer.intelligence })
  for (const [run, role] of [[args.runId, 'implementer'], [args.runId, 'reviewer'], ['other', 'implementer']]) {
    lane.appendLog(dataDir, 's1', { kind: 'call', status: 'ok', run, time: 2, role, model: writer.model, harness: 'agy', effort: writer.effort, usage: { input: 100 } })
  }
  const [entry] = delegatesReport({ dataDir, levels: true }).samples
  assert.equal(entry.delivered, writer.id)
  assert.equal(entry.calls.length, 2)
  assert.equal(entry.calls[1].role, 'reviewer')
  assert.ok(entry.listPriceUsd > 0)
})

test('069: an incomplete or mixed snapshot never partially rewrites the policy catalog', t => {
  const { main } = require('../scripts/refresh-lanes.js')
  const dir = tempDir(t, 'aether-offline-')
  const table = path.join(dir, 'pairs.json')
  const file = path.join(dir, 'snapshot.json')
  const shot = structuredClone(require('../plugins/aether/config/models/aa-pages.json'))
  const source = fs.readFileSync(require.resolve('../plugins/aether/config/pairs.json'), 'utf8')
  fs.writeFileSync(table, source)
  shot.pages[pairs[0].slug].figures.intelligence.value += 1
  shot.pages[pairs[1].slug].figures.costPerTaskUsd.on = '2026-12-20'
  fs.writeFileSync(file, JSON.stringify(shot))
  const out = main(['--pairs', table, '--snapshot', file, '--write'])
  assert.equal(out.exitCode, 1)
  assert.match(out.stdout, /missing comparable/)
  assert.equal(fs.readFileSync(table, 'utf8'), source)
})

test('069: a refused launch is distinct from a delivered fallback when calculating the next improvement', async t => {
  for (const delivered of [true, false]) {
    const deps = world(t)
    const { dataDir } = deps
    const start = await delegates.begin(prompt, deps)
    const pair = start.external.pair
    log.appendEntry(dataDir, { ...sample, kind: 'result', time: 1110, attempt: 1, ok: false, status: 'quota', pair })
    if (delivered) log.appendEntry(dataDir, { ...sample, kind: 'ended', time: 1120, attempt: 1 })
    const result = await delegates.verdict({ ...sample, verdict: 'fix', findings: ['src/a.js: fix the first case'] }, deps)
    assert.equal(result.ok, true)
    await delegates.begin(prompt, deps)
    const row = delegatesReport({ dataDir }).delegations[0]
    assert.equal(row.route.improvement, delivered ? 28.3 : null)
    assert.equal(row.route.minimum, 35)
  }
})

test('069: disabling the option for a new task or resuming a pre-policy task keeps the native steps', async t => {
  const deps = world(t)
  const { dataDir } = deps
  const first = await delegates.begin(prompt, { ...deps, settings: { ...settings, lanes: false } })
  assert.equal(first.args.model, 'haiku')
  const result = await delegates.verdict({ ...sample, verdict: 'fix', findings: ['src/a.js: missing case'] }, deps)
  assert.equal(result.ok, true)
  const second = await delegates.begin(prompt, { ...deps, pickPair: async (reference, route) => {
    assert.equal(route, null)
    assert.deepEqual(reference, { model: 'haiku', effort: 'xhigh' })
    return { pick: null }
  } })
  assert.equal(second.args.effort, 'xhigh')
  assert.deepEqual(delegatesReport({ dataDir, levels: true }).samples, [])
  assert.equal(delegatesReport({ dataDir }).delegations[0].route, undefined)
})

test('069: a detached editor reselects on the level, records the simulated delivery and passes its own checks', async t => {
  const fx = require('./lane-fixtures.js')
  const repo = makeRepo(t)
  const env = { ...fx.laneEnv(t), AETHER_LANE_HARNESSES: 'agy' }
  const deps = { ...world(t), now: Date.now, cwd: repo.dir, dataDir: env.AETHER_DATA_DIR }
  const answer = JSON.stringify({ status: 'DONE', summary: 'added', head: '', tests: 'ok', concerns: '', question: '' })
  const brief = ['AETHER-TASK: sample', 'AETHER-OWNS: src/**', 'AETHER-TESTS: test -f src/new.js',
    'Create the new file.', 'FAKE-AGY: write src/new.js hello', 'FAKE-AGY: commit change', 'FAKE-AGY: answer ' + answer].join('\n')
  const start = await delegates.begin({ ...prompt, event: { ...prompt.event, prompt: brief } }, deps)
  assert.ok(start.external?.edits, JSON.stringify(start))
  const r = runBin(path.resolve('plugins/aether/bin/aether-delegate'), ['run', '--id', 'sample', '--session', 's1'], repo.dir, env)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(r.json.ok, r.stdout)
  assert.ok(r.json.checks.ok, r.stdout)
  const report = () => delegatesReport({ dataDir: deps.dataDir, levels: true }).samples[0]
  const sample1 = report()
  assert.equal(sample1.delivered, 'agy/gemini-4-hydrogen@medium')
  assert.equal(sample1.points, 36)
  assert.equal(sample1.basis, 'measured')
  assert.equal(sample1.calls[0]?.role, 'implementer')
  const accepted = await delegates.verdict({ ...sample, verdict: 'approve' }, deps)
  assert.equal(accepted.ok, true, JSON.stringify(accepted))
  assert.equal(report().firstTry, true)
  assert.equal(repo.git('status', '--porcelain'), '')
})
