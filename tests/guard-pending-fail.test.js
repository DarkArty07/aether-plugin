'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo } = require('./helpers.js')
const { markSession } = require('../plugins/aether/lib/session.js')
const { readPending } = require('../plugins/aether/lib/pending.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')

const PUSH = 'git push origin main'

function leadRepo(t, { marked = true } = {}) {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  const configDir = tempDir(t, 'aether-claude-')
  if (marked) markSession(dataDir, 's1')
  return { ...repo, dataDir, configDir }
}

function guardBash(repo, command, options) {
  const input = JSON.stringify({ session_id: 's1', hook_event_name: 'PreToolUse', cwd: repo.dir, tool_name: 'Bash', tool_input: { command } })
  const result = spawnSync(process.execPath, [path.join(PLUGIN, 'bin', 'aether-guard')], {
    input,
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, AETHER_DATA_DIR: repo.dataDir, CLAUDE_CONFIG_DIR: repo.configDir, ...options },
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  return result
}

function denied(result) {
  if (result.stdout === '') return false
  assert.equal(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision, 'deny')
  return true
}

function reasonOf(result) {
  return JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason
}

function blockPendingWrites(repo) {
  fs.mkdirSync(path.join(repo.dir, '.aether', 'pending.jsonl'), { recursive: true })
}

test('enforce: a push with no grant is denied when .aether/pending.jsonl cannot be written (#220)', (t) => {
  const repo = leadRepo(t)
  blockPendingWrites(repo)
  const r = guardBash(repo, PUSH, { AETHER_IRREVERSIBLE: 'enforce' })
  assert.equal(denied(r), true)
  assert.match(reasonOf(r), /could not write the pending entry.*action stays denied/i)
})

test('log mode: the same failure changes nothing', (t) => {
  const repo = leadRepo(t)
  blockPendingWrites(repo)
  assert.equal(denied(guardBash(repo, PUSH, { AETHER_IRREVERSIBLE: 'log' })), false)
})

test('enforce: an authorized action (grant recorded) is not denied when the list is unwritable', (t) => {
  const repo = leadRepo(t)
  const quote = 'apruebo push a origin main en esta ocasion'
  const folder = path.join(repo.configDir, 'projects', '-home-owner-project')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 's1.jsonl'), JSON.stringify({
    type: 'user',
    isSidechain: false,
    origin: { kind: 'human' },
    timestamp: '2026-10-09T19:32:31.611Z',
    message: { role: 'user', content: quote },
  }) + '\n')
  assert.equal(autonomy.grant(repo.dir, { class: 'push', quote, session: 's1' }, { configDir: repo.configDir }).ok, true)
  blockPendingWrites(repo)
  assert.equal(denied(guardBash(repo, PUSH, { AETHER_IRREVERSIBLE: 'enforce' })), false)
})

test('enforce: a legitimate read is not denied when the list is unwritable', (t) => {
  const repo = leadRepo(t)
  blockPendingWrites(repo)
  assert.equal(denied(guardBash(repo, 'git status', { AETHER_IRREVERSIBLE: 'enforce' })), false)
})

test('a session that is not a Lead session is not denied when the list is unwritable', (t) => {
  const repo = leadRepo(t, { marked: false })
  blockPendingWrites(repo)
  assert.equal(denied(guardBash(repo, PUSH, { AETHER_IRREVERSIBLE: 'enforce' })), false)
})

test('enforce with a writable list: the entry is still recorded and the action denied', (t) => {
  const repo = leadRepo(t)
  assert.equal(denied(guardBash(repo, PUSH, { AETHER_IRREVERSIBLE: 'enforce' })), true)
  const entries = readPending(repo.dir)
  assert.equal(entries.length, 1)
  const { time, ...entry } = entries[0]
  assert.equal(typeof time, 'number')
  assert.deepEqual(entry, { session: 's1', class: 'push', command: PUSH, cwd: repo.dir, mode: 'enforce' })
})

test('enforce: a failure of the exclude file (a directory at .git/info/exclude) also leaves the action denied', (t) => {
  const repo = leadRepo(t)
  const exclude = path.join(repo.dir, '.git', 'info', 'exclude')
  fs.rmSync(exclude, { force: true })
  fs.mkdirSync(exclude, { recursive: true })
  const r = guardBash(repo, PUSH, { AETHER_IRREVERSIBLE: 'enforce' })
  assert.equal(denied(r), true)
  assert.match(reasonOf(r), /could not write the pending entry.*action stays denied/i)
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'pending.jsonl')), false)
})

test('the classes of irreversible actions are the same as before this change', () => {
  assert.deepEqual([...new Set(autonomy.CLASSES)].sort(), ['credentials', 'delete', 'deploy', 'merge-main', 'paid-call', 'publish', 'push', 'skill-install'])
})
