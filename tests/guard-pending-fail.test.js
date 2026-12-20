'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo } = require('./helpers.js')
const { markSession } = require('../plugins/aether/lib/session.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')

function leadRepo(t) {
  const repo = makeRepo(t)
  repo.data = tempDir(t)
  repo.config = tempDir(t)
  markSession(repo.data, 's1')
  return repo
}
function guardBash(repo, command, extra = {}) {
  const input = JSON.stringify({ session_id: 's1', hook_event_name: 'PreToolUse', cwd: repo.dir, tool_name: 'Bash', tool_input: { command } })
  const r = spawnSync(process.execPath, [path.join(PLUGIN, 'bin', 'aether-guard')], { input, encoding: 'utf8', timeout: 5000, env: { ...process.env, AETHER_DATA_DIR: repo.data, CLAUDE_CONFIG_DIR: repo.config, ...extra } })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout ? JSON.parse(r.stdout) : null
}
const denied = (r) => r?.hookSpecificOutput?.permissionDecision === 'deny'
const reasonOf = (r) => r?.hookSpecificOutput?.permissionDecisionReason || ''
function unwritable(repo) { fs.mkdirSync(path.join(repo.dir, '.aether', 'pending.jsonl'), { recursive: true }) }
test('enforce: a push with no grant is denied when .aether/pending.jsonl cannot be written (#220)', (t) => {
  const repo = leadRepo(t); unwritable(repo)
  const r = guardBash(repo, 'git push origin main', { AETHER_IRREVERSIBLE: 'enforce' })
  assert.equal(denied(r), true); assert.match(reasonOf(r), /pending/i)
})
test('log mode: the same failure changes nothing', (t) => {
  const repo = leadRepo(t); unwritable(repo)
  assert.equal(guardBash(repo, 'git push origin main', { AETHER_IRREVERSIBLE: 'log' }), null)
})
test('enforce: an authorized action (grant recorded) is not denied when the list is unwritable', (t) => {
  const repo = leadRepo(t)
  const quote = 'I authorize git push for this session'
  const projects = path.join(repo.config, 'projects', 'fixture')
  fs.mkdirSync(projects, { recursive: true })
  fs.writeFileSync(path.join(projects, 's1.jsonl'), JSON.stringify({ type: 'user', isSidechain: false, origin: { kind: 'human' }, timestamp: '2026-10-09T19:32:31.611Z', message: { role: 'user', content: quote } }) + '\n')
  assert.equal(autonomy.grant(repo.dir, { class: 'push', quote, session: 's1' }, { configDir: repo.config }).ok, true)
  unwritable(repo)
  assert.notEqual(denied(guardBash(repo, 'git push origin main', { AETHER_IRREVERSIBLE: 'enforce' })), true)
})
test('enforce: a legitimate read is not denied when the list is unwritable', (t) => {
  const repo = leadRepo(t); unwritable(repo)
  assert.notEqual(denied(guardBash(repo, 'git status', { AETHER_IRREVERSIBLE: 'enforce' })), true)
})
test('a session that is not a Lead session is not denied when the list is unwritable', (t) => {
  const repo = leadRepo(t); unwritable(repo); repo.data = tempDir(t)
  assert.notEqual(denied(guardBash(repo, 'git push origin main', { AETHER_IRREVERSIBLE: 'enforce' })), true)
})
test('enforce with a writable list: the entry is still recorded and the action denied', (t) => {
  const repo = leadRepo(t)
  assert.equal(denied(guardBash(repo, 'git push origin main', { AETHER_IRREVERSIBLE: 'enforce' })), true)
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo.dir, '.aether', 'pending.jsonl'), 'utf8')).class, 'push')
})
test('enforce: a failure of the exclude file (a directory at .git/info/exclude) also leaves the action denied', (t) => {
  const repo = leadRepo(t); const exclude = path.join(repo.dir, '.git', 'info', 'exclude')
  fs.unlinkSync(exclude); fs.mkdirSync(exclude)
  assert.equal(denied(guardBash(repo, 'git push origin main', { AETHER_IRREVERSIBLE: 'enforce' })), true)
})
test('the classes of irreversible actions are the same as before this change', () => {
  assert.deepEqual([...new Set(autonomy.CLASSES)].sort(), ['credentials', 'delete', 'deploy', 'merge-main', 'paid-call', 'publish', 'push', 'skill-install'])
})
