'use strict'

// The Codex artifact the tests of spec 074 run on, assembled once per test file, and a repository with an isolated
// environment for it. Its PATH holds only a fake `codex` (and the system tools), so no real CLI is ever called.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDir, makeRepo } = require('../../../helpers.js')
const { assemble } = require('../../../../scripts/assemble.js')
const { fakeCodex } = require('./fake-codex.js')

let built = null
function artifact() {
  if (built) return built
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-codex-art-'))
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
  built = path.join(dir, 'aether-codex')
  assemble('codex', built)
  return built
}

function fixture(t, { binDir, ...extra } = {}) {
  const out = artifact()
  const repo = makeRepo(t)
  const scratch = tempDir(t, 'aether-codex-env-')
  const codex = fakeCodex({ binDir })
  const bwrap = path.join(codex.binDir, 'bwrap')
  if (!fs.existsSync(bwrap)) fs.symlinkSync(execFileSync('/bin/sh', ['-c', 'command -v bwrap'], { encoding: 'utf8' }).trim(), bwrap)
  const env = {
    PATH: codex.binDir,
    HOME: path.join(scratch, 'home'),
    CODEX_HOME: path.join(scratch, 'codex'),
    CODEX_THREAD_ID: 'codex-session',
    AETHER_DATA_DIR: path.join(scratch, 'data'),
    AETHER_SHARED_DIR: path.join(scratch, 'shared'),
    ...extra,
  }
  fs.mkdirSync(env.HOME, { recursive: true })
  return { out, repo, scratch, env, codex }
}

// An MCP tool of the artifact, called as its server calls it.
function mcp(f, options = {}) {
  const { callTool } = require(path.join(f.out, 'lib', 'mcp-tools.js'))
  return (name, args) => callTool(name, args, { env: f.env, cwd: f.repo.dir, pluginRoot: f.out, threadId: 'codex-session', ...options })
}

// A hook event, run as Codex runs it: the command of hooks.json with PLUGIN_ROOT.
function hook(f, event, input = {}, env = {}) {
  const [{ hooks: [{ command }] }] = JSON.parse(fs.readFileSync(path.join(f.out, 'hooks', 'hooks.json'), 'utf8')).hooks[event]
  const stdout = execFileSync('sh', ['-c', command], {
    cwd: f.repo.dir, encoding: 'utf8', env: { ...f.env, PLUGIN_ROOT: f.out, ...env },
    input: JSON.stringify({ hook_event_name: event, session_id: 'codex-session', cwd: f.repo.dir, turn_id: 'turn-1', ...input }),
  })
  return JSON.parse(stdout)
}

// The rollout of the thread, where lib/voice.js and the spend reader look for it. `synthetic`: not recorded.
function rollout(f, meta = {}) {
  const file = path.join(f.env.CODEX_HOME, 'sessions', '2026', '12', '25', 'rollout-2026-12-25T00-00-00-codex-session.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const add = (type, payload) => fs.appendFileSync(file, `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`)
  if (!fs.existsSync(file)) add('session_meta', { id: 'codex-session', synthetic: true, ...meta })
  const message = (role, text) => add('response_item', { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] })
  return { file, add, owner: (text) => message('user', text), model: (text) => message('assistant', text) }
}

module.exports = { artifact, fixture, mcp, hook, rollout }
