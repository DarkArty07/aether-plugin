// Aether mod entry point and usage meter. Records every model request of an Aether session (the main session's,
// subagents' and workflow agents') with its tokens and timing, so aether-report can price a run.
// The meter only observes: a failure in it never changes, delays past a write, or blocks a request.
// It also saves each aether-lane payload an ops agent carries to the file its marker names (lanes spec §6.1):
// a lane call's prompt, or a design round's message to <repo>/.aether/tmp/seats/<session>/message.md (or .aether-tmp/seats/<session>/message.md).
//
// The mod answers an accepted ops prompt without a model (decision A30). When a workflow spawns
// aether:ops with a prompt that ops-command.mjs accepts, the agent's first step runs that aether-wt,
// aether-lane, aether-plan or aether-exam command with $.process.run, no shell, and ends the agent
// with the StructuredOutput call the workflow's schema asks for, without a model request. Any workflow
// in an Aether session gets that answer, for any repository and run the prompt names. Any other prompt,
// a command that $.process.run refuses or cannot start, and a bin that fails to load go to the model as
// before. Otherwise, once the mod has run an agent's command, the agent's model never runs it: a command
// still running at its timeout, or ended without its line, is reported.
//
// Only an Aether session is metered (installable spec R9): one whose Lead started it (classic.SessionStart
// with agent_type aether:lead), or one that has a marker <data dir>/sessions/<session>.json, which only
// aether-session-start writes. In any other session the meter records and writes nothing, and the agents
// of the aether plugin are not offered. The one exception is the fault record of a marker check that itself throws
// (fault-trace.mjs, source register.marker-check, spec 014 R1): the check cannot tell then whether the session is
// Aether's, the session counts as not Aether's, and the meter would be off in silence, so that one failure is recorded.
//
// It hands the Lead's delegates to the delegate ladder (delegate.mjs, spec 013): the Agent calls of an Aether
// session whose subagent_type is not aether:*, which `aether-delegate begin` gives the model and effort of the
// ladder's step (the Lead cannot pick them), the spawn of each such delegate that has something left to do at its
// agent, the first step of a delegate that runs on another harness (started, waited for with a heartbeat after each
// wait, and answered with no model request), and the last step of a read-only delegate on Claude (its answer is
// recorded for the verdict). The ladder never breaks a call: a skipped `begin` leaves the call as the Lead made it,
// and a failed `begin` keeps the Lead's model or falls back to `haiku` with a note for the Lead.
//
// It also takes out of the description of the Agent tool, in an Aether session, the advice that contradicts the Lead's
// rules (agent-text.mjs): the paragraph that says to launch no agent unless the user asks (issue 145), and the three
// directive sentences of the "When to use" section of Claude Code 2.1.348 (issue 377). A plain session keeps the
// engine's text.
//
// It also gives an Aether session the /harnesses command (panel.jsx): a pane with the delegation settings and the quota
// of each harness, drawn without a model. The Lead's SessionStart declares the command; the command and the pane ask
// this file whether the session is Aether's (aetherSession) when they are used, never at session start, so that the
// first answer kept for the session is the meter's own.
//
// It also gives an Aether session the /spend command (spec 012 R10, spend-panel.jsx): a pane with the list-price
// spend of this session, drawn without a model. The Lead's SessionStart declares the command; the command and the
// pane ask this file whether the session is Aether's (aetherSession) when they are used, never at session start,
// so that the first answer kept for the session is the meter's own.
//
// It also runs the quota brake (spec 011, quota-brake.mjs): after each metered step it reads the session's rate-limit
// windows, and when one crosses the threshold it warns the owner once, records the crossing with aether-autonomy, tells
// the Lead through the plugin's own prompt to stop the run's work, and arms a wake-up for the window's reset. The brake
// only observes a step: no failure in it changes the step's answer.
//
// It also tells a Lead session whose first main request has no Workflow tool, once, that /aether:design and /aether:run
// cannot start (issue 187, workflow-check.mjs): the owner by a notice, the Lead by a prompt of the plugin's own. Nothing
// else of the request is read or changed.
//
// Files: <data dir>/usage/<session>/<n>.json, each { session, part, claudeCode, agents, entries }
// with up to PART_SIZE entries. A reloaded module starts after the parts already on disk.

import { PAYLOAD_PATH, parseOpsPrompt } from './ops-command.mjs'
import { registerPanel } from './panel.jsx'
import { registerSpend } from './spend-panel.jsx'
import { brakePromptFor, crossingsOf, initialBrakeState, jsonFrom, noticeFromResult, notifyFor, resumePromptFor } from './quota-brake.mjs'
import { createDelegates } from './delegate.mjs'
import { codeKind, errorKind, readDataDir, recordFault, retryTransient } from './fault-trace.mjs'
import { withoutSpawnRule } from './agent-text.mjs'
import { NO_WORKFLOW_TEXT, NO_WORKFLOW_TITLE, workflowToolState } from './workflow-check.mjs'
import { registerAwake } from './awake.mjs'
import { registerProgress } from './progress.mjs'

const PART_SIZE = 1000
const FLUSH_EVERY = 20
const LEAD = 'aether:lead'
const OPS = 'aether:ops'
// The tool a workflow agent with a schema ends with (measured on Claude Code 2.1.296).
const STRUCTURED_OUTPUT = 'StructuredOutput'
// The exit code of a command the mod stopped at its timeout, as timeout(1) gives.
const TIMED_OUT = 124
// An ops agent whose command the mod ran (in a session's `ops`).
const ANSWERED = 'answered'
// What node prints when a bin fails to load: a node too old for its syntax, or a missing file.
const LOAD_FAILURE = /\b(SyntaxError|Cannot find module)\b/
const SESSION_ID = /^[A-Za-z0-9-]+$/
// A brake call to aether-autonomy: a small read or write of the run's JSON.
const BRAKE_TIMEOUT_MS = 10000
// How often the brake may ask for its settings again while a crossing waits for a run to pause.
const BRAKE_RECHECK_MS = 60000
// The check of a pause whose reading is still over the threshold at its resume hour, made again this much later (R30).
const RESUME_RECHECK_MS = 60 * 60 * 1000
// How many asks of the brake's settings may fail before the brake is given up for the session: a failed ask leaves it undecided.
const BRAKE_START_ASKS = 3

// session id → { id, aether, dataDir, ready, entries, agents, written, writing, pending, ops, brake }
// `ops` holds each ops agent's command until its first step, agent id → { cwd, bin, args, timeoutMs },
// then ANSWERED once the mod has run it.
const sessions = new Map()

const delegates = createDelegates()

const PAYLOAD_MARKER = /^=== aether-lane payload: (.+) ===$/m
// A ladder verdict or stuck payload path: ladder/ only holds state, verdict and stuck files, so spawn.json is omitted.
const LADDER_PAYLOAD_FILE = /\/\.aether\/runs\/[^/]+\/ladder\/task-\d+-(?:verdict|stuck)\.json$/

const tokens = (value) => (Number.isFinite(value) ? value : 0)
const effortOf = (value) => (typeof value === 'string' && value !== '' ? value : null)

export { dataDirFrom } from './fault-trace.mjs'

function sessionOf(id) {
  let state = sessions.get(id)
  if (!state) {
    state = { id, aether: undefined, opsOff: undefined, brake: undefined, dataDir: null, ready: null, entries: [], agents: {}, written: 0, writing: null, pending: false, ops: new Map() }
    sessions.set(id, state)
  }
  return state
}

// The session this event belongs to, or null when its id cannot be read or cannot be a marker's name.
async function currentSession($) {
  try {
    const id = await $.session.id()
    return typeof id === 'string' && SESSION_ID.test(id) ? sessionOf(id) : null
  } catch {
    return null
  }
}

// Whether the session is Aether. The first answer is kept for the session; a failed or refused check
// counts as not Aether. A SessionStart from the Lead that arrives meanwhile wins.
async function isAether($, state) {
  if (state.aether !== undefined) return state.aether
  let answer = false
  try {
    state.dataDir ??= readDataDir($)
    answer = (await $.fs.exists(`${await state.dataDir}/sessions/${state.id}.json`)) === true
  } catch {
    void recordFault($, state, 'register.marker-check', 'read-failed')
    answer = false
  }
  if (state.aether === undefined) state.aether = answer
  return state.aether
}

// The session of this event when it is an Aether session, else null.
export async function aetherSession($) {
  const state = await currentSession($)
  return state && (await isAether($, state)) ? state : null
}

// Whether the session is Aether, without keeping an answer that is still "no": the first answer kept for a session is
// the meter's own, and the Agent description (issue 145) may be asked before the Lead's SessionStart has marked it.
async function isAetherUnkept($, state) {
  if (state.aether !== undefined) return state.aether
  try {
    state.dataDir ??= readDataDir($)
    return (await $.fs.exists(`${await state.dataDir}/sessions/${state.id}.json`)) === true
  } catch {
    void recordFault($, state, 'register.marker-check', 'read-failed')
    return false
  }
}

async function init($, state) {
  state.dataDir ??= readDataDir($)
  const dir = `${await state.dataDir}/usage/${state.id}`
  let firstPart = 0
  try {
    for (const entry of await $.fs.list(dir)) {
      const m = /^(\d+)\.json$/.exec(entry.name)
      if (m) firstPart = Math.max(firstPart, Number(m[1]) + 1)
    }
  } catch {
    firstPart = 0 // no parts yet
  }
  let claudeCode = null
  try {
    claudeCode = (await $.session.version()).version
  } catch {
    claudeCode = null
  }
  return { dir, firstPart, claudeCode }
}

function setup($, state) {
  if (!state.ready) state.ready = init($, state)
  return state.ready
}

// Writes the parts that gained entries since the last write.
async function writeParts($, state) {
  const where = await setup($, state)
  const total = state.entries.length
  if (total === state.written) return
  for (let i = Math.floor(state.written / PART_SIZE); i <= Math.floor((total - 1) / PART_SIZE); i++) {
    const part = where.firstPart + i
    const body = { session: state.id, part, claudeCode: where.claudeCode, agents: state.agents, entries: state.entries.slice(i * PART_SIZE, (i + 1) * PART_SIZE) }
    const text = JSON.stringify(body)
    // A part is the whole file, so writing it again is safe: a transient failure is retried once, at once.
    await retryTransient(() => $.fs.write(`${where.dir}/${part}.json`, text))
  }
  state.written = total
}

// A reader arriving during another write waits for its pending batch too.
function flush($, state) {
  if (state.writing) state.pending = true
  else state.writing = drainWrites($, state)
  return state.writing
}

async function drainWrites($, state) {
  try {
    do {
      state.pending = false
      await writeParts($, state)
    } while (state.pending)
  } catch (err) {
    void recordFault($, state, 'register.flush', 'write-failed', codeKind(err))
    // The entries stay in memory, and the next flush writes them.
  } finally {
    state.writing = null
  }
}

// Writes what every Aether session still holds.
async function flushAll($) {
  for (const state of sessions.values()) {
    if (state.aether === true) await flush($, state)
  }
}

// The payload of an ops prompt and the file its first marker names, or null when the prompt
// carries no marker or the marker names a place a lane does not write.
function lanePayload(e) {
  if (e.subagentType !== 'aether:ops' || typeof e.prompt !== 'string') return null
  const marker = PAYLOAD_MARKER.exec(e.prompt)
  if (!marker) return null
  const path = marker[1]
  if (!path.startsWith('/') || path.split('/').some((segment) => segment === '.' || segment === '..')) return null
  if (!PAYLOAD_PATH.test(path)) return null
  const end = marker.index + marker[0].length
  return { path, payload: e.prompt.slice(e.prompt.charAt(end) === '\n' ? end + 1 : end) }
}

// Writes the payload, then the spawn record beside it. A failure leaves the spawn unchanged.
async function saveLanePayload($, e, state) {
  try {
    const lane = lanePayload(e)
    if (!lane) return
    // Both files are written whole, so writing one again is safe: a transient failure is retried once, at once.
    await retryTransient(() => $.fs.write(lane.path, lane.payload))
    if (LADDER_PAYLOAD_FILE.test(lane.path)) return
    const workflow = e.workflow || {}
    const spawn = {
      session: state.id,
      workflowRunId: workflow.runId ?? null,
      agentIndex: workflow.agentIndex ?? null,
    }
    const record = JSON.stringify(spawn)
    await retryTransient(() => $.fs.write(`${lane.path.slice(0, lane.path.lastIndexOf('/'))}/spawn.json`, record))
  } catch (err) {
    void recordFault($, state, 'register.lane-payload', 'write-failed', codeKind(err))
    // The lane finds no payload and reports it; the spawn goes on.
  }
}

// What a command that ran but returned no result may have left behind.
function leftBehind(command) {
  // aether-wt merge commits the merge before it runs the tests, and reverts only after them.
  if (command.args[0] === 'merge') return 'its merge commit may be on the integration branch without its tests: check its git log before a relaunch'
  return 'what it changed is unknown'
}

// Whether the session's ops option is off: the session-start hook leaves <id>.ops-off beside the marker. The first
// answer is kept; a failed or refused check counts as on, which is the default.
async function opsOff($, state) {
  if (state.opsOff !== undefined) return state.opsOff
  let off = false
  try {
    state.dataDir ??= readDataDir($)
    off = (await $.fs.exists(`${await state.dataDir}/sessions/${state.id}.ops-off`)) === true
  } catch {
    off = false
  }
  state.opsOff = off
  return off
}

// The command an ops agent carries, when the mod may run it, else null. Only an agent a workflow spawned
// with a schema has the StructuredOutput tool the answer calls; workflows always pass one.
// The PATH form names the bins of the version that compiled the run (issue 008), which the mod runs itself.
async function opsCommand(e, $) {
  if (e.subagentType !== OPS || !e.workflow) return null
  try {
    const command = parseOpsPrompt(e.prompt)
    if (command && !(await installedBin($, command))) return null
    return command
  } catch {
    return null
  }
}

// A bin directory that is not the mod's own must look like an installed Aether plugin: its plugin.json beside
// its bin folder, and the bin itself. An existence check only (plan Risks); otherwise the model runs the prompt.
async function installedBin($, command) {
  if (command.binDir === undefined || command.binDir === `${$.plugin.root}/bin`) return true
  const pluginDir = command.binDir.slice(0, -'/bin'.length)
  return (await $.fs.exists(`${pluginDir}/.claude-plugin/plugin.json`)) === true && (await $.fs.exists(`${command.binDir}/${command.bin}`)) === true
}

// The three calls the delegate ladder makes, spelled here: the engine follows $ only into this file's own functions.
function delegateCalls($) {
  return {
    clock: { now: () => $.clock.now() },
    fs: { write: (path, text) => $.fs.write(path, text) },
    process: { run: (argv, init) => $.process.run(argv, init) },
  }
}

// What the delegate ladder needs of an Aether session, or null when it cannot be read.
async function delegateContext($, state) {
  try {
    state.dataDir ??= readDataDir($)
    // A fault given the error it caught carries that error's kind; one given nothing thrown carries none.
    const fault = (source, cls, ...thrown) => {
      void recordFault($, state, source, cls, thrown.length > 0 ? codeKind(thrown[0]) : undefined)
    }
    return { session: state.id, dataDir: await state.dataDir, root: $.plugin.root, fault }
  } catch {
    void recordFault($, state, 'register.delegate-context', 'read-failed')
    return null
  }
}

// Fixed categories only. One model request can propose several tools, including tools that are later denied.
function activityOf(state, e, result) {
  const counts = { turns: state.lastLeadTurn === e.turnId ? 0 : 1 }
  state.lastLeadTurn = e.turnId
  for (const tool of Array.isArray(result.toolUses) ? result.toolUses : []) {
    const name = tool?.name
    let key
    if (['Read', 'Grep', 'Glob'].includes(name)) key = 'reads'
    else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) key = 'edits'
    else if (name === 'Bash') key = 'shell'
    else if (name === 'AskUserQuestion') key = 'questions'
    else if (name === 'Workflow') key = 'workflows'
    else if (name === 'Agent') key = 'agentTools'
    else continue
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}

// One step of the model, metered: its request's tokens and timing join the session's entries.
async function* meteredStep($, state, e, next) {
  let started = null
  try {
    started = await $.clock.now()
  } catch {
    started = null
  }
  const result = yield* next(e)
  try {
    const usage = result && result.usage
    if (usage) {
      const ended = await $.clock.now()
      state.entries.push({
        t: ended,
        ms: started === null ? null : ended - started,
        agent: e.agentId || null,
        model: usage.model || e.model || null,
        effort: effortOf(e.effort),
        input: tokens(usage.input_tokens),
        output: tokens(usage.output_tokens),
        cacheRead: tokens(usage.cache_read_input_tokens),
        cacheWrite: tokens(usage.cache_creation_input_tokens),
        ...(!e.agentId ? { activity: activityOf(state, e, result) } : {}),
      })
      if (state.entries.length - state.written >= FLUSH_EVERY) await flush($, state)
    }
  } catch {
    void recordFault($, state, 'register.meter-step', 'write-failed')
    // Observing only.
  }
  return result
}

// The directory an ops command runs in: its own while it exists (a worktree an earlier operation removed does not), else the
// project root from CLAUDE_PROJECT_DIR, else undefined, which is the engine's own directory.
async function opsCwd($, cwd) {
  if ((await $.fs.exists(cwd)) === true) return cwd
  return (await $.env.get('CLAUDE_PROJECT_DIR')) || undefined
}

// One call to aether-autonomy for the brake: the object it printed, or null when it failed or printed none.
async function autonomyCall($, args) {
  const out = await $.process.run(['node', `${$.plugin.root}/bin/aether-autonomy`, ...args], { timeoutMs: BRAKE_TIMEOUT_MS })
  return out && out.exitCode === 0 ? jsonFrom(out.stdout) : null
}

// Arms the wake-up for one pause, once per pause: at its resume hour the plugin's own message asks the Lead
// to continue the run (resumeDue). A resume hour already past submits it at once.
async function armResume($, state, run, resumeAt) {
  const at = Date.parse(resumeAt)
  if (!run || !Number.isFinite(at)) return
  const armedFor = `${run}:${resumeAt}`
  if (state.brake.armedFor === armedFor) return
  state.brake.armedFor = armedFor
  const ms = at - (await $.clock.now())
  if (ms <= 0) {
    try {
      void Promise.resolve($.prompt.submit({ text: resumePromptFor({ run, resumeAt }) })).catch(() => {})
    } catch {
      // The session ended before the prompt could be submitted.
    }
    return
  }
  $.clock.after(ms, () => resumeDue($, state, run, resumeAt))
}

// The five-hour reading now, or null when usage cannot be read: the failure is recorded and the resume goes on.
async function fiveHourNow($, state) {
  const usage = await Promise.resolve()
    .then(() => $.session.usage())
    .then((value) => value, (err) => {
      void recordFault($, state, 'register.brake-step', 'handler-threw', errorKind(err))
      return null
    })
  return fiveHourReading(usage && usage.rateLimits)
}

// The resume hour of a pause (R30). The reset that the pause waited for is a hint, not a guarantee: when the five-hour
// reading belongs to a window not yet reset and is still at or over the threshold, the check is made again an hour later.
// A reading whose resetsAt has passed is stale from before the reset and counts as reset. It ends when this session no
// longer holds the run open, the owner turns the brake off or explicitly continues the run, or a newer pause takes
// over. An incidental command after reset may resume the hours meter while the quota is still stale. A failed settings call is
// treated as unknown and recorded, and the usage check and resume go on. It asks the settings and reads usage: no model call.
async function resumeDue($, state, run, resumeAt) {
  try {
    let settings = null
    try {
      settings = await autonomyCall($, ['brake-settings', '--session', state.id])
    } catch {
      void recordFault($, state, 'register.brake-settings-recheck', 'settings-unreadable')
      settings = null
    }
    if (settings) {
      if (settings.openRun !== run || settings.brakeOff) return
      if (settings.lastPause && (settings.lastPause.resumed || settings.lastPause.resumeAt !== resumeAt)) return
    }
    const five = await fiveHourNow($, state)
    const threshold = settings ? settings.threshold : state.brake.settings.threshold
    const now = await $.clock.now()
    if (five && Date.parse(five.resetsAt) > now && five.percentUsed >= threshold) {
      $.clock.after(RESUME_RECHECK_MS, () => resumeDue($, state, run, resumeAt))
      return
    }
    await $.prompt.submit({ text: resumePromptFor({ run, resumeAt }) })
  } catch {
    // The session ended first; the next one arms the resume from its settings.
  }
}

// The five-hour reading among the windows, in the shape crossingsOf accepts, or null.
function fiveHourReading(rateLimits) {
  if (!Array.isArray(rateLimits)) return null
  for (const entry of rateLimits) {
    if (entry && entry.kind === 'five_hour' && Number.isFinite(entry.percentUsed) && typeof entry.resetsAt === 'string') return entry
  }
  return null
}

// Records one crossing with the bin, with how its warning fared: the bin's answer, or null.
async function recordCrossing($, state, crossing, threshold, notify) {
  return autonomyCall($, [
    'brake-crossing', '--kind', crossing.kind, '--percent', String(crossing.percentUsed), '--resets-at', crossing.resetsAt,
    '--threshold', String(threshold), '--notify', notify.sent ? 'sent' : 'failed',
    ...(notify.reason ? ['--notify-reason', notify.reason] : []),
    '--session', state.id,
  ])
}

// What a recorded crossing does: a five-hour pause this session has not seen yet (whether new or already
// recorded by another session's crossing) tells the Lead to stop the run's work (the plugin's own message,
// never as the owner's words) and arms its wake-up. Any five-hour answer but no-run is remembered for
// that reset hour, so neither the settings nor the crossing is asked for it again.
async function brakeRecorded($, state, crossing, record) {
  const brake = state.brake
  const wasPaused = brake.pausedResetsAt === crossing.resetsAt
  if (record && crossing.kind === 'five_hour' && record.reason !== 'no-run') brake.pausedResetsAt = crossing.resetsAt
  if (!record || crossing.kind !== 'five_hour' || record.paused !== true || !record.run || !record.resumeAt) return
  await armResume($, state, record.run, record.resumeAt)
  if (!wasPaused) {
    try {
      void Promise.resolve($.prompt.submit({ text: brakePromptFor({ ...crossing, threshold: brake.settings.threshold, run: record.run, resumeAt: record.resumeAt }) })).catch(() => {})
    } catch {
      // The session ended before the prompt could be submitted.
    }
  }
}

// The quota brake after one metered step. The first steps ask aether-autonomy for the brake's settings: a definitive
// answer of no settings turns the brake off for the session, while a failed ask leaves it undecided and the next step
// asks again, up to BRAKE_START_ASKS failures. Each step then reads the windows and acts on a fresh crossing.
// Observing only: the body is caught whole.
async function brakeStep($, state) {
  // turn.step fires for every agent of the session, so in a swarm steps overlap: one step at a time handles a crossing, and
  // a step that finds another one at work leaves it to that one (the next step reads the windows again).
  if (state.brakeBusy) return
  state.brakeBusy = true
  try {
    await brakeStepOnce($, state)
  } finally {
    state.brakeBusy = false
  }
}

async function brakeStepOnce($, state) {
  try {
    if (state.brake === null) return
    const now = await $.clock.now()
    if (state.brake === undefined) {
      let settings = null
      try {
        settings = await autonomyCall($, ['brake-settings', '--session', state.id])
      } catch {
        // The ask could not be made or answered: the brake stays undecided and the next step asks again. Only the last
        // of the asks records the fault, and the brake is then off for the session.
        state.brakeAsks = (state.brakeAsks ?? 0) + 1
        if (state.brakeAsks < BRAKE_START_ASKS) return
        void recordFault($, state, 'register.brake-settings-start', 'settings-unreadable')
        settings = null
      }
      if (!settings) {
        state.brake = null
        return
      }
      state.brake = {
        settings,
        state: initialBrakeState(settings),
        armedFor: null,
        pausedResetsAt: settings.paused ? settings.paused.resetsAt : null,
        settingsCheckedAt: now,
      }
      if (settings.paused) await armResume($, state, settings.paused.run, settings.paused.resumeAt)
    }
    const brake = state.brake
    const usage = await $.session.usage()
    const rateLimits = usage && usage.rateLimits
    const five = fiveHourReading(rateLimits)
    // A run can open after its window was warned about: while the window stays at or over the threshold
    // with no pause seen for its reset hour, the settings are asked again, at most once a minute. A
    // failed re-ask keeps the settings it had and still counts, so no step spawns it twice in a row.
    if (five && five.percentUsed >= brake.settings.threshold && brake.pausedResetsAt !== five.resetsAt && now - brake.settingsCheckedAt >= BRAKE_RECHECK_MS) {
      let settings = null
      try {
        settings = await autonomyCall($, ['brake-settings', '--session', state.id])
      } catch {
        void recordFault($, state, 'register.brake-settings-recheck', 'settings-unreadable')
        settings = null
      }
      if (settings) {
        brake.settings = settings
        if (settings.paused && brake.pausedResetsAt !== settings.paused.resetsAt) {
          brake.pausedResetsAt = settings.paused.resetsAt
          await armResume($, state, settings.paused.run, settings.paused.resumeAt)
        }
      }
      brake.settingsCheckedAt = now
    }
    const decided = crossingsOf(rateLimits, brake.settings.threshold, brake.state)
    brake.state = decided.state
    let fiveRecorded = false
    for (const crossing of decided.crossings) {
      const notice = notifyFor(crossing, brake.settings.threshold)
      let notify
      try {
        const result = await $.ui.notify(notice.text, { title: notice.title })
        notify = noticeFromResult(result)
      } catch {
        notify = { sent: false, reason: 'error' }
      }
      if (crossing.kind === 'five_hour') fiveRecorded = true
      const record = await recordCrossing($, state, crossing, brake.settings.threshold, notify)
      await brakeRecorded($, state, crossing, record)
    }
    // The warning and the pause do not share a dedupe: a window warned about earlier (here or in an
    // earlier session) still pauses an open run that has no pause for its reset hour. The warning for
    // that hour was already given, so this recording says it was sent and does not repeat it.
    if (five && !fiveRecorded && five.percentUsed >= brake.settings.threshold && brake.pausedResetsAt !== five.resetsAt) {
      const settings = brake.settings
      if (settings.openRun && (!settings.paused || settings.paused.resetsAt !== five.resetsAt)) {
        const crossing = { kind: 'five_hour', percentUsed: five.percentUsed, resetsAt: five.resetsAt }
        const record = await recordCrossing($, state, crossing, settings.threshold, { sent: true, reason: null })
        await brakeRecorded($, state, crossing, record)
      }
    }
  } catch (err) {
    void recordFault($, state, 'register.brake-step', 'handler-threw', errorKind(err))
    // Observing only.
  }
}

// The Workflow check (issue 187): the first main request of a Lead session names its tools through the engine, the tools the
// model can call now. When Workflow is not among them, the owner is told by a notice and the Lead by a prompt, once per
// session; the answer is kept for the session, so later requests ask nothing. Observing only: a failure leaves the request as
// it was, and a session with no answer (no list) is asked again at its next request.
async function workflowStep($, state) {
  if (state.workflowTools !== undefined) return
  try {
    const listed = await $.tool.list()
    const verdict = workflowToolState(Array.isArray(listed) ? listed.map((tool) => (tool && tool.name)) : null)
    if (verdict === null) return
    state.workflowTools = verdict
    if (verdict === 'present') return
    await $.ui.notify(NO_WORKFLOW_TEXT, { title: NO_WORKFLOW_TITLE })
    // The prompt can wait for the turn to end, so the step does not wait for it.
    void Promise.resolve($.prompt.submit({ text: NO_WORKFLOW_TEXT })).catch(() => {})
  } catch (err) {
    void recordFault($, state, 'register.workflow-check', 'handler-threw', errorKind(err))
    // Observing only: the request goes on as it was.
  }
}

// A handler that failed: it leaves its trace when the session is Aether's, and the event goes on as it was.
async function recordEventFault($, source) {
  const state = await currentSession($)
  if (state && state.aether === true) await recordFault($, state, source, 'handler-threw')
}

export function register(on, options) {
  registerPanel(on, options)
  registerSpend(on)
  registerAwake(on)
  registerProgress(on)

  on('classic.SessionStart', async ($, e, next) => {
    if (e && e.agent_type === LEAD && typeof e.session_id === 'string' && SESSION_ID.test(e.session_id)) {
      const state = sessionOf(e.session_id)
      state.aether = true
      // The Agent description was asked for before this event and kept with its paragraph: ask for it again.
      if (state.agentTextStale) {
        state.agentTextStale = false
        try {
          $.ui.invalidate('tool.describe')
        } catch (err) {
          // The paragraph stays, and using-aether's sentence about the owner's request covers it.
          void recordFault($, state, 'register.on-tool-describe', 'handler-threw', errorKind(err))
        }
      }
      // A restarted Lead session re-arms any paused run's resume at once, without waiting for a turn (R30).
      void brakeStep($, state)
    }
    return next(e)
  }).catch(($, e, next) => {
    void recordEventFault($, 'register.on-session-start')
    return next(e)
  })

  // On a Pro account the Agent tool's text says to launch no agent unless the user asks, against the Lead's rules (issue 145):
  // in an Aether session that paragraph is taken out of the description. A plain session keeps the engine's text.
  on('tool.describe', { tool: 'Agent' }, async ($, e, next) => {
    const result = await next(e)
    if (!result || typeof result.description !== 'string') return result
    const description = withoutSpawnRule(result.description)
    if (description === result.description) return result
    const state = await currentSession($)
    if (!state) return result
    if (!(await isAetherUnkept($, state))) {
      state.agentTextStale = true
      return result
    }
    return { ...result, description }
  }).catch(($, e, next) => {
    void recordEventFault($, 'register.on-tool-describe')
    return next(e)
  })

  on('agent.offer', async ($, e, next) => {
    if (e.agent === LEAD) return { isOffered: false }
    if (typeof e.agent === 'string' && e.agent.startsWith('aether:') && !(await aetherSession($))) return { isOffered: false }
    return next(e)
  }).catch(($, e, next) => {
    void recordEventFault($, 'register.on-agent-offer')
    return next(e)
  })

  // Bash can start while turn.step is still streaming. Make completed
  // requests visible before the closing read, without storing arguments.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (typeof e.command === 'string' && /^\s*(?:\S*\/)?aether-report\s+--spend(?:\s|$)/.test(e.command)) {
      const state = await aetherSession($)
      if (state) await flush($, state)
    }
    return next(e)
  }).catch(($, e, next) => {
    void recordEventFault($, 'register.on-tool-call')
    return next(e)
  })

  // The Lead's delegates go through the ladder; an aether:* agent is never touched (R9).
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const state = await aetherSession($)
    if (!state) return next(e)
    const ctx = await delegateContext($, state)
    if (!ctx) return next(e)
    return delegates.toolCall(delegateCalls($), e, next, ctx)
  }).catch(($, e, next) => {
    void recordEventFault($, 'register.on-tool-call')
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const state = await aetherSession($)
    if (!state) return next(e)
    await saveLanePayload($, e, state)
    // The spawn itself is the engine's: when it refuses, the refusal is recorded here, with the kind of its error, and the
    // failure handler below does not record it again.
    let result
    try {
      result = await next(e)
    } catch (err) {
      void recordFault($, state, 'register.on-agent-spawn', 'spawn-failed', errorKind(err))
      throw err
    }
    if (result && result.agentId) {
      state.agents[result.agentId] = { type: e.subagentType || null, description: e.description || null }
      // The delegate ladder keeps an external delegate for its first step and a read-only one on Claude for its last.
      const ctx = await delegateContext($, state)
      const assignment = ctx && delegates.bind(delegateCalls($), e, result.agentId, ctx)
      if (assignment) state.agents[result.agentId].delegate = assignment
      const command = await opsCommand(e, $)
      if (command && !(await opsOff($, state))) state.ops.set(result.agentId, command)
      // Clears a stale ops command if the test stub reuses an agentId across spawns.
      else state.ops.delete(result.agentId)
    }
    return result
  }).catch(($, e, next) => {
    // Once next ran, the failure is the spawn's and was recorded where it happened; the replay of next gives its answer
    // again, so the spawn is not asked twice.
    if (!next.called) void recordEventFault($, 'register.on-agent-spawn')
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const state = await aetherSession($)
    if (!state) return yield* next(e)
    // A delegate on another harness: its first step is that harness's answer, or the model's. A read-only delegate on
    // Claude goes through the model as ever, and its last answer is recorded.
    if (delegates.has(e.agentId)) {
      const ctx = await delegateContext($, state)
      if (ctx) return yield* delegates.step(delegateCalls($), e, (event) => meteredStep($, state, event, next), ctx)
    }
    const command = e.agentId ? state.ops.get(e.agentId) : undefined
    if (command === ANSWERED) {
      // The agent goes on after the mod's answer, so its answer was not taken. The model would run the
      // command a second time: end the agent instead, and let the workflow see an ops failure.
      const answer = 'Not run again: the Aether mod already ran this command, and its answer was not taken.'
      yield { kind: 'text', index: 0, text: answer }
      yield { kind: 'stop', stopReason: 'end_turn', usage: null }
      return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
    }
    if (command) state.ops.delete(e.agentId)
    if (command && e.index === 0) {
      let out = null
      let began = null
      try {
        began = await $.clock.now()
      } catch {
        began = null
      }
      try {
        // The bin of the version that compiled the run, when the prompt names one; PATH is not changed.
        const binDir = command.binDir ?? `${$.plugin.root}/bin`
        out = await $.process.run(['node', `${binDir}/${command.bin}`, ...command.args], { cwd: await opsCwd($, command.cwd), timeoutMs: command.timeoutMs })
        // The bins print a JSON line whenever they finish. A failure without it is a bin that failed to load,
        // which changed nothing, so the model runs the prompt through the Bash tool's environment; or one
        // that ended mid-way, killed for instance, which is reported and never run again.
        if (out.exitCode !== 0 && (typeof out.stdout !== 'string' || out.stdout.trim() === '')) {
          const stderr = typeof out.stderr === 'string' ? out.stderr.trim() : ''
          if (LOAD_FAILURE.test(stderr)) {
            out = null
          } else {
            const last = stderr === '' ? '' : ` (${stderr.split('\n').pop().trim().slice(0, 200)})`
            const error = `${command.bin} ${command.args[0]} exited ${out.exitCode} and printed nothing${last}; ${leftBehind(command)}`
            out = { exitCode: out.exitCode, stdout: `${JSON.stringify({ error })}\n` }
          }
        }
      } catch (err) {
        // Stopped at its timeout, the command ran: report it, and leave nothing for the model to run again.
        let ended = null
        try {
          ended = await $.clock.now()
        } catch {
          ended = null
        }
        const stopped = /still running after/.test(String(err && err.message)) || (began !== null && ended !== null && ended - began >= command.timeoutMs)
        if (stopped) {
          const error = `${command.bin} ${command.args[0]} was still running after ${command.timeoutMs / 1000} s and was stopped; ${leftBehind(command)}`
          out = { exitCode: TIMED_OUT, stdout: `${JSON.stringify({ error })}\n` }
        } else {
          void recordFault($, state, 'register.ops-run', 'spawn-failed', codeKind(err))
        }
      }
      if (out) {
        // The answer the model would give: one StructuredOutput call. It records no usage.
        state.ops.set(e.agentId, ANSWERED)
        const input = { exitCode: out.exitCode, stdout: out.stdout }
        yield { kind: 'tool', index: 0, id: `toolu_aether_ops_${e.agentId}`, name: STRUCTURED_OUTPUT }
        yield { kind: 'input', index: 0, json: JSON.stringify(input) }
        yield { kind: 'stop', stopReason: 'tool_use', usage: null }
        return { turnId: e.turnId, index: e.index, answer: '', toolUses: [{ name: STRUCTURED_OUTPUT, input }], stopReason: 'tool_use', usage: null }
      }
      // $.process.run refused or could not start the command, or the bin failed to load: the model runs the prompt.
    }
    const result = yield* meteredStep($, state, e, next)
    // The main agent's requests only: a subagent's loop carries its own agentId.
    if (!e.agentId) await workflowStep($, state)
    await brakeStep($, state)
    return result
  })

  on('turn.complete', async ($, e, next) => {
    await flushAll($)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await flushAll($)
    return next(e)
  })
}
