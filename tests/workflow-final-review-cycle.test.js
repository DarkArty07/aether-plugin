'use strict'

// C10 (spec 054, R22): the final review cycle of /aether:run, from the swarm workflow to aether-report finalize. The
// reviewer is the only scripted agent; the review is repeated by launching again with review set to true.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN, makeRepo, compile, runBin, useDataDir } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')
const { writeJson } = require('../plugins/aether/lib/run.js')

const REPORT_BIN = path.join(PLUGIN, 'bin', 'aether-report')
const CRITICAL = { severity: 'critical', title: 'the parser drops the last line', file: 'src/parse.js:3', evidence: 'the last line is lost', fix: 'read to the end' }

// Saves a launch's result as the Lead does: the earlier launch is archived as result-N.json.
function saveLaunch(runDir, result) {
  const latest = path.join(runDir, 'result.json')
  if (fs.existsSync(latest)) {
    const archived = fs.readdirSync(runDir).filter((name) => /^result-\d+\.json$/.test(name)).length
    fs.renameSync(latest, path.join(runDir, `result-${archived + 1}.json`))
  }
  writeJson(latest, result)
}

test('C10 flow: review with a critical, a fix, finalize refused until a second review is done', async (t) => {
  const dataDir = useDataDir(t)
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))

  const first = await runWorkflow({ ...args, review: true }, { reviewer: () => ({ verdict: 'not-ready', findings: [CRITICAL], declined: [], summary: '' }) })
  assert.equal(first.error, null, first.error && first.error.stack)
  assert.equal(first.result.finalReview.status, 'done')
  saveLaunch(args.runDir, first.result)

  let r = runBin(REPORT_BIN, ['finalize', '--run', args.runId, '--no-tests'], repo.dir)
  assert.equal(r.status, 1)
  assert.match(r.json.error, /final review 1 has critical finding 1 with no fate: "the parser drops the last line"/)

  r = runBin(REPORT_BIN, ['finding', '--run', args.runId, '--finding', '1', '--fate', 'fixed'], repo.dir)
  assert.equal(r.status, 0, r.stdout)
  r = runBin(REPORT_BIN, ['finalize', '--run', args.runId, '--no-tests'], repo.dir)
  assert.equal(r.status, 1)
  assert.match(r.json.error, /finding 1 of final review 1 was fixed, and no final review ran after the fix/)

  const second = await runWorkflow({ ...args, review: true }, { reviewer: () => ({ verdict: 'ready', findings: [], declined: [], summary: 'Ready to merge.' }) })
  assert.equal(second.error, null, second.error && second.error.stack)
  assert.equal(second.result.finalReview.status, 'done')
  saveLaunch(args.runDir, second.result)

  r = runBin(REPORT_BIN, ['finalize', '--run', args.runId, '--no-tests'], repo.dir)
  assert.equal(r.status, 0, r.stdout)
  const lines = fs.readFileSync(path.join(dataDir, 'runs.jsonl'), 'utf8').trim().split('\n')
  const record = JSON.parse(lines[lines.length - 1])
  assert.equal(record.runId, args.runId)
  assert.deepEqual(record.report.quality.finalReview.dispositions, [{ review: 1, severity: 'critical', title: CRITICAL.title, fate: 'fixed' }])
})
