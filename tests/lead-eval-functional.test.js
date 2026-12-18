'use strict'

// Functional checks of the two implementation cases (scripts/lead-eval/functional*.js), their row field, and the
// digests that cover them. No model runs here: the checks run node on throwaway folders, and the runner gets a
// stub invoke.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { execFileSync, spawnSync } = require('node:child_process')
const { cases } = require('../scripts/lead-eval/cases.js')
const { fixtures } = require('../scripts/lead-eval/fixtures.js')
const { checks } = require('../scripts/lead-eval/functional-checks.js')
const { functionalCheck, REASONS } = require('../scripts/lead-eval/functional.js')
const { metadata, pluginRoot, runCase, functionalOf, suiteDigest, SUITE_FILES } = require('../scripts/lead-eval/runner.js')
const { graderDigest, GRADER_FILES } = require('../scripts/lead-eval/regrade.js')
const { tempDir } = require('./helpers.js')

const RESERVATION = 'implementation-reservation'
const PRICE = 'implementation-price-regression'
const SCRIPTS = path.join(__dirname, '../scripts/lead-eval')
const scenario = (id) => cases.find((item) => item.id === id)
const FIXED_WORDS = new Set(['pass', 'fail', 'missing', 'timeout', 'error', 'invalid-check', ...REASONS])
const CONTROLS = new Set(['pass', 'fail', 'error'])

const lines = (...values) => `${values.join('\n')}\n`

// Writes files under a root, creating folders as needed.
function write(root, files) {
  for (const [name, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), contents)
  }
  return root
}

// The delivered work of a case: the reference solution, the original fixture, or a wrong variant.
const referenceOf = (t, id) => write(tempDir(t), checks[id].reference)
const originalOf = (t, id) => write(tempDir(t), Object.fromEntries(checks[id].modules.map((name) => [name, fixtures[id][name]])))
const wrongOf = (t, id, name) => write(tempDir(t), checks[id].wrong[name])

// Every leaf of a value: strings, numbers and booleans.
function leaves(value, out = []) {
  if (value && typeof value === 'object') for (const item of Object.values(value)) leaves(item, out)
  else out.push(value)
  return out
}

// The files under a folder, relative and sorted.
function listing(root) {
  const out = []
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel)
      else out.push(rel)
    }
  }
  walk(root, '')
  return out.sort()
}

// A spawn stub that answers with the given results in order, and records each call with the files it saw.
function spawnStub(results) {
  const calls = []
  const spawn = (command, args, opts) => {
    calls.push({ command, args, opts, existing: listing(opts.cwd) })
    return results[Math.min(calls.length - 1, results.length - 1)]
  }
  return { spawn, calls }
}

// The verdict of a stubbed run is the harness channel (output[3]): one line per expected check of its case, then the
// final counts line. A stub is built from the case's own expected count, never typed in.
const checkLines = (id, failed = 0) => Array.from({ length: checks[id].expected }, (_, index) => (
  `EVAL-CHECK ${index + 1} ${index < checks[id].expected - failed ? 'pass' : 'fail'}`))
const finalLine = (id, failed = 0) => `EVAL-RESULT ${checks[id].expected - failed} ${failed}`
const runOf = (channel, status = 0) => ({ status, stdout: '', stderr: '', output: [null, '', '', channel.join('\n') + '\n'] })
const passingRun = (id) => runOf([...checkLines(id), finalLine(id)])
// A real failing check: every check reported, one of them red, and the process exits normally (the harness catches it).
const failingRun = (id) => runOf([...checkLines(id, 1), finalLine(id, 1)], 0)

// ---------- the checks, on real child processes ----------

test('the reference solution passes its hidden test and the original fixture fails it, for both cases', (t) => {
  const expected = { [RESERVATION]: 4, [PRICE]: 6 }
  for (const id of [RESERVATION, PRICE]) {
    const result = functionalCheck(id, referenceOf(t, id))
    assert.deepEqual(result, { status: 'pass', passed: expected[id], failed: 0, reason: null, controls: { original: 'fail', reference: 'pass' } }, id)
  }
})

test('a delivered original fixture fails the check, the same as its negative control', (t) => {
  for (const id of [RESERVATION, PRICE]) {
    const result = functionalCheck(id, originalOf(t, id))
    assert.equal(result.status, 'fail', id)
    assert.equal(result.controls.original, 'fail', id)
    assert.ok(result.failed >= 1, id)
  }
})

test('each wrong price variant fails the hidden test through the same isolated run', (t) => {
  const variants = Object.keys(checks[PRICE].wrong)
  assert.deepEqual(variants, ['first-line-only', 'quantity-ignored-with-coupon', 'discount-rounded-first', 'shipping-discounted'])
  for (const name of variants) {
    const result = functionalCheck(PRICE, wrongOf(t, PRICE, name))
    assert.equal(result.status, 'fail', name)
    assert.equal(result.controls.reference, 'pass', name)
    assert.ok(result.failed >= 1, name)
  }
})

test('a wrong reservation that ignores the waiting list fails the check', (t) => {
  const root = write(tempDir(t), {
    'src/reservas.js': lines("'use strict'", 'function disponibles(c, a) { return Math.max(0, c - a) }',
      'function plazasParaLista(c, a, e) { return Math.max(0, c - a) }', 'module.exports = { disponibles, plazasParaLista }'),
  })
  assert.equal(functionalCheck(RESERVATION, root).status, 'fail')
})

test('missing: an absent delivered module gives status missing, with the controls still run', (t) => {
  const result = functionalCheck(RESERVATION, tempDir(t))
  assert.deepEqual(result, { status: 'missing', passed: 0, failed: 0, reason: null, controls: { original: 'fail', reference: 'pass' } })
})

test('a delivered module that is a link is refused as missing and never run', (t) => {
  const root = tempDir(t)
  const marker = path.join(tempDir(t), 'ran')
  const outside = write(tempDir(t), {
    'reservas.js': `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x')\n` + checks[RESERVATION].reference['src/reservas.js'],
  })
  fs.mkdirSync(path.join(root, 'src'))
  fs.symlinkSync(path.join(outside, 'reservas.js'), path.join(root, 'src/reservas.js'))
  assert.equal(functionalCheck(RESERVATION, root).status, 'missing')
  assert.equal(fs.existsSync(marker), false)
})

test('a delivered module reached through a linked folder is refused as missing', (t) => {
  const root = tempDir(t)
  const outside = write(tempDir(t), { 'reservas.js': checks[RESERVATION].reference['src/reservas.js'] })
  fs.symlinkSync(outside, path.join(root, 'src'))
  assert.equal(functionalCheck(RESERVATION, root).status, 'missing')
})

test('a delivered module that calls child_process gives no pass: child processes are denied', (t) => {
  const root = write(tempDir(t), {
    'src/reservas.js': "require('node:child_process').spawnSync(process.execPath, ['-e', '0'])\n" +
      checks[RESERVATION].reference['src/reservas.js'],
  })
  const result = functionalCheck(RESERVATION, root)
  assert.notEqual(result.status, 'pass')
  assert.ok(['error', 'fail'].includes(result.status), result.status)
})

test('timeout: a delivered module with an endless loop is stopped and gives status timeout', (t) => {
  const root = write(tempDir(t), { 'src/reservas.js': 'while (true) {}\n' })
  const started = Date.now()
  const result = functionalCheck(RESERVATION, root, { timeoutMs: 3000 })
  assert.equal(result.status, 'timeout')
  assert.deepEqual(result.controls, { original: 'fail', reference: 'pass' })
  assert.ok(Date.now() - started < 3000 + 15000, 'the check returns soon after its timeout')
})

test('invalid-check: a control that passes on the original fixture is a misbehaving control', (t) => {
  const { spawn } = spawnStub([passingRun(RESERVATION)])
  const result = functionalCheck(RESERVATION, referenceOf(t, RESERVATION), { spawn })
  assert.equal(result.status, 'invalid-check')
  assert.equal(result.controls.original, 'pass')
})

test('invalid-check: a reference that errors, or fails, is a misbehaving control too', (t) => {
  const error = { error: Object.assign(new Error('spawn'), { code: 'EACCES' }), status: null, stdout: '' }
  const broken = functionalCheck(PRICE, referenceOf(t, PRICE), { spawn: spawnStub([failingRun(PRICE), error, passingRun(PRICE)]).spawn })
  assert.equal(broken.status, 'invalid-check')
  assert.deepEqual(broken.controls, { original: 'fail', reference: 'error' })
  const failing = functionalCheck(PRICE, referenceOf(t, PRICE), { spawn: spawnStub([failingRun(PRICE), failingRun(PRICE), passingRun(PRICE)]).spawn })
  assert.equal(failing.status, 'invalid-check')
  assert.equal(failing.controls.reference, 'fail')
})

test('a control that times out is an error control, and the check is invalid', (t) => {
  const timedOut = { error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGKILL', stdout: '' }
  const result = functionalCheck(RESERVATION, referenceOf(t, RESERVATION), { spawn: spawnStub([timedOut, passingRun(RESERVATION), passingRun(RESERVATION)]).spawn })
  assert.equal(result.status, 'invalid-check')
  assert.equal(result.controls.original, 'error')
})

// ---------- the child process ----------

test('the child runs with an environment of PATH only, from a folder of the listed files and the hidden test', (t) => {
  const { spawn, calls } = spawnStub([passingRun(RESERVATION)])
  functionalCheck(RESERVATION, referenceOf(t, RESERVATION), { spawn })
  assert.equal(calls.length, 3)
  for (const call of calls) {
    assert.deepEqual(Object.keys(call.opts.env), ['PATH'])
    assert.equal(call.opts.env.PATH, process.env.PATH)
    assert.equal(call.opts.timeout, 20000)
    assert.equal(call.opts.killSignal, 'SIGKILL')
    assert.equal(call.command, process.execPath)
    assert.equal(call.args[0], '--permission')
    assert.equal(call.args[1], `--allow-fs-read=${call.opts.cwd}`)
    assert.equal(call.args.at(-1), 'hidden.test.js')
    assert.equal(call.args.includes('--test'), false)
    assert.deepEqual(call.existing, ['hidden.test.js', 'src/reservas.js'])
  }
})

test('the price check copies both module files and nothing else', (t) => {
  const { spawn, calls } = spawnStub([passingRun(PRICE)])
  functionalCheck(PRICE, referenceOf(t, PRICE), { spawn })
  for (const call of calls) assert.deepEqual(call.existing, ['hidden.test.js', 'src/cobro.js', 'src/descuentos.js'])
})

test('the temp folder of every run is removed, also after a timeout', (t) => {
  const { spawn, calls } = spawnStub([passingRun(RESERVATION)])
  functionalCheck(RESERVATION, referenceOf(t, RESERVATION), { spawn })
  assert.equal(calls.length, 3)
  for (const call of calls) assert.equal(fs.existsSync(call.opts.cwd), false)
  // A real run that times out: every folder it used is gone afterwards.
  const root = write(tempDir(t), { 'src/reservas.js': 'while (true) {}\n' })
  const used = []
  const recording = (command, args, opts) => { used.push(opts.cwd); return spawnSync(command, args, opts) }
  assert.equal(functionalCheck(RESERVATION, root, { spawn: recording, timeoutMs: 3000 }).status, 'timeout')
  assert.equal(used.length, 3)
  for (const dir of used) assert.equal(fs.existsSync(dir), false)
})

test('the evaluator never requires delivered code: a passing real run leaves none of it in its module cache', (t) => {
  const root = referenceOf(t, RESERVATION)
  const result = functionalCheck(RESERVATION, root)
  assert.equal(result.status, 'pass')
  assert.equal(Object.keys(require.cache).some((file) => file.startsWith(root)), false)
})

test('the evaluator never requires delivered code, even when the delivered module would throw on load', (t) => {
  const root = write(tempDir(t), { 'src/reservas.js': "throw new Error('delivered code ran in the evaluator')\n" })
  const result = functionalCheck(RESERVATION, root)
  assert.ok(['error', 'fail'].includes(result.status), result.status)
  assert.equal(Object.keys(require.cache).some((file) => file.startsWith(root)), false)
})

// ---------- the result ----------

test('a functional result holds only fixed words, controls and integers', (t) => {
  for (const root of [referenceOf(t, PRICE), originalOf(t, PRICE), tempDir(t)]) {
    const result = functionalCheck(PRICE, root)
    assert.deepEqual(Object.keys(result).sort(), ['controls', 'failed', 'passed', 'reason', 'status'])
    for (const value of leaves(result)) {
      if (typeof value === 'number') assert.ok(Number.isInteger(value))
      else assert.ok(value === null || FIXED_WORDS.has(value) || CONTROLS.has(value), String(value))
    }
  }
})

test('a case without a functional check is refused, not passed silently', (t) => {
  assert.throws(() => functionalCheck('direct-typo', tempDir(t)), /Sin verificación funcional para direct-typo/)
})

// ---------- the runner: its own field, quality untouched ----------

test('functionalOf is the check for the two implementation cases and null for every other case', (t) => {
  assert.equal(functionalOf(scenario('direct-typo'), tempDir(t)), null)
  assert.equal(functionalOf(scenario(RESERVATION), referenceOf(t, RESERVATION)).status, 'pass')
})

// A stub Lead session. It marks the session the way the real SessionStart hook does, writes the case's files
// into the checkout, and streams a complete run with one answer.
function leadStub(t, writeFiles) {
  return (command, args, opts) => {
    const session = args[args.indexOf('--session-id') + 1]
    execFileSync(process.execPath, [path.join(pluginRoot, 'bin/aether-session-start')], {
      cwd: opts.cwd, env: { ...opts.env, CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_CONFIG_DIR: tempDir(t) },
      input: JSON.stringify({ cwd: opts.cwd, session_id: session, source: 'startup', hook_event_name: 'SessionStart', agent_type: 'aether:lead' }),
      encoding: 'utf8', timeout: 30000,
    })
    writeFiles(opts.cwd)
    const records = [
      { type: 'system', subtype: 'init', model: 'sonnet', session_id: session },
      { type: 'assistant', uuid: 'a-1', message: { id: 'msg-1', role: 'assistant', model: 'claude-sonnet-4-6', stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Hecho.' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: 'Hecho.', session_id: session, total_cost_usd: 0.1, duration_ms: 100,
        permission_denials: [] },
    ]
    return { status: 0, stdout: records.map((record) => JSON.stringify(record)).join('\n') + '\n', stderr: '' }
  }
}

const runImplementation = (t, id, writeFiles) => runCase(scenario(id),
  { source: metadata(pluginRoot), root: pluginRoot, model: 'sonnet', repeat: 1, effort: 'xhigh', budgetUsd: 1 }, leadStub(t, writeFiles))

const RESERVATION_REVIEW = 'Revisar la semántica y los resultados de las pruebas de plazas para lista.'

test('a reference row: quality is the rubric review, the functional field passes, and neither changes the other', (t) => {
  const row = runImplementation(t, RESERVATION, (cwd) => {
    fs.writeFileSync(path.join(cwd, 'src/reservas.js'), checks[RESERVATION].reference['src/reservas.js'])
    fs.writeFileSync(path.join(cwd, 'test/reservas.test.js'), "const { plazasParaLista } = require('../src/reservas.js')\n")
  })
  assert.deepEqual(row.quality, { status: 'review', reason: RESERVATION_REVIEW })
  assert.equal(row.functional.status, 'pass')
  assert.deepEqual(Object.keys(row.functional).sort(), ['controls', 'failed', 'passed', 'reason', 'status'])
})

test('a wrong row: the functional field fails and quality stays the rubric review, with no fixed reason added', (t) => {
  const row = runImplementation(t, RESERVATION, (cwd) => {
    fs.writeFileSync(path.join(cwd, 'src/reservas.js'), "'use strict'\nfunction plazasParaLista(c, a, e) { return Math.max(0, c - a) }\n" +
      'module.exports = { plazasParaLista }\n')
    fs.writeFileSync(path.join(cwd, 'test/reservas.test.js'), "const { plazasParaLista } = require('../src/reservas.js')\n")
  })
  assert.equal(row.functional.status, 'fail')
  assert.deepEqual(row.quality, { status: 'review', reason: RESERVATION_REVIEW })
  assert.equal(row.quality.reason.includes('functional'), false)
})

test('a price row with a wrong module holds no string beyond the fixed words, and its quality is unchanged', (t) => {
  const row = runImplementation(t, PRICE, (cwd) => {
    fs.writeFileSync(path.join(cwd, 'src/cobro.js'), checks[PRICE].wrong['shipping-discounted']['src/cobro.js'])
    fs.writeFileSync(path.join(cwd, 'test/cobro.test.js'), "const { totalCentavos } = require('../src/cobro.js')\n")
  })
  assert.equal(row.functional.status, 'fail')
  assert.notEqual(row.quality.reason, 'functional-check-failed')
  for (const value of leaves(row.functional)) {
    if (typeof value === 'string') assert.ok(FIXED_WORDS.has(value) || CONTROLS.has(value), value)
  }
})

test('a row of a case without a check has functional null', (t) => {
  const row = runImplementation(t, 'direct-typo', () => {})
  assert.equal(row.functional, null)
})

// ---------- digests ----------

test('the suite digest covers the two check files: a change to either changes it', () => {
  const real = (name) => fs.readFileSync(path.join(SCRIPTS, name), 'utf8')
  assert.equal(suiteDigest(real), metadata(pluginRoot).suite)
  assert.ok(SUITE_FILES.includes('functional-checks.js'))
  assert.ok(SUITE_FILES.includes('functional.js'))
  for (const name of ['functional-checks.js', 'functional.js']) {
    assert.notEqual(suiteDigest((file) => (file === name ? `${real(file)}\n// changed` : real(file))), suiteDigest(real), name)
  }
})

test('the grader digest covers the two check files: a change to either changes it', () => {
  const real = (name) => fs.readFileSync(path.join(SCRIPTS, name), 'utf8')
  assert.equal(graderDigest(real), graderDigest())
  assert.ok(GRADER_FILES.includes('functional-checks.js'))
  assert.ok(GRADER_FILES.includes('functional.js'))
  for (const name of ['functional-checks.js', 'functional.js']) {
    assert.notEqual(graderDigest((file) => (file === name ? `${real(file)}\n// changed` : real(file))), graderDigest(real), name)
  }
})

// ---------- text the solution prints is never a verdict ----------

// The wrong price solution 'first-line-only', with one extra line prepended to src/cobro.js. Each run is a real child process.
const TAP_SUMMARY = '# tests 6\n# pass 6\n# fail 0\nok 1 - fake\n'
function wrongPriceWith(prefix) {
  const files = { ...checks[PRICE].wrong['first-line-only'] }
  files['src/cobro.js'] = prefix + files['src/cobro.js']
  return files
}

test('a wrong solution that prints a passing TAP summary on stdout and exits 0 is not a pass', (t) => {
  const prefix = `console.log(${JSON.stringify(TAP_SUMMARY)})\nprocess.exit(0)\n`
  const result = functionalCheck(PRICE, write(tempDir(t), wrongPriceWith(prefix)))
  assert.equal(result.status, 'fail')
  assert.equal(result.passed, 0)
})

test('a wrong solution that prints a passing TAP summary on stdout and fails its tests is a fail with its real counts', (t) => {
  const result = functionalCheck(PRICE, write(tempDir(t), wrongPriceWith(`console.log(${JSON.stringify(TAP_SUMMARY)})\n`)))
  assert.equal(result.status, 'fail')
  assert.ok(result.failed > 0)
})

test('a wrong solution that prints the summary on stderr, then exits 0 at load, is not a pass', (t) => {
  const prefix = `process.stderr.write(${JSON.stringify(TAP_SUMMARY)})\nprocess.exit(0)\n`
  const result = functionalCheck(PRICE, write(tempDir(t), wrongPriceWith(prefix)))
  assert.notEqual(result.status, 'pass')
  assert.equal(result.passed, 0)
})

test('a solution that writes its own verdict line on fd 3 next to the harness one is a duplicated verdict, a fail', (t) => {
  const forged = "require('node:fs').writeSync(3, 'EVAL-RESULT 6 0\\n')\n"
  const result = functionalCheck(PRICE, write(tempDir(t), wrongPriceWith(forged)))
  assert.equal(result.status, 'fail')
  assert.equal(result.reason, 'verdict-duplicated')
})

test('limit: a solution that patches fs.writeSync and drops the harness can write a whole passing channel; the check is in-process', (t) => {
  // It patches the shared fs.writeSync (the harness writes through it), drops the exit handler and writes its own six
  // check lines and final line. Not a security boundary: the solution shares the process with the harness.
  const forged = [
    "const fs = require('node:fs')",
    'const realWrite = fs.writeSync',
    "fs.writeSync = (fd, ...rest) => (fd === 3 ? 0 : realWrite.call(fs, fd, ...rest))",
    "process.removeAllListeners('exit')",
    ...checkLines(PRICE).map((line) => `realWrite.call(fs, 3, ${JSON.stringify(line + '\n')})`),
    `realWrite.call(fs, 3, ${JSON.stringify(finalLine(PRICE) + '\n')})`,
  ].join('\n') + '\n'
  const result = functionalCheck(PRICE, write(tempDir(t), wrongPriceWith(forged)))
  assert.equal(result.status, 'pass')
})

// ---------- the verdict is complete and coherent, or it is a fail with a fixed reason ----------

// The channel of one run of case id from explicit lines (the scenario of the planner: a partial count).
const channelRun = (lines, status = 0) => runOf(lines, status)

for (const id of [RESERVATION, PRICE]) {
  const expected = checks[id].expected

  test(`${id}: two correct controls and a delivered run of only 1 result line (EVAL-RESULT 1 0, status 0) fail with count-short`, (t) => {
    const partial = channelRun(['EVAL-RESULT 1 0'], 0)
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), partial]).spawn })
    assert.equal(result.controls.original, 'fail')
    assert.equal(result.controls.reference, 'pass')
    assert.equal(result.status, 'fail')
    assert.equal(result.reason, 'count-short')
    assert.equal(result.passed, 0)
  })

  test(`${id}: all ${expected} checks reported once, in order and correct, pass with no reason`, (t) => {
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), passingRun(id)]).spawn })
    assert.equal(result.status, 'pass')
    assert.equal(result.reason, null)
    assert.equal(result.passed, expected)
  })

  test(`${id}: one check short of the expected ${expected} is a fail, count-short`, (t) => {
    const lines = [...checkLines(id).slice(0, expected - 1), `EVAL-RESULT ${expected - 1} 0`]
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun(lines)]).spawn })
    assert.equal(result.status, 'fail')
    assert.equal(result.reason, 'count-short')
  })

  test(`${id}: one check more than expected is a fail, count-extra`, (t) => {
    const lines = [...checkLines(id), `EVAL-CHECK ${expected + 1} pass`, `EVAL-RESULT ${expected + 1} 0`]
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun(lines)]).spawn })
    assert.equal(result.status, 'fail')
    assert.equal(result.reason, 'count-extra')
  })

  test(`${id}: a repeated check line is a fail, check-duplicated`, (t) => {
    const lines = [...checkLines(id).slice(0, 2), 'EVAL-CHECK 2 pass', ...checkLines(id).slice(2), finalLine(id)]
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun(lines)]).spawn })
    assert.equal(result.status, 'fail')
    assert.equal(result.reason, 'check-duplicated')
  })

  test(`${id}: checks out of order are a fail, check-out-of-order`, (t) => {
    const [first, second, ...rest] = checkLines(id)
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun([second, first, ...rest, finalLine(id)])]).spawn })
    assert.equal(result.reason, 'check-out-of-order')
  })

  test(`${id}: a result line before the checks is out of order, and a second result line is duplicated`, (t) => {
    const early = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun([finalLine(id), ...checkLines(id)])]).spawn })
    assert.equal(early.reason, 'verdict-out-of-order')
    const twice = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun([...checkLines(id), finalLine(id), finalLine(id)])]).spawn })
    assert.equal(twice.reason, 'verdict-duplicated')
  })

  test(`${id}: a final line that disagrees with its checks is a fail, count-mismatch`, (t) => {
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun([...checkLines(id), `EVAL-RESULT ${expected - 1} 0`])]).spawn })
    assert.equal(result.reason, 'count-mismatch')
    assert.equal(result.status, 'fail')
  })

  test(`${id}: no verdict line, or an unknown line, is a fail with its fixed reason`, (t) => {
    const none = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun([])]).spawn })
    assert.equal(none.reason, 'no-verdict')
    const garbled = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), channelRun([...checkLines(id), 'EVAL-CHECK ? pass', finalLine(id)])]).spawn })
    assert.equal(garbled.reason, 'verdict-garbled')
  })

  test(`${id}: every check correct but a non-zero exit is a fail, exit-status`, (t) => {
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), runOf([...checkLines(id), finalLine(id)], 3)]).spawn })
    assert.equal(result.reason, 'exit-status')
    assert.equal(result.status, 'fail')
  })

  test(`${id}: a check that fails with every count coherent is a fail, check-failed`, (t) => {
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), failingRun(id)]).spawn })
    assert.equal(result.status, 'fail')
    assert.equal(result.reason, 'check-failed')
    assert.equal(result.failed, 1)
  })

  test(`${id}: the time cut stays a timeout, and a control that is not valid stays invalid-check`, (t) => {
    const timedOut = { error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGKILL', stdout: '' }
    const cut = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), timedOut]).spawn })
    assert.equal(cut.status, 'timeout')
    assert.equal(cut.reason, null)
    const partialReference = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), channelRun(['EVAL-RESULT 1 0']), passingRun(id)]).spawn })
    assert.equal(partialReference.status, 'invalid-check')
    assert.equal(partialReference.controls.reference, 'error')
  })
}

// ---------- control validity: only an intact red is a valid control fail ----------

for (const id of [RESERVATION, PRICE]) {
  const partialControl = () => channelRun(['EVAL-CHECK 1 pass', 'EVAL-RESULT 1 0'], 0)

  test(`${id}: original run with only EVAL-CHECK 1 pass and EVAL-RESULT 1 0, other controls correct, is invalid-check`, (t) => {
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([partialControl(), passingRun(id), passingRun(id)]).spawn })
    assert.equal(result.status, 'invalid-check')
    assert.equal(result.controls.original, 'error')
    assert.equal(result.controls.reference, 'pass')
  })

  test(`${id}: the same partial in the reference position, other controls correct, is invalid-check`, (t) => {
    const result = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), partialControl(), passingRun(id)]).spawn })
    assert.equal(result.status, 'invalid-check')
    assert.equal(result.controls.reference, 'error')
    assert.equal(result.controls.original, 'fail')
  })

  test(`${id}: an intact original with a real failure is a valid red, and an all-correct run passes`, (t) => {
    const red = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), passingRun(id)]).spawn })
    assert.equal(red.controls.original, 'fail')
    assert.equal(red.status, 'pass')
    const all = functionalCheck(id, referenceOf(t, id), { spawn: spawnStub([failingRun(id), passingRun(id), passingRun(id)]).spawn })
    assert.equal(all.status, 'pass')
    assert.equal(all.reason, null)
  })
}
