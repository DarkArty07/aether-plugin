'use strict'

// Exercise the assembled delegate from its launch through the review, with only the external CLI faked.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, runBin, tempDir } = require('./helpers.js')
const { fakeCli } = require('./hosts/harness.js')

const DONE = JSON.stringify({ status: 'DONE', summary: 'Wrote a.txt', head: '', tests: '', concerns: '', question: '' })
const READY = JSON.stringify({ verdict: 'ready', findings: [], declined: [], summary: 'Reviewed' })

function externalCli(harness, dir) {
  const fake = fakeCli(harness, {})
  const env = fake.env()
  const reset = Date.now() + 3600000
  if (harness === 'codex') {
    fs.copyFileSync(require.resolve('./fixtures/fake-codex.js'), fake.executable)
    env.AETHER_FAKE_CODEX_SCRIPT = JSON.stringify({ files: { 'a.txt': 'done\n' }, answer: DONE })
    env.AETHER_FAKE_CODEX_RATE_LIMITS = path.join(dir, 'limits.json')
    const limits = (key, value) => key === 'resetsAt' ? Math.floor(reset / 1000) : value
    fs.writeFileSync(env.AETHER_FAKE_CODEX_RATE_LIMITS, JSON.stringify(require('./fixtures/codex/rate-limits.json'), limits))
    return env
  }
  // agy takes both roles. Give the fake its directives according to the schema of each call.
  env.AETHER_FAKE_AGY_QUOTA_FILE = path.join(dir, 'quota.json')
  const time = new Date(reset).toISOString()
  const open = [0.9, 0.9, time, time]
  fs.writeFileSync(env.AETHER_FAKE_AGY_QUOTA_FILE, JSON.stringify({ 'Gemini Models': open, 'Claude and GPT models': open }))
  fs.writeFileSync(fake.executable, `#!${process.execPath}
if (process.argv.includes('--json-schema')) {
  const schema = JSON.parse(require('node:fs').readFileSync(process.argv[process.argv.indexOf('--json-schema') + 1]))
  process.argv[process.argv.indexOf('-p') + 1] += schema.properties.verdict
    ? ${JSON.stringify('\nFAKE-AGY: answer ' + READY)}
    : ${JSON.stringify('\nFAKE-AGY: write a.txt done\nFAKE-AGY: answer ' + DONE)}
}
require(${JSON.stringify(require.resolve('./fixtures/fake-agy.js'))})
`)
  return env
}

for (const [host, external, reference] of [
  ['agy', 'codex', 'agy/gemini-4-neon@high'],
  ['codex', 'agy', 'codex/gpt-6.2-sol@high'],
]) {
  test(`${host} keeps the edit by ${external} and asks for a native reviewer reference at high`, (t) => {
    const out = require(`./hosts/fixtures/${host}/artifact.js`).artifact()
    const lib = name => require(path.join(out, 'lib', name))
    const repo = makeRepo(t)
    const dir = tempDir(t)
    const env = { ...externalCli(external, dir), AETHER_DATA_DIR: dir, AETHER_LANES_CONFIG: path.join(out, 'config', 'lanes.json') }
    const file = lib('session.js').delegateFile(dir, 'session')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ lanes: true, harnesses: [external], deadlines: { quotaMs: 20000 } }))
    const input = path.join(dir, 'input.json')
    fs.writeFileSync(input, JSON.stringify({ prompt: 'AETHER-TASK: edit\nAETHER-OWNS: a.txt\nWrite a.txt.', subagent_type: 'general-purpose' }))
    const delegate = (...args) => runBin(path.join(out, 'bin', 'aether-delegate'), [...args, '--session', 'session'], repo.dir, env)
    const launch = delegate('begin', '--input', input)
    assert.ok(launch.json?.external, launch.stdout + launch.stderr)
    const run = delegate('run', '--id', 'edit')
    assert.equal(run.json?.status, 'done', run.stdout + run.stderr)
    const entries = lib('delegate-log.js').readEntries(dir, { session: 'session', task: 'edit' })
    const result = entries.find(e => e.kind === 'result')
    assert.equal(result.status, 'done')
    assert.equal(result.pair.harness, external)
    assert.equal(repo.git('show', `${result.branch}:a.txt`), 'done')
    assert.equal(fs.existsSync(path.join(repo.dir, 'a.txt')), false)
    assert.equal(entries.some(e => e.kind === 'verdict'), false)
    const review = lib('lanes.js').readLog(dir).find(e => e.kind === 'choice' && e.role === 'reviewer')
    assert.equal(review.reference.id, reference)
    assert.equal(review.candidates.find(c => c.id === result.pair.id).why, 'excluded')
    if (host === 'agy') {
      assert.equal(review.picked, null)
      assert.ok(review.candidates.some(c => c.why === 'below'))
      assert.equal(result.review.status, 'none')
    } else {
      assert.equal(result.review.verdict, 'ready')
      assert.equal(result.review.pair.id, review.picked.id)
    }
  })
}
