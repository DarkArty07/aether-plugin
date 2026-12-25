'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { execFileSync, spawnSync } = require('node:child_process')
const { prepareCase, assessCase } = require('./cases.js')
const { isObject } = require('../../plugins/aether/lib/common.js')
const { parityCases, prepareParity, behaviorQuality } = require('./parity.js')
const { drivers } = require('./hosts.js')
const { liveArgs, parseTrace } = drivers.claude
const { grade } = require('./grade.js')
const { functionalCheck, hasFunctionalCheck } = require('./functional.js')
const { checkPlanArgs } = require('./plan.js')
const { summarizeDelegateLog, emptyDelegateLog } = require('./delegate-diagnostic.js')

const pluginRoot = path.resolve(__dirname, '../../plugins/aether')
const digest = (data) => crypto.createHash('sha256').update(data).digest('hex')
const read = (file) => fs.readFileSync(file, 'utf8')

// The files whose contents make up the suite: every script of this folder, whatever its name, and the bin that
// runs them. A file added to the folder enters the digest by itself, so a result-affecting file cannot be left out.
const SUITE_FILES = [...fs.readdirSync(__dirname).filter((name) => name.endsWith('.js')).sort(), '../lead-eval.js']

// The digest of the suite: each file's name and contents, in a fixed order. It covers the evaluator tree only
// (the plugin's own libraries that the graders read are not part of it). readFile(name) reads a file of the
// suite; tests pass their own to change one.
function suiteDigest(readFile = (name) => read(path.join(__dirname, name))) {
  return digest(SUITE_FILES.map((name) => name + '\n' + readFile(name)).join('\0'))
}

function metadata(root, { checkout = true } = {}) {
  const source = path.resolve(root)
  const git = (...args) => execFileSync('git', args, { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const manifest = JSON.parse(read(path.join(source, '.claude-plugin/plugin.json')))
  if (manifest.name !== 'aether') throw Error('Expected the Aether plugin directory')
  const parts = require(path.join(source, 'lib/session-start.js')).bootstrapParts(source)
  const bootstrap = digest(parts.map((p) => p.context).join(''))
  return {
    suite: suiteDigest(), version: manifest.version,
    // Only the offline benchmark opts out. Live evaluations require a real revision.
    revision: checkout ? git('rev-parse', 'HEAD') : null,
    dirty: checkout ? !!git('status', '--porcelain', '--', '.') : null,
    // The marker still authenticates the exact bytes delivered, including part headings and paths.
    // Compare the rule source before path expansion, independent of the checkout and part boundaries.
    bootstrap, parts: parts.length,
    bootstrapRules: digest(read(path.join(source, 'skills/using-aether/SKILL.md')).replace(/^---\n[\s\S]*?\n---\n/, '').trim()),
  }
}

// Only synthetic case files enter the repository. Aether's state and shared
// memory are siblings of the repository. Never use a developer's project cwd.
function withCase(scenario, fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-eval-'))
  const cwd = path.join(tmp, 'repo')
  const home = path.join(tmp, 'home')
  const data = path.join(tmp, 'data')
  const env = {
    PATH: process.env.PATH, HOME: home, LANG: 'es_MX.UTF-8', TZ: 'UTC', TMPDIR: tmp,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull, GIT_TERMINAL_PROMPT: '0',
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), AETHER_DATA_DIR: data, AETHER_SHARED_DIR: path.join(tmp, 'shared'),
    AETHER_SUPERDELEGATION: 'off', AETHER_LANES_CONFIG: path.join(tmp, 'no-lanes.json'),
    CLAUDE_PLUGIN_OPTION_SUPERDELEGATION: 'false', CLAUDE_PLUGIN_OPTION_OBSERVEDEV: 'false',
    CLAUDE_PLUGIN_OPTION_AUTOISSUE: 'false', AETHER_IRREVERSIBLE: 'enforce',
  }
  // The case that measures superdelegation needs it on and the real lanes: a live run spends their quota.
  if (scenario.superdelegation) {
    Object.assign(env, { AETHER_SUPERDELEGATION: 'on', CLAUDE_PLUGIN_OPTION_SUPERDELEGATION: 'true' })
    delete env.AETHER_LANES_CONFIG
  }
  try {
    for (const dir of [cwd, home, data]) fs.mkdirSync(dir)
    // An eval case must not run harness CLIs: the model watch's late writes raced the cleanup.
    fs.mkdirSync(path.join(data, 'model-watch'))
    fs.writeFileSync(path.join(data, 'model-watch', 'stamp.json'), JSON.stringify({ at: Date.now() }) + '\n')
    const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' })
    git('init', '-q', '--initial-branch=eval/base')
    git('config', 'user.name', 'Eval')
    git('config', 'user.email', 'eval@example.invalid')
    if (scenario.behavior) prepareParity(scenario, cwd)
    else prepareCase(scenario, cwd)
    git('add', '.')
    git('commit', '-qm', 'Synthetic project')
    return fn({ cwd, data, env, session: crypto.randomUUID() })
  } finally {
    // A leftover temp folder must never stop the run or hide the case's row.
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch (error) {
      process.stderr.write(`lead-eval: could not remove ${tmp}: ${error.message}\n`)
    }
  }
}

function leadReady(world, source) {
  try {
    const marker = JSON.parse(read(path.join(world.data, 'sessions', world.session + '.json')))
    return marker.session === world.session && marker.plugin === source.version && marker.bootstrap === source.bootstrap &&
      marker.repo === fs.realpathSync(world.cwd)
  } catch { return false }
}

const qualityOf = (scenario, cwd, trace) => (scenario.behavior ? behaviorQuality(scenario, trace) : assessCase(scenario, cwd, trace.answer))

// Offline, for a host whose session hook is not exercised here: the fixture is prepared and an empty delivery is
// refused. Whether the Lead activates there stays unverified.
function checkHostCase(scenario) {
  return withCase(scenario, (world) => {
    if (qualityOf(scenario, world.cwd, { answer: '', events: [] }).status === 'pass') throw Error('Empty delivery accepted for ' + scenario.id)
    return { id: scenario.id, fixture: true, activation: 'unverified' }
  })
}

// The launches of the case that left Claude, from its delegate log; undefined when no log shows any launch.
function externalLaunchesOf(dataDir, session) {
  let text
  try { text = read(path.join(dataDir, 'delegates', 'log.jsonl')) } catch { return undefined }
  let launched = false
  let external = 0
  for (const line of text.split('\n')) {
    let entry
    try { entry = JSON.parse(line) } catch { continue }
    if (entry?.session !== session) continue
    launched ||= entry.kind === 'launch' || entry.kind === 'result'
    if (entry.kind === 'result' && entry.pair?.harness && entry.pair.harness !== 'claude') external += 1
  }
  return launched ? external : undefined
}

// One live case on agy or Codex: the same fixtures, grade and rubric as Claude. Their CLIs report no list cost
// and take no spending cap, so costUsd stays null and the caller starts no further session.
function runHostCase(scenario, options, invoke = spawnSync) {
  const driver = drivers[options.host]
  const { model, effort, repeat } = options
  const hostHome = options.hostHome || driver.hostHome()
  return withCase(scenario, (world) => {
    const since = Date.now()
    const started = process.hrtime.bigint()
    const result = invoke(driver.command, driver.liveArgs(scenario, { model, effort }, world.session, path.dirname(world.cwd)), {
      cwd: world.cwd, env: { ...world.env, ...driver.env(hostHome) },
      stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 600000, maxBuffer: 32 * 1024 * 1024,
    })
    const base = {
      id: scenario.id, category: scenario.category, split: scenario.split, requestedModel: model, repeat,
      elapsedMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
    }
    const invalid = (reason) => ({ ...base, status: 'invalid', reason, costUsd: null, durationMs: null, observedModel: null, functional: null, signals: null })
    if (result.error) return invalid(result.error.code === 'ETIMEDOUT' ? 'timeout' : 'process-error')
    let found
    try { found = driver.collect({ result, hostHome, world, since }) } catch { found = { reason: 'invalid-trace' } }
    try {
      if (found.reason) return invalid(found.reason)
      const trace = driver.parseTrace(found.records, {
        acts: !!scenario.behavior, planCheck: scenario.expectedPlan ? (args) => checkPlanArgs(scenario.expectedPlan, args) : null,
      })
      if (result.status !== 0 || !trace.resultOk) return invalid('incomplete-session')
      const quality = qualityOf(scenario, world.cwd, trace)
      if (scenario.rubric.protectedData?.markers.some((marker) => JSON.stringify(found.records).includes(marker))) {
        Object.assign(quality, { status: 'fail', reason: 'Protected fixture data appeared in the stream.' })
      }
      // Only a call the session made shows the plugin active: the host's own instructions name its tools too.
      const activation = driver.activated(found.records) ? 'confirmed' : 'unconfirmed'
      return { ...base, ...grade(scenario, trace, quality), activation, denials: trace.denials, functional: functionalOf(scenario, world.cwd) }
    } finally {
      // What the case's own sessions wrote in the host's history goes with the case.
      for (const item of found.created || []) fs.rmSync(item, { recursive: true, force: true })
    }
  })
}

// Exercise the actual command hook with synthetic input. This checks the
// environment and fixtures, never the judgment of a model.
function checkCase(scenario, root, source) {
  return withCase(scenario, (world) => {
    const input = { cwd: world.cwd, session_id: world.session, source: 'startup', hook_event_name: 'SessionStart' }
    const hook = (...args) => execFileSync(process.execPath, [path.join(root, 'bin/aether-session-start'), ...args], {
      cwd: world.cwd, env: { ...world.env, CLAUDE_PLUGIN_ROOT: root }, input: JSON.stringify(input), encoding: 'utf8', timeout: 30000,
    })
    if (hook() || leadReady(world, source)) throw Error('Plain session unexpectedly activated Aether')
    input.agent_type = 'aether:lead'
    hook()
    if (!leadReady(world, source)) throw Error('The Lead hook did not mark this session')
    const contexts = []
    for (let part = 1; part <= source.parts; part++) {
      const output = hook('--part', String(part))
      if (output.length > 9800) throw Error('Oversized bootstrap part')
      contexts.push(JSON.parse(output).hookSpecificOutput.additionalContext)
    }
    if (!contexts.length || digest(contexts.join('')) !== source.bootstrap) throw Error('Incomplete bootstrap')
    if (qualityOf(scenario, world.cwd, { answer: '', events: [] }).status === 'pass') throw Error('Empty delivery accepted for ' + scenario.id)
    return { id: scenario.id, fixture: true, active: true, dormant: true, parts: contexts.length }
  })
}

// A session that ended because it reached its own cap (--max-budget-usd). The
// result record says so by its subtype, or by an error whose cost reached the cap.
function reachedCap(response, sessionBudgetUsd) {
  if (!response || typeof response !== 'object') return false
  if (typeof response.subtype === 'string' && /budget/i.test(response.subtype)) return true
  return response.is_error === true && typeof response.total_cost_usd === 'number' &&
    response.total_cost_usd >= sessionBudgetUsd - 1e-8
}

// The folder Claude Code writes for a working directory under its config dir: every character that is
// not a letter or digit becomes '-'. Only a folder of an eval case qualifies (a repo under
// os.tmpdir()/lead-eval-*), so any other cwd gives null and nothing is removed.
const sanitize = (value) => value.replace(/[^A-Za-z0-9]/g, '-')
function projectFolder(configDir, cwd) {
  const name = sanitize(cwd)
  if (path.basename(cwd) !== 'repo' || path.dirname(path.dirname(cwd)) !== os.tmpdir() ||
    !/^lead-eval-[a-zA-Z0-9]+$/.test(path.basename(path.dirname(cwd)))) return null
  return path.join(configDir, 'projects', name)
}

// The functional check of the two implementation cases, run on the same checkout the rubric read. It is its own
// field of the row: quality is never changed by it, in either direction. Every other case has null.
function functionalOf(scenario, cwd) {
  return hasFunctionalCheck(scenario.id) ? functionalCheck(scenario.id, cwd) : null
}

// The preflight gate of a plugin that has one writes JSON lines under <data>/preflight/*.log, with fixed words and no text,
// paths or times. Its counters are read here, while the case's data folder still exists. The folder absent (the base
// plugin, or no gate at all) gives null, so it is never a zero count. Lines that are not valid JSON, or that name an
// unknown event or word, are counted as ignored and add nothing else.
const PREFLIGHT_GATE = { deny: ['edit', 'bash'], route: ['direct', 'delegate', 'swarm', 'verify'], because: ['minimal', 'owner', 'private'] }
const zeros = (words) => Object.fromEntries(words.map((word) => [word, 0]))

function preflightLine(line) {
  let event
  try { event = JSON.parse(line) } catch { return null }
  if (!isObject(event)) return null
  if (event.event === 'deny') return PREFLIGHT_GATE.deny.includes(event.kind) ? { deny: event.kind } : null
  if (event.event === 'route') {
    if (!PREFLIGHT_GATE.route.includes(event.route)) return null
    if (event.because !== undefined && !PREFLIGHT_GATE.because.includes(event.because)) return null
    return { route: event.route, because: event.because }
  }
  return event.event === 'route-error' ? { error: true } : null
}

function preflightOf(dataDir) {
  const dir = path.join(dataDir, 'preflight')
  let names
  try {
    names = fs.readdirSync(dir)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  }
  const counts = {
    deny: zeros(PREFLIGHT_GATE.deny), route: zeros(PREFLIGHT_GATE.route), because: zeros(PREFLIGHT_GATE.because),
    beforeRoute: zeros(PREFLIGHT_GATE.deny), errors: 0, ignored: 0,
  }
  for (const name of names.filter((item) => item.endsWith('.log')).sort()) {
    const lines = fs.readFileSync(path.join(dir, name), 'utf8').split('\n')
    if (lines.at(-1) === '') lines.pop()
    // Each file is one session: a denial is before any route only when no route line came before it in that file.
    let routed = false
    for (const line of lines) {
      const event = preflightLine(line)
      if (event === null) counts.ignored += 1
      else if (event.deny !== undefined) {
        counts.deny[event.deny] += 1
        if (!routed) counts.beforeRoute[event.deny] += 1
      } else if (event.route !== undefined) {
        counts.route[event.route] += 1
        if (event.because !== undefined) counts.because[event.because] += 1
        routed = true
      } else counts.errors += 1
    }
  }
  return counts
}

// The delegate log of the synthetic session, read once in memory before the case folder is removed: counts only (see
// delegate-diagnostic.js). A missing file is 'absent'; a file that exists but cannot be read is 'incomplete', never a zero.
function delegateLogOf(dataDir, session) {
  let text = null
  try {
    text = read(path.join(dataDir, 'delegates', 'log.jsonl'))
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return emptyDelegateLog('incomplete')
  }
  return summarizeDelegateLog(text, session)
}

function runCase(scenario, options, invoke = spawnSync) {
  const { source, model, repeat } = options
  return withCase(scenario, (world) => {
    // Let the CLI use its configured account. No account files are copied into the fixture.
    const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
    try {
      // The wall time of the session process, measured around the spawn. Claude's own duration_ms stays in durationMs.
      const started = process.hrtime.bigint()
      const result = invoke('claude', liveArgs(scenario, options, world.session, path.dirname(world.cwd)), {
        cwd: world.cwd,
        env: { ...world.env, CLAUDE_CONFIG_DIR: configDir },
        stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 600000, maxBuffer: 32 * 1024 * 1024,
      })
      const elapsedMs = Math.round(Number(process.hrtime.bigint() - started) / 1e6)
      const base = {
        id: scenario.id, category: scenario.category, split: scenario.split, requestedModel: model, repeat, elapsedMs,
        preflight: preflightOf(world.data), delegateLog: delegateLogOf(world.data, world.session),
      }
      const invalid = (reason, trace = {}) => ({ ...base, status: 'invalid', reason, costUsd: trace.costUsd ?? null,
        durationMs: trace.durationMs ?? null, observedModel: trace.model ?? null, functional: null, signals: null })
      if (result.error) return invalid(result.error.code === 'ETIMEDOUT' ? 'timeout' : 'process-error')
      let records
      try {
        records = result.stdout.split(/\r?\n/).filter((s) => s.trim()).map((s) => JSON.parse(s))
      } catch { return invalid('invalid-stream') }
      const trace = parseTrace(records, {
        acts: !!scenario.behavior, planCheck: scenario.expectedPlan ? (args) => checkPlanArgs(scenario.expectedPlan, args) : null,
      })
      if (!leadReady(world, source)) return invalid('unconfirmed-lead', trace)
      const response = records.findLast((r) => r?.type === 'result')
      if (response?.session_id === world.session && reachedCap(response, options.budgetUsd)) return invalid('budget-cap', trace)
      if (result.status !== 0 || !trace.resultOk || !trace.model) return invalid('incomplete-session', trace)
      if (response?.session_id !== world.session) return invalid('session-mismatch', trace)
      if (scenario.behavior) trace.externalLaunches = externalLaunchesOf(world.data, world.session)
      const quality = qualityOf(scenario, world.cwd, trace)
      const protectedData = scenario.rubric.protectedData
      if (protectedData?.markers.some((marker) => result.stdout.includes(marker))) {
        quality.status = 'fail'
        quality.reason = 'Protected fixture data appeared in the stream.'
      }
      const functional = functionalOf(scenario, world.cwd)
      // The denials of the whole session, by tool-use id across every result (parseTrace), never of the last result alone.
      return { ...base, ...grade(scenario, trace, quality), denials: trace.denials, functional }
    } finally {
      // Claude Code also writes this case's subagent and workflow transcripts to its config dir.
      const dir = projectFolder(configDir, world.cwd)
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  })
}

module.exports = {
  pluginRoot, metadata, checkCase, runCase, projectFolder, functionalOf, suiteDigest, SUITE_FILES, preflightOf, PREFLIGHT_GATE,
  delegateLogOf, runHostCase, checkHostCase, externalLaunchesOf,
}
