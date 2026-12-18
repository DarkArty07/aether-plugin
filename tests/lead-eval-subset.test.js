'use strict'

// Derived subset of a live run report: one repetition renumbered to 1. Synthetic reports only.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { main } = require('../scripts/lead-eval.js')
const { compare } = require('../scripts/lead-eval/compare.js')
const { summary } = require('../scripts/lead-eval/grade.js')
const { graderDigest, regrade } = require('../scripts/lead-eval/regrade.js')
const { subset } = require('../scripts/lead-eval/subset.js')
const { metadata, pluginRoot } = require('../scripts/lead-eval/runner.js')
const { tempDir } = require('./helpers.js')

const CURRENT = metadata(pluginRoot).suite
const OLD = 'suite-before-grader-fix'
const MODEL = 'claude-sonnet-4-6'
const NOW = new Date('2026-12-16T10:00:00.000Z')

function row({ id = 'direct-typo', repeat = 1, status = 'pass', route = 'direct', quality = 'pass', cost = 0.5 } = {}) {
  return {
    id, requestedModel: 'model-a', repeat, status, route, routeStatus: 'pass', quality: { status: quality, reason: 'x' },
    counts: { ownerQuestions: 0 }, costUsd: cost, durationMs: 1000, observedModel: MODEL,
  }
}

// A two-repetition series: each of two cases once per repetition, with a cap of 4 and a 15 total.
const series = (extra = {}) => ({
  schema: 1, mode: 'run', suite: CURRENT, split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0',
  budgetUsd: 15, sessionUsd: 4, perCase: 4, repeats: 2, count: 4, complete: true,
  rows: [
    row({ repeat: 1 }), row({ id: 'swarm-approved-plan', repeat: 1, route: 'swarm', status: 'fail', quality: 'fail', cost: 2 }),
    row({ repeat: 2, cost: 1 }), row({ id: 'swarm-approved-plan', repeat: 2, route: 'swarm', cost: 3 }),
  ],
  ...extra,
})

const write = (dir, name, value) => {
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify(value, null, 2))
  return file
}

test('subset keeps only the rows of repeat N, renumbered to 1, with repeats 1 and the kept count', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series())
  const out = path.join(dir, 'pilot.json')
  const derived = subset(from, out, 2, NOW)
  assert.equal(derived.repeats, 1)
  assert.equal(derived.count, 2)
  assert.deepEqual(derived.rows.map((r) => [r.id, r.repeat]), [['direct-typo', 1], ['swarm-approved-plan', 1]])
  assert.equal(derived.rows[0].costUsd, 1)
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), derived)
})

test('subset records its provenance: the source path, the sha256 of the source file, the repeat and the time', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series())
  const bytes = fs.readFileSync(from)
  const derived = subset(from, path.join(dir, 'pilot.json'), 1, NOW)
  assert.deepEqual(derived.subset, {
    from: path.resolve(from), sha256: crypto.createHash('sha256').update(bytes).digest('hex'), repeat: 1, at: NOW.toISOString(),
  })
})

test('subset copies every other field unchanged and recomputes the summary as regrade does', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series({ consolidated: { note: 'kept' } }))
  const derived = subset(from, path.join(dir, 'pilot.json'), 1, NOW)
  for (const key of ['schema', 'mode', 'suite', 'split', 'effort', 'claudeVersion', 'budgetUsd', 'sessionUsd', 'perCase', 'complete', 'consolidated']) {
    assert.deepEqual(derived[key], JSON.parse(fs.readFileSync(from, 'utf8'))[key], key)
  }
  assert.deepEqual(derived.summary, summary(derived.rows))
  assert.equal(derived.summary.attempts, 2)
})

test('subset keeps regrade and suite of a regraded report', (t) => {
  const dir = tempDir(t)
  const regradeInfo = { from: '/somewhere/series.json', sha256: 'a'.repeat(64), sourceSuite: OLD, grader: graderDigest(), at: NOW.toISOString(), changedRows: 0 }
  const from = write(dir, 'series-regraded.json', series({ suite: OLD, regrade: regradeInfo }))
  const derived = subset(from, path.join(dir, 'pilot.json'), 2, NOW)
  assert.deepEqual(derived.regrade, regradeInfo)
  assert.equal(derived.suite, OLD)
})

test('subset leaves the source byte-identical', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series())
  const before = fs.readFileSync(from)
  subset(from, path.join(dir, 'pilot.json'), 1, NOW)
  assert.deepEqual(fs.readFileSync(from), before)
})

test('subset refuses an existing output file and an output equal to the source', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series())
  const existing = write(dir, 'taken.json', { keep: true })
  assert.throws(() => subset(from, existing, 1, NOW), /Refusing to overwrite an existing file\./)
  assert.deepEqual(JSON.parse(fs.readFileSync(existing, 'utf8')), { keep: true })
  assert.throws(() => subset(from, from, 1, NOW), /must not be the source report/)
})

test('subset refuses a repeat outside 1 to the report repeats', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series())
  for (const [index, repeat] of [[1, 0], [2, 3], [3, 1.5], [4, Number.NaN]]) {
    assert.throws(() => subset(from, path.join(dir, `out-${index}.json`), repeat, NOW), /Repeat must be 1 to 2\./)
  }
})

test('the CLI subset command writes the file and refuses a missing option or a repeat out of range', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series())
  const out = path.join(dir, 'pilot.json')
  const result = main(['subset', from, '--repeat', '2', '--out', out])
  assert.equal(result.written, path.resolve(out))
  assert.equal(result.count, 2)
  assert.equal(result.subset.repeat, 2)
  assert.throws(() => main(['subset', from, '--out', path.join(dir, 'a.json')]), /Expected REPORT, --repeat N and --out NEW_FILE\./)
  assert.throws(() => main(['subset', from, '--repeat', '2']), /Expected REPORT, --repeat N and --out NEW_FILE\./)
  assert.throws(() => main(['subset', from, '--repeat', '9', '--out', path.join(dir, 'b.json')]), /Repeat must be 1 to 2\./)
})

test('a subset of a regraded series compares with --regraded against a plain report of the same cases and cap', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', series({ suite: OLD }))
  const regraded = regrade(from, path.join(dir, 'series-regraded.json'))
  assert.equal(regraded.regrade.sourceSuite, OLD)
  const pilot = subset(path.join(dir, 'series-regraded.json'), path.join(dir, 'pilot.json'), 1, NOW)
  const plain = {
    schema: 1, mode: 'run', suite: CURRENT, split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0',
    budgetUsd: 12, sessionUsd: 4, repeats: 1, count: 2, rows: [row({ status: 'pass' }), row({ id: 'swarm-approved-plan', route: 'swarm', status: 'pass', cost: 2 })],
  }
  const result = compare(pilot, plain, { regraded: true })
  assert.equal(result.regraded.report, 'before')
  assert.equal(result.regraded.sourceSuite, OLD)
  assert.equal(result.sessionCapUsd, 4)
  assert.equal(result.before.budgetUsd, 15)
  assert.equal(result.after.budgetUsd, 12)
})

// ---------- --cases: a subset of the named case set key4, or of --case ids ----------

const KEY4 = ['research-382-sessions', 'research-sync-cause', 'implementation-reservation', 'implementation-price-regression']

// Two repetitions of the four key4 cases and one more pilot case, each repetition holding all of them.
const key4Series = (extra = {}) => ({
  schema: 1, mode: 'run', suite: CURRENT, split: 'pilot', effort: 'xhigh', claudeVersion: '2.1.0',
  budgetUsd: 40, sessionUsd: 2, perCase: 2, repeats: 2, count: 10, complete: true, cases: [...KEY4, 'direct-typo'],
  rows: [1, 2].flatMap((repeat) => [...KEY4, 'direct-typo'].map((id) => row({ id, repeat, route: id === 'direct-typo' ? 'direct' : 'delegate' }))),
  ...extra,
})

test('subset with the key4 set keeps four rows of the repetition, renumbered, with the set in its provenance', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', key4Series())
  const bytes = fs.readFileSync(from)
  const derived = subset(from, path.join(dir, 'key4.json'), 2, NOW, KEY4)
  assert.equal(derived.count, 4)
  assert.equal(derived.repeats, 1)
  assert.deepEqual(derived.rows.map((r) => [r.id, r.repeat]), KEY4.map((id) => [id, 1]))
  assert.deepEqual(derived.cases, KEY4)
  assert.deepEqual(derived.subset, {
    from: path.resolve(from), sha256: crypto.createHash('sha256').update(bytes).digest('hex'), repeat: 2, at: NOW.toISOString(), cases: KEY4,
  })
  assert.deepEqual(derived.summary, summary(derived.rows))
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'key4.json'), 'utf8')), derived)
})

test('subset without a case list keeps the cases of the report and has no cases in its provenance', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', key4Series())
  const derived = subset(from, path.join(dir, 'all.json'), 1, NOW)
  assert.equal(derived.count, 5)
  assert.deepEqual(derived.cases, [...KEY4, 'direct-typo'])
  assert.equal('cases' in derived.subset, false)
})

test('subset refuses a case list when the repetition lacks one of its cases, and names the missing case', (t) => {
  const dir = tempDir(t)
  const partial = key4Series({ rows: key4Series().rows.filter((r) => !(r.repeat === 2 && r.id === 'implementation-price-regression')) })
  const from = write(dir, 'partial.json', partial)
  assert.throws(() => subset(from, path.join(dir, 'a.json'), 2, NOW, KEY4), /Repetition 2 has no row of case implementation-price-regression/)
  assert.equal(subset(from, path.join(dir, 'b.json'), 1, NOW, KEY4).count, 4)
})

test('subset refuses a case list that names a case twice', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', key4Series())
  assert.throws(() => subset(from, path.join(dir, 'a.json'), 1, NOW, ['direct-typo', 'direct-typo']), /must name each case once/)
})

test('the CLI subset takes --cases key4 or repeated --case, and refuses both together', (t) => {
  const dir = tempDir(t)
  const from = write(dir, 'series.json', key4Series())
  const byset = main(['subset', from, '--repeat', '2', '--out', path.join(dir, 'set.json'), '--cases', 'key4'])
  assert.equal(byset.count, 4)
  assert.deepEqual(byset.subset.cases, KEY4)
  const byCase = main(['subset', from, '--repeat', '1', '--out', path.join(dir, 'cases.json'), '--case', 'research-sync-cause', '--case', 'direct-typo'])
  assert.equal(byCase.count, 2)
  assert.deepEqual(byCase.subset.cases, ['research-sync-cause', 'direct-typo'])
  assert.throws(() => main(['subset', from, '--repeat', '1', '--out', path.join(dir, 'x.json'), '--case', 'direct-typo', '--cases', 'key4']),
    /Use --case or --cases, not both\./)
})
