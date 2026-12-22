'use strict'

// Issue #403: the pair the Lead is told of is the pair that ran. The whole path of an editing delegate runs here, with the
// real aether-delegate over the fake codex: the launch chooses a pair and announces it, the detached run chooses again, and
// the line the mod hands the Lead, the log and the report must name what the call.json of the run says.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { spawnSync } = require('node:child_process')
const { PLUGIN, makeRepo, tempDir } = require('./helpers.js')
const fx = require('./lane-fixtures.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const { delegateFile } = require('../plugins/aether/lib/session.js')
const { delegatesReport } = require('../plugins/aether/lib/delegate-report.js')
const { markSlow } = require('../plugins/aether/lib/router-slow.js')

const SESSION = 's-label'
const TASK = 't-label'
const BIN = path.join(PLUGIN, 'bin', 'aether-delegate')
const RATE_LIMITS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'codex', 'rate-limits.json'), 'utf8'))
const GAVE_UP = 'Se necesita otro implementador para completar los cambios coordinados y verificar la aplicación real.'
const GAVE_UP_TOO = 'No pude realizar la adaptación en esta ejecución.'
const OUTSIDE = 'The tests need a change in lib-other/helper.js, outside the paths.'
const blocked = (question) => ({ answer: JSON.stringify({ status: 'BLOCKED', summary: '', head: '', tests: '', concerns: '', question }) })

function world(t, script, { mutate = () => {} } = {}) {
  const repo = makeRepo(t)
  const dir = tempDir(t, 'aether-label-')
  // Windows that are still open today, so the reading the launch asks for is a valid one.
  const limits = JSON.parse(JSON.stringify(RATE_LIMITS), (key, value) => (key === 'resetsAt' ? Math.floor(Date.now() / 1000) + 3 * 3600 : value))
  fs.writeFileSync(path.join(dir, 'limits.json'), JSON.stringify(limits))
  const env = {
    ...process.env,
    ...fx.laneEnv(t, {
      mutate: (config) => {
        config.harnesses.codex.command = path.join(__dirname, 'fixtures', 'fake-codex.js')
        mutate(config)
      },
    }),
    AETHER_FAKE_CODEX_STATE: path.join(dir, 'state'),
    AETHER_FAKE_CODEX_RATE_LIMITS: path.join(dir, 'limits.json'),
    AETHER_FAKE_CODEX_SCRIPT: JSON.stringify(script),
  }
  const dataDir = env.AETHER_DATA_DIR
  const settings = (lanes) => {
    const file = delegateFile(dataDir, SESSION)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ lanes, harnesses: ['codex'], deadlines: { quotaMs: 20000 } }))
  }
  const spawn = (argv, timeout = 60000) => spawnSync(argv[0], argv.slice(1), { cwd: repo.dir, env, encoding: 'utf8', timeout })
  const $ = {
    clock: { now: async () => Date.now() },
    fs: { write: async (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) } },
    process: { run: async (argv, init) => { const r = spawn(argv, init.timeoutMs); return { exitCode: r.status ?? 1, stdout: r.stdout, stderr: r.stderr } } },
  }
  settings(true)
  return { repo, dataDir, settings, spawn, $ }
}

// One Agent call of the Lead as the mod takes it, up to the answer of its agent. asked counts the requests to a Claude model.
async function call({ $, dataDir }) {
  const { createDelegates } = await import(pathToFileURL(path.join(PLUGIN, 'hooks', 'delegate.mjs')).href)
  const ctx = { session: SESSION, dataDir, root: PLUGIN }
  const delegates = createDelegates()
  let event = null
  await delegates.toolCall($, { subagent_type: 'general-purpose', description: 'label', prompt: `AETHER-TASK: ${TASK}\nAETHER-OWNS: src/**\nWrite src/new.js.` }, async (e) => { event = e; return {} }, ctx)
  delegates.bind($, event, 'agent-1', ctx)
  let asked = 0
  const model = async function* () {
    asked += 1
    yield { kind: 'stop', stopReason: 'end_turn', usage: null }
    return { answer: 'from Claude', stopReason: 'end_turn' }
  }
  const steps = delegates.step($, { index: 0, agentId: 'agent-1', turnId: 't' }, model, ctx)
  let step = await steps.next()
  while (!step.done) step = await steps.next()
  return { answer: step.value.answer, asked }
}

// What each place says of the latest attempt: the launch and the result of the log, the calls of the run and the report.
function places({ repo, dataDir }) {
  const entries = log.readEntries(dataDir, { task: TASK, session: SESSION })
  const launch = entries.filter(log.isLaunch).at(-1)
  const result = entries.filter((entry) => entry.kind === 'result').at(-1)
  const external = JSON.parse(fs.readFileSync(path.join(dataDir, 'delegates', 'external', `${log.fileKey(SESSION, TASK)}.json`), 'utf8'))
  const [runId] = fs.readdirSync(path.join(repo.dir, '.aether', 'runs')).sort().slice(-1)
  const lanes = path.join(repo.dir, '.aether', 'runs', runId, 'lanes')
  const calls = fs.readdirSync(lanes).filter((name) => name.endsWith('-implement')).sort().map((name) => JSON.parse(fs.readFileSync(path.join(lanes, name, 'call.json'), 'utf8')))
  return {
    launch,
    result,
    announced: `${external.harness}/${external.rung.model}@${external.rung.effort}`,
    ran: calls.map((one) => `${one.harness}/${one.laneModel}@${one.effort}`),
    row: delegatesReport({ dataDir }).delegations.find((row) => row.id === TASK),
  }
}
const said = (id) => id.replace('/', ' ').replace('@', ' ')
const modelOf = (id) => id.slice(id.indexOf('/') + 1, id.lastIndexOf('@'))
const rowPair = ({ ranOn }) => `${ranOn.harness}/${ranOn.model}@${ranOn.effort}`

test('one pair ran and answered BLOCKED with its cause: the launch, the call, the log, the report and the notice name it', async (t) => {
  const w = world(t, [blocked(OUTSIDE)])
  const { answer, asked } = await call(w)
  const { launch, result, announced, ran, row } = places(w)
  assert.equal(ran.length, 1)
  assert.deepEqual([announced, launch.selected, result.pair.id, rowPair(row)], [ran[0], ran[0], ran[0], ran[0]])
  assert.deepEqual([result.status, result.tried, result.patch], ['blocked', [{ pair: ran[0], cause: 'blocked' }], null])
  assert.equal(row.fallback, `external blocked: ${OUTSIDE}`)
  assert.equal(answer, `Aether: the external delegate on ${said(ran[0])} answered BLOCKED; no other pair and no Claude agent tried it.\n\n${OUTSIDE}`)
  assert.equal(asked, 0)
})

test('two pairs gave up: the notice and the log name the one that answered last, and the one before it with its answer', async (t) => {
  const w = world(t, [blocked(GAVE_UP), blocked(GAVE_UP_TOO)])
  const { answer, asked } = await call(w)
  const { announced, result, ran, row } = places(w)
  assert.equal(ran.length, 2)
  // At the first level the next candidate is the same model one effort up, which gave up too in the attempts of the issue:
  // the one more attempt goes to another model.
  assert.notEqual(modelOf(ran[0]), modelOf(ran[1]))
  assert.deepEqual([announced, result.pair.id, rowPair(row)], [ran[0], ran[1], ran[1]])
  assert.deepEqual(result.tried, ran.map((pair) => ({ pair, cause: 'gave-up' })))
  assert.equal(
    answer,
    `Aether: the external delegate on ${said(ran[1])} answered BLOCKED; ${said(ran[0])} tried it before, and no Claude agent did.\n\n${GAVE_UP_TOO}\n${ran[0]} gave up before it: ${GAVE_UP}`,
  )
  assert.equal(asked, 0)
})

test('a pair gave up and no other could serve: Claude does the task, and its line names the pair that did not deliver', async (t) => {
  const mutate = ({ harnesses: { codex } }) => { codex.models = { 'gpt-6.1-terra': codex.models['gpt-6.1-terra'] } }
  const w = world(t, [blocked(GAVE_UP)], { mutate })
  const { answer, asked } = await call(w)
  const { result, ran, row } = places(w)
  assert.equal(ran.length, 1)
  assert.deepEqual([result.status, result.pair, result.tried], ['no-candidate', null, [{ pair: ran[0], cause: 'gave-up' }]])
  assert.equal(row.ranOn.harness, 'claude')
  assert.equal(answer, `from Claude\n\nAether: the external attempt on ${said(ran[0])} did not deliver (no-candidate: ${GAVE_UP}); this task ran on Claude haiku high instead.`)
  assert.equal(asked, 1)
})

test('the launch announces the pair that runs when the cheapest one ran out of time lately', async (t) => {
  const w = world(t, [blocked(OUTSIDE)])
  const slow = { harness: 'codex', model: 'gpt-6.1-terra', effort: 'low' }
  markSlow(w.dataDir, slow)
  await call(w)
  const { announced, ran } = places(w)
  assert.notEqual(announced, `${slow.harness}/${slow.model}@${slow.effort}`)
  assert.deepEqual(ran, [announced])
})

test('the launch announces the pair that runs for a task that began before the levels, which has no route', async (t) => {
  const w = world(t, [blocked(OUTSIDE)])
  // The first attempt ran on Claude, with superdelegation off, and was sent back.
  w.settings(false)
  assert.equal((await call(w)).asked, 1)
  const fix = w.spawn([process.execPath, BIN, 'verdict', '--session', SESSION, '--task', TASK, '--verdict', 'fix', '--finding', 'src/new.js:1: missing'])
  assert.equal(JSON.parse(fix.stdout.trim().split('\n').pop()).ok, true, fix.stdout + fix.stderr)
  w.settings(true)
  await call(w)
  const { launch, announced, ran } = places(w)
  assert.equal(launch.route, undefined)
  assert.deepEqual(ran, [announced], 'the launch asked for a pair that edits, as the run does')
})
