'use strict'

// Launching, running and waiting for one delegate attempt that runs on an external pair. `start` launches `run` in a
// process of its own, detached from the mod's hook, and returns at once; `run` (runTask) reads the external file that
// `begin` wrote (lib/delegate-task.js) and does the work: an editing task through `aether-lane delegate`
// (lib/lane-delegate.js), which comes back as a unit branch with its tests and a review by another pair; a read-only
// task through the chain of read-only delegates (lib/delegate-chain.js). It writes the result where `wait` finds it,
// `<dataDir>/delegates/results/<session-task-key>.json`, and a `result` entry in the delegate log. `wait` polls for that file. Nothing
// here merges, pushes or writes in the Lead's checkout: the Lead judges the attempt with `aether-delegate verdict` and
// merges with aether-wt.
// Family: delegate.

const childProcess = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isObject, isText, messageOf, pidAlive, sleep: realSleep } = require('./common.js')
const { pairId, nativeModels, loadPairs } = require('./pairs.js')
const log = require('./delegate-log.js')
const delegateTask = require('./delegate-task.js')
const autonomy = require('./autonomy.js')
const checksLib = require('./delegate-checks.js')
const delegateChain = require('./delegate-chain.js')
const laneDelegate = require('./lane-delegate.js')
const { readGenerated } = require('./plan.js')
const lanes = require('./lanes.js')
const laneProcess = require('./lane-process.js')
const { delegateMarker, keptDirOf } = require('./delegate-calls.js')
const { newRunId } = require('./run.js')
const { loadLadder } = require('./ladder.js')
const levels = require('./levels.js')
const { readDelegateSettings } = require('./session.js')

const BIN = path.join(__dirname, '..', 'bin', 'aether-delegate')
const ID = /^[A-Za-z0-9_-]+$/
const POLL_MS = 250
// The longest single wait: under the engine's limit on one step, so the mod asks again rather than being cut off.
const MAX_WAIT_SECONDS = 540
// The longest reason an attempt records (issue 240): one line of the cause, never the brief or an answer.
const REASON_MAX = 300

// ---- the files of a launch ----

const delegatesDir = (dataDir) => path.join(dataDir, 'delegates')
const externalFile = (dataDir, id, session) => path.join(delegatesDir(dataDir), 'external', `${log.fileKey(session, id)}.json`)
const resultFile = (dataDir, id, session) => path.join(delegatesDir(dataDir), 'results', `${log.fileKey(session, id)}.json`)
const runFile = (dataDir, id, session) => path.join(delegatesDir(dataDir), 'run', `${log.fileKey(session, id)}.json`)
const runLog = (dataDir, id, session) => path.join(delegatesDir(dataDir), 'run', `${log.fileKey(session, id)}.log`)
// The marks of an attempt sit next to its run file, with the same key and never a .json name, so stopAll does not read them as a run.
const marksFile = (dataDir, id, session) => path.join(delegatesDir(dataDir), 'run', `${log.fileKey(session, id)}.marks`)
const marksOfRunFile = (file) => file.replace(/\.json$/, '.marks')

function assertId(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error(`the delegate id must be letters, digits, - and _, not ${JSON.stringify(id)}`)
}

// The first of the candidates that is text, as one line of at most REASON_MAX characters; null when none is.
function reasonOf(...candidates) {
  for (const value of candidates) {
    if (!isText(value)) continue
    const line = value.replace(/\s+/g, ' ').trim()
    return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 3)}...` : line
  }
  return null
}

let writeCounter = 0

// Written whole or not at all: `wait` reads these files while `run` writes them.
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${++writeCounter}.tmp`
  try {
    fs.writeFileSync(tmp, text)
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

function readJson(file) {
  try {
    return { found: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) }
  } catch (err) {
    return { found: err.code !== 'ENOENT', value: null }
  }
}

// The Claude model an editing charge runs on: the model of its rung in config/ladder.json, found by the step. A step
// that is already a native model name (an external file written before 0.37.0) stands for itself. Null when the ladder
// has no such step (issue 240: `aether-lane delegate` takes the model, never the step).
function claudeModelOf(step) {
  if (!isText(step)) return null
  if (nativeModels(loadPairs().pairs).includes(step)) return step
  const rung = loadLadder().rungs.find((entry) => entry.step === step)
  return rung ? rung.model : null
}

// ---- the marks of an attempt ----

// The processes of an attempt that a walk of the process tree cannot find once its runner is gone (their parent is init):
// the marker every process of the attempt inherits, `delegate/<fileKey(session, id)>` (the key lib/delegate-chain.js gives
// the harness call, one for each attempt of the task; with no session the key is the id), and the prefix of each lane run
// of an editing attempt, `<laneRunId>/`. The file is written when the attempt begins, and again with the prefix of the lane
// run before its command starts.
function writeMarks(dataDir, id, session, attempt, prefixes, marker) {
  writeAtomic(marksFile(dataDir, id, session), `${JSON.stringify({ attempt, markers: [marker], prefixes })}\n`)
}

// The pids of the live processes that carry the marks in the file at marksPath; none when the file is missing or unreadable.
function markedPidsOf(marksPath) {
  const marks = readJson(marksPath).value
  if (!isObject(marks)) return []
  return laneProcess.markedProcessesOf({ markers: Array.isArray(marks.markers) ? marks.markers : [], prefixes: Array.isArray(marks.prefixes) ? marks.prefixes : [] }).map((found) => found.pid)
}

// Ends the marked processes of the attempt whose marks are in marksPath, if it has any.
function sweepMarkFile(marksPath, { graceMs = STOP_GRACE_MS } = {}) {
  const pids = markedPidsOf(marksPath)
  if (pids.length > 0) laneProcess.endProcesses(pids, { graceMs })
}

// Ends the marked processes of an attempt: the rescue of a dead runner (`wait`) and the start of the next attempt use it.
function sweepMarks(dataDir, id, session, options) {
  sweepMarkFile(marksFile(dataDir, id, session), options)
}

// ---- start ----

// The pid and recorded attempt of the run file of `id` when that run is alive, else null. Alive is what `wait` takes
// (pidAlive), and not a zombie, and a process that started no later than the run file says: `stop` makes the same
// start check, so a reused pid is not mistaken for the run (R14). Without /proc the pid answer alone decides.
function liveRun(dataDir, id, session) {
  const run = readJson(runFile(dataDir, id, session)).value
  if (!isObject(run) || !Number.isInteger(run.pid) || run.pid <= 0 || !pidAlive(run.pid)) return null
  const { fields } = readProcStat(run.pid)
  if (fields !== null && fields[0] === 'Z') return null
  const started = procStartMs(fields)
  if (started !== null && typeof run.startedAt === 'number' && started > run.startedAt + START_SLACK_MS) return null
  return { pid: run.pid, attempt: Number.isInteger(run.attempt) ? run.attempt : null }
}

// Launches `node <binPath> run --id <id>` in cwd, detached, with its output in run/<session-task-key>.log, and records its pid,
// startedAt and external attempt in run/<session-task-key>.json. A run of the same attempt (or a pre-upgrade run file with no
// attempt) that is alive and has no result yet is not launched again: the pid is returned with `alive: true` and nothing is
// removed (R14). A live run of an earlier attempt is stopped first, and any earlier result is removed before launching.
function start({ id, session = null, cwd, dataDir }, { spawn = childProcess.spawn, binPath = BIN } = {}) {
  assertId(id)
  const ext = readJson(externalFile(dataDir, id, session)).value
  const attempt = isObject(ext) && Number.isInteger(ext.attempt) ? ext.attempt : null
  const rFile = runFile(dataDir, id, session)
  const alive = liveRun(dataDir, id, session)
  if (alive !== null && !isObject(readJson(resultFile(dataDir, id, session)).value)) {
    const sameAttempt = alive.attempt === null || attempt === null || alive.attempt === attempt
    if (sameAttempt) return { started: false, alive: true, id, pid: alive.pid }
    const stopped = stopRunFile(rFile)
    // Preserve the previous owner's markers. A replacement might race a still live writer.
    if (stopped.reason || liveRun(dataDir, id, session)) {
      return { started: false, blocked: true, id, reason: 'previous runner could not be verified as stopped' }
    }
  }
  // With no runner left, the marked processes of the earlier attempt go before the new one launches. A runner that was
  // stopped above swept its own marks already; the marks file of the earlier attempt goes at this launch either way.
  if (alive === null) sweepMarks(dataDir, id, session)
  fs.rmSync(marksFile(dataDir, id, session), { force: true })
  fs.rmSync(resultFile(dataDir, id, session), { force: true })
  const logPath = runLog(dataDir, id, session)
  fs.mkdirSync(path.dirname(logPath), { recursive: true })
  const out = fs.openSync(logPath, 'a')
  let child
  try {
    child = spawn(process.execPath, [binPath, 'run', '--id', id, ...(session ? ['--session', session] : [])], {
      cwd,
      detached: true,
      stdio: ['ignore', out, out],
      env: { ...process.env, AETHER_DATA_DIR: dataDir },
    })
  } finally {
    fs.closeSync(out)
  }
  if (typeof child.on === 'function') child.on('error', () => {})
  child.unref()
  if (!Number.isInteger(child.pid)) throw new Error(`the run of delegate ${id} did not start`)
  const record = { pid: child.pid, startedAt: Date.now() }
  if (attempt !== null) record.attempt = attempt
  writeAtomic(rFile, `${JSON.stringify(record)}\n`)
  return { started: true, id, pid: child.pid }
}

// ---- run ----

function pairOf(pair) {
  if (!isObject(pair)) return null
  const { harness, model, effort } = pair
  return { id: isText(pair.id) ? pair.id : pairId(harness, model, effort), harness, model, effort }
}

function judgeLine(id) {
  return `Judge it: aether-delegate verdict --task ${id} --verdict approve|fix|infeasible`
}

// A stop reason that keeps a read-only delegate pending for the Lead's verdict:
// anything other than `end_turn` or `tool_use` (a cut-off or refused turn such
// as `max_tokens`, `length`, `incomplete`, `refusal`, `content_filter`, or no
// stop reason at all, as with agy, codex and muse), so an unknown or partial
// answer stays pending (A143, issue #320).
const held = (reason) => reason !== 'end_turn' && reason !== 'tool_use'

// The judge line of a read-only result whose checks pass: the answer below already closed the task (spec 044, D11),
// so the Lead only judges again when the answer itself is wrong.
function readOnlyClosedLine(id) {
  return `Closed by the system as approved: the read-only checks passed. When the answer is wrong, reopen it: aether-delegate verdict --task ${id} --verdict fix|infeasible`
}

function checksLine(checks) {
  if (!checks) return 'Checks: none'
  return checks.ok ? 'Checks: pass' : `Checks: FAIL (${checks.reasons.join('; ')})`
}

function testsLine(tests) {
  if (!isObject(tests)) return 'Tests: none were given'
  if (tests.timedOut) return `Tests: ${tests.command} timed out`
  return `Tests: ${tests.command} ${tests.passed ? 'passed' : `failed (exit ${tests.exitCode})`}`
}

function reviewLines(review) {
  if (!isObject(review)) return ['Review: none']
  if (review.status !== 'done') return [`Review: ${review.status === 'none' ? `none (${review.cause ?? 'no pair'})` : 'no verdict from the pairs tried'}`]
  const by = pairOf(review.pair)
  const lines = [`Review by ${by ? by.id : 'another pair'}: ${review.verdict}${isText(review.summary) ? ` (${review.summary})` : ''}`]
  for (const finding of Array.isArray(review.findings) ? review.findings : []) {
    lines.push(`- ${typeof finding === 'string' ? finding : JSON.stringify(finding)}`)
  }
  return lines
}

// The `findings` the lane command reads as a file: the external file holds them as lines, or already as a file.
function findingsFile(dataDir, external) {
  if (typeof external.findings === 'string' && external.findings !== '') return external.findings
  if (!Array.isArray(external.findings) || external.findings.length === 0) return null
  const file = path.join(delegatesDir(dataDir), 'in', `${log.fileKey(external.session ?? null, external.id)}-${external.attempt}-findings.md`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${external.findings.join('\n')}\n`)
  return file
}

// The earlier work a correction or a rise starts from: the patch of the same entry the brief describes, when `carry`
// is on (lib/delegate-log.js). A patch the entry names but whose file is gone carries nothing.
function carryFile(dataDir, external) {
  if (typeof external.carry === 'string' && external.carry !== '') return external.carry
  if (external.carry !== true) return null
  return log.previousWork(log.readEntries(dataDir, { task: external.id, session: external.session ?? null }))?.patch ?? null
}

// The delegate's work as one patch: what it committed since base and what it left uncommitted, new files included. A
// throwaway index holds the snapshot, so the worktree's own index is not touched.
function savePatch(worktree, base, file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-patch-'))
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') }
    const git = (args) => {
      const r = childProcess.spawnSync('git', args, { cwd: worktree, env, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 })
      if (r.error) throw r.error
      if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.toString('utf8').trim()}`)
      return r.stdout
    }
    git(['read-tree', 'HEAD'])
    git(['add', '-A'])
    const patch = git(['diff', '--cached', '--binary', '--no-renames', base || 'HEAD'])
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, patch)
    return file
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

function editsChecks(worktree, base, owns, tests) {
  try {
    return checksLib.checkEdits({ files: checksLib.changedFiles(worktree, base), owns, tests, generated: readGenerated(worktree) })
  } catch (err) {
    const testStatus = isObject(tests) && typeof tests.passed === 'boolean' ? (tests.passed ? 'pass' : 'fail') : 'none'
    return { kind: 'edits', ok: false, empty: false, outside: [], tests: testStatus, reasons: [`the worktree ${worktree} cannot be read: ${messageOf(err)}`] }
  }
}

function editsText(external, done, checks, patch, checkBase) {
  const pair = pairOf(done.pair)
  return [
    `Aether delegate task ${external.id}, attempt ${external.attempt} (step ${external.step}): the work of ${pair ? `${pair.model} at ${pair.effort} on ${pair.harness} (pair ${pair.id})` : 'an external pair'}.`,
    `Branch: ${done.branch} at ${done.head}, in the worktree ${done.worktree}, from base ${done.base}, checked against ${checkBase ?? done.base}.`,
    ...(isText(done.summary) ? [`Summary: ${done.summary}`] : []),
    testsLine(done.tests),
    ...reviewLines(done.review),
    checksLine(checks),
    // The lane command did not start this attempt from the earlier work (`carry` is why): the Lead judges work the pair had to rebuild.
    ...(done.continued !== true && isText(done.carry) ? [`Carry refused: ${done.carry}; this attempt did not start from that work, so check that it rebuilt it.`] : []),
    ...(patch ? [`Patch: ${patch}`] : []),
    `Merge it, once approved: ${done.merge}`,
    judgeLine(external.id),
  ].join('\n')
}

// The folder of the attempt's kept results, when it holds any; null when the attempt left nothing. It never throws:
// a folder that cannot be read is not reported, and the attempt keeps its outcome.
function keptFolder(dataDir, key, attempt) {
  if (!Number.isInteger(attempt)) return null
  const dir = keptDirOf(dataDir, key, attempt)
  try {
    return fs.existsSync(dir) && fs.readdirSync(dir).length > 0 ? dir : null
  } catch {
    return null
  }
}

async function runEdits(external, { cwd, dataDir, marks, laneRunId }, delegateCommand) {
  // Like the read-only chain, an editing run starts no pair while the quota brake holds the run: the pause is its own
  // outcome (status `paused`), not a failure, and the task is relaunched with the same AETHER-TASK after the reset.
  const pause = autonomy.launchRefusal(cwd, { session: external.session ?? null, dataDir })
  if (pause && pause.stop === 'quota') {
    const none = { pair: null, branch: null, worktree: null, base: null, checkBase: null, head: null, patch: null, answer: null, review: null }
    return { result: { ok: false, status: 'paused', text: null, checks: null, reason: reasonOf(pause.message) }, entry: none }
  }
  const model = external.nativeModel ?? claudeModelOf(external.step)
  if (model === null) {
    const named = isText(external.step) ? external.step : 'none'
    return { result: { ok: false, status: 'failed', text: null, checks: null, reason: reasonOf(`the step ${named} is not a rung of config/ladder.json`) }, entry: { pair: null, branch: null, worktree: null, base: null, checkBase: null, head: null, patch: null, answer: null, review: null } }
  }
  const flags = { brief: external.brief, model, effort: external.effort, owns: external.owns.join(',') }
  if (isText(external.tests)) flags.tests = external.tests
  if (isText(external.session)) flags.session = external.session
  if (isText(external.pin)) flags.pair = external.pin
  if (isText(external.id)) flags.task = external.id
  const carry = carryFile(dataDir, external)
  if (carry) flags.carry = carry
  const findings = findingsFile(dataDir, external)
  if (findings) flags.findings = findings
  // This process was started detached by `start`, without the Lead's Bash environment, so the lane gate would read no
  // switch and no harnesses. The session's delegate file has them: with superdelegation on, the command gets them in its environment.
  const settings = readDelegateSettings(dataDir, external.session)
  const settingsDeps = settings && settings.lanes === true ? { env: { ...process.env, AETHER_SUPERDELEGATION: 'on', AETHER_LANE_HARNESSES: settings.harnesses.join(',') } } : {}
  // The lane run has its id before its command starts, so its processes carry the `<runId>/` mark that a rescue sweeps (the
  // mark is written first). lib/lane-delegate.js takes the id from deps.newRunId.
  marks([`${laneRunId}/`])
  // The editing path keeps what a failed call left in its worktree's .aether/tmp/ in this folder (spec 056, R8).
  const keptDir = Number.isInteger(external.attempt) ? keptDirOf(dataDir, log.fileKey(external.session ?? null, external.id), external.attempt) : null
  const deps = { ...settingsDeps, ...(external.route ? { route: external.route } : {}), newRunId: () => laneRunId, ...(keptDir === null ? {} : { keptDir }) }

  let done
  try {
    done = await delegateCommand(cwd, flags, deps)
  } catch (err) {
    done = { status: 'failed', reason: messageOf(err) }
  }
  // The pairs the command chose for itself and that did not deliver, in order. The result line keeps why each one did not
  // (`tried`), and an attempt that did not deliver names them to the Lead (`ran`): the pair of the launch may not be among
  // them (issue 403). A command that broke says nothing of its pairs, and so does the result.
  const attempts = Array.isArray(done?.tried) ? done.tried : null
  const tried = attempts?.length > 0 ? { tried: attempts.map(({ pair, cause }) => ({ pair, cause })) } : {}
  if (!isObject(done) || done.status !== 'done') {
    const status = isObject(done) && isText(done.status) ? done.status : 'failed'
    const ran = attempts === null ? {} : { ran: attempts.map((entry) => entry.pair) }
    if (status === 'blocked') {
      const question = isText(done.question) ? done.question : isText(done.reason) ? done.reason : isText(done.cause) ? done.cause : 'blocked'
      const lastTried = attempts?.at(-1)
      const patch = isText(lastTried?.patch) ? lastTried.patch : null
      const gaveUp = (attempts ?? []).filter((entry) => entry !== lastTried && entry.cause === 'gave-up')
      const text = [question, ...gaveUp.map((entry) => `${entry.pair} gave up before it: ${entry.detail}`), ...(patch ? [`Patch: ${patch}`] : [])].join('\n')
      return { result: { ok: false, status: 'blocked', text, checks: null, reason: reasonOf(question), ...ran }, entry: { pair: pairOf(done.pair), branch: null, worktree: null, base: null, checkBase: null, head: null, patch, answer: null, review: null, ...tried } }
    }
    const reason = isObject(done) ? reasonOf(done.reason, done.cause) : null
    return { result: { ok: false, status, text: null, checks: null, reason, ...ran }, entry: { pair: null, branch: null, worktree: null, base: null, checkBase: null, head: null, patch: null, answer: null, review: null, ...tried } }
  }
  // The commit the delegate's branch was built on, not the launch base: when the Lead committed
  // between the launch and the harvest, the branch forked later, and those commits do not count
  // (issue 178). The result records it as checkBase.
  const checkBase = checksLib.forkBase(done.worktree, done.base)
  const checks = editsChecks(done.worktree, checkBase, external.owns, done.tests)
  let patch = null
  try {
    patch = savePatch(done.worktree, checkBase, path.join(delegatesDir(dataDir), 'patches', `${log.fileKey(external.session ?? null, external.id)}-${external.attempt}.patch`))
  } catch {
    // A patch that cannot be saved costs a later correction its starting point, not this attempt its result.
  }
  return {
    result: { ok: true, status: 'done', text: editsText(external, done, checks, patch, checkBase), checks, reason: null },
    entry: { pair: pairOf(done.pair), branch: done.branch ?? null, worktree: done.worktree ?? null, base: done.base ?? null, checkBase: checkBase ?? null, head: done.head ?? null, patch, answer: null, review: done.review ?? null, ...tried },
  }
}

async function runReadOnly(external, { cwd, dataDir }, runChain) {
  const config = lanes.loadConfig()
  // The copy is of the tree the brief names with AETHER-TREE: (spec 033, D4), else of the Lead's checkout. A tree that is gone
  // ends the attempt: the checkout is never copied in its place, because the answer would be about the wrong tree (issue 185).
  const tree = isText(external.tree) ? external.tree : null
  if (tree !== null && !fs.existsSync(tree)) {
    return { result: { ok: false, status: 'failed', text: null, checks: null, reason: reasonOf(`tree not found: ${tree}`) }, entry: { pair: null, branch: null, worktree: null, base: null, checkBase: null, head: null, patch: null, answer: null, review: null } }
  }
  const chain = await runChain({ cwd: tree ?? cwd, id: external.id, session: external.session ?? null, external, config, dataDir })
  const last = Array.isArray(chain.attempts) && chain.attempts.length > 0 ? chain.attempts[chain.attempts.length - 1] : null
  const pair = last ? pairOf(last) : null
  // The pairs that ran it, for an end that did not deliver, as in runEdits.
  const ran = Array.isArray(chain.attempts) ? { ran: chain.attempts.map(({ harness, model, effort }) => pairId(harness, model, effort)) } : {}
  const changed = Array.isArray(chain.changed) ? chain.changed : []
  const none = { pair, branch: null, worktree: null, base: null, checkBase: null, head: null, patch: null, answer: null, review: null }
  // The quota brake paused the run: the pause is its own outcome, not a failure for the mod to rescue on Claude.
  if (chain.status === 'paused') {
    return { result: { ok: false, status: 'paused', text: null, checks: null, reason: reasonOf(chain.detail) }, entry: none }
  }
  if (chain.status === 'violation') {
    const checks = checksLib.checkReadOnly({ files: changed })
    return { result: { ok: false, status: 'violation', text: null, checks, reason: reasonOf(chain.reason, last?.detail, chain.detail), ...ran }, entry: none }
  }
  if (!chain.ok) return { result: { ok: false, status: chain.status ?? 'failed', text: null, checks: null, reason: reasonOf(chain.reason, last?.detail, chain.detail), ...ran }, entry: none }
  const answer = typeof chain.text === 'string' ? chain.text : ''
  const checks = checksLib.checkReadOnly({ answer, files: changed })
  const answerPath = path.join(delegatesDir(dataDir), 'answers', `${log.fileKey(external.session ?? null, external.id)}-${external.attempt}.md`)
  let saved = null
  try {
    fs.mkdirSync(path.dirname(answerPath), { recursive: true })
    fs.writeFileSync(answerPath, answer)
    saved = answerPath
  } catch {
    // The Lead still reads the answer in the text.
  }
  // A chain the turn cut off, refused, or ended with no stop reason stays pending:
  // its text names the judge instead of the automatic closing, and `runTask`
  // below does not close it.
  const heldBack = held(chain.stopReason)
  const text = [chain.attribution, '', answer, '', checksLine(checks), checks.ok && !heldBack ? readOnlyClosedLine(external.id) : judgeLine(external.id)].filter((part) => part !== null && part !== undefined).join('\n')
  return { result: { ok: true, status: chain.status ?? 'ok', text, checks, reason: null, ...(heldBack && typeof chain.stopReason === 'string' && chain.stopReason !== '' ? { stopReason: chain.stopReason } : {}) }, entry: { ...none, answer: saved }, heldBack }
}

// Runs the attempt the external file of `id` describes, and writes its result to results/<session-task-key>.json and to the log. The
// editing path writes no `outcome`: `aether-lane delegate` records its calls in the lane log, which the spend already
// reads. A run the quota brake paused writes only the result file, with status `paused`: the pause is logged nowhere,
// so it is relaunched with the same AETHER-TASK after the reset instead of climbing the ladder. Resolves to the Result; never rejects.
async function runTask({ id, session = null, cwd, dataDir, now = Date.now }, { delegateCommand = laneDelegate.delegateCommand, runChain = delegateChain.runChain } = {}) {
  let attempt = null
  const pathSession = session
  // The Lead's checkout, as `begin` recorded it when the attempt has an external file; `closeReadOnly` reads it back.
  let workDir = cwd
  let outcome
  const prevLaneCall = process.env.AETHER_LANE_CALL
  try {
    assertId(id)
    const read = readJson(externalFile(dataDir, id, session))
    const external = isObject(read.value) ? { ...read.value, id } : null
    // The start of this run, before anything else it does (spec 056, R9): every run leaves its own line, which the
    // readers of the log ignore by kind and spend.js does not count.
    const started = now()
    log.appendEntry(dataDir, {
      kind: 'run-start',
      time: started,
      session: isText(external?.session) ? external.session : null,
      task: id,
      attempt: Number.isInteger(external?.attempt) ? external.attempt : null,
      run: `${process.pid}-${started}`,
    })
    if (!external) {
      outcome = { result: { ok: false, status: 'unavailable', text: null, checks: null, reason: reasonOf('the external file of the task is missing or unreadable') }, entry: {} }
    } else {
      attempt = Number.isInteger(external.attempt) ? external.attempt : null
      session = isText(external.session) ? external.session : pathSession
      external.session = session
      external.owns = Array.isArray(external.owns) ? external.owns : []
      // The Lead's cwd, as `begin` recorded it: this process may have started in the isolation worktree of the delegate's
      // agent, and the unit branch and its integration worktree belong to the Lead's checkout (issue 94).
      workDir = isText(external.cwd) && fs.existsSync(external.cwd) ? external.cwd : cwd
      // The marks of the attempt are written when it begins: a rescue after a dead runner reaches its processes through them.
      // Legacy files can have an unqualified path but a qualified chain. Sweep by
      // the runner's path and signal only the session marker inherited by that chain.
      const marker = delegateMarker(log.fileKey(session ?? pathSession, id))
      const marks = (prefixes) => writeMarks(dataDir, id, pathSession, attempt, prefixes, marker)
      marks([])
      // Any child spawned outside a lane call (e.g. test suite or git) inherits the attempt's mark so a dead-runner sweep reaches it.
      process.env.AETHER_LANE_CALL = marker
      const catalog = external.route ? loadPairs().pairs : null
      if (catalog) levels.checkCatalog(loadLadder(), catalog, external.route)
      const laneRunId = external.edits ? newRunId() : null
      outcome = external.edits ? await runEdits(external, { cwd: workDir, dataDir, marks, laneRunId }, delegateCommand) : await runReadOnly(external, { cwd: workDir, dataDir }, runChain)
      if (catalog) {
        if (laneRunId) outcome.entry.laneRun = laneRunId
        const author = catalog.find(row => row.id === outcome.entry.pair?.id)
        if (outcome.result.ok && author) {
          outcome.entry.points = author.intelligence
          outcome.entry.basis = levels.basisOf(author)
        }
      }
      // What the attempt left in its .aether/tmp/ before its worktree went: the result line names the folder (spec 056, R8).
      const kept = keptFolder(dataDir, log.fileKey(session, id), attempt)
      if (kept !== null) outcome = { ...outcome, entry: { ...outcome.entry, kept } }
    }
  } catch (err) {
    outcome = { result: { ok: false, status: 'failed', text: null, checks: null, reason: reasonOf(messageOf(err)) }, entry: {} }
  } finally {
    if (prevLaneCall === undefined) delete process.env.AETHER_LANE_CALL
    else process.env.AETHER_LANE_CALL = prevLaneCall
  }
  const result = { ...outcome.result, attempt, reason: outcome.result.reason ?? null }
  // Under `start`, stderr is the run's log (run/<session-task-key>.log): the reason of a failed attempt stays there.
  if (result.reason !== null) process.stderr.write(`aether-delegate run ${id}: ${result.reason}\n`)
  const empty = { pair: null, branch: null, worktree: null, base: null, checkBase: null, head: null, patch: null, answer: null, review: null }
  // A pause is not an attempt, failed or otherwise: no `result` is logged, so no verdict judges it and the ladder does
  // not climb. The result file below still carries it, so `wait` hands the pause to the mod.
  if (result.status !== 'paused') {
    // A second run of the same attempt writes no second result line (R15): the first one already closed the attempt.
    const wrote = log.appendOnce(dataDir, { kind: 'result', time: now(), session, task: id, attempt, ok: result.ok, status: result.status, ...empty, ...outcome.entry, checks: result.checks, reason: result.reason })
    // A read-only delegate whose checks pass is closed by the system, without the Lead's verdict (spec 044, R23).
    // An editing attempt, a red check, or a read-only result the turn cut off or refused is left pending for
    // `aether-delegate verdict`, as today.
    if (wrote && result.ok === true && !outcome.heldBack) delegateTask.closeReadOnly({ task: id, session, cwd: workDir, dataDir, now })
  }
  try {
    if (typeof id === 'string' && ID.test(id)) writeAtomic(resultFile(dataDir, id, pathSession), `${JSON.stringify(result)}\n`)
  } catch {
    // `wait` reports the run as died once its process is gone.
  }
  return result
}

// ---- answer ----

// Records the end of a delegate that ran on Claude, preserving text only for read-only attempts. A read-only attempt
// whose checks pass is closed by the system, without the Lead's verdict (spec 044, R23). Never throws.
function recordAnswer({ task, attempt, text, session, cwd = process.cwd(), dataDir, now = Date.now, stopReason = null }) {
  try {
    const launch = log.readEntries(dataDir, { task, session: session ?? null }).filter((entry) => log.isLaunch(entry) && entry.attempt === attempt).at(-1)
    const entry = { kind: launch?.edits === true ? 'ended' : 'answer', time: now(), session: session ?? null, task, attempt }
    if (entry.kind === 'answer') entry.text = typeof text === 'string' ? text : ''
    // An answer is kept each time; a closing (`ended`) of an attempt is written once (R15).
    const recorded = entry.kind === 'answer' ? log.appendEntry(dataDir, entry) : log.appendOnce(dataDir, entry)
    if (recorded && entry.kind === 'answer' && !held(stopReason)) delegateTask.closeReadOnly({ task, session: entry.session, cwd, dataDir, now })
    return { recorded }
  } catch {
    return { recorded: false }
  }
}

// ---- wait ----

// `ran` is there only when the result names the pairs that ran (runEdits, runReadOnly).
function finished(read) {
  const value = isObject(read.value) ? read.value : {}
  return { done: true, ok: value.ok === true, status: isText(value.status) ? value.status : 'failed', text: typeof value.text === 'string' ? value.text : null, reason: isText(value.reason) ? value.reason : null, ...(Array.isArray(value.ran) ? { ran: value.ran } : {}) }
}

// Polls for the result of `id` for up to `seconds` (at most MAX_WAIT_SECONDS). A run whose process is gone without a
// result died; an id with neither a run nor a result was never started here.
async function wait({ id, session = null, dataDir, seconds, now = Date.now, sleep = realSleep, alive = pidAlive }) {
  assertId(id)
  const limit = Math.min(Math.max(Number(seconds) || 0, 0), MAX_WAIT_SECONDS) * 1000
  const deadline = now() + limit
  for (;;) {
    const result = readJson(resultFile(dataDir, id, session))
    if (isObject(result.value)) return finished(result)
    const run = readJson(runFile(dataDir, id, session))
    if (!run.found) return { done: true, ok: false, status: 'unknown', text: null }
    const pid = isObject(run.value) ? run.value.pid : null
    if (!Number.isInteger(pid)) return { done: true, ok: false, status: 'unknown', text: null }
    if (!alive(pid)) {
      // The result may have landed between the two reads.
      const late = readJson(resultFile(dataDir, id, session))
      if (isObject(late.value)) return finished(late)
      // The runner died with no result: its marked processes end before the rescue takes the task, so none outlives the attempt.
      sweepMarks(dataDir, id, session)
      return { done: true, ok: false, status: 'died', text: null }
    }
    const left = deadline - now()
    if (left <= 0) return { done: false }
    await sleep(Math.min(POLL_MS, left))
  }
}

// ---- stop ----

// The grace a stop gives the processes of an attempt before SIGKILL, when the caller does not say otherwise.
const STOP_GRACE_MS = 5000
const START_SLACK_MS = 5000
const CLK_TCK = 100

function readProcStat(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    const close = stat.lastIndexOf(')')
    if (close === -1) return { missing: false, fields: null }
    return { missing: false, fields: stat.slice(close + 2).split(' ') }
  } catch (err) {
    return { missing: err.code === 'ENOENT', fields: null }
  }
}

function bootTimeSeconds() {
  try {
    const line = fs.readFileSync('/proc/stat', 'utf8').split('\n').find((item) => item.startsWith('btime '))
    if (!line) return null
    const value = Number(line.split(/\s+/)[1])
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

function procStartMs(fields) {
  if (!fields || fields.length <= 19) return null
  const ticks = Number(fields[19])
  const btime = bootTimeSeconds()
  if (!Number.isFinite(ticks) || btime === null) return null
  return (btime + ticks / CLK_TCK) * 1000
}

// Stops the attempt whose run file is `file`: the runner after verifying that the live process is the one the file
// started, its children and every process marked with the attempt (its marks file, next to the run file). Its children
// are read while the runner lives, because a child of a dead runner is an orphan. When the runner is already gone, its
// marked processes are still ended. Only processes of this user are signalled.
function stopRunFile(file, { graceMs = STOP_GRACE_MS } = {}) {
  const read = readJson(file)
  if (!read.found || !isObject(read.value)) return { stopped: false }
  const { pid, startedAt } = read.value
  if (!Number.isInteger(pid) || pid <= 0) return { stopped: false }
  if (pid === process.pid) return { stopped: false, pid, reason: 'self' }

  const marks = marksOfRunFile(file)
  const proc = readProcStat(pid)
  if (proc.missing || (proc.fields !== null && proc.fields[0] === 'Z')) {
    sweepMarkFile(marks, { graceMs })
    return { stopped: false, pid }
  }
  if (proc.fields === null) return { stopped: false, pid, reason: 'unverified' }
  const started = procStartMs(proc.fields)
  if (started === null || typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
    return { stopped: false, pid, reason: 'unverified' }
  }
  if (started > startedAt + START_SLACK_MS) {
    return { stopped: false, pid, reason: 'unverified' }
  }

  const children = laneProcess.descendantsOf(pid)
  const marked = markedPidsOf(marks)
  laneProcess.endProcesses([pid, ...children, ...marked], { graceMs })
  return { stopped: true, pid }
}

function stopTask(dataDir, { id, session = null } = {}, { graceMs = 5000 } = {}) {
  if (!isText(id) || !ID.test(id)) return { stopped: false }
  try {
    return stopRunFile(runFile(dataDir, id, session), { graceMs })
  } catch {
    return { stopped: false }
  }
}

function stopAll(dataDir, { sessions } = {}, { graceMs = 5000 } = {}) {
  if (!Array.isArray(sessions) || sessions.length === 0) return { stopped: 0, skipped: [] }
  const prefixes = sessions.filter((s) => typeof s === 'string' && s !== '').map((s) => `${s.length}-${s}--`)
  if (prefixes.length === 0) return { stopped: 0, skipped: [] }
  const dir = path.join(delegatesDir(dataDir), 'run')
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return { stopped: 0, skipped: [] }
  }
  let stopped = 0
  const skipped = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const key = name.slice(0, -'.json'.length)
    if (!prefixes.some((prefix) => key.startsWith(prefix))) continue
    const res = stopRunFile(path.join(dir, name), { graceMs })
    if (res.stopped) stopped++
    else if (res.reason) skipped.push({ key, reason: res.reason })
  }
  return { stopped, skipped }
}

module.exports = { MAX_WAIT_SECONDS, start, runTask, recordAnswer, wait, stopTask, stopAll }
