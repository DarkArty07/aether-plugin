'use strict'

// Functional check of an implementation case. The delivered module files and the hidden test run in a child
// process of their own, in a fresh temp folder, with an environment that holds only PATH. The child runs under
// Node's permission model: it may read only its temp folder, and it may neither write nor spawn processes. The
// evaluator never requires delivered code. Two controls run the same hidden test: the original fixture (must
// fail) and the reference solution (must pass). Only fixed words and integers come back; no output text is kept.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { checks, hasFunctionalCheck } = require('./functional-checks.js')
const { fixtures } = require('./fixtures.js')

const TIMEOUT_MS = 20000
const MAX_BUFFER = 4 * 1024 * 1024
const HIDDEN = 'hidden.test.js'

// The fixed words of a refused verdict. A pass has no reason; every other verdict that the channel does not support
// is a fail with one of these words, so a partial or incoherent run never earns credit.
const REASONS = new Set([
  'no-verdict', 'verdict-garbled', 'verdict-duplicated', 'verdict-out-of-order', 'check-duplicated',
  'check-out-of-order', 'count-short', 'count-extra', 'count-mismatch', 'exit-status', 'check-failed',
])

// A delivered file is read only when it is a regular file whose real path is its own place under the delivered
// root. A link (the permission model would follow one inside the temp folder), a folder, a file reached through
// a linked folder, or a missing file is null, which the check reports as missing and never runs.
function deliveredFile(root, name) {
  try {
    const file = path.join(root, name)
    if (!fs.lstatSync(file).isFile()) return null
    if (fs.realpathSync(file) !== path.join(fs.realpathSync(root), name)) return null
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

const CHECK_LINE = /^EVAL-CHECK (\d+) (pass|fail)$/
const RESULT_LINE = /^EVAL-RESULT (\d+) (\d+)$/

// The verdict of one run from the harness channel (file descriptor 3) and the process status. Every check of the case
// (expected, from functional-checks.js) must report once, in order, and the single final line must come last and agree
// with them. Anything else is a fail with a fixed reason. Passed and failed are the checks the channel reported.
function judge(channel, expected, exitStatus) {
  const lines = String(channel ?? '').split('\n').filter((line) => line !== '')
  const checkLines = []
  const resultLines = []
  let lastIsResult = false
  for (const line of lines) {
    const check = CHECK_LINE.exec(line)
    const result = RESULT_LINE.exec(line)
    if (check) checkLines.push({ n: Number(check[1]), ok: check[2] === 'pass' })
    else if (result) resultLines.push([Number(result[1]), Number(result[2])])
    else return refused('verdict-garbled', checkLines)
    lastIsResult = Boolean(result)
  }
  const passed = checkLines.filter((c) => c.ok).length
  const failed = checkLines.length - passed
  if (resultLines.length === 0) return refused('no-verdict', checkLines)
  if (resultLines.length > 1) return refused('verdict-duplicated', checkLines)
  if (!lastIsResult) return refused('verdict-out-of-order', checkLines)
  const numbers = checkLines.map((c) => c.n)
  if (new Set(numbers).size !== numbers.length) return refused('check-duplicated', checkLines)
  if (numbers.some((n, index) => n !== index + 1)) return refused('check-out-of-order', checkLines)
  if (checkLines.length < expected) return refused('count-short', checkLines)
  if (checkLines.length > expected) return refused('count-extra', checkLines)
  if (resultLines[0][0] !== passed || resultLines[0][1] !== failed) return refused('count-mismatch', checkLines)
  if (exitStatus !== 0) return refused('exit-status', checkLines)
  if (failed > 0) return { status: 'fail', reason: 'check-failed', passed, failed }
  return { status: 'pass', reason: null, passed, failed }
}

// A refused verdict: a fail with its fixed reason and the counts the channel reported.
function refused(reason, checkLines) {
  const passed = checkLines.filter((c) => c.ok).length
  return { status: 'fail', reason, passed, failed: checkLines.length - passed }
}

// The outcome of one child run. A spawn error or a signal is an error; a run cut by the time limit is a timeout (both
// unchanged); anything else is judged from the channel.
function outcomeOf(result, expected) {
  if (result.error?.code === 'ETIMEDOUT') return { status: 'timeout', reason: null, passed: 0, failed: 0 }
  if (result.error || result.signal) return { status: 'error', reason: null, passed: 0, failed: 0 }
  return judge(result.output?.[3], expected, result.status)
}

// One fresh folder with the listed module files and the hidden test, and nothing else. It is removed afterwards.
function runOnce(files, hidden, expected, spawn, timeoutMs) {
  let dir = null
  try {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'functional-check-')))
    for (const [name, contents] of Object.entries(files)) {
      const file = path.join(dir, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, contents, { flag: 'wx' })
    }
    fs.writeFileSync(path.join(dir, HIDDEN), hidden, { flag: 'wx' })
    // The file runs as the only process: no test runner forks a child for it, so SIGKILL at the timeout leaves
    // nothing running. Reads are allowed only in the temp folder; writes and child processes are denied.
    const result = spawn(process.execPath, ['--permission', `--allow-fs-read=${dir}`, HIDDEN], {
      cwd: dir, env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
      timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER,
    })
    return outcomeOf(result, expected)
  } catch {
    return { status: 'error', reason: null, passed: 0, failed: 0 }
  } finally {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
      } catch (error) {
        process.stderr.write(`functional: could not remove a check folder: ${error.code || 'error'}\n`)
      }
    }
  }
}

// A control reads 'pass', or a valid red 'fail' only when its run is intact and has a real failed check (reason
// check-failed: every expected check reported once, coherent). Any other result of a control, including a refused
// partial, incoherent or cut run, is 'error', so the check is invalid-check and never a valid red or a pass.
const verdictOf = (run) => {
  if (run.status === 'pass') return 'pass'
  if (run.status === 'fail' && run.reason === 'check-failed') return 'fail'
  return 'error'
}

// status: 'missing' when a delivered module is absent; 'invalid-check' when a control misbehaves (the original
// must fail and the reference must pass); otherwise the delivered run's status (pass, fail, timeout or error).
// reason is one fixed word for a fail that the channel refused, and null otherwise. Counts are the checks the
// delivered run reported. spawn and timeoutMs are injectable for the tests only.
function functionalCheck(caseId, deliveredRoot, options = {}) {
  if (!hasFunctionalCheck(caseId)) throw Error(`Sin verificación funcional para ${caseId}`)
  const check = checks[caseId]
  const spawn = options.spawn || spawnSync
  const timeoutMs = options.timeoutMs || TIMEOUT_MS
  const original = Object.fromEntries(check.modules.map((name) => [name, fixtures[caseId][name]]))
  const controls = {
    original: verdictOf(runOnce(original, check.hidden, check.expected, spawn, timeoutMs)),
    reference: verdictOf(runOnce(check.reference, check.hidden, check.expected, spawn, timeoutMs)),
  }
  const delivered = Object.fromEntries(check.modules.map((name) => [name, deliveredFile(deliveredRoot, name)]))
  const absent = Object.values(delivered).some((contents) => contents === null)
  const run = absent ? null : runOnce(delivered, check.hidden, check.expected, spawn, timeoutMs)
  const invalid = controls.original !== 'fail' || controls.reference !== 'pass'
  const status = invalid ? 'invalid-check' : run ? run.status : 'missing'
  return { status, passed: run?.passed ?? 0, failed: run?.failed ?? 0, reason: run?.reason ?? null, controls }
}

module.exports = { functionalCheck, hasFunctionalCheck, TIMEOUT_MS, REASONS }
