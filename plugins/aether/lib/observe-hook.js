'use strict'

// The handler of the five observation hooks. It takes from the hook's input only the fields listed in EVENTS, and
// appendEvent keeps only identifiers from them. The rest of the input is never read here; the development
// installation hands the whole input to captureFragment, which is the one that opens anything.
// Family: observe.

const { appendEvent, observeMode, autoIssueOn } = require('./observe.js')
const { isAetherSession } = require('./session.js')
const run = require('./run.js')

// `error` of PostToolUseFailure is only compared with SUCCESS_TEXTS; it is never stored.
const EVENTS = Object.freeze({
  PostToolUse: ['tool_name'],
  PostToolUseFailure: ['tool_name', 'is_interrupt', 'error'],
  StopFailure: ['error'],
  PreCompact: ['trigger'],
  SessionEnd: ['reason'],
})

const NOTHING = Object.freeze({ recorded: false, fragment: null })
// The prompt of the Lead's summary wakeup starts with this prefix (D12); only the mark is kept, never the text (R10).
const SUMMARY_WAKEUP_PREFIX = 'aether-summary:'
const FRAGMENT_EVENTS = new Set(['PostToolUseFailure', 'StopFailure', 'PostToolUse'])
// Texts a PostToolUseFailure carries when the tool in fact succeeded (R28): they are no failure.
const SUCCESS_TEXTS = Object.freeze(['(Bash completed with no output)', 'ok', 'Async agent launched successfully'])

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

// True when the ScheduleWakeup of this hook input is the Lead's summary wakeup, by the prefix of its prompt.
function isSummaryWakeup(input) {
  const prompt = input.tool_input && input.tool_input.prompt
  return typeof prompt === 'string' && prompt.startsWith(SUMMARY_WAKEUP_PREFIX)
}

// The main checkout of the repository that holds cwd (a worktree or a subfolder gives the main one), or null.
function mainRootOf(cwd) {
  if (typeof cwd !== 'string' || !cwd) return null
  try {
    const { repoPaths } = require('./git.js')
    return repoPaths(cwd).mainRoot || null
  } catch {
    return null
  }
}

function activeHarnesses(dataDir, session, env) {
  const { enabledHarnesses } = require('./lanes.js')
  if (env && env.CLAUDE_PLUGIN_OPTION_HARNESSES) {
    return enabledHarnesses({ AETHER_LANE_HARNESSES: env.CLAUDE_PLUGIN_OPTION_HARNESSES })
  }
  const { readDelegateSettings } = require('./session.js')
  const settings = readDelegateSettings(dataDir, session)
  if (settings && Array.isArray(settings.harnesses)) return settings.harnesses
  return enabledHarnesses({ AETHER_LANE_HARNESSES: env && env.CLAUDE_PLUGIN_OPTION_HARNESSES })
}

function endSession(dataDir, session, input, now, env, modelWatch) {
  try {
    require('./observe-costs.js').saveSession(dataDir, session, now)
  } catch {
    // A failed snapshot must never suppress the existing end-of-session work.
    appendEvent(dataDir, { session, time: now, kind: 'CostSnapshotFailure' })
  }
  const { digestSession } = require('./observe-digest.js')
  const { readObservations } = require('./observe-read.js')
  try {
    digestSession(dataDir, session)
    // The development installation keeps the owner's corrections before the reading, so that this same reading has them.
    if (observeMode(env) === 'dev') require('./observe-dev.js').captureCorrections({ dataDir, session, input, now })
    const root = mainRootOf(input.cwd)
    readObservations({ dataDir, repoRoot: root, now })
    const watch = modelWatch || require('./model-watch.js')
    watch.launch({ dataDir, mainRoot: root, env, isLead: true, harnesses: activeHarnesses(dataDir, session, env), now })
    // The development installation with autoissue on files the failures in a worker of its own, detached: no network in here (D7).
    if (autoIssueOn(env)) require('./observe-issue.js').launch({ dataDir, env })
  } catch {
    // The event is already recorded; a failed reading must not turn it into nothing.
  }
}

function handleHook(input, { dataDir = run.dataDir(), env = process.env, now = Date.now(), modelWatch } = {}) {
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return { ...NOTHING }
    const event = input.hook_event_name
    if (typeof event !== 'string' || !has(EVENTS, event)) return { ...NOTHING }
    const session = input.session_id
    if (!isAetherSession(dataDir, session)) return { ...NOTHING }
    // A subagent's hooks carry the Lead's session id, with its own agent_id (Claude Code 2.1.312); its failures are not the Lead's.
    if (typeof input.agent_id === 'string' && input.agent_id !== '') return { ...NOTHING }
    if (event === 'PostToolUse' && input.tool_name !== 'ScheduleWakeup') return { ...NOTHING }
    if (event === 'PostToolUseFailure' && SUCCESS_TEXTS.includes(input.error)) return { ...NOTHING }

    const raw = { time: now, session, kind: event }
    if (event === 'PostToolUse' || event === 'PostToolUseFailure') raw.tool = input.tool_name
    if (event === 'PostToolUse' && isSummaryWakeup(input)) raw.summary = true
    if (event === 'PostToolUseFailure') raw.interrupted = input.is_interrupt
    if (event === 'StopFailure') raw.class = input.error
    if (event === 'PreCompact') raw.trigger = input.trigger
    if (event === 'SessionEnd') raw.reason = input.reason
    const recorded = appendEvent(dataDir, raw)

    if (event === 'SessionEnd') endSession(dataDir, session, input, now, env, modelWatch)

    let fragment = null
    if (observeMode(env) === 'dev' && FRAGMENT_EVENTS.has(event)) {
      const { captureFragment } = require('./observe-dev.js')
      fragment = captureFragment({ dataDir, session, event, input, now })
    }
    return { recorded, fragment }
  } catch {
    return { ...NOTHING }
  }
}

module.exports = { EVENTS, SUMMARY_WAKEUP_PREFIX, handleHook }
