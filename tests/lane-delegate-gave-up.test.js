'use strict'

// Issue #403: a pair of an editing delegate that answers BLOCKED with nothing done and no cause named did not deliver. The
// charge passes on once, to another model; a second pair that gives up, and any answer that names a cause or left work,
// goes back to the Lead at once, as before. The real `aether-lane delegate` runs here over the fake codex, which answers
// each call with the next entry of a script, so the number of calls is the number of attempts.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { makeRepo, tempDir, runBin } = require('./helpers.js')
const fx = require('./lane-fixtures.js')
const { namesCause } = require('../plugins/aether/lib/lane-delegate.js')
const { markSlow } = require('../plugins/aether/lib/router-slow.js')
const lanes = require('../plugins/aether/lib/lanes.js')

const FAKE_CODEX = path.join(__dirname, 'fixtures', 'fake-codex.js')

// The answers of the attempts the issue reports, as the two pairs wrote them.
const GAVE_UP = 'Se necesita otro implementador para completar los cambios coordinados y verificar la aplicación real.'
const GAVE_UP_TOO = 'Se necesita completar la adaptación de las ocho clases y sus fixtures; no pude realizarla en esta ejecución.'

const answer = (status, fields = {}) => JSON.stringify({ status, summary: '', head: '', tests: '', concerns: '', question: '', ...fields })
const DONE = { answer: answer('DONE', { summary: 'Wrote it.' }), files: { 'src/new.js': 'new\n' } }
const REVIEW = { answer: JSON.stringify({ verdict: 'ready', findings: [], declined: [], summary: 'Reviewed' }) }

function world(t, script, { mutate = () => {} } = {}) {
  const repo = makeRepo(t)
  const dir = tempDir(t, 'aether-gave-up-')
  const env = {
    ...fx.laneEnv(t, {
      mutate: (config) => {
        config.harnesses.codex.command = FAKE_CODEX
        mutate(config, repo)
      },
    }),
    AETHER_LANE_HARNESSES: 'codex',
    AETHER_FAKE_CODEX_STATE: path.join(dir, 'state'),
    AETHER_FAKE_CODEX_RATE_LIMITS: path.join(__dirname, 'fixtures', 'codex', 'rate-limits.json'),
    AETHER_FAKE_CODEX_SCRIPT: JSON.stringify(script),
  }
  const brief = path.join(dir, 'brief.md')
  fs.writeFileSync(brief, 'Write src/new.js.')
  const delegate = (...more) => {
    const r = runBin(fx.LANE_BIN, ['delegate', '--brief', brief, '--model', 'haiku', '--effort', 'high', '--owns', 'src/**', '--session', 's1', ...more], repo.dir, env)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    return r.json
  }
  // The pairs the implementer calls of a run really used, in order, each from the call.json of its call.
  const calls = (id) => {
    const folder = path.join(repo.dir, '.aether', 'runs', id, 'lanes')
    const names = fs.readdirSync(folder).filter((name) => /^task-1-\d+-implement$/.test(name)).sort()
    return names.map((name) => JSON.parse(fs.readFileSync(path.join(folder, name, 'call.json'), 'utf8'))).map((call) => `${call.harness}/${call.laneModel}@${call.effort}`)
  }
  return { repo, dir, env, delegate, calls }
}
const modelOf = (id) => id.slice(id.indexOf('/') + 1, id.lastIndexOf('@'))

test('a BLOCKED with nothing done and no cause passes on once, to another model, which delivers', (t) => {
  // The report leaves question empty and says it in summary, as one of the attempts of the issue did.
  const w = world(t, [{ answer: answer('BLOCKED', { summary: GAVE_UP }) }, DONE, REVIEW])
  const json = w.delegate()
  assert.equal(json.status, 'done', JSON.stringify(json))
  const ran = w.calls(json.id)
  assert.equal(ran.length, 2, 'one more attempt, and no third')
  assert.notEqual(modelOf(ran[0]), modelOf(ran[1]), 'the same model at another effort is not the next pair')
  assert.equal(json.pair.id, ran[1], 'the result names the pair that did the work')
  assert.deepEqual(json.tried, [{ pair: ran[0], cause: 'gave-up', patch: null, continued: false, detail: GAVE_UP }])
})

test('a second pair that gives up sends the charge back to the Lead: two calls, never a third', (t) => {
  const w = world(t, [{ answer: answer('BLOCKED', { question: GAVE_UP }) }, { answer: answer('BLOCKED', { question: GAVE_UP_TOO }) }, DONE, REVIEW])
  const json = w.delegate()
  assert.deepEqual([json.status, json.cause, json.question], ['blocked', 'gave-up', GAVE_UP_TOO])
  const ran = w.calls(json.id)
  assert.equal(ran.length, 2)
  assert.equal(json.pair.id, ran[1], 'the pair of a BLOCKED is the one that answered it')
  assert.deepEqual(json.tried.map(({ pair, cause, detail }) => [pair, cause, detail]), [[ran[0], 'gave-up', GAVE_UP], [ran[1], 'gave-up', GAVE_UP_TOO]])
  const line = lanes.readLog(w.env.AETHER_DATA_DIR).find((entry) => entry.kind === 'delegate')
  assert.deepEqual([line.status, line.cause, line.tried.length], ['blocked', 'gave-up', 2])
})

test('a pair that gives up with no other model to serve the charge leaves it to Claude, as one that did not deliver', (t) => {
  const mutate = (config) => {
    const { models } = config.harnesses.codex
    for (const model of Object.keys(models)) if (model !== 'gpt-6.1-terra') delete models[model]
  }
  const w = world(t, [{ answer: answer('BLOCKED', { question: GAVE_UP }) }, DONE, REVIEW], { mutate })
  const json = w.delegate()
  assert.deepEqual([json.status, json.cause, json.reason], ['no-candidate', 'failed', GAVE_UP])
  assert.equal(w.calls(json.id).length, 1)
  assert.deepEqual(json.tried.map((entry) => entry.cause), ['gave-up'])
})

for (const [name, first] of [
  ['names a path outside Owns', { answer: answer('BLOCKED', { question: 'The tests need a change in src-other/helper.js, outside the paths.' }) }],
  ['left work in the tree', { answer: answer('BLOCKED', { question: GAVE_UP }), files: { 'src/new.js': 'half\n' } }],
  ['asks for context', { answer: answer('NEEDS_CONTEXT', { question: GAVE_UP }) }],
]) {
  test(`an answer that ${name} goes back to the Lead at once, with no other attempt`, (t) => {
    const w = world(t, [first, DONE, REVIEW])
    const json = w.delegate()
    assert.equal(json.status, 'blocked', JSON.stringify(json))
    assert.notEqual(json.cause, 'gave-up')
    assert.equal(json.question, JSON.parse(first.answer).question)
    const ran = w.calls(json.id)
    assert.equal(ran.length, 1)
    assert.equal(json.pair.id, ran[0])
    assert.equal(json.tried[0].patch !== null, first.files !== undefined, 'only an attempt that left work names a patch')
  })
}

test('a call the lane itself ends as blocked is no answer of the pair: nobody gave up', (t) => {
  // The call rewinds the integration branch and leaves nothing: the lane's own check (checkIntegration) ends it as
  // blocked, in words that name no cause either.
  const mutate = (config, repo) => {
    repo.git('commit', '-q', '--allow-empty', '-m', 'second')
    const file = path.join(tempDir(t, 'aether-rewind-'), 'codex.js')
    fs.writeFileSync(file, [
      '#!/usr/bin/env node',
      "const { spawnSync } = require('node:child_process')",
      `if (process.argv[2] === 'exec') spawnSync('git', ['-C', ${JSON.stringify(repo.dir)}, 'reset', '-q', '--hard', 'HEAD~1'])`,
      `process.exit(spawnSync(process.execPath, [${JSON.stringify(FAKE_CODEX)}, ...process.argv.slice(2)], { stdio: 'inherit' }).status ?? 1)`,
    ].join('\n') + '\n', { mode: 0o755 })
    config.harnesses.codex.command = file
  }
  const w = world(t, [{ answer: answer('DONE') }, DONE, REVIEW], { mutate })
  const json = w.delegate()
  assert.deepEqual([json.status, json.cause], ['blocked', 'blocked'], JSON.stringify(json))
  assert.match(json.question, /integration branch was rewound/)
  assert.equal(w.calls(json.id).length, 1)
})

test('the earlier work goes on to the next pair when the one that received it gives up without touching it', (t) => {
  const w = world(t, [{ answer: answer('BLOCKED', { question: GAVE_UP }) }, DONE, REVIEW])
  // The patch of an earlier attempt, as delegate-run saves it.
  const scratch = path.join(w.dir, 'scratch')
  const git = (...args) => spawnSync('git', args, { cwd: scratch, encoding: 'utf8' })
  spawnSync('git', ['-c', 'protocol.file.allow=always', 'clone', '-q', w.repo.dir, scratch], { encoding: 'utf8' })
  fs.mkdirSync(path.join(scratch, 'src'))
  fs.writeFileSync(path.join(scratch, 'src', 'old.js'), 'old\n')
  git('add', '-A')
  const carry = path.join(w.dir, 'carry.patch')
  fs.writeFileSync(carry, git('diff', '--cached', '--binary', '--no-renames', 'HEAD').stdout)
  const json = w.delegate('--carry', carry)
  assert.equal(json.status, 'done', JSON.stringify(json))
  assert.deepEqual([json.tried[0].cause, json.tried[0].continued, json.continued], ['gave-up', true, true])
  assert.equal(fs.readFileSync(path.join(json.worktree, 'src', 'old.js'), 'utf8'), 'old\n', 'the second pair started from the earlier work')
})

test('the run leaves out a pair that ran out of time lately, as the launch that announces its pair does', (t) => {
  const first = world(t, [DONE, REVIEW]).delegate().pair
  const w = world(t, [DONE, REVIEW])
  markSlow(w.env.AETHER_DATA_DIR, first)
  const json = w.delegate()
  assert.equal(json.status, 'done')
  assert.notEqual(json.pair.id, first.id)
  assert.equal(w.calls(json.id)[0], json.pair.id)
})

test('what counts as a cause: a path the charge does not own, a test, an error, a quoted fragment or a question', (t) => {
  const repo = makeRepo(t)
  fs.mkdirSync(path.join(repo.dir, 'docs', 'guide'), { recursive: true })
  const ctx = { cwd: repo.dir, id: '20260101-000000-abcd' }
  const unit = path.join(repo.dir, '.aether', 'worktrees', ctx.id, 'task-1')
  const says = (text) => namesCause(ctx, text, ['src/new.js', 'src/audio/**'], [])
  for (const text of [
    'blocked',
    GAVE_UP,
    GAVE_UP_TOO,
    'La implementación y sus pruebas quedan pendientes; se necesita que otro implementador complete la tarea.',
    'No implementé cambios: no puedo completar con suficiente confianza todos los cambios coordinados y su validación real en esta ejecución.',
    "I can't finish the coordinated changes; another model's help is needed.",
    'Reporto `BLOCKED`: faltan `src/new.js`, src/audio/motor.js y su validación.',
    `Queda pendiente ${path.join(unit, 'src', 'new.js')}, y también ${path.join(repo.dir, 'src', 'audio', 'motor.js')}.`,
    'new.js quedó sin terminar.',
    'Faltan la entrada/salida y la validación.',
  ]) assert.equal(says(text), false, text)
  for (const text of [
    'Need src/other.js in Owns.',
    'package.json lacks the dependency.',
    `${path.join(repo.dir, 'docs', 'plan.md')} contradicts the brief.`,
    'docs/guide has to change first.',
    "fatal: transport 'file' not allowed",
    'The suite ends with "port already in use".',
    'La suite termina con «puerto ocupado».',
    'test_parser_empty fails before the change.',
    'OrderServiceTest falla antes del cambio.',
    'parser::empty needs a fixture.',
    'helper() is not exported.',
    'connect EPERM when the suite opens a socket.',
    'The build stops at TS2345 in generated code.',
    '¿Qué esquema debo usar?',
  ]) assert.equal(says(text), true, text)
})
