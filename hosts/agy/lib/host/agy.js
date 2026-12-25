'use strict'

// The host port of Antigravity CLI (spec 074, plan §3). dataDir is from aether-agy 67bc838, lib/run.js. Like the
// port beside it it imports no lib that reaches lib/git.js at load time.
// Family: host.

const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { ADAPTER_NAMES, registerAdapter } = require('../harness/index.js')
const { safeRealpath, toId } = require('./paths.js')

// `claude` is external on this host only, so this port brings its adapter: ADAPTER_NAMES stays the externals of Claude.
registerAdapter('claude', (options) => require('../harness/claude.js').createClaude(options))

function dataDir(env = process.env, root = path.join(__dirname, '..', '..')) {
  if (env && env.PLUGIN_DATA) return env.PLUGIN_DATA
  const home = (env && env.HOME) || os.homedir()
  const appDir = (env && (env.ANTIGRAVITY_APP_DATA_DIR || env.AGY_APP_DATA_DIR)) || path.join(home, '.gemini', 'antigravity-cli')
  const name = path.basename(safeRealpath(root)) || 'aether-agy'
  return path.join(appDir, 'plugin_data', toId(name === 'aether-agy' ? name : `aether-agy@${name}`))
}

const sessionId = (env = process.env, hookInput = null) =>
  (hookInput && (hookInput.conversationId || hookInput.session_id)) ||
  (env && (env.ANTIGRAVITY_CONVERSATION_ID || env.AGY_SESSION_ID)) || null

// The configuration no agent writes: agy's own, and Claude's, which the same checkout may carry.
const CONFIG = String.raw`(?:\.gemini\/(?:antigravity-cli\/settings\.json|config\/(?:config\.json|hooks\.json))|\.claude\/(?:settings\.json|settings\.local\.json|hooks(?:\/[^\s'"\`;|&()<>]*)?))`
const PROTECTED = Object.freeze({
  text: /(^|\/)(\.gemini\/(antigravity-cli\/settings\.json|config\/(config\.json|hooks\.json))|\.claude\/(settings\.json|settings\.local\.json|hooks(\/|$)))/,
  command: new RegExp(`(?:^|[\\s'"\`;|&()=,<>])((?:[^\\s'"\`;|&()=,<>]+\\/)?${CONFIG})(?=$|[\\s'"\`;|&()=,<>])`),
  isConfig(target, base) {
    return PROTECTED.text.test(path.resolve(base, target).split(path.sep).join('/'))
  },
})

module.exports = {
  id: 'agy',
  productName: 'Antigravity CLI',
  // agy has no plan approval the code can verify: the approval is a receipt (lib/approval.js).
  nativePlanApproval: false,
  dataDir,
  sessionId,
  transcriptHarness: 'agy',
  // agy has no usage meter: its transcript is read into one before the spend is reported (spec 074, R11).
  ingestSpend: (options) => require('../agy-spend.js').ingest(options),
  // Why the spend of this host is approximate (spec 074, E5).
  spendApproximate: 'agy no separa la creación de caché en su registro de uso',
  // config/pairs.json of this adapter: its `agy` rows are the native ones.
  nativeHarness: 'agy',
  protectedPaths: () => PROTECTED,
  hookInput: (raw) => require('../agy-guard.js').normalizeAgyInput(JSON.parse(raw)),
  hookOutput: (decision) => (decision ? { decision: 'deny', reason: decision.reason } : { decision: 'allow' }),
  runShell: (command, options) => spawnSync('sh', ['-c', command], options),
  gitOptions: () => ({}),
  normalizeTapPath: (dir, location) => location,
  // The models the workflows run with on agy (flow/engine.js puts them in args.host).
  workflowArgs: (name) => require('../../config/agy.json')[name],
  externalHarnesses: () => ['claude', ...ADAPTER_NAMES.filter((name) => name !== 'agy')],
}
