'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir, makeRepo } = require('./helpers.js')
const task = require('../plugins/aether/lib/delegate-task.js')
const { recordAnswer } = require('../plugins/aether/lib/delegate-run.js')
const { unverdictedDelegates } = require('../plugins/aether/lib/delegate-report.js')
const { unverdictedStopMessage } = require('../plugins/aether/lib/continuity-hook.js')
const log = require('../plugins/aether/lib/delegate-log.js')

const BIN = path.join(__dirname, '..', 'plugins', 'aether', 'bin', 'aether-delegate')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }

async function launchReadOnly(t, id = 'ro-stop') {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  let n = 0
  const deps = { dataDir, cwd: repo.dir, now: () => 1000 + (n += 1), settings: NATIVE, newId: () => `gen-${n}`, pickPair: async () => ({ pick: null, quota: [] }) }
  await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: `AETHER-TASK: ${id}\nDo the work.` } }, deps)
  return { dataDir, cwd: repo.dir, session: 's1', task: id, env: { ...process.env, AETHER_DATA_DIR: dataDir } }
}
const answer = (w, stopReason, text) => recordAnswer({ task: w.task, attempt: 1, text, session: w.session, cwd: w.cwd, dataDir: w.dataDir, now: () => 5000, stopReason })
const pending = (w) => unverdictedDelegates({ dataDir: w.dataDir, session: w.session })
const verdicts = (w) => log.readEntries(w.dataDir, { task: w.task }).filter((e) => e.kind === 'verdict')

for (const stopReason of ['max_tokens', 'length', 'incomplete', 'refusal', 'content_filter', 'something-else']) {
  test(`Claude: a read-only answer that stopped on ${stopReason} stays pending`, async (t) => {
    const w = await launchReadOnly(t)
    assert.equal(answer(w, stopReason, 'half an answer').recorded, true)
    assert.deepEqual(pending(w).map((x) => x.task), [w.task])
    assert.deepEqual(verdicts(w), [])
  })
}

for (const stopReason of ['end_turn', 'tool_use']) {
  test(`Claude: a read-only answer with stop reason ${stopReason} is closed as A132 decided`, async (t) => {
    const w = await launchReadOnly(t)
    answer(w, stopReason, 'a full answer')
    assert.equal(verdicts(w)[0].auto, true)
    assert.deepEqual(pending(w), [])
  })
}

for (const stopReason of [undefined, null, '']) {
  test(`Claude: a read-only answer with no stop reason (${String(stopReason)}) stays pending (A143, #320)`, async (t) => {
    const w = await launchReadOnly(t)
    assert.equal(answer(w, stopReason, 'a full answer').recorded, true)
    assert.deepEqual(pending(w).map((x) => x.task), [w.task])
    assert.deepEqual(verdicts(w), [])
  })
}

test('the Stop notice names a task left pending by a cut-off answer', async (t) => {
  const w = await launchReadOnly(t)
  answer(w, 'max_tokens', 'cut')
  assert.ok(unverdictedStopMessage(pending(w), false).includes(w.task))
})

test('aether-delegate answer --stop-reason leaves the task pending (CLI)', async (t) => {
  const w = await launchReadOnly(t)
  const out = spawnSync(process.execPath, [BIN, 'answer', '--session', w.session, '--stop-reason', 'refusal', '--task', w.task, '--attempt', '1', '--text', 'no'], { cwd: w.cwd, encoding: 'utf8', env: w.env })
  assert.equal(JSON.parse(out.stdout.trim()).recorded, true)
  assert.equal(pending(w).length, 1)
  assert.deepEqual(verdicts(w), [])
})

test('minor 12: aether-delegate answer --stop-reason "" and --stop-reason "a b" exit 1 and record no answer', async (t) => {
  for (const stopReason of ['', 'a b']) {
    const w = await launchReadOnly(t, `ro-bad-${stopReason.length}`)
    const out = spawnSync(process.execPath, [BIN, 'answer', '--session', w.session, '--stop-reason', stopReason, '--task', w.task, '--attempt', '1', '--text', 'no'], { cwd: w.cwd, encoding: 'utf8', env: w.env })
    assert.equal(out.status, 1, JSON.stringify(stopReason))
    assert.match(JSON.parse(out.stdout.trim()).error, /--stop-reason/)
    assert.deepEqual(log.readEntries(w.dataDir, { task: w.task }).filter((e) => e.kind === 'answer'), [], JSON.stringify(stopReason))
    assert.deepEqual(verdicts(w), [])
  }
})

// agy, codex and muse report no stop reason, so their read-only answers stay
// pending for the Lead's verdict (A143, #320).

test('grok parse carries a cut-off or end_turn stop reason, and drops a missing field', () => {
  const { createGrok } = require('../plugins/aether/lib/harness/grok.js')
  const grok = createGrok({ groups: { grok: 'Grok models' } })
  const answer = JSON.stringify({ answer: 'x' })
  const cut = grok.parse({ stdout: JSON.stringify({ result: answer, stopReason: 'max_tokens' }), stderr: '', exitCode: 0 }, { required: ['answer'] })
  assert.equal(cut.clean, true)
  assert.equal(cut.stopReason, 'max_tokens')
  const ended = grok.parse({ stdout: JSON.stringify({ result: answer, stopReason: 'end_turn' }), stderr: '', exitCode: 0 }, { required: ['answer'] })
  assert.equal(ended.clean, true)
  assert.equal(ended.stopReason, 'end_turn')
  const missing = grok.parse({ stdout: JSON.stringify({ result: answer }), stderr: '', exitCode: 0 }, { required: ['answer'] })
  assert.equal(missing.clean, true)
  assert.equal(Object.hasOwn(missing, 'stopReason'), false)
})

test('grok parse carries a refusal stop reason', () => {
  const { createGrok } = require('../plugins/aether/lib/harness/grok.js')
  const grok = createGrok({ groups: { grok: 'Grok models' } })
  const answer = JSON.stringify({ answer: 'x' })
  const refused = grok.parse({ stdout: JSON.stringify({ result: answer, stopReason: 'refusal' }), stderr: '', exitCode: 0 }, { required: ['answer'] })
  assert.equal(refused.clean, true)
  assert.equal(refused.stopReason, 'refusal')
})

test('agy, codex and muse parse() never return a stop reason', () => {
  const { createAgy } = require('../plugins/aether/lib/harness/agy.js')
  const { createCodex } = require('../plugins/aether/lib/harness/codex.js')
  const { createMuse } = require('../plugins/aether/lib/harness/muse.js')
  const agy = createAgy({ groups: { g: 'Gemini Models' } })
  const agyOut = JSON.stringify({ conversation_id: 'c-1', status: 'SUCCESS', response: '{"answer":"x"}', structured_output: { answer: 'x' }, usage: { input_tokens: 1, output_tokens: 1 } })
  assert.equal(Object.hasOwn(agy.parse({ stdout: agyOut, stderr: '', exitCode: 0 }, { required: ['answer'] }), 'stopReason'), false)
  const codex = createCodex({ groups: { c: 'Codex' } })
  assert.equal(Object.hasOwn(codex.parse({ stdout: '', stderr: '', exitCode: 1 }, { required: [] }), 'stopReason'), false)
  const muse = createMuse({ groups: { m: 'Muse' } })
  assert.equal(Object.hasOwn(muse.parse({ stdout: '', stderr: '', exitCode: 1 }, { required: [] }), 'stopReason'), false)
})

test('a runTask whose chain stopped short keeps the judge line and stays pending', async (t) => {
  const run = require('../plugins/aether/lib/delegate-run.js')
  const EXTERNAL = { lanes: true, harnesses: ['grok'], deadlines: { quotaMs: 1 } }
  const GROK = { id: 'grok/grok-4.7@high', harness: 'grok', model: 'grok-4.7', effort: 'high', group: 'grok' }
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  let n = 0
  const deps = { dataDir, cwd: repo.dir, now: () => 1000 + (n += 1), settings: EXTERNAL, newId: () => `gen-${n}`, pickPair: async () => ({ pick: GROK, quota: [] }) }
  await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: 'AETHER-TASK: ro-chain\nDo the work.' } }, deps)
  const cut = await run.runTask({ id: 'ro-chain', session: 's1', cwd: repo.dir, dataDir }, { runChain: async () => ({ ok: true, status: 'ok', text: 'cut', attribution: 'a', stopReason: 'length', attempts: [], changed: [] }) })
  assert.match(cut.text, /Judge it: aether-delegate verdict --task ro-chain --verdict approve\|fix\|infeasible/)
  assert.doesNotMatch(cut.text, /Closed by the system/)
  assert.deepEqual(unverdictedDelegates({ dataDir, session: 's1' }).map((x) => x.task), ['ro-chain'])
  assert.deepEqual(log.readEntries(dataDir, { task: 'ro-chain' }).filter((e) => e.kind === 'verdict'), [])
  const cutFile = JSON.parse(fs.readFileSync(path.join(dataDir, 'delegates', 'results', `${log.fileKey('s1', 'ro-chain')}.json`), 'utf8'))
  assert.equal(cutFile.stopReason, 'length')

  const repo2 = makeRepo(t)
  const dataDir2 = tempDir(t, 'aether-data-')
  let m = 0
  const deps2 = { dataDir: dataDir2, cwd: repo2.dir, now: () => 1000 + (m += 1), settings: EXTERNAL, newId: () => `gen-${m}`, pickPair: async () => ({ pick: GROK, quota: [] }) }
  await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: 'AETHER-TASK: ro-whole\nDo the work.' } }, deps2)
  const whole = await run.runTask({ id: 'ro-whole', session: 's1', cwd: repo2.dir, dataDir: dataDir2 }, { runChain: async () => ({ ok: true, status: 'ok', text: 'the answer', attribution: 'a', stopReason: 'end_turn', attempts: [], changed: [] }) })
  assert.match(whole.text, /Closed by the system as approved: the read-only checks passed/)
  assert.deepEqual(unverdictedDelegates({ dataDir: dataDir2, session: 's1' }), [])
  const wholeFile = JSON.parse(fs.readFileSync(path.join(dataDir2, 'delegates', 'results', `${log.fileKey('s1', 'ro-whole')}.json`), 'utf8'))
  assert.equal(Object.hasOwn(wholeFile, 'stopReason'), false)
})

test('A143 (#320): a read-only answer with no stop reason from agy, codex or muse stays pending, while end_turn closes', async (t) => {
  const run = require('../plugins/aether/lib/delegate-run.js')
  for (const harness of ['agy', 'codex', 'muse']) {
    const EXTERNAL = { lanes: true, harnesses: [harness], deadlines: { quotaMs: 1 } }
    const PAIR = { id: `${harness}/model@high`, harness, model: 'model', effort: 'high', group: harness }
    const repo = makeRepo(t)
    const dataDir = tempDir(t, 'aether-data-')
    let n = 0
    const deps = { dataDir, cwd: repo.dir, now: () => 1000 + (n += 1), settings: EXTERNAL, newId: () => `gen-${n}`, pickPair: async () => ({ pick: PAIR, quota: [] }) }
    const id = `ro-none-${harness}`
    await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: `AETHER-TASK: ${id}\nDo the work.` } }, deps)
    const none = await run.runTask({ id, session: 's1', cwd: repo.dir, dataDir }, { runChain: async () => ({ ok: true, status: 'ok', text: 'the answer', attribution: 'a', attempts: [], changed: [] }) })
    assert.match(none.text, new RegExp(`Judge it: aether-delegate verdict --task ${id} --verdict approve\\|fix\\|infeasible`), harness)
    assert.doesNotMatch(none.text, /Closed by the system/, harness)
    assert.deepEqual(unverdictedDelegates({ dataDir, session: 's1' }).map((x) => x.task), [id], harness)
    assert.deepEqual(log.readEntries(dataDir, { task: id }).filter((e) => e.kind === 'verdict'), [], harness)
    const noneFile = JSON.parse(fs.readFileSync(path.join(dataDir, 'delegates', 'results', `${log.fileKey('s1', id)}.json`), 'utf8'))
    assert.equal(Object.hasOwn(noneFile, 'stopReason'), false, harness)
  }
})

test('a runTask the grok turn cut off or refused stays pending, and end_turn closes it', async (t) => {
  const run = require('../plugins/aether/lib/delegate-run.js')
  const EXTERNAL = { lanes: true, harnesses: ['grok'], deadlines: { quotaMs: 1 } }
  const GROK = { id: 'grok/grok-4.7@high', harness: 'grok', model: 'grok-4.7', effort: 'high', group: 'grok' }
  const setup = async (id) => {
    const repo = makeRepo(t)
    const dataDir = tempDir(t, 'aether-data-')
    let n = 0
    const deps = { dataDir, cwd: repo.dir, now: () => 1000 + (n += 1), settings: EXTERNAL, newId: () => `gen-${n}`, pickPair: async () => ({ pick: GROK, quota: [] }) }
    await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: `AETHER-TASK: ${id}\nDo the work.` } }, deps)
    return { repo, dataDir }
  }
  for (const stopReason of ['length', 'refusal', 'content_filter']) {
    const id = `ro-${stopReason}`
    const { repo, dataDir } = await setup(id)
    const out = await run.runTask({ id, session: 's1', cwd: repo.dir, dataDir }, { runChain: async () => ({ ok: true, status: 'ok', text: 'cut', attribution: 'a', stopReason, attempts: [], changed: [] }) })
    assert.match(out.text, new RegExp(`Judge it: aether-delegate verdict --task ${id} --verdict approve\\|fix\\|infeasible`), stopReason)
    assert.doesNotMatch(out.text, /Closed by the system/, stopReason)
    assert.deepEqual(unverdictedDelegates({ dataDir, session: 's1' }).map((x) => x.task), [id], stopReason)
    assert.deepEqual(log.readEntries(dataDir, { task: id }).filter((e) => e.kind === 'verdict'), [], stopReason)
  }
  const { repo, dataDir } = await setup('ro-ended')
  const whole = await run.runTask({ id: 'ro-ended', session: 's1', cwd: repo.dir, dataDir }, { runChain: async () => ({ ok: true, status: 'ok', text: 'the answer', attribution: 'a', stopReason: 'end_turn', attempts: [], changed: [] }) })
  assert.match(whole.text, /Closed by the system as approved: the read-only checks passed/)
  assert.deepEqual(unverdictedDelegates({ dataDir, session: 's1' }), [])
})

test('R41: grok with stop_reason "max_tokens" gives stopReason "max_tokens" in the result', () => {
  const { createGrok } = require('../plugins/aether/lib/harness/grok.js')
  const grok = createGrok({ groups: { grok: 'Grok models' } })
  const stdout = JSON.stringify({ result: JSON.stringify({ answer: 'x' }), stop_reason: 'max_tokens' })
  const parsed = grok.parse({ stdout, stderr: '', exitCode: 0 }, { required: ['answer'] })
  assert.equal(parsed.clean, true)
  assert.equal(parsed.stopReason, 'max_tokens')
})

test('a grok read-only answer whose parsed output carries end_turn closes by itself through runTask', async (t) => {
  const { createGrok } = require('../plugins/aether/lib/harness/grok.js')
  const run = require('../plugins/aether/lib/delegate-run.js')
  const EXTERNAL = { lanes: true, harnesses: ['grok'], deadlines: { quotaMs: 1 } }
  const GROK = { id: 'grok/grok-4.7@high', harness: 'grok', model: 'grok-4.7', effort: 'high', group: 'grok' }
  const grok = createGrok({ groups: { grok: 'Grok models' } })
  const parsed = grok.parse({ stdout: JSON.stringify({ result: JSON.stringify({ answer: 'the answer' }), stopReason: 'end_turn' }), stderr: '', exitCode: 0 }, { required: ['answer'] })
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  let n = 0
  const deps = { dataDir, cwd: repo.dir, now: () => 1000 + (n += 1), settings: EXTERNAL, newId: () => `gen-${n}`, pickPair: async () => ({ pick: GROK, quota: [] }) }
  await task.begin({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt: 'AETHER-TASK: ro-grok-endturn\nDo the work.' } }, deps)
  const out = await run.runTask(
    { id: 'ro-grok-endturn', session: 's1', cwd: repo.dir, dataDir },
    { runChain: async () => ({ ok: true, status: 'ok', text: parsed.structured.answer, attribution: 'a', ...(parsed.stopReason !== undefined ? { stopReason: parsed.stopReason } : {}), attempts: [], changed: [] }) },
  )
  assert.match(out.text, /Closed by the system as approved: the read-only checks passed/)
  assert.deepEqual(unverdictedDelegates({ dataDir, session: 's1' }), [])
  const verdictsList = log.readEntries(dataDir, { task: 'ro-grok-endturn' }).filter((e) => e.kind === 'verdict')
  assert.equal(verdictsList.length, 1)
  assert.equal(verdictsList[0].auto, true)
})

test('minor 10: grok reads its output once, as parseRun alone does, and keeps stopReason', () => {
  const { createGrok } = require('../plugins/aether/lib/harness/grok.js')
  const { parseRun, usageOf } = require('../plugins/aether/lib/harness/structured.js')
  const grok = createGrok({ groups: { grok: 'Grok models' } })
  const stdout = JSON.stringify({ result: JSON.stringify({ answer: 'x' }), stopReason: 'max_tokens' })
  // Counts the reads of raw.stdout: parseRun reads it in its own checks, so a parse that reads it again shows more.
  const countedRaw = () => {
    const counter = { reads: 0 }
    const raw = { stderr: '', exitCode: 0 }
    Object.defineProperty(raw, 'stdout', { get() { counter.reads += 1; return stdout } })
    return { raw, counter }
  }
  const baseline = countedRaw()
  parseRun(baseline.raw, (text) => ({ answer: '', usage: usageOf({}), outside: text }))
  const grokRun = countedRaw()
  const parsed = grok.parse(grokRun.raw, { required: ['answer'] })
  assert.equal(parsed.stopReason, 'max_tokens')
  assert.equal(grokRun.counter.reads, baseline.counter.reads)
})
