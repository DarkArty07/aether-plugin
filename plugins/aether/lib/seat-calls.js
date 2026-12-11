'use strict'

// One design-seat round, started and awaited in steps. `aether-lane` seat-start, seat-wait and seat-stop call it.
// Family: seat.

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { repoPaths } = require('./git.js')
const { readJsonOrNull, sleep } = require('./common.js')
const run = require('./run.js')
const autonomy = require('./autonomy.js')
const lanes = require('./lanes.js')
const { finishedResult } = require('./lane-calls.js')
const seats = require('./seats.js')
const { listProjectSkills } = require('./skill-brief.js')

const BIN = path.join(__dirname, '..', 'bin', 'aether-lane')
const SEAT_WAIT_SECONDS = 540
const POLL_MS = 250

// Each verb's usage, as the bin lists it.
const COMMANDS = {
  start:
    'seat-start <judge|writer|examiner> --session <id> [--author <model>] --feature specs/NNN-<topic> [--doc <spec|plan>] [--mode <full|short>] --superdelegation <on|off> --harnesses <h1,h2> [--exclude <id>[,<id>...]] --digest <digest>',
  wait: 'seat-wait <id> [--max <seconds>]',
  stop: 'seat-stop <id>',
}

// The same shapes seats.js checks for a round's id and its feature.
const SEAT_ID = new RegExp(`^(${lanes.SEATS.join('|')})-\\d{8}-\\d{6}-[0-9a-f]{4}$`)
const FEATURE = /^specs\/\d{3}-[A-Za-z0-9][A-Za-z0-9._-]*$/
const SESSION = /^[A-Za-z0-9-]+$/
const HARNESSES = /^[a-z]+(,[a-z]+)*$/
// The flags a start takes, plus the seat the bin adds before it calls start.
const START_FLAGS = ['seat', 'session', 'author', 'feature', 'doc', 'mode', 'superdelegation', 'harnesses', 'exclude', 'digest']

// ---- The round directory ----

function seatPaths(cwd, id) {
  if (!SEAT_ID.test(String(id))) throw new Error(`invalid seat round id: ${id}`)
  const { mainRoot } = repoPaths(cwd)
  const dir = run.workDir(mainRoot, 'seats', id)
  const file = (name) => path.join(dir, name)
  return {
    dir,
    // The runner's marker. seats.js marks the harness's processes seat/<id>, so the two are told apart.
    marker: `seat-call/${id}`,
    harnessMarker: `seat/${id}`,
    call: file('call.json'),
    // The pair the round runs on, written by seats.js once it has one.
    pair: file('pair.json'),
    message: file('message.md'),
    pid: file('pid'),
    result: file('result.json'),
    // Writer rounds only. continued says the round started from a partial; partial is what seat-stop saved.
    continued: file('continued.json'),
    partial: file('partial.json'),
  }
}

// ---- start ----

function requireFlag(flags, name) {
  if (typeof flags[name] !== 'string' || flags[name] === '') throw new Error(`seat-start needs --${name}`)
  return flags[name]
}

// The flags of a start, checked, with the feature as seats.js reads it: relative, without a closing slash.
function checkedFlags(flags) {
  const { seat } = flags
  if (!lanes.SEATS.includes(seat)) throw new Error(`usage: aether-lane ${COMMANDS.start}`)
  const unknown = Object.keys(flags).find((name) => !START_FLAGS.includes(name))
  if (unknown !== undefined) throw new Error(`seat-start takes no --${unknown}: usage: aether-lane ${COMMANDS.start}`)
  const session = requireFlag(flags, 'session')
  if (!SESSION.test(session)) throw new Error(`--session must be letters, digits and dashes, not ${session}`)
  const feature = requireFlag(flags, 'feature').split(path.sep).join('/').replace(/\/+$/, '')
  if (!FEATURE.test(feature)) throw new Error(`--feature must be specs/NNN-<topic>, not ${flags.feature}`)
  let doc = null
  if (flags.doc !== undefined) {
    if (seat !== 'writer') throw new Error('--doc applies to the writer only')
    if (flags.doc !== 'spec' && flags.doc !== 'plan') throw new Error(`--doc must be spec or plan, not ${flags.doc}`)
    doc = flags.doc
  }
  let mode = 'full'
  if (flags.mode !== undefined) {
    if (seat !== 'examiner') throw new Error('--mode applies to the examiner only')
    if (flags.mode !== 'full' && flags.mode !== 'short') throw new Error(`--mode must be full or short, not ${flags.mode}`)
    mode = flags.mode
  }
  const superdelegation = requireFlag(flags, 'superdelegation')
  if (superdelegation !== 'on' && superdelegation !== 'off') throw new Error(`--superdelegation must be on or off, not ${superdelegation}`)
  const harnesses = requireFlag(flags, 'harnesses')
  if (!HARNESSES.test(harnesses)) throw new Error(`--harnesses must be harness names separated by commas, not ${harnesses}`)
  const digest = requireFlag(flags, 'digest')
  const author = typeof flags.author === 'string' && flags.author !== '' ? flags.author : null
  // The same pair ids as `aether-lane pick --exclude`: the pairs this round already tried.
  const exclude = seats.excludeList(flags.exclude)
  return { seat, session, author, feature, doc, mode, superdelegation, harnesses, digest, exclude }
}

// The message the Lead saved for a round, where the mod's bins look for it: <checkout>/.aether/tmp/seats/<session>/message.md.
function messageFile(top, session) {
  return path.join(top, '.aether', 'tmp', 'seats', session, 'message.md')
}

// Starts a round in the background. flags are the verb's flags by name, with the seat as flags.seat. The mod runs
// this in Claude Code's own environment, which has none of the session's exports, so the options come in the flags
// and the runner gets them as the variables seats.js reads.
function start(cwd, flags, { env = process.env, now = Date.now() } = {}) {
  const checked = checkedFlags(flags)
  const { worktree: top } = repoPaths(cwd)
  const refusal = autonomy.launchRefusal(top, { session: checked.session, dataDir: run.dataDir(env), now })
  if (refusal) return { started: false, refused: true, stop: refusal.stop, run: refusal.id, reason: refusal.message }
  let message
  try {
    message = fs.readFileSync(messageFile(top, checked.session), 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return { unavailable: 'message' }
    throw err
  }
  if (lanes.digest(message) !== checked.digest) return { unavailable: 'digest' }

  const id = `${checked.seat}-${run.newRunId()}`
  const paths = seatPaths(cwd, id)
  fs.mkdirSync(paths.dir, { recursive: true })
  fs.writeFileSync(paths.message, message)
  run.writeJson(paths.call, { id, ...checked, startedAt: Date.now() })
  const runner = spawn(process.execPath, [BIN, '_seat', id], {
    cwd: top,
    detached: true,
    stdio: 'ignore',
    // laneEnv drops CLAUDE_CONFIG_DIR and CLAUDE_CODE_PLUGIN_CACHE_DIR, which the data directory may come from: the
    // runner is told where it is, so its log lands where the report looks.
    env: {
      ...lanes.laneEnv(env, paths.marker),
      AETHER_DATA_DIR: run.dataDir(env),
      AETHER_SUPERDELEGATION: checked.superdelegation,
      AETHER_LANE_HARNESSES: checked.harnesses,
    },
  })
  runner.unref()
  fs.writeFileSync(paths.pid, `${runner.pid}\n`)
  const projectSkills = listProjectSkills(top)
  return { started: true, id, at: Date.now(), projectSkills, projectSkillsBlock: seats.boundedProjectSkillsBlock(projectSkills) }
}

// ---- The runner ----

// Writes the result whole or not at all: wait never reads a half-written file.
function writeResult(paths, outcome) {
  const temporary = `${paths.result}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify({ done: true, ...outcome })}\n`)
  fs.renameSync(temporary, paths.result)
}

// The value an Examiner's round keeps in result.json once its exam is stored: the digest of the stored exam.json and
// the count of its tests, never the tests (issue 184). Only a stored exam has a `stored` path, so a Judge's or a
// Writer's value comes back as it is. A stored exam that cannot be read throws: the round then ends as an exit 1.
function withoutExamTests(value) {
  if (!value || typeof value.stored !== 'string' || typeof value.result !== 'object' || value.result === null) return value
  const bytes = fs.readFileSync(path.join(value.stored, 'exam.json'))
  const { tests } = JSON.parse(bytes)
  const digest = crypto.createHash('sha256').update(bytes).digest('hex')
  return { ...value, result: { redacted: true, testCount: tests.length, digest } }
}

// Runs the round that start prepared, through the same code as `aether-lane seat`, and records its reply as the
// result. It does not catch the signal stop sends: seats.js does that while a round runs, kills the harness and
// removes the worktree. It never throws; whatever breaks becomes an exit-1 result.
async function runSeat(cwd, id) {
  const paths = seatPaths(cwd, id)
  let outcome
  let startedAt = Date.now()
  try {
    const call = JSON.parse(fs.readFileSync(paths.call, 'utf8'))
    if (Number.isFinite(call.startedAt)) startedAt = call.startedAt
    const message = fs.readFileSync(paths.message, 'utf8')
    const author = call.author === null ? [] : ['--author', call.author]
    const doc = call.doc === null ? [] : ['--doc', call.doc]
    const mode = call.mode === 'short' ? ['--mode', 'short'] : []
    const exclude = Array.isArray(call.exclude) && call.exclude.length > 0 ? ['--exclude', call.exclude.join(',')] : []
    const argv = [call.seat, '--session', call.session, '--id', id, '--feature', call.feature, ...author, ...doc, ...mode, ...exclude]
    const { exitCode, value } = await seats.seatCommand(argv, { input: message, env: process.env, cwd })
    outcome = { exitCode, value: withoutExamTests(value) }
  } catch (err) {
    outcome = { exitCode: 1, value: { error: err.message } }
  }
  // How long the round took since its start, for the workflow to record (issue 62).
  writeResult(paths, { ...outcome, durationMs: Date.now() - startedAt })
  fs.rmSync(paths.pid, { force: true })
}

// ---- wait, stop ----

// Whether the round's runner lives: its pid file names a process that carries the runner's marker and is not a zombie.
// A pid the system gave to something else since, or a runner stop ended, is not it.
function runnerAlive(paths) {
  let pid
  try {
    pid = Number.parseInt(fs.readFileSync(paths.pid, 'utf8'), 10)
  } catch {
    return false
  }
  if (!(pid > 0)) return false
  try {
    const environ = fs.readFileSync(`/proc/${pid}/environ`, 'utf8')
    if (!environ.split('\0').includes(`AETHER_LANE_CALL=${paths.marker}`)) return false
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat[stat.lastIndexOf(')') + 2] !== 'Z'
  } catch {
    return false
  }
}

// A Writer or Examiner round that is still running: how long since its newest allowed write, or null when
// nothing it may write has changed, the baseline is not there yet, or the worktree is gone. A Judge has no key.
function changedMsOf(paths, id, at) {
  const call = readJsonOrNull(paths.call) || {}
  const seat = typeof call.seat === 'string' ? call.seat : String(id).split('-')[0]
  if (seat !== 'writer' && seat !== 'examiner') return undefined
  return seats.changedAge(path.join(paths.dir, 'wt'), readJsonOrNull(path.join(paths.dir, 'baseline.json')), seat, call.feature, call.doc ?? null, at)
}

// Still running. elapsedMs is absent when the start time was not recorded. changedMs is absent for a Judge.
function runningReply(paths, id) {
  const at = Date.now()
  const startedAt = readJsonOrNull(paths.call)?.startedAt
  const out = { done: false }
  if (Number.isFinite(startedAt)) out.elapsedMs = Math.max(0, at - startedAt)
  const changedMs = changedMsOf(paths, id, at)
  if (changedMs !== undefined) out.changedMs = changedMs
  out.at = at
  return out
}

// The reply a workflow reads. An Examiner's result.json names its exam by digest and count (withoutExamTests), so the
// tests come back here from the stored exam, when its exam.json still has that digest (issue 184). When it does not,
// the reply keeps the digest alone: that fits no answer, and the workflow asks for another try.
function withExamTests(done) {
  const value = done.value
  if (typeof value !== 'object' || value === null || typeof value.stored !== 'string') return done
  if (typeof value.result !== 'object' || value.result === null || value.result.redacted !== true) return done
  try {
    const bytes = fs.readFileSync(path.join(value.stored, 'exam.json'))
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== value.result.digest) return done
    return { ...done, value: { ...value, result: JSON.parse(bytes) } }
  } catch {
    return done
  }
}

// The result of a round, with the time it took (durationMs), or { done: false, elapsedMs, at } when it still runs after
// maxSeconds, with the time since it started: the workflow has no clock, and takes its time caps from these (issue 62).
// A Writer or an Examiner round also names changedMs. Every reply names at, this bin's clock.
// A round whose runner is gone and left no result is a result too, an exit-1 one, so that nobody waits for it.
async function wait(cwd, id, { maxSeconds = null } = {}) {
  const paths = seatPaths(cwd, id)
  if (!fs.existsSync(paths.dir)) throw new Error(`no such seat round: ${id}`)
  const deadline = Date.now() + (maxSeconds ?? SEAT_WAIT_SECONDS) * 1000
  const startedAt = readJsonOrNull(paths.call)?.startedAt
  const elapsed = () => (Number.isFinite(startedAt) ? Math.max(0, Date.now() - startedAt) : null)
  const stamp = (value) => ({ ...value, at: Date.now() })
  for (;;) {
    const done = finishedResult(paths)
    if (done) return stamp(withExamTests(done))
    if (!runnerAlive(paths)) {
      // The runner writes its result and then drops its pid: a result that came between the two reads is the answer.
      const finished = finishedResult(paths)
      return stamp(finished ? withExamTests(finished) : { done: true, exitCode: 1, value: { error: `the seat round ${id} ended without a result` }, durationMs: elapsed() })
    }
    if (Date.now() >= deadline) return runningReply(paths, id)
    await sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())))
  }
}

// Ends a round: the runner, whose signal handler in seats.js keeps a Writer's partial, kills the harness and removes
// the worktree, and then whatever still carries the harness's marker.
function stop(cwd, id) {
  const paths = seatPaths(cwd, id)
  if (!fs.existsSync(paths.dir)) throw new Error(`no such seat round: ${id}`)
  const runner = lanes.killGroup(paths.pid, paths.marker)
  const marked = lanes.killMarked(paths.harnessMarker)
  // The pair the round ran on, when it had one: the workflow leaves it out of the next try after a round it ended at its cap.
  const pair = readJsonOrNull(paths.pair)?.pair
  const out = { stopped: runner.killed || marked.length > 0, ...(typeof pair === 'string' ? { pair } : {}) }
  // A Judge writes neither file, so its stop stays { stopped, pair }. continued is named only when this round
  // started from a partial. The Writer's partial is named only when partial.json was written: a runner killed
  // before the save finished must not be reported as having left nothing, so the workflow keeps what it holds.
  // An empty list means the try left nothing. An Examiner names paths and the folder, never the text, and only
  // once partial-paths.json is written: a missing file keeps what the workflow holds, and an empty list clears it.
  // That file, not continued.json, is the save. The signal can finish the save before continued.json exists.
  if (String(id).startsWith('examiner-')) {
    if (fs.existsSync(paths.continued) && readJsonOrNull(paths.continued)?.continued === true) out.continued = true
    const saved = readJsonOrNull(path.join(paths.dir, 'partial-paths.json'))
    if (saved && Array.isArray(saved.partialPaths)) {
      out.partialPaths = saved.partialPaths
      if (saved.partialPaths.length > 0 && typeof saved.partialDir === 'string' && saved.partialDir !== '') out.partialDir = saved.partialDir
    }
    return out
  }
  if (!fs.existsSync(paths.continued)) return out
  if (readJsonOrNull(paths.continued)?.continued === true) out.continued = true
  if (!fs.existsSync(paths.partial)) return out
  const partial = readJsonOrNull(paths.partial)
  out.partial = Array.isArray(partial) ? partial : []
  return out
}

module.exports = { SEAT_WAIT_SECONDS, COMMANDS, messageFile, start, wait, stop, runSeat }
