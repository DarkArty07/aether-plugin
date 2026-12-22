'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir } = require('./helpers')
const { main } = require('../scripts/benchmark')
const { plan, hash } = require('../scripts/benchmark/plan')
const { report } = require('../scripts/benchmark/report')
const { project, validateHistory } = require('../scripts/benchmark/projection')
const { profile, history, matches } = require('../scripts/benchmark/history')
const { html } = require('../scripts/benchmark/projection-report')
const { markSession } = require('../plugins/aether/lib/session')
const { appendEvent } = require('../plugins/aether/lib/observe')
const { freezeBaseline, baselineFile } = require('../plugins/aether/lib/observe-costs')

const near = (n, target) => assert.ok(Math.abs(n - target) < 1e-9, n + ' ≠ ' + target)
const trace = (n, compactions = []) => ({ compactions, requests: Array.from({ length: n }, (_, i) => ({
  time: 1000 * i, tokens: { cacheRead: 10000, cacheWrite: 0, input: 0, output: 30 },
})) })
const last = p => p.windows.at(-1)
function campaign({ hosts = 'claude', ...options } = {}) {
  const p = plan({ hosts, cases: 'implementation-price-regression,implementation-reservation', ...options })
  return { plan: p, packages: { claude: { cli: '1.2.3' } }, rows: p.cells.map(c => ({
    key: c.key, status: 'pass', receipt: hash(c), observedModel: c.model, wallMs: c.mode === 'native' ? 1000 : 3000,
    usage: { scope: 'session', totalUsd: c.mode === 'native' ? 0.1 : c.id.endsWith('regression') ? 0.198 : 0.154 },
  })) }
}
const prices = { per: 1e6, cacheWriteTtl: { main: '1h' }, models: { sonnet: {
  ids: ['claude-sonnet-5-6'], cacheRead: 0.1, input: 2, output: 10, cacheWrite1h: 4, cacheWrite5m: 2.5,
} } }
const run = (p, providers, blocks = [20000]) => project([report(campaign())], [p],
  { prices, config: { blocks, providers } }).histories[0].byHost.claude

test('071 history gives each eligible session equal weight, including the last position, and keeps future work after a reset', () => {
  const p = validateHistory(profile([trace(1), trace(3, [1500])]))
  const w = last(p)
  assert.deepEqual(p.windows[0], { horizon: 10, sessions: 0, anchors: 0 })
  near(w.requests, 0.5)
  near(w.work.output, 15)
  near(w.exposure[0][2], 5 / 6)
  near(w.exposure[1][2], 1 / 6)
  assert.equal(w.anchors, 4)
  const q = profile([trace(10), trace(11, [3500])])
  assert.deepEqual(q.windows[0].exposure, [[3, 0, 1]])
  assert.equal(q.windows[0].work.output, 300)
  assert.equal(q.windows[0].sessions, 1)
})

test('071 history cuts on elapsed time, insufficient prefix, size loss and compaction, with explicit supported rewrites only', () => {
  const a = trace(11)
  for (const r of a.requests.slice(4)) r.time += 299000
  const first = (options = { gapMinutes: 5 }) => profile([a], options).windows[0].exposure
  assert.deepEqual(first(), [[3, 0, 1]])
  assert.deepEqual(first({ gapMinutes: 60 }), [[10, 0, 1]])
  assert.deepEqual(first({ gapMinutes: 5, rebuild: true }), [[3, 0, 1]])
  const cold = a.requests[4].tokens
  cold.cacheRead = 0
  cold.cacheWrite = 10000
  assert.deepEqual(first({ rebuild: true }), [[9, 1, 1]])
  assert.deepEqual(first({ gapMinutes: 60 }), [[3, 0, 1]])
  cold.cacheWrite = 9899
  assert.deepEqual(first({ rebuild: true }), [[3, 0, 1]])
  cold.cacheWrite = 9900
  assert.deepEqual(first({ rebuild: true }), [[9, 1, 1]])
  a.compactions.push(a.requests[4].time)
  assert.deepEqual(first({ rebuild: true }), [[3, 0, 1]])
  assert.throws(() => profile([a], { gapMinutes: 0 }))
})

test('071 history admits only intact frozen usage and emits no session, path, timestamps or agent text', async t => {
  const dir = tempDir(t)
  const end = 1740000000000
  const args = ['history', '--data-dir', dir, '--gap-minutes', '5', '--rebuild']
  await assert.rejects(main(args), /baseline/)
  for (const session of ['private-one', 'private-two']) {
    markSession(dir, session, end - 200, { plugin: '1.1.0', repo: 'private-repo', bootstrap: 'a'.repeat(64) })
    const folder = path.join(dir, 'usage', session)
    fs.mkdirSync(folder, { recursive: true })
    const entries = [1, 2, 3].map(i => ({ t: end - 100 + i, agent: null, input: 0, output: 40,
      cacheRead: 350000, cacheWrite: 20, model: 'claude-sonnet-5-6', effort: 'xhigh' }))
    fs.writeFileSync(path.join(folder, '0.json'), JSON.stringify({ session, agents: { a: { description: 'private-text' } }, entries }))
    appendEvent(dir, { session, time: end - 98, kind: 'PreCompact', trigger: 'auto' })
    appendEvent(dir, { session, time: end, kind: 'SessionEnd' })
  }
  freezeBaseline(dir, end)
  const saved = fs.readFileSync(baselineFile(dir), 'utf8')
  assert.equal(history(dir).sessions, 2)
  fs.writeFileSync(path.join(dir, 'usage/private-two/0.json'), '{')
  const p = validateHistory(await main(args))
  assert.equal(p.reference.sessions, 2)
  assert.equal(p.reference.missing, 1)
  assert.equal(p.compactions, 1)
  assert.equal(p.requests, 3)
  assert.equal(p.options.gapMinutes, 5)
  assert.equal(p.options.rebuild, true)
  assert.doesNotMatch(JSON.stringify(p), /private|174000000|[a-f0-9]{64}|\/tmp/)
  assert.equal(fs.readFileSync(baselineFile(dir), 'utf8'), saved)
  fs.writeFileSync(path.join(dir, 'usage/private-one/0.json'), '{}')
  await assert.rejects(main(args), /intact/)
})

test('071 history checks every total, order, peak, closing time and marker count', () => {
  const r = { requests: 2, closed: 1000, compactions: 0, cacheRead: 20000, cacheWrite: 0, input: 0, output: 60, peak: 10000 }
  const { requests } = trace(2)
  assert.ok(matches(r, requests, []))
  for (const k of Object.keys(r)) assert.equal(matches({ ...r, [k]: r[k] - 1 }, requests, []), false)
  assert.equal(matches(r, requests.toReversed(), []), false)
  assert.equal(matches(r, requests, [500]), false)
})

test('071 projection charges the initial task once, reports continuous vs weighted recovery and supports negative context', () => {
  const [zero, x, adverse] = run(profile([trace(101)]), {}, [0, 20000, -20000])
  assert.equal(x.breakEvenReads, 38)
  assert.deepEqual(x.perPairReads, [49, 27])
  assert.equal(x.withExtra350k, 56)
  assert.equal(zero.breakEvenReads, null)
  near(zero.rows.at(-1).savedUsd, -0.076)
  near(adverse.rows.at(-1).savedUsd, -0.176)
  assert.equal(adverse.breakEvenReads, null)
  const r = x.rows.at(-1)
  near(r.reads, 50)
  near(r.savedUsd, 0.024)
  near(r.nativeUsd - r.aetherUsd, r.savedUsd)
  near(r.coveredPct, 6300 / 101)
  assert.equal(r.breakEvenTokens, 15200)
  near(r.requiredMsPerRead, 40)
  assert.equal(r.clock, null)
  assert.deepEqual(x.rows[5], { horizon: 1000, sessions: 0 })
})

test('071 projection prices rewrites once, requires separate rates and includes optional extra costs and time', () => {
  const t = trace(11)
  Object.assign(t.requests[2].tokens, { cacheRead: 0, cacheWrite: 10000 })
  const p = profile([t], { rebuild: true })
  const opts = { coordinationUsd: 0.01, delegateUsd: 0.02, retryUsd: 0.03, extraReadTokens: 10000,
    extraWriteTokens: 1000, extraOutputTokens: 100, extraWallMs: 500, readTps: 100000, decodeTps: 100 }
  const [x] = run(p, { claude: opts })
  near(x.extraUsd, 0.066)
  const r = x.rows[0]
  near(r.savedUsd, 9 * 0.002 + 0.08 - 0.076 - x.extraUsd)
  assert.equal(r.clock, null)
  assert.equal(r.requiredMsPerRead, null)
  opts.writeTps = 10000
  const [z] = run(p, { claude: opts })
  near(z.rows[0].clock.savedMs, 1700 + 1900 - 1000 - 2000 - 500)
  assert.equal(z.rows[0].clock.breakEvenReads, 19)
  assert.equal(z.rows[0].savedUsd, r.savedUsd)
  delete opts.decodeTps
  assert.equal(run(p, { claude: opts })[0].rows[0].clock, null)
})

test('071 projection keeps exclusions and rejects pooling, unknown prices and aggregate tiered tariffs', () => {
  const p = profile([trace(11)])
  const c = campaign()
  c.rows[0].usage.scope = 'partial'
  c.rows[2].observedModel = 'other'
  const seed = (c, prices) => project([report(c)], [p], { prices }).seeds[0]
  const s = seed(c, prices)
  assert.deepEqual(s.excluded.map(e => e.reason), ['partial-cost', 'model-change'])
  assert.equal(s.unavailable, 'no-comparable-pair')
  c.rows[0].usage.scope = 'session'
  c.rows[0].critical = true
  assert.equal(seed(c, prices).excluded[0].reason, 'critical')
  delete c.rows[0].critical
  c.rows[0].status = 'fail'
  assert.equal(seed(c, prices).excluded[0].reason, 'no-double-delivery')
  c.rows[0].status = 'pass'
  const tier = structuredClone(prices)
  tier.models.sonnet.longPrompt = { threshold: 100 }
  assert.equal(seed(c, tier).unavailable, 'tiered-price')
  assert.equal(seed(c, { models: {} }).unavailable, 'unknown-price')
  assert.throws(() => project([report(c), report(c)], [p]), /pooling/)
  assert.throws(() => project([report(c)], [p], { requested: ['agy'] }), /campaign/)
  const all = project([report(c), report(campaign({ hosts: 'agy' }))], [p], { prices })
  assert.equal(all.seeds.length, 2)
  assert.equal(all.histories[0].byHost.agy.length, 0)
  assert.equal(all.seeds[0].eligible.length, 1)
})

test('071 projection validates profiles, assumptions and histograms before pricing', () => {
  for (const mutate of [
    p => { p.secret = 'private' }, p => { p.options.gapMinutes = -5 }, p => { p.windows[0].work.output = -1 },
    p => { last(p).anchors++ }, p => { p.windows[0].exposure = [[11, 0, 1]] },
    p => { p.windows[0].exposure = [[0, 1, 1]] }, p => { last(p).exposure[0][2] = 0.2 },
  ]) {
    const p = profile([trace(11)])
    mutate(p)
    assert.throws(() => validateHistory(p), /profile/)
  }
  const p = profile([trace(2)])
  for (const providers of [{ claude: { readTps: 0 } }, { claude: { extraReadTokens: -2 } }, { wrong: {} }, { claude: { rate: 1 } }]) {
    assert.throws(() => run(p, providers))
  }
  assert.throws(() => run(p, {}, [1, 1]))
})

test('071 offline CLI reads legacy receipts, repeats histories and renders the same projections safely', async t => {
  const dir = tempDir(t), c = campaign({ claudeReport: true })
  c.plan.benchmarkVersion = '0.3.4'
  const save = (name, obj) => {
    const file = path.join(dir, name + '.json')
    fs.writeFileSync(file, JSON.stringify(obj))
    return file
  }
  save('campaign', { plan: c.plan, packages: c.packages })
  for (const r of c.rows) save(r.key, r)
  const args = ['project', '--in', dir, '--history', save('p', profile([trace(101)])),
    '--history', save('q', profile([trace(101)], { gapMinutes: 5 })), '--config', save('settings', { blocks: [0, 20000] })]
  const result = await main(args)
  assert.equal(result.histories.length, 2)
  assert.equal(result.seeds[0].sourceVersion, '0.3.4')
  assert.equal(result.histories[0].byHost.claude.length, 2)
  assert.match(await main([...args, '--format', 'md']), /20,000 tokens/)
  assert.match(await main([...args, '--format', 'html']), /<select id="history"/)
  result.seeds[0].model = '</script><script>bad()'
  const output = html(result)
  assert.doesNotMatch(output, /<\/script><script>/)
  assert.doesNotThrow(() => new Function(output.split('<script>')[1].split('</script>')[0]))
  await assert.rejects(main([...args, '--format', 'typo']), /format|json/)
  await assert.rejects(main([...args, '--in', dir, '--reviews', save('reviews', {})]), /in the same order/)
  await assert.rejects(main([...args, '--paid-call']))
})
