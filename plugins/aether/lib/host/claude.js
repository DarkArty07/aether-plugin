'use strict'

// The host port of Claude Code: exactly what the libs did before the port existed (spec 074 R18). It imports no lib
// that reaches lib/git.js, because lib/git.js loads the port.
// Family: host.

const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { ADAPTER_NAMES } = require('../harness/index.js')
const { safeRealpath, toId } = require('./paths.js')

// The plugin's data folder: the installed release's when the plugin runs from the plugin cache, else the
// development tree's. AETHER_DATA_DIR is the core's override and is read before the port (lib/run.js).
function dataDir(env = process.env, root = path.join(__dirname, '..', '..')) {
  const configDir = (env && env.CLAUDE_CONFIG_DIR) || path.join(os.homedir(), '.claude')
  const pluginsRoot = (env && env.CLAUDE_CODE_PLUGIN_CACHE_DIR) || path.join(configDir, 'plugins')

  const realPluginsRoot = safeRealpath(pluginsRoot)
  const realPluginRoot = safeRealpath(root)
  const cacheDir = path.join(realPluginsRoot, 'cache')
  const rel = path.relative(cacheDir, realPluginRoot)

  let id = toId('aether@inline')
  if (!rel.startsWith('..') && !path.isAbsolute(rel) && rel !== '') {
    const parts = rel.split(path.sep)
    if (parts.length === 3 && parts.every((p) => p && p !== '.' && p !== '..')) {
      const [marketplace, plugin] = parts
      id = toId(`${plugin}@${marketplace}`)
    }
  }

  return path.join(pluginsRoot, 'data', id)
}

const sessionId = (env = process.env, hookInput = null) => (hookInput && hookInput.session_id) || (env && env.CLAUDE_CODE_SESSION_ID) || null

// The configuration no agent writes (spec 030 R21): `text` judges a path by its text when git cannot classify it,
// `command` finds it in a shell command, and `isConfig` judges it with the path classifier lib/guard.js lends
// (lib/tree-paths.js asks git), which throws when the repository is unreadable.
const PROTECTED = Object.freeze({
  text: /(^|\/)\.claude\/(settings\.json|settings\.local\.json|hooks(\/|$))/,
  command: /(?:^|[\s'"`;|&()=,<>])((?:[^\s'"`;|&()=,<>]+\/)?\.claude\/(?:settings\.json|settings\.local\.json|hooks(?:\/[^\s'"`;|&()<>]*)?))(?=$|[\s'"`;|&()=,<>])/,
  isConfig(target, base, classify) {
    const found = classify(target, { cwd: base })
    return Boolean(found && found.kind === 'config')
  },
})

module.exports = {
  id: 'claude',
  productName: 'Claude Code',
  nativePlanApproval: true,
  dataDir,
  sessionId,
  transcriptHarness: 'claude',
  protectedPaths: () => PROTECTED,
  hookInput: (raw) => JSON.parse(raw),
  // What a PreToolUse hook prints for a decision of lib/guard.js; null allows the call, and nothing is printed.
  hookOutput: (decision) => (decision
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.reason } }
    : null),
  runShell: (command, options) => spawnSync('sh', ['-c', command], options),
  // What every git call of lib/git.js adds to its spawn options.
  gitOptions: () => ({}),
  // A location of a TAP report as a path of the folder the tests ran in.
  normalizeTapPath: (dir, location) => location,
  externalHarnesses: () => [...ADAPTER_NAMES],
}
