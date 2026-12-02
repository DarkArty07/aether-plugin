'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir, PLUGIN } = require('./helpers.js')

const { runWatch, launch, readResult, noticeLine, dismissModel, readDismissed } = require(path.join(PLUGIN, 'lib', 'model-watch.js'))

const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex')

const TABLE = {
  harnesses: {
    agy: { models: ['a1'] },
    grok: { models: ['g1'] },
    codex: { models: ['c1'] },
  },
}

const CONFIG = {
  perHarnessSeconds: 10,
  totalSeconds: 30,
  captureVia: {
    agy: { args: ['models'] },
    grok: { args: ['models'] },
    codex: { file: '~/.codex/models_cache.json' },
    muse: null,
  },
}

test('runWatch records new models and failed harnesses without throwing', async (t) => {
  const dir = tempDir(t)
  const res = await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['agy', 'grok'],
    now: 1700000000000,
    table: TABLE,
    config: CONFIG,
    listModels: async (name) => {
      if (name === 'agy') return { status: 'ok', ids: ['a1', 'a2'] }
      return { status: 'failed', reason: 'cli error' }
    },
  })

  assert.equal(res.harnesses.agy.status, 'ok')
  assert.deepEqual(res.harnesses.agy.new, ['a2'])
  assert.equal(res.harnesses.grok.status, 'failed')
  assert.equal(res.harnesses.grok.reason, 'cli error')

  const saved = readResult(dir)
  assert.deepEqual(saved, res)
})

test('runWatch runs at most once per calendar day unless force is true', async (t) => {
  const dir = tempDir(t)
  let calls = 0
  const listModels = async () => {
    calls += 1
    return { status: 'ok', ids: ['a1'] }
  }
  const day1 = new Date(2026, 10, 16, 10, 0, 0).getTime()
  const day1Later = new Date(2026, 10, 16, 18, 0, 0).getTime()

  await runWatch({ dataDir: dir, mainRoot: dir, harnesses: ['agy'], now: day1, table: TABLE, config: CONFIG, listModels })
  assert.equal(calls, 1)

  await runWatch({ dataDir: dir, mainRoot: dir, harnesses: ['agy'], now: day1Later, table: TABLE, config: CONFIG, listModels })
  assert.equal(calls, 1)

  await runWatch({ dataDir: dir, mainRoot: dir, harnesses: ['agy'], now: day1Later, force: true, table: TABLE, config: CONFIG, listModels })
  assert.equal(calls, 2)
})

test('runWatch cuts remaining harnesses with skipped total-timeout when totalSeconds is exhausted', async (t) => {
  const dir = tempDir(t)
  const slowConfig = { ...CONFIG, totalSeconds: 0.03 }
  const res = await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['agy', 'grok', 'codex'],
    now: 1700000000000,
    table: TABLE,
    config: slowConfig,
    listModels: async (name) => {
      await new Promise((r) => setTimeout(r, 40))
      return { status: 'ok', ids: [name] }
    },
  })

  assert.equal(res.harnesses.agy.status, 'ok')
  assert.equal(res.harnesses.grok.skipped, 'total-timeout')
  assert.equal(res.harnesses.codex.skipped, 'total-timeout')
})

test('runWatch only reads intersection with captureVia (ignores claude and cursor)', async (t) => {
  const dir = tempDir(t)
  const seen = []
  await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['claude', 'cursor', 'agy'],
    now: 1700000000000,
    table: TABLE,
    config: CONFIG,
    listModels: async (name) => {
      seen.push(name)
      return { status: 'ok', ids: ['a1'] }
    },
  })
  assert.deepEqual(seen, ['agy'])
})

test('launch respects isLead, stamp, and swallows spawn errors', (t) => {
  const dir = tempDir(t)
  let spawns = 0
  let unrefCalled = false
  let spawnOpts = null
  const fakeSpawn = (_cmd, _args, opts) => {
    spawns += 1
    spawnOpts = opts
    return {
      on: () => {},
      unref: () => { unrefCalled = true },
    }
  }

  launch({ dataDir: dir, mainRoot: dir, isLead: false, harnesses: ['agy'], spawn: fakeSpawn, config: CONFIG })
  assert.equal(spawns, 0)

  const today = Date.now()
  fs.mkdirSync(path.join(dir, 'model-watch'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'model-watch', 'stamp.json'), JSON.stringify({ at: today }))
  launch({ dataDir: dir, mainRoot: dir, isLead: true, harnesses: ['agy'], spawn: fakeSpawn, config: CONFIG, now: today })
  assert.equal(spawns, 0)

  const yesterday = today - 2 * 24 * 60 * 60 * 1000
  fs.writeFileSync(path.join(dir, 'model-watch', 'stamp.json'), JSON.stringify({ at: yesterday }))
  launch({ dataDir: dir, mainRoot: dir, isLead: true, harnesses: ['agy'], spawn: fakeSpawn, config: CONFIG, now: today })
  assert.equal(spawns, 1)
  assert.equal(spawnOpts.detached, true)
  assert.equal(spawnOpts.stdio, 'ignore')
  assert.equal(unrefCalled, true)

  assert.doesNotThrow(() => {
    launch({
      dataDir: dir,
      mainRoot: dir,
      isLead: true,
      harnesses: ['agy'],
      spawn: () => { throw new Error('spawn failed') },
      config: CONFIG,
      now: today,
    })
  })
})

// A fixture table: the shipped one changes with every model, so the notice tests never read it.
const NOTICE_TABLE = { harnesses: { grok: { models: ['c'] }, agy: { models: ['a1'] } } }

test('noticeLine names the pending models, groups the efforts, keeps the 400 char cap and ends with the dismiss command', async (t) => {
  assert.equal(noticeLine(null, { table: NOTICE_TABLE }), null)
  assert.equal(noticeLine({ at: 1, harnesses: { grok: { status: 'ok', new: [], retired: [] } } }, { table: NOTICE_TABLE }), null)

  const one = { at: 1, harnesses: { grok: { status: 'ok', new: ['a', 'b'], retired: ['c'] } } }
  assert.equal(
    noticeLine(one, { table: NOTICE_TABLE }),
    'Aether: new models in grok: a, b; retired models in grok: c. Dismiss: aether-observe models-dismiss grok a.',
  )
  assert.equal(
    noticeLine(one, { table: NOTICE_TABLE, env: { LANG: 'es_ES.UTF-8' } }),
    'Aether: modelos nuevos en grok: a, b; modelos retirados en grok: c. Descartar: aether-observe models-dismiss grok a.',
  )

  const efforts = {
    at: 1,
    harnesses: {
      agy: { status: 'ok', new: ['gemini-4-neon-xhigh', 'gemini-4-neon-low', 'gemini-4-neon-high', 'gemini-4-neon-medium'], retired: [], listed: ['a1', 'gemini-4-neon-xhigh', 'gemini-4-neon-low', 'gemini-4-neon-high', 'gemini-4-neon-medium'] },
    },
  }
  assert.equal(
    noticeLine(efforts, { table: NOTICE_TABLE }),
    'Aether: new models in agy: gemini-4-neon (low, medium, high, xhigh). Dismiss: aether-observe models-dismiss agy gemini-4-neon.',
  )

  const hugeIds = Array.from({ length: 60 }, (_, i) => `very-long-model-name-${String(i).padStart(3, '0')}`)
  const hugeLine = noticeLine({ at: 1, harnesses: { grok: { status: 'ok', new: hugeIds, retired: [] } } }, { table: NOTICE_TABLE })
  assert.ok(hugeLine.length <= 400, `length was ${hugeLine.length}`)
  assert.match(hugeLine, /and \d+ more\. Dismiss: aether-observe models-dismiss grok very-long-model-name-000\.$/)
})

test('a pending model repeats on every reading until the table gains it or it is dismissed', async (t) => {
  const dir = tempDir(t)
  const day1 = new Date(2026, 10, 16, 10, 0, 0).getTime()
  const day2 = new Date(2026, 10, 17, 10, 0, 0).getTime()
  const table = { harnesses: { grok: { models: ['g1'] } } }
  const listModels = async () => ({ status: 'ok', ids: ['g1', 'g2'] })
  await runWatch({ dataDir: dir, mainRoot: dir, harnesses: ['grok'], now: day1, table, config: CONFIG, listModels })
  assert.equal(noticeLine(readResult(dir), { table, dismissed: readDismissed(dir) }), 'Aether: new models in grok: g2. Dismiss: aether-observe models-dismiss grok g2.')

  // The next day's reading still lists g2 and the table still does not know it: the notice is still pending.
  await runWatch({ dataDir: dir, mainRoot: dir, harnesses: ['grok'], now: day2, table, config: CONFIG, listModels })
  assert.match(noticeLine(readResult(dir), { table, dismissed: readDismissed(dir) }), /new models in grok: g2/)

  // The table gains g2 (the reading does not change): nothing is pending any more.
  const gained = { harnesses: { grok: { models: ['g1', 'g2'] } } }
  assert.equal(noticeLine(readResult(dir), { table: gained, dismissed: readDismissed(dir) }), null)
})

test('R8: runWatch, noticeLine, and markNoticed never modify pairs.json, prices.json, or harness-models.json', async (t) => {
  const dir = tempDir(t)
  const files = [
    path.join(PLUGIN, 'config', 'pairs.json'),
    path.join(PLUGIN, 'config', 'prices.json'),
    path.join(PLUGIN, 'config', 'models', 'harness-models.json'),
  ]
  const before = files.map(sha1)

  await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['grok'],
    now: Date.now(),
    listModels: async () => ({ status: 'ok', ids: ['grok-4.7', 'grok-new'] }),
  })
  noticeLine(readResult(dir))

  const after = files.map(sha1)
  assert.deepEqual(after, before)
})

test('R15: muse is read last and never affects another harness', async (t) => {
  const dir = tempDir(t)
  const seen = []
  const res = await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['muse', 'grok', 'agy'],
    now: 1700000000000,
    table: TABLE,
    config: CONFIG,
    listModels: async (name) => {
      seen.push(name)
      return { status: 'ok', ids: name === 'agy' ? ['a1'] : name === 'grok' ? ['g1'] : ['m1'] }
    },
  })
  assert.deepEqual(seen, ['grok', 'agy', 'muse'])
  assert.equal(res.harnesses.muse.status, 'ok')
  assert.equal(res.harnesses.grok.status, 'ok')
  assert.equal(res.harnesses.agy.status, 'ok')
})

test('R15: a failed, timed-out or missing muse leaves the other harnesses ok and the grok notice intact', async (t) => {
  for (const museRes of [{ status: 'timeout' }, { status: 'failed', reason: 'x' }, { status: 'not-installed' }]) {
    const dir = tempDir(t)
    const res = await runWatch({
      dataDir: dir,
      mainRoot: dir,
      harnesses: ['muse', 'grok', 'agy'],
      now: 1700000000000,
      table: TABLE,
      config: CONFIG,
      listModels: async (name) => {
        if (name === 'muse') return museRes
        if (name === 'agy') return { status: 'ok', ids: ['a1'] }
        return { status: 'ok', ids: ['g1', 'g2'] }
      },
    })
    assert.equal(res.harnesses.muse.status, museRes.status, JSON.stringify(museRes))
    assert.equal(res.harnesses.grok.status, 'ok', JSON.stringify(museRes))
    assert.equal(res.harnesses.agy.status, 'ok', JSON.stringify(museRes))
    assert.deepEqual(res.harnesses.grok.new, ['g2'], JSON.stringify(museRes))
    assert.ok(noticeLine(res, { table: TABLE }).includes('new models in grok: g2'), JSON.stringify(museRes))
  }
})

test('R15: with totalSeconds exhausted by grok, muse is skipped and never called', async (t) => {
  const dir = tempDir(t)
  let museCalls = 0
  const res = await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['muse', 'grok'],
    now: 1700000000000,
    table: TABLE,
    config: { ...CONFIG, totalSeconds: 0.3 },
    listModels: async (name) => {
      if (name === 'muse') {
        museCalls += 1
        return { status: 'ok', ids: ['m1'] }
      }
      await new Promise((r) => setTimeout(r, 400))
      return { status: 'ok', ids: ['g1'] }
    },
  })
  assert.equal(res.harnesses.grok.status, 'ok')
  assert.equal(res.harnesses.muse.skipped, 'total-timeout')
  assert.equal(museCalls, 0)
})

test('R16: a muse difference names the new and the retired ids', async (t) => {
  const dir = tempDir(t)
  const table = { harnesses: { muse: { models: ['muse-wonder-1.0', 'muse-spark-1.2'] } } }
  const res = await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['muse'],
    now: 1700000000000,
    table,
    config: CONFIG,
    listModels: async () => ({ status: 'ok', ids: ['muse-wonder-1.0', 'muse-ember-1.0'] }),
  })
  assert.equal(res.harnesses.muse.status, 'ok')
  assert.deepEqual(res.harnesses.muse.new, ['muse-ember-1.0'])
  assert.deepEqual(res.harnesses.muse.retired, ['muse-spark-1.2'])
  const line = noticeLine(res, { table })
  assert.ok(line.includes('muse-ember-1.0') && line.includes('muse-spark-1.2'), line)
})

test('R27: runWatch with muse over the real tree never modifies pairs, prices or harness-models', async (t) => {
  const dir = tempDir(t)
  const files = [
    path.join(PLUGIN, 'config', 'pairs.json'),
    path.join(PLUGIN, 'config', 'prices.json'),
    path.join(PLUGIN, 'config', 'models', 'harness-models.json'),
  ]
  const before = files.map(sha1)

  await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['muse', 'grok'],
    now: Date.now(),
    listModels: async () => ({ status: 'ok', ids: ['m1'] }),
  })

  assert.deepEqual(files.map(sha1), before)
})

test('aether-observe models-read worker exits 0 and writes result.json', (t) => {
  const dir = tempDir(t)
  const binDir = tempDir(t)
  const fakeAgy = path.join(binDir, 'agy')
  fs.writeFileSync(fakeAgy, '#!/bin/sh\necho "m1"\n')
  fs.chmodSync(fakeAgy, 0o755)
  const fakeMuse = path.join(binDir, 'muse')
  fs.writeFileSync(fakeMuse, '#!/bin/sh\nexit 1\n')
  fs.chmodSync(fakeMuse, 0o755)

  const bin = path.join(PLUGIN, 'bin', 'aether-observe')
  const r = spawnSync('node', [bin, 'models-read'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH}`,
      AETHER_DATA_DIR: dir,
      AETHER_LANE_HARNESSES: 'agy,muse',
    },
    // Generous: the worker boots node and two fakes, which is slow on a loaded box.
    timeout: 15000,
  })
  assert.equal(r.status, 0)
  const parsed = JSON.parse(r.stdout.trim())
  assert.equal(parsed.harnesses.agy.status, 'ok')
  assert.deepEqual(parsed.harnesses.agy.new, ['m1'])
  assert.equal(parsed.harnesses.muse.status, 'failed', 'the fake muse exits before it answers initialize')
})

test('runWatch with real listModels kills hanging child on totalSeconds and skips remaining', async (t) => {
  const dir = tempDir(t)
  const binDir = tempDir(t)
  const fakeAgy = path.join(binDir, 'agy')
  fs.writeFileSync(fakeAgy, '#!/bin/sh\nsleep 30\n')
  fs.chmodSync(fakeAgy, 0o755)
  const fakeGrok = path.join(binDir, 'grok')
  fs.writeFileSync(fakeGrok, '#!/bin/sh\necho "g1"\n')
  fs.chmodSync(fakeGrok, 0o755)

  const started = Date.now()
  const res = await runWatch({
    dataDir: dir,
    mainRoot: dir,
    harnesses: ['agy', 'grok'],
    now: 1700000000000,
    table: TABLE,
    config: {
      perHarnessSeconds: 0.5,
      totalSeconds: 0.12,
      captureVia: {
        agy: { args: ['models'] },
        grok: { args: ['models'] },
      },
    },
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
  })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 2000, `runWatch took too long: ${elapsed}ms`)
  assert.equal(res.harnesses.agy.status, 'timeout')
  assert.equal(res.harnesses.grok.skipped, 'total-timeout')
})
