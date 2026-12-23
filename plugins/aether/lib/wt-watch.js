'use strict'

// The watch a Lead leaves running beside a swarm run. It ends when a unit of the run is stuck,
// unattended and with its wait still open, when the run leaves its end mark, or when the run shows
// no sign of life past its silence cap. It writes nothing and touches no branch.
// Family: wt.

const fs = require('node:fs')
const path = require('node:path')
const { repoPaths } = require('./git.js')
const run = require('./run.js')
const { walkNoFollow } = require('./common.js')
const { loadSwarmConfig } = require('./wt-config.js')
const { readWaited } = require('./wt-stuck.js')

const DEFAULT_INTERVAL_SECONDS = 5

function parseInterval(value) {
  const seconds = typeof value === 'string' ? Number(value) : value
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('--interval must be a number of seconds above 0')
  }
  return seconds
}

function parseSilence(value) {
  const seconds = typeof value === 'string' ? Number(value) : value
  if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1) {
    throw new Error('--silence must be a whole number of seconds from 1')
  }
  return seconds
}

// The newest modification time under dir, files and folders alike, without following links.
// Stops early once an entry meets `freshAfter` when given.
// The heartbeat counts as a sign of life, since every pause of the stuck wait writes it.
function newestWriteMs(dir, freshAfter) {
  let newest = -Infinity
  walkNoFollow(dir, (_current, stat) => {
    if (stat.mtimeMs > newest) newest = stat.mtimeMs
    return freshAfter !== undefined && newest >= freshAfter
  })
  return newest
}

// Decline, delivery and end finish the unit's wait: its implementer is no longer working.
// Further rescue progress writes to the run directory; leftover unit files must not prolong liveness.
const ATTENDED = new Set(['declined', 'delivered', 'ended'])

// The run directory and the worktrees of units that are still going. A quiet run directory is
// still alive while such a unit worktree is being written. An attended unit's tree does not count:
// once the run directory itself is quiet, the watch ends instead of waiting out the silence cap
// on files that unit already left.
function newestActivityMs(mainRoot, runId, freshAfter) {
  let newest = newestWriteMs(run.runDir(mainRoot, runId), freshAfter)
  if (freshAfter !== undefined && newest >= freshAfter) return newest
  const attended = new Set()
  for (const record of readStuckRecords(mainRoot, runId)) {
    if (ATTENDED.has(record.state)) attended.add(record.task)
  }
  const root = run.worktreesDir(mainRoot, runId)
  let names
  try {
    names = fs.readdirSync(root)
  } catch {
    return newest // no unit worktrees
  }
  for (const name of names) {
    if (attended.has(name)) continue
    const found = newestWriteMs(path.join(root, name), freshAfter)
    if (found > newest) newest = found
    if (freshAfter !== undefined && newest >= freshAfter) return newest
  }
  return newest
}

const TASK_FILE = /^task-\d+\.json$/

function taskNumber(taskId) {
  return Number(String(taskId).slice('task-'.length))
}

// Every stuck record of the run, in task number order. A file that cannot be read is skipped: a
// half-written record must not stop the watch.
function readStuckRecords(mainRoot, runId) {
  const dir = run.stuckDir(mainRoot, runId)
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const records = []
  for (const name of names) {
    if (!TASK_FILE.test(name)) continue
    let record
    try {
      record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
    } catch {
      continue
    }
    if (!record || typeof record !== 'object' || typeof record.task !== 'string') continue
    records.push(record)
  }
  records.sort((a, b) => taskNumber(a.task) - taskNumber(b.task))
  return records
}

function endedMessage(records) {
  if (records.length === 0) return 'nada se trabó'
  if (records.length === 1) return 'hubo 1 unidad trabada'
  return `hubo ${records.length} unidades trabadas`
}

// The wait of a waiting record is open while the seconds its ticks have paused are below the stuck wait
// of the swarm config. The ticks measure the wait, not the wall clock: a suspended machine pauses both the
// ticks and the count. A wait with no counter yet (opened, not ticked) is open while its `at` plus the
// stuck wait is still ahead of now. A waiting record whose wait has closed is not announced as stuck.
function waitIsOpen(record, nowMs, stuckWaitSeconds, waited) {
  if (waited !== null) return waited < stuckWaitSeconds
  return Date.parse(record.at) + stuckWaitSeconds * 1000 > nowMs
}

// Polls the run until the end mark, an open wait or the silence cap ends the watch. Each poll
// probes in this order: the end mark first (once it exists the watch ends as ended, and a unit still
// waiting is listed there, since R4 says the end attended it), then the open stuck waits while the run
// is alive, then the silence cap.
// interval counts the seconds between polls (a number or a numeric text above 0, default 5);
// silence counts the seconds without a sign of life that end the watch as silent (a whole number
// or a whole-number text from 1, default loadSwarmConfig().watchSilenceSeconds). sleep(ms) and
// now() are injected by the tests (default setTimeout and Date.now).
async function watchCommand(cwd, runId, { interval, silence, sleep, now } = {}) {
  run.assertRunId(runId)
  const intervalSeconds = interval === undefined || interval === null ? DEFAULT_INTERVAL_SECONDS : parseInterval(interval)
  const config = loadSwarmConfig()
  const silenceCap = silence === undefined || silence === null ? config.watchSilenceSeconds : parseSilence(silence)
  const wait = typeof sleep === 'function' ? sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const clock = typeof now === 'function' ? now : () => Date.now()
  const { mainRoot } = repoPaths(cwd)
  const dir = run.runDir(mainRoot, runId)
  const endFile = run.launchEndFile(mainRoot, runId)
  for (;;) {
    // Checked on every poll: a run deleted while the watch waits has ended, and is not silent.
    if (!fs.existsSync(dir)) throw new Error(`run ${runId} not found`)
    // The end mark is probed before the stuck units: a unit still waiting after the end is already
    // attended (R4), so it is listed in the ended result and never reported as stuck.
    if (fs.existsSync(endFile)) {
      const records = readStuckRecords(mainRoot, runId)
      const stuck = records.map((record) => {
        const outcome = record.ended && typeof record.ended.outcome === 'string' && record.ended.outcome !== ''
          ? record.ended.outcome
          : record.state
        return { task: record.task, outcome }
      })
      return { watch: 'ended', run: runId, stuck, message: endedMessage(records) }
    }
    const nowMs = clock()
    const silentSeconds = (nowMs - newestActivityMs(mainRoot, runId, nowMs - silenceCap * 1000)) / 1000
    const silent = silentSeconds > silenceCap
    if (!silent) {
      const waiting = readStuckRecords(mainRoot, runId).filter((record) => (
        record.state === 'waiting' && waitIsOpen(record, nowMs, config.stuckWaitSeconds, readWaited(mainRoot, runId, record.task))
      ))
      if (waiting.length > 0) {
        const found = waiting[0]
        return {
          watch: 'stuck',
          run: runId,
          task: found.task,
          reason: found.reason,
          branch: found.branch,
          worktree: found.worktree,
          head: found.head,
          outside: found.outside,
          left: found.left,
        }
      }
    }
    // A unit left waiting by a run that died is a dead flow nobody will attend: each pause of the
    // stuck wait writes the heartbeat, so a silent run reports silence, not a stuck unit.
    if (silent) return { watch: 'silent', run: runId, message: 'sin señal de la corrida', silentSeconds }
    await wait(intervalSeconds * 1000)
  }
}

module.exports = { watchCommand, newestWriteMs, newestActivityMs }
