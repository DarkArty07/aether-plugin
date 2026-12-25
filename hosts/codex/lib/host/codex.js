'use strict'

// The host port of Codex CLI (spec 074, plan §3). runShell, gitOptions and normalizeTapPath replace the three text
// patches of aether-codex 7d189a8, scripts/import-core.js. Like the port beside it it imports no lib that reaches
// lib/git.js at load time.
// Family: host.

const os = require('node:os')
const path = require('node:path')
const { ADAPTER_NAMES, registerAdapter } = require('../harness/index.js')

// `claude` is external on this host only, so this port brings its adapter: ADAPTER_NAMES stays the externals of Claude.
registerAdapter('claude', (options) => require('../harness/claude.js').createClaude(options))

// One folder for the hooks, the MCP server and the bins the Lead runs: PLUGIN_DATA reaches only the hooks.
const dataDir = (env = process.env) => path.join((env && env.CODEX_HOME) || path.join((env && env.HOME) || os.homedir(), '.codex'), 'aether')

const sessionId = (env = process.env, hookInput = null) =>
  (hookInput && hookInput.session_id) || (env && (env.CODEX_THREAD_ID || env.CODEX_SESSION_ID)) || null

// The configuration no agent writes: Codex's own, and Claude's, which the same checkout may carry.
const CONFIG = String.raw`(?:\.codex\/(?:config\.toml|hooks\.json|(?:hooks|rules)(?:\/[^\s'"\`;|&()<>]*)?)|\.claude\/(?:settings\.json|settings\.local\.json|hooks(?:\/[^\s'"\`;|&()<>]*)?))`
const PROTECTED = Object.freeze({
  text: /(^|\/)(\.codex\/(config\.toml|hooks\.json|(hooks|rules)(\/|$))|\.claude\/(settings\.json|settings\.local\.json|hooks(\/|$)))/,
  command: new RegExp(`(?:^|[\\s'"\`;|&()=,<>])((?:[^\\s'"\`;|&()=,<>]+\\/)?${CONFIG})(?=$|[\\s'"\`;|&()=,<>])`),
  isConfig(target, base) {
    return PROTECTED.text.test(path.resolve(base, target).split(path.sep).join('/'))
  },
})

module.exports = {
  id: 'codex',
  productName: 'Codex CLI',
  // Codex has no plan approval the code can verify: the approval is a receipt (lib/approval.js).
  nativePlanApproval: false,
  dataDir,
  sessionId,
  transcriptHarness: 'codex',
  // config/pairs.json of the core: its `codex` rows are the native ones here.
  nativeHarness: 'codex',
  protectedPaths: () => PROTECTED,
  hookInput: (raw) => JSON.parse(raw),
  hookOutput: (decision) => (decision
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.reason } }
    : null),
  runShell: (command, options) => require('../codex-sandbox.js').runShell(command, options),
  // Codex's sandbox can answer EPERM when an unused stdin pipe of git is closed.
  gitOptions: () => ({ stdio: ['ignore', 'pipe', 'pipe'] }),
  // The sandbox mounts the tree at /work: a TAP location is translated back to the folder the tests ran in.
  normalizeTapPath: (dir, location) => (location.startsWith('/work/') ? `./${location.slice(6)}` : location),
  workflowArgs: (name) => require('../../config/codex.json')[name],
  externalHarnesses: () => ['claude', ...ADAPTER_NAMES.filter((name) => name !== 'codex')],
}
