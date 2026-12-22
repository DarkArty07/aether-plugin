'use strict'

// #396, lado del producto. Un bloqueo explícito del ejecutor conserva el parche pero detiene la validación automática.
// Evidencia: Codex simulado y delegado real; se comprueban la parada y la validación de entregas en el anfitrión, no la decisión de un proveedor real al encontrar la restricción.
// La causa del bloqueo (la suite fallaba dentro de un carril sin culpa del cambio) se prueba en tests/lane-suite-env.test.js.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, tempDir, runBin } = require('./helpers.js')
const { laneEnv, LANE_BIN } = require('./lane-fixtures.js')
const { createCodex } = require('../plugins/aether/lib/harness/codex.js')

const restriction = "fatal: transport 'file' not allowed"

function attempt(t, status, question, expected) {
  const repo = makeRepo(t)
  const dir = tempDir(t)
  const brief = path.join(dir, 'brief.md')
  fs.writeFileSync(brief, 'Write src/new.js. Leave the patch for the host to check.')
  const command = path.join(__dirname, 'fixtures', 'fake-codex.js')
  const env = laneEnv(t, { mutate: config => { config.harnesses.codex.command = command } })
  const response = { status, head: '', summary: 'Patch ready', tests: restriction, concerns: 'Sandbox', question }
  const review = { verdict: 'ready', findings: [], declined: [], summary: 'Reviewed' }
  const log = path.join(dir, 'calls.jsonl')
  const tests = `"${process.execPath}" -e "const fs=require('node:fs');process.exit(fs.readFileSync('src/new.js','utf8')==='${expected}'?0:1)"`
  const result = runBin(LANE_BIN, [
    'delegate', '--brief', brief, '--model', 'haiku', '--effort', 'high', '--owns', 'src/new.js',
    '--tests', tests, '--session', 'c5-codex',
  ], repo.dir, {
    ...env,
    AETHER_LANE_HARNESSES: 'codex',
    AETHER_FAKE_CODEX_LOG: log,
    AETHER_FAKE_CODEX_STATE: path.join(dir, 'state'),
    AETHER_FAKE_CODEX_RATE_LIMITS: path.join(__dirname, 'fixtures', 'codex', 'rate-limits.json'),
    AETHER_FAKE_CODEX_SCRIPT: JSON.stringify([
      { answer: JSON.stringify(response), files: { 'src/new.js': 'patch' } },
      { answer: JSON.stringify(review) },
    ]),
  })
  assert.equal(result.status, 0, result.stderr + result.stdout)
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  return { outcome: result.json, calls: calls.filter(c => c.kind === 'exec') }
}

for (const question of [restriction, 'Need to edit a file outside the allowed paths']) {
  test(`#396: un bloqueo no reintenta, no cambia de ejecutor y conserva el parche: ${question}`, t => {
    const { outcome, calls } = attempt(t, 'BLOCKED', question, 'patch')
    assert.equal(outcome.status, 'blocked')
    assert.equal(outcome.cause, 'blocked')
    assert.equal(outcome.question, question)
    assert.equal(calls.length, 1)
    assert.equal(outcome.tried.length, 1)
    assert.equal(outcome.tried[0].cause, 'blocked')
    const model = calls[0].argv[calls[0].argv.indexOf('--model') + 1]
    assert.ok(model)
    assert.ok(outcome.tried[0].pair.startsWith(`codex/${model}@`))
    assert.match(fs.readFileSync(outcome.tried[0].patch, 'utf8'), /\+patch/)
  })
}

for (const expected of ['patch', 'other']) {
  test(`#396: la misma reserva de sandbox no sustituye la prueba del anfitrión (${expected})`, t => {
    const { outcome } = attempt(t, 'DONE_WITH_CONCERNS', '', expected)
    assert.equal(outcome.status, 'done')
    assert.equal(outcome.implementer.tests, restriction)
    assert.equal(outcome.tests.passed, expected === 'patch')
  })
}

test('#396: red opcional solo en edición, sin cambiar el aislamiento ni pedir permisos', () => {
  const codex = createCodex()
  for (const editsCode of [false, true]) {
    const args = codex.argv({ model: 'fake', level: 'low', prompt: 'task', editsCode })
    assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write')
    assert.equal(args.includes('sandbox_workspace_write.network_access=true'), editsCode)
    assert.ok(args.includes('approval_policy=never'))
    assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'))
  }
})

test('#396: el bloqueo registrado conserva el escalón y no produce ascenso ni veredicto automático', async t => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t)
  const log = require('../plugins/aether/lib/delegate-log.js')
  const dr = require('../plugins/aether/lib/delegate-run.js')
  const ladder = require('../plugins/aether/lib/ladder.js')
  const config = ladder.loadLadder()
  const initial = ladder.newState(config, 'haiku-high')
  assert.equal(initial.step, 'haiku-high')
  const brief = path.join(dataDir, 'brief.md')
  fs.writeFileSync(brief, 'Write src/new.js.')
  const file = path.join(dataDir, 'delegates', 'external', `${log.fileKey('s1', 't1')}.json`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ id: 't1', session: 's1', cwd: repo.dir, attempt: 1, step: initial.step, effort: ladder.effortFor(config, initial.step), launchKind: 'first', edits: true, owns: ['src/**'], tests: 'npm test', brief, base: repo.git('rev-parse', 'HEAD'), task: { description: 'd', prompt: 'P' }, alternates: [] }))
  log.appendEntry(dataDir, { kind: 'launch', task: 't1', session: 's1', attempt: 1, step: initial.step, edits: true })
  const result = await dr.runTask({ id: 't1', session: 's1', cwd: repo.dir, dataDir }, { delegateCommand: async () => attempt(t, 'BLOCKED', restriction, 'patch').outcome })
  const entries = log.readEntries(dataDir, { task: 't1', session: 's1' })
  assert.equal(result.status, 'blocked')
  assert.equal(entries.find(e => e.kind === 'result').status, 'blocked')
  assert.equal(entries.filter(e => e.kind === 'verdict').length, 0)
  const state = ladder.stateOf(entries.filter(e => e.kind === 'verdict').map(e => e.input), config, initial.step)
  assert.equal(state.step, initial.step)
  assert.deepEqual(entries.filter(e => e.kind === 'launch').map(e => e.step), ['haiku-high'])
})
