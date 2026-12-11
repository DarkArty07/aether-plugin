'use strict'

// R14: the Muse reader speaks JSON-RPC 2.0 over `muse serve` with the
// read-only flags, asks initialize, initialized and model/list and nothing
// else, and never leaves a process behind. Every test uses a fake `muse`
// executable put first on PATH (tests/muse-fake.js); the real `muse` is never called.

const test = require('node:test')
const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const path = require('node:path')
const { tempDir, PLUGIN } = require('./helpers.js')
const { fakeMuse } = require('./muse-fake.js')

const { listMuseModels } = require(path.join(PLUGIN, 'lib', 'muse-models.js'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function assertGone(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0, `expected a pid, got ${pid}`)
  const deadline = Date.now() + 3000
  for (;;) {
    let alive = true
    try {
      process.kill(pid, 0)
    } catch (err) {
      if (err && err.code === 'ESRCH') alive = false
      else alive = false
    }
    if (!alive) return
    if (Date.now() > deadline) assert.fail(`process ${pid} still alive`)
    await sleep(25)
  }
}

// Starts the fake by itself and sends it SIGTERM, so the SIGKILL test below really needs SIGKILL.
async function assertIgnoresTerm(w) {
  const probe = childProcess.spawn(w.file, ['serve'], { env: w.env, stdio: 'ignore' })
  try {
    const deadline = Date.now() + 3000
    while (!(w.pid() > 0) && Date.now() < deadline) await sleep(25)
    assert.equal(w.pid(), probe.pid, 'the fake wrote its pid')
    process.kill(probe.pid, 'SIGTERM')
    await sleep(200)
    assert.equal(probe.signalCode, null, 'the fake survives SIGTERM')
    assert.equal(probe.exitCode, null, 'the fake survives SIGTERM')
  } finally {
    probe.kill('SIGKILL')
  }
}

test('R14: the reader asks initialize, initialized and model/list and nothing else, with the read-only flags', async (t) => {
  const w = fakeMuse(t, 'ok')
  const res = await listMuseModels({ env: w.env, timeoutMs: 5000 })
  assert.deepEqual(res, { status: 'ok', ids: ['muse-wonder-1.0', 'muse-ember-1.0'] })
  assert.deepEqual(w.methods(), ['initialize', 'initialized', 'model/list'])
  assert.deepEqual(w.argv(), ['serve', '--no-session-log', '--disable-shell', '--disable-write'])
  await assertGone(w.pid()) // the process is closed after the reply
})

test('R14: it keeps the id key as a fallback and the order given', async (t) => {
  const w = fakeMuse(t, 'fallback')
  const res = await listMuseModels({ env: w.env, timeoutMs: 5000 })
  assert.deepEqual(res, { status: 'ok', ids: ['second', 'first', 'third'] })
  assert.deepEqual(w.methods(), ['initialize', 'initialized', 'model/list'])
  await assertGone(w.pid())
})

test('R14: a server that never answers is cut at the limit and its process is gone', async (t) => {
  const w = fakeMuse(t, 'hang')
  const started = Date.now()
  const res = await listMuseModels({ env: w.env, timeoutMs: 300 })
  assert.equal(res.status, 'timeout')
  assert.ok(Date.now() - started < 3000)
  await assertGone(w.pid())
})

test('R14: a server that never answers and ignores SIGTERM is killed at the limit and its process is gone', async (t) => {
  const w = fakeMuse(t, 'stubborn')
  await assertIgnoresTerm(w)
  const res = await listMuseModels({ env: w.env, timeoutMs: 300 })
  assert.equal(res.status, 'timeout')
  await assertGone(w.pid())
})

test('R14: exit 1, an error reply, an empty list and a garbage line are failed with a reason', async (t) => {
  for (const mode of ['exit1', 'error', 'empty', 'noarray', 'garbage']) {
    const w = fakeMuse(t, mode)
    const res = await listMuseModels({ env: w.env, timeoutMs: 3000 })
    assert.equal(res.status, 'failed', mode)
    assert.ok(typeof res.reason === 'string' && res.reason.length > 0, `${mode} has a reason`)
    const pid = w.pid()
    if (pid !== null) await assertGone(pid)
  }
})

test('R14: a PATH with no muse is not-installed', async (t) => {
  const empty = tempDir(t, 'aether-empty-path-')
  const res = await listMuseModels({ env: { ...process.env, PATH: empty }, timeoutMs: 3000 })
  assert.equal(res.status, 'not-installed')
  assert.ok(res.reason.includes('not found on PATH'), res.reason)
})
