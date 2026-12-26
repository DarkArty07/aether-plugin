'use strict'

// A broken seat choice can look like a successful design when the workflow retries with a native agent.
// Check the decision itself on the assembled bin and with an external candidate available.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { makeRepo, runBin, tempDir } = require('./helpers.js')

for (const host of ['agy', 'codex']) {
  test(`${host} design seats use the workflow's native model and effort even with superdelegation off`, (t) => {
    const out = require(`./hosts/fixtures/${host}/artifact.js`).artifact()
    const { roles } = require(path.join(out, 'config', `${host}.json`)).design
    const { chooseSeat } = require(path.join(out, 'lib', 'seats.js'))
    const { pairs } = require(path.join(out, 'lib', 'pairs.js')).loadPairs()
    const lanes = require(path.join(out, 'lib', 'lanes.js'))
    const config = lanes.loadConfig(lanes.CONFIG_FILE)
    const repo = makeRepo(t)
    const env = { AETHER_SUPERDELEGATION: 'off', AETHER_DATA_DIR: tempDir(t) }
    const harnesses = { claude: { installed: true, groups: { claude: { usable: true } } } }

    for (const seat of ['writer', 'judge', 'examiner']) {
      const { model, effort } = roles[seat]
      const reference = `${host}/${model}@${effort}`
      const args = ['seat', seat, '--session', 's1', '--feature', 'specs/001-demo']
      if (seat === 'writer') args.push('--doc', 'spec')
      const result = runBin(path.join(out, 'bin', 'aether-lane'), args, repo.dir, env)
      assert.equal(result.status, 3, result.stdout + result.stderr)
      assert.equal(result.json.unavailable, 'superdelegation-off')
      assert.equal(result.json.decision.reference.id, reference)
      assert.equal(result.json.native.id, reference)

      const chosen = chooseSeat({ config, pairs, seat, harnesses })
      assert.equal(chosen.decision.reference.id, reference)
      assert.equal(chosen.external.harness, 'claude')
      assert.equal(chosen.decision.requested, chosen.decision.reference.intelligence)
    }
  })
}
