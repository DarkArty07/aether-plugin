'use strict'

// #384: el Lead aporta 36.98 dentro de la ventana y la ejecución externa aporta 87.05.
// Si se pierde el registro al finalizar, solo vuelve a contarse la parte del Lead.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir } = require('./helpers.js')
const { T0, MIN, SONNET, AGY_SONNET, finishedRun, writeUsage } = require('./report-fixtures.js')
const { A, B, HOUR, setupRuns } = require('./run-session-fixture.js')
const { appendLog } = require('../plugins/aether/lib/lanes.js')
const { loadPrices, ratesFor } = require('../plugins/aether/lib/prices.js')
const { finalize, report } = require('../plugins/aether/lib/report.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const run = require('../plugins/aether/lib/run.js')

function scenario(t, { isolated = false, shared = false } = {}) {
  const home = tempDir(t)
  const config = path.join(home, '.claude')
  for (const [name, value] of Object.entries({
    HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(config, 'plugins'),
    AETHER_DATA_DIR: isolated ? path.join(home, 'data', 'private') : undefined,
    AETHER_SHARED_DIR: shared ? path.join(home, 'shared') : undefined,
  })) {
    const old = process.env[name]
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old })
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  const dataDir = run.dataDir()
  const { repo, args: { runId, runDir } } = finishedRun(t)
  const state = path.join(runDir, 'state.json')
  run.writeJson(state, { ...run.readJson(state), session: A })
  const s = setupRuns(t, { ids: [A], repo, dataDir })
  assert.equal(s.open(A, { usd: 100 }, T0 - HOUR).ok, true)
  const prices = loadPrices()
  const outputFor = (model, usd) => Math.round(usd * prices.per / ratesFor(prices, model).rates.output)
  writeUsage(dataDir, A, [{ agents: {}, entries: [{
    t: T0 + MIN, ms: 1000, agent: null, model: SONNET, effort: null,
    input: 0, output: outputFor(SONNET, 36.98), cacheRead: 0, cacheWrite: 0,
  }] }])
  const output = outputFor(AGY_SONNET, 87.05)
  appendLog(dataDir, A, {
    kind: 'call', time: T0 + 3 * MIN, startedAt: T0 + 2 * MIN, durationMs: MIN,
    harness: 'agy', run: runId, design: null, call: 'task-1-1-implement', role: 'implementer',
    task: 'task-1', model: AGY_SONNET, group: 'claude', effort: 'high', status: 'ok',
    usage: { input: 0, output, thinking: 0, cacheRead: 0, total: output },
  })
  // Igual que el bin: pasa el directorio privado ya resuelto, incluso cuando no hay override.
  const status = () => autonomy.status(repo.dir, { session: A, dataDir, now: T0 + 50 * MIN })
  const before = status()
  assert.equal(before.usd.spent, 124.03)
  assert.equal(before.stop, 'cost')
  const finish = (options = {}) => {
    const { record } = finalize(repo.dir, runId, { tests: false, now: T0 + 40 * MIN, ...options })
    assert.equal(fs.existsSync(runDir), false)
    return record
  }
  const check = () => {
    const after = status()
    assert.equal(after.usd.spent, before.usd.spent)
    assert.equal(after.stop, 'cost')
    assert.deepEqual(after.swarms.runs, [{ run: runId, usd: 124.03 }])
  }
  return { home, repo, runId, dataDir, finish, check }
}

test('usd.spent does not drop when aether-report finalize removes the swarm run (#384)', t => {
  const s = scenario(t)
  s.finish()
  s.check()
})

test('the finalized record in the shared directory is read by default', t => {
  const s = scenario(t)
  s.finish()
  assert.ok(fs.existsSync(path.join(s.home, '.aether', 'runs.jsonl')))
  assert.equal(fs.existsSync(path.join(s.dataDir, 'runs.jsonl')), false)
  s.check()
})

test('a finalized record only in the private directory is read', t => {
  const s = scenario(t)
  s.finish({ dataDir: s.dataDir })
  assert.equal(fs.existsSync(path.join(s.home, '.aether', 'runs.jsonl')), false)
  s.check()
})

test('the same record in both directories counts once', t => {
  const s = scenario(t)
  run.appendRecord(s.finish(), s.dataDir)
  s.check()
})

test('an explicit AETHER_DATA_DIR reads no record of another directory', t => {
  const s = scenario(t, { isolated: true })
  const record = s.finish()
  const other = { ...record, runId: '20261008-010000-abcd' }
  run.appendRecord(other, path.join(s.home, '.aether'))
  run.appendRecord(other, run.dataDir({ HOME: s.home, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }))
  for (const sibling of ['aether-inline', 'aether-aether-plugin']) {
    run.appendRecord(other, path.join(s.home, 'data', sibling))
  }
  s.check()
  assert.equal(autonomy.status(s.repo.dir, { session: A, now: T0 + 50 * MIN }).usd.spent, 124.03)
})

test('a separately configured shared directory remains visible alongside the configured private one', t => {
  const s = scenario(t, { isolated: true, shared: true })
  s.finish()
  assert.ok(fs.existsSync(path.join(s.home, 'shared', 'runs.jsonl')))
  s.check()
})

test('a record of another session or another repository is not added', t => {
  const s = scenario(t)
  const record = s.finish()
  run.appendRecord({ ...record, runId: '20261008-010000-aaaa', launchSession: B })
  run.appendRecord({ ...record, runId: '20261008-010000-bbbb', repo: tempDir(t) })
  s.check()
})

test('each call is attributed once: a swarm still on disk and its finalized record are not summed', t => {
  const s = scenario(t)
  const live = report(s.repo.dir, s.runId, { tests: false })
  run.appendRecord({ status: 'finalized', repo: s.repo.dir, session: A, runId: s.runId, report: live })
  s.check()
  s.finish()
  s.check()
})
