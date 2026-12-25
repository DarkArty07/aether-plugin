'use strict'

// The agy artifact the tests of spec 074 run on, assembled once per test file, and a repository with an isolated
// environment for it. AGY_CONTRACT_ROOT points the contracts at another agy plugin (they were first run against
// aether-agy 67bc838).

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { tempDir, makeRepo } = require('../../../helpers.js')
const { assemble } = require('../../../../scripts/assemble.js')

let built = null
function artifact() {
  if (process.env.AGY_CONTRACT_ROOT) return process.env.AGY_CONTRACT_ROOT
  if (built) return built
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-agy-art-'))
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
  built = path.join(dir, 'aether-agy')
  assemble('agy', built)
  return built
}

function fixture(t, extra = {}) {
  const out = artifact()
  const repo = makeRepo(t)
  const scratch = tempDir(t, 'aether-agy-env-')
  const env = {
    PATH: extra.PATH || process.env.PATH,
    HOME: path.join(scratch, 'home'),
    AETHER_DATA_DIR: path.join(scratch, 'data'),
    AETHER_SHARED_DIR: path.join(scratch, 'shared'),
    AGY_APP_DATA_DIR: path.join(scratch, 'agy'),
    ANTIGRAVITY_CONVERSATION_ID: 'agy-session',
    AETHER_HARNESS: 'agy',
    ...extra,
  }
  fs.mkdirSync(env.HOME, { recursive: true })
  return { out, repo, scratch, env }
}

module.exports = { artifact, fixture }
