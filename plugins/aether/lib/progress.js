'use strict'

// The one-line progress of a Lead session, read from disk: its open swarm runs, its open delegates and its open
// autonomous run. The status line shows it while work is open. It reads files and git only and asks no model.
// Family: none.

const fs = require('node:fs')
const path = require('node:path')
const run = require('./run.js')
const worktrees = require('./worktrees.js')
const wt = require('./wt-watch.js')
const { loadSwarmConfig } = require('./wt-config.js')
const delegateLog = require('./delegate-log.js')
const autonomy = require('./autonomy.js')
const { repoPaths } = require('./git.js')

const MINUTE = 60 * 1000

// A file's JSON, or null when it is missing or unreadable.
function readOrNull(file) {
  try {
    return run.readJson(file)
  } catch {
    return null
  }
}

// The text of an age, from the newest time of a part; null when there is no time.
function agoText(ms, now) {
  if (!Number.isFinite(ms)) return null
  const elapsedMs = Math.max(0, now - ms)
  const minutes = Math.floor(elapsedMs / MINUTE)
  return minutes < 1 ? `last ${Math.floor(elapsedMs / 1000)} s ago` : `last ${minutes} min ago`
}

// A swarm run of the session: its state.json names the session, its graph.json is there, and it has no launch-end.json.
// A delegate's own run (one task-1 with area and tierReason 'delegate', see run.isDelegateRunGraph) is not a swarm.
function isOpenSwarm(mainRoot, runId, session) {
  const dir = run.runDir(mainRoot, runId)
  if (!fs.existsSync(path.join(dir, 'graph.json')) || fs.existsSync(run.launchEndFile(mainRoot, runId))) return false
  if (run.isDelegateRunGraph(readOrNull(path.join(dir, 'graph.json')))) return false
  const state = readOrNull(path.join(dir, 'state.json'))
  return state !== null && (state.session === session || (Array.isArray(state.sessions) && state.sessions.includes(session)))
}

// The units done (merged) and running (a unit worktree that is not merged) of one swarm run, and its newest write.
function swarmCounts(cwd, mainRoot, runId) {
  const graph = run.readJson(path.join(run.runDir(mainRoot, runId), 'graph.json'))
  const merged = worktrees.mergedUnits(cwd, runId)
  const mergedSet = new Set(merged)
  const running = Object.keys(graph.tasks || {}).filter(
    (taskId) => !mergedSet.has(taskId) && fs.existsSync(run.unitWorktree(mainRoot, runId, taskId)),
  )
  return { done: merged.length, running: running.length, newest: wt.newestWriteMs(run.runDir(mainRoot, runId)) }
}

// The swarm part of the line: every open swarm run of the session, with their counts summed.
function swarmPart(cwd, mainRoot, session, now) {
  if (mainRoot === null) return null
  const root = path.join(run.aetherDir(mainRoot), 'runs')
  if (!fs.existsSync(root)) return null
  const freshAfter = now - loadSwarmConfig().watchSilenceSeconds * 1000
  const total = { done: 0, running: 0, stalled: 0, newest: -Infinity, open: 0 }
  for (const name of fs.readdirSync(root)) {
    if (!run.isRunId(name) || !isOpenSwarm(mainRoot, name, session)) continue
    const counts = swarmCounts(cwd, mainRoot, name)
    total.open += 1
    total.done += counts.done
    // Keep the common progress path cheap. Inspect unit worktrees only after the
    // run directory itself has been silent for the full watch interval.
    if (counts.newest < freshAfter) counts.newest = wt.newestActivityMs(mainRoot, name, freshAfter)
    if (counts.newest < freshAfter) total.stalled++
    else total.running += counts.running
    total.newest = Math.max(total.newest, counts.newest)
  }
  if (total.open === 0) return null
  return `swarm ${total.done} done, ${total.running} running${total.stalled ? `, ${total.stalled} stalled swarm${total.stalled === 1 ? '' : 's'}` : ''} · ${agoText(total.newest, now)}`
}

// The times of the session's open delegates: a launch with no verdict after it. A line of an open delegate moves its time.
function openDelegateTimes(dataDir, session) {
  const open = new Map()
  for (const entry of delegateLog.readEntries(dataDir, { session })) {
    const time = typeof entry.time === 'number' ? entry.time : 0
    if (entry.kind === 'verdict') open.delete(entry.task)
    else if (entry.kind === 'launch') {
      if (entry.launchKind !== 'refused') open.set(entry.task, time)
    } else if (open.has(entry.task)) open.set(entry.task, Math.max(open.get(entry.task), time))
  }
  return [...open.values()]
}

// The delegate part of the line: the count of open delegates and the time since their last line.
function delegatePart(dataDir, session, now) {
  const times = openDelegateTimes(dataDir, session)
  if (times.length === 0) return null
  const noun = times.length === 1 ? 'delegate' : 'delegates'
  return `${times.length} ${noun} open · ${agoText(Math.max(...times), now)}`
}

// The autonomous run part: the hours of the session's open run against its ceiling. A run of another session is not shown.
// It reads the run with statusPeek: reading the line must never end a quota pause or write run.json.
function runPart(mainRoot, dataDir, session, now) {
  if (mainRoot === null) return null
  const status = autonomy.statusPeek(mainRoot, { now, dataDir, session })
  if (!status.open || status.foreign || !status.hours) return null
  const { elapsed, ceiling } = status.hours
  return typeof ceiling === 'number' ? `run ${elapsed} of ${ceiling} h` : `run ${elapsed} h`
}

// A part that fails to read adds nothing to the line: the progress line must never stop the session's status.
function quietly(read) {
  try {
    return read()
  } catch {
    return null
  }
}

// The progress of a session: active when any of its swarm runs, delegates or autonomous run is open, and a text line.
// Without a session there is no work of this session to show.
function progressOf({ cwd = process.cwd(), dataDir = run.dataDir(), session = null, now = Date.now() } = {}) {
  if (!session) return { active: false, text: '' }
  let mainRoot = null
  try {
    mainRoot = repoPaths(cwd).mainRoot
  } catch {
    mainRoot = null
  }
  const parts = [
    quietly(() => swarmPart(cwd, mainRoot, session, now)),
    quietly(() => delegatePart(dataDir, session, now)),
    quietly(() => runPart(mainRoot, dataDir, session, now)),
  ].filter((part) => part !== null)
  if (parts.length === 0) return { active: false, text: '' }
  return { active: true, text: `Aether · ${parts.join(' | ')}` }
}

const PROGRESS_USAGE = 'usage: aether-report --progress [--session <id>]'

// The bin's --progress: it takes only --session, with a value, and prints the progress of that session.
function progressCommand(argv) {
  const rest = argv.filter((arg) => arg !== '--progress')
  if (rest.length > 0 && (rest.length !== 2 || rest[0] !== '--session' || rest[1].startsWith('--'))) throw new Error(PROGRESS_USAGE)
  return progressOf({ session: rest.length === 0 ? null : rest[1] })
}

module.exports = { progressOf, progressCommand }
