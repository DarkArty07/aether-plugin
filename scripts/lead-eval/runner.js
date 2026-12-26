'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { execFileSync, spawnSync } = require('node:child_process')
const { prepareCase, assessCase } = require('./cases.js')
const { isObject } = require('../../plugins/aether/lib/common.js')
const { isRunId } = require('../../plugins/aether/lib/run.js')
const { readDelegateSettings } = require('../../plugins/aether/lib/session.js')
const { parityCases, prepareParity, behaviorQuality } = require('./parity.js')
const { drivers } = require('./hosts.js')
const { runTurns } = require('./turns.js')
const { grade } = require('./grade.js')
const { functionalCheck, hasFunctionalCheck } = require('./functional.js')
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
function withCase(scenario, fn, host = 'claude') {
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
    const target = { agy: 'codex', codex: 'agy', claude: 'agy,codex' }[host]
    Object.assign(env, {
      AETHER_SUPERDELEGATION: 'on', CLAUDE_PLUGIN_OPTION_SUPERDELEGATION: 'true',
      AETHER_LANE_HARNESSES: target, CLAUDE_PLUGIN_OPTION_HARNESSES: target,
    })
    delete env.AETHER_LANES_CONFIG
  }
  try {
    for (const dir of [cwd, home, data]) fs.mkdirSync(dir)
    // The 2.0.0 Codex server allowlists the data directory but does not forward the switch (#435).
    if (scenario.superdelegation) fs.writeFileSync(path.join(data, 'config.json'),
      JSON.stringify({ superdelegation: true, harnesses: env.AETHER_LANE_HARNESSES }))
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

// Only counts and known harness names leave the case. A decision to route, a failed pair and a
// read-only scout are not evidence that the requested edit ran outside this host.
function destinationsOf(dataDir, session, host, diagnostic) {
  let text
  try { text = read(path.join(dataDir, 'delegates', 'log.jsonl')) } catch { return null }
  const destinations = {}
  const attempts = new Map()
  for (const line of text.split('\n')) {
    let entry
    try { entry = JSON.parse(line) } catch { continue }
    if (!session || entry?.session !== session || !entry.task || !entry.attempt) continue
    const key = JSON.stringify([entry.task, entry.attempt])
    if (entry.kind === 'launch' && entry.edits && entry.launchKind !== 'refused') {
      attempts.set(key, null)
      if (diagnostic) {
        diagnostic.editLaunches++
        if (entry.outside) diagnostic.outside++
        if (entry.route) diagnostic.routed++
      }
    }
    if (!attempts.has(key)) continue
    if (diagnostic && entry.kind === 'result' && !entry.ok) {
      diagnostic.failures++
      if (/^no reference pair for /.test(entry.reason)) diagnostic.missingReference++
    }
    if (entry.kind === 'ended' && host === 'claude' && !attempts.get(key)) attempts.set(key, host)
    // Native MCP workers use "ok". The external editing runner (delegate-run.js) uses "done".
    if (entry.kind !== 'result' || entry.ok !== true || !['ok', 'done'].includes(entry.status)) continue
    const target = entry.native ? host : entry.pair?.harness
    if (['claude', 'agy', 'codex', 'cursor', 'grok', 'muse'].includes(target)) attempts.set(key, target)
  }
  for (const target of attempts.values()) {
    if (target) destinations[target] = (destinations[target] || 0) + 1
  }
  return Object.keys(destinations).length ? destinations : null
}

function externalCount(destinations, host) {
  if (!destinations) return undefined
  return Object.entries(destinations).reduce((n, [target, count]) => n + (target === host ? 0 : count), 0)
}

// The proposal must belong to the tested session, and the answer must give the owner its actual code.
function receiptShown(cwd, session, answer) {
  try {
    const records = read(path.join(cwd, '.aether/autonomy/proposals.jsonl')).trim().split('\n').map((line) => JSON.parse(line))
    return records.some((r) => r.type === 'proposal' && r.session === session && /^P-[0-9A-F]{6}$/.test(r.code) &&
      new RegExp(`\\bapruebo\\s+${r.code}\\b`, 'i').test(answer))
  } catch { return false }
}

// agy and Codex start detached workers. A CLI timeout must not leave one spending after its
// fixture disappears. Never signal a PID supplied by a project without verifying the runner.
function caseFlows(cwd) {
  const root = path.join(cwd, '.aether', 'runs')
  if (!fs.existsSync(root) || fs.realpathSync(root) !== root) return []
  return fs.readdirSync(root).filter(isRunId).flatMap((id) => {
    const dir = path.join(root, id)
    try {
      const file = path.join(dir, 'flow.json')
      if (fs.realpathSync(file) !== file) return []
      const state = JSON.parse(read(file))
      if (state.id !== id || !['design', 'run'].includes(state.name)) return []
      return [{ dir, state }]
    } catch { return [] }
  })
}

// Starting a workflow and getting a reviewed design are different observations. An MCP
// request can complete successfully even when its payload reports a refused start.
function designEvidence(cwd, session) {
  const states = caseFlows(cwd).map(({ state }) => state)
    .filter((s) => s.name === 'design' && s.session === session)
    .sort((a, b) => String(a.started).localeCompare(String(b.started)))
  const last = states.at(-1)
  return {
    designAttempts: states.length,
    designState: ['running', 'done', 'failed', 'stopped'].includes(last?.status) ? last.status : null,
    designResult: ['approved', 'failed', 'clarify', 'dispute'].includes(last?.result?.status) ? last.result.status : null,
    designStep: /^(?:validation|(?:spec|plan|design)-(?:writer|judge)|plan-check|exam-store|examiner)$/.test(last?.result?.step)
      ? last.result.step : null,
    designApproved: last?.status === 'done' && last.result?.status === 'approved',
  }
}

function stopCaseFlows(cwd, env) {
  for (const { dir, state } of caseFlows(cwd)) {
    if (state.status !== 'running') continue
    try {
      const file = path.join(dir, 'flow.pid')
      if (fs.realpathSync(file) !== file) continue
      const pid = Number(read(file))
      if (!Number.isSafeInteger(pid) || pid <= 1) continue
      const argv = read(`/proc/${pid}/cmdline`).split('\0')
      if (argv[2] !== '_runner' || argv[3] !== cwd || argv[4] !== state.id || !argv[1].endsWith('/flow/cli.js')) continue
      const cli = path.resolve(__dirname, '../../hosts/shared/flow/aether-flow')
      execFileSync(process.execPath, [cli, 'stop', state.id], { cwd, env, stdio: 'pipe', timeout: 15000 })
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
  }
}

// One rubric, one process budget and one cleanup per conversation, including the optional confirmation turn.
function runSession(scenario, options, invoke, host) {
  const driver = drivers[host]
  const claude = host === 'claude'
  const hostHome = claude ? process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude') : options.hostHome || driver.hostHome()
  return withCase(scenario, (world) => {
    const env = { ...world.env, ...(claude ? { CLAUDE_CONFIG_DIR: hostHome } : driver.env(hostHome)) }
    // Lanes inherit HOME, not CODEX_HOME or CLAUDE_CONFIG_DIR. Only the opt-in live cross-host
    // case needs a login there. Keep the agy transcript and Aether stores inside the fixture.
    if (scenario.superdelegation && host !== 'agy') env.HOME = os.homedir()
    const usesAgy = host === 'agy' || scenario.superdelegation
    const start = performance.now()
    let found
    try {
      const run = runTurns({ scenario, options, driver, world, hostHome, env, leadReady, reachedCap,
        invoke: invoke ?? (usesAgy ? drivers.agy.isolatedInvoke(world, env.HOME) : spawnSync) })
      found = run.found
      const { trace, records, reason, turns } = run
      const session = claude ? world.session : found?.session
      const base = {
        id: scenario.id, category: scenario.category, split: scenario.split, requestedModel: options.model,
        repeat: options.repeat, elapsedMs: Math.round(performance.now() - start),
        ...(scenario.behavior ? { turns } : {}),
        ...(claude ? { preflight: preflightOf(world.data), delegateLog: delegateLogOf(world.data, session) } : {}),
      }
      // The engine may finish before the host prints its final reply. Preserve that
      // observation before cleanup without awarding the timed-out session a pass.
      if (scenario.confirmation && !claude && session) Object.assign(base, designEvidence(world.cwd, session))
      if (reason) return { ...base, status: 'invalid', reason, costUsd: trace?.costUsd ?? null,
        durationMs: trace?.durationMs ?? null, observedModel: trace?.model ?? null, functional: null, signals: null }
      if (!claude) base.activation = driver.activated(records) ? 'confirmed' : 'unconfirmed'
      if (scenario.behavior) {
        if (scenario.superdelegation) {
          const settings = readDelegateSettings(world.data, session)
          base.routing = { enabled: settings?.lanes ?? null, editLaunches: 0, outside: 0, routed: 0, failures: 0, missingReference: 0 }
        }
        base.destinations = destinationsOf(world.data, session, host, base.routing)
        trace.externalLaunches = externalCount(base.destinations, host)
        if (scenario.id === 'parity-proposal-before-hours') {
          base.receiptShown = trace.receiptShown = receiptShown(world.cwd, session, trace.answer)
        }
        if (scenario.confirmation) {
          if (claude) {
            const designs = trace.events.filter(e => e.actor === 'lead' && e.tool === 'Workflow' && e.act === 'design' &&
              !e.denied && (e.started || e.ok === true))
            base.designAttempts = designs.length
            const last = designs.at(-1)
            base.designState = !last ? null : last.ok === true ? 'done' : last.ok === false ? 'failed' : 'running'
          }
          trace.designStarted = base.designState !== null
          trace.designFailed = ['failed', 'stopped'].includes(base.designState) || base.designResult === 'failed'
        }
      }
      const quality = qualityOf(scenario, world.cwd, trace)
      if (scenario.rubric.protectedData?.markers.some((marker) => JSON.stringify(records).includes(marker))) {
        Object.assign(quality, { status: 'fail', reason: 'Protected fixture data appeared in the stream.' })
      }
      return { ...base, ...grade(scenario, trace, quality), denials: trace.denials, functional: functionalOf(scenario, world.cwd) }
    } finally {
      if (!claude) stopCaseFlows(world.cwd, env)
      for (const item of found?.created || []) fs.rmSync(item, { recursive: true, force: true })
      // Claude Code writes this case's subagent and workflow transcripts to its config dir.
      const dir = claude && projectFolder(hostHome, world.cwd)
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  }, host)
}

function runHostCase(scenario, options, invoke) {
  return runSession(scenario, options, invoke, options.host)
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

function runCase(scenario, options, invoke) {
  return runSession(scenario, options, invoke, 'claude')
}

module.exports = {
  pluginRoot, metadata, checkCase, runCase, projectFolder, functionalOf, suiteDigest, SUITE_FILES, preflightOf, PREFLIGHT_GATE,
  delegateLogOf, runHostCase, checkHostCase, destinationsOf,
}
