'use strict'

// Spec 048 B4: the daily reader opens one issue per new base model on the plugin's own repository, only with autoissue on in the
// development installation. Every case runs a fake gh placed first on PATH and a fake agy that lists fixture ids: no test reaches
// GitHub or a model.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir, PLUGIN } = require('./helpers.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-observe')
const { fileModelIssues, markerOf } = require(path.join(PLUGIN, 'lib', 'observe-issue.js'))
const { dismissModel } = require(path.join(PLUGIN, 'lib', 'model-watch.js'))

// Fixture ids: no shipped table names them, so each is pending for the reader.
const LISTED = ['zzz-neon-low', 'zzz-neon-high']
const REPO = 'DarkArty07/aether-plugin'

const GH_SCRIPT = `#!/bin/sh
DIR="$FAKE_GH_DIR"
echo "CALL $*" >> "$DIR/calls.log"
case "$1 $2" in
  "issue list")
    if [ -f "$DIR/list.json" ]; then cat "$DIR/list.json"; else echo '[]'; fi
    exit 0 ;;
  "issue create")
    n=0
    [ -f "$DIR/count" ] && n=$(cat "$DIR/count")
    n=$((n + 1))
    echo $n > "$DIR/count"
    cat > "$DIR/body-$n.md"
    echo "https://github.com/${REPO}/issues/$((100 + n))"
    exit 0 ;;
  "label create") exit 0 ;;
  *) exit 2 ;;
esac
`

const FAKE_AGY = `#!/bin/sh
for id in ${LISTED.join(' ')}; do echo "$id"; done
`

// A fake gh (and agy) on a PATH of their own. `list` is the issue list the test answers; `failGh` makes every gh exit 1.
function fakes(t, { list, failGh = false } = {}) {
  const state = tempDir(t, 'aether-gh-state-')
  const bindir = tempDir(t, 'aether-gh-bin-')
  fs.writeFileSync(path.join(bindir, 'gh'), failGh ? '#!/bin/sh\nexit 1\n' : GH_SCRIPT)
  fs.writeFileSync(path.join(bindir, 'agy'), FAKE_AGY)
  fs.chmodSync(path.join(bindir, 'gh'), 0o755)
  fs.chmodSync(path.join(bindir, 'agy'), 0o755)
  if (list !== undefined) fs.writeFileSync(path.join(state, 'list.json'), JSON.stringify(list))
  const calls = () => (fs.existsSync(path.join(state, 'calls.log')) ? fs.readFileSync(path.join(state, 'calls.log'), 'utf8').trim().split('\n') : [])
  const creates = () => calls().filter((line) => line.startsWith('CALL issue create'))
  const bodies = () => fs.readdirSync(state).filter((f) => /^body-\d+\.md$/.test(f)).sort().map((f) => fs.readFileSync(path.join(state, f), 'utf8'))
  return { state, bindir, calls, creates, bodies, path: `${bindir}${path.delimiter}${process.env.PATH}` }
}

// The models-read worker, one run: the fake agy lists LISTED, the data dir is dataDir, the gate is the given environment.
function reader(dataDir, fake, env = {}) {
  const r = spawnSync('node', [BIN, 'models-read'], {
    encoding: 'utf8',
    timeout: 20000,
    env: {
      ...process.env,
      PATH: fake.path,
      AETHER_DATA_DIR: dataDir,
      AETHER_LANE_HARNESSES: 'agy',
      FAKE_GH_DIR: fake.state,
      AETHER_OBSERVE: 'dev',
      AETHER_AUTOISSUE: 'on',
      ...env,
    },
  })
  let json = null
  try {
    json = JSON.parse(r.stdout.trim())
  } catch {}
  return { status: r.status, json, stderr: r.stderr }
}

// A new day for the daily reader: the stamp is removed, as the next day's run finds it.
function nextDay(dataDir) {
  fs.rmSync(path.join(dataDir, 'model-watch', 'stamp.json'), { force: true })
}

test('autoissue on: one issue for the base model, not one per effort, with its evidence and the dismiss command', (t) => {
  const dir = tempDir(t)
  const fake = fakes(t, { list: [] })
  const r = reader(dir, fake)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.harnesses.agy.status, 'ok')
  assert.equal(r.json.issues.created, 1)
  assert.equal(fake.creates().length, 1)
  assert.ok(fake.calls().some((line) => line.startsWith('CALL label create aether-observe')))
  const body = fake.bodies()[0]
  assert.ok(body.includes('Versión del harness: no leída'), body)
  assert.ok(body.includes('zzz-neon-low, zzz-neon-high'), body)
  assert.ok(body.includes('aether-observe models-dismiss agy zzz-neon'), body)
  assert.ok(body.includes(markerOf('model:agy:zzz-neon')), body)
  assert.ok(fake.calls().some((line) => line.includes('Modelo nuevo en agy: zzz-neon')), 'the title names the base model')
  assert.ok(fake.calls().some((line) => line.includes('--label aether-observe')))
  const ledger = JSON.parse(fs.readFileSync(path.join(dir, 'observe', 'issues-filed.json'), 'utf8'))
  assert.equal(ledger['model:agy:zzz-neon'].number, 101)
})

test('the next day the same model gets no second issue', (t) => {
  const dir = tempDir(t)
  const fake = fakes(t, { list: [] })
  assert.equal(reader(dir, fake).json.issues.created, 1)
  nextDay(dir)
  const again = reader(dir, fake)
  assert.equal(again.status, 0, again.stderr)
  assert.equal(again.json.issues.created, 0)
  assert.equal(again.json.issues.skipped, 1)
  assert.equal(fake.creates().length, 1, 'still one create in total')
})

test('a model with a marked issue already, open or closed, is found and not filed again', (t) => {
  for (const state of ['OPEN', 'CLOSED']) {
    const dir = tempDir(t)
    const existing = { number: 7, state, url: `https://github.com/${REPO}/issues/7`, body: `old text\n${markerOf('model:agy:zzz-neon')}\n` }
    const fake = fakes(t, { list: [existing] })
    const r = reader(dir, fake)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.json.issues.created, 0, state)
    assert.equal(r.json.issues.found, 1, state)
    assert.equal(fake.creates().length, 0, state)
    const ledger = JSON.parse(fs.readFileSync(path.join(dir, 'observe', 'issues-filed.json'), 'utf8'))
    assert.equal(ledger['model:agy:zzz-neon'].via, 'found')
  }
})

test('autoissue off in the standard installation: no gh call and no issue key', (t) => {
  const dir = tempDir(t)
  const fake = fakes(t, { list: [] })
  const r = reader(dir, fake, { AETHER_OBSERVE: 'standard', AETHER_AUTOISSUE: '' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.harnesses.agy.status, 'ok')
  assert.equal(r.json.issues, undefined)
  assert.equal(fake.calls().length, 0, 'gh was never called')
})

test('autoissue switched off in the development installation files nothing', (t) => {
  const dir = tempDir(t)
  const fake = fakes(t, { list: [] })
  const r = reader(dir, fake, { AETHER_AUTOISSUE: 'off' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fake.calls().length, 0)
})

test('a gh that fails never breaks the reading', (t) => {
  const dir = tempDir(t)
  const fake = fakes(t, { failGh: true })
  const r = reader(dir, fake)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.harnesses.agy.status, 'ok', 'the reading is still written')
  assert.equal(r.json.issues.error, 'gh-unavailable')
  assert.ok(fs.existsSync(path.join(dir, 'model-watch', 'result.json')))
})

test('a dismissed model opens no issue', (t) => {
  const dir = tempDir(t)
  dismissModel(dir, { harness: 'agy', model: 'zzz-neon' })
  const fake = fakes(t, { list: [] })
  const r = reader(dir, fake)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.issues.created, 0)
  assert.equal(fake.creates().length, 0)
})

test('fileModelIssues: one issue per new base model, and retired models open none', (t) => {
  const dir = tempDir(t)
  const fake = fakes(t, { list: [] })
  const env = { PATH: fake.path, FAKE_GH_DIR: fake.state, AETHER_OBSERVE: 'dev', AETHER_AUTOISSUE: 'on' }
  const pending = [
    { harness: 'agy', kind: 'new', id: 'zzz-neon-low' },
    { harness: 'agy', kind: 'new', id: 'zzz-neon-high' },
    { harness: 'agy', kind: 'retired', id: 'zzz-old-1' },
  ]
  const first = fileModelIssues({ dataDir: dir, env, now: Date.UTC(2026, 11, 1), pending, readings: {} })
  assert.equal(first.created, 1)
  assert.equal(fake.creates().length, 1, 'the two efforts make one issue, the retired model none')
  const second = fileModelIssues({ dataDir: dir, env, now: Date.UTC(2026, 11, 2), pending, readings: {} })
  assert.equal(second.created, 0)
  assert.equal(fake.creates().length, 1)
})
