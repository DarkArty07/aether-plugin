'use strict'

// The Codex hook introduced in 2.0 records the session and the thread's project in the host data
// directory. The earlier skill recorded a single file in the checkout. Never mix the two formats.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { bootstrapParts } = require('../../plugins/aether/lib/session-start')

const usesHooks = root => !!root && fs.existsSync(path.join(root, 'lib/codex-hooks.js'))

function read(file) {
  try {
    if (fs.realpathSync(file) !== file || !fs.statSync(file).isFile()) return null
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) { return err.code === 'ENOENT' ? undefined : null }
}

function codexMarker(thread, { cwd, env, plugin, codexHooks }) {
  if (typeof thread !== 'string' || !/^[\w-]{1,128}$/.test(thread)) return { bound: false }
  const data = env.AETHER_DATA_DIR || path.join(env.CODEX_HOME, 'aether')
  const legacy = read(path.join(cwd, '.aether/codex/sessions', thread + '.json'))
  const mark = read(path.join(data, 'sessions', thread + '.json'))
  const record = read(path.join(data, 'codex-threads', thread + '.json'))
  if (legacy !== undefined) {
    if (codexHooks || usesHooks(plugin) || mark !== undefined || record !== undefined || !legacy) return { bound: false }
    const bound = !env.AETHER_SHARED_DIR || (legacy.worktree === cwd && legacy.shared === env.AETHER_SHARED_DIR)
    return { thread: legacy.thread, harness: legacy.harness, active: bound && legacy.active === true, bound }
  }
  if (mark === undefined && record === undefined) return undefined
  if (!mark || mark.session !== thread || mark.repo !== cwd || mark.mixedRelease ||
      record?.session !== thread || record.cwd !== cwd || !/^\d+\.\d+\.\d+$/.test(mark.plugin)) return { bound: false }

  // In a benchmark the verified package is already known. A blind matrix keeps its own private profile.
  const root = plugin || path.join(env.CODEX_HOME, 'plugins/cache/aether-local/aether-codex', mark.plugin)
  const manifest = read(path.join(root, '.codex-plugin/plugin.json'))
  if (!usesHooks(root) || manifest?.name !== 'aether-codex' || manifest.version !== mark.plugin) return { bound: false }
  const text = bootstrapParts(root).map(p => p.context).join('')
  const active = mark.bootstrap === createHash('sha256').update(text).digest('hex')
  return { thread: record.session, harness: 'codex', active, bound: active, hook: true }
}

module.exports = { usesHooks, codexMarker }
