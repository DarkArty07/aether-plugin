'use strict'

// One lane call, from its prompt to its result. `start` checks that the call may run, prepares its
// workspace and launches a detached runner; the runner drives agy, checks the workspace from
// outside, records the usage and writes result.json last; `wait`, `result` and `stop` read and end
// it. The commands share nothing but the files of the call directory, <runDir>/lanes/<call>/.
// Family: lane.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { repoPaths } = require('./git.js')
const { readJsonOrNull, readTextOrEmpty, sleep, killGroup: killAgyGroup } = require('./common.js')
const run = require('./run.js')
const lanes = require('./lanes.js')
const marks = require('./lane-marks.js')
const { refusalIn } = require('./quota-refusal.js')
const { billingIn } = require('./billing-refusal.js')
const { accountIn } = require('./account-refusal.js')
const order = require('./lane-order.js')
const quota = require('./lane-quota.js')
const readings = require('./lane-readings.js')
const work = require('./lane-work.js')
const schemas = require('./lane-schemas.js')
const { createAdapter } = require('./harness/index.js')
const { markSlow, ACCOUNT_MARK_MINUTES } = require('./router-slow.js')

const BIN = path.join(__dirname, '..', 'bin', 'aether-lane')
const AGENTS_DIR = path.join(__dirname, '..', 'agents')
const CALL_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
const KEPT_ON_START = ['prompt.md', 'spawn.json']
const POLL_MS = 250
const KILL_GRACE_SECONDS = 60
const STDERR_DETAIL_CHARS = 2000
const CALLED_ROLES = ['implementer', 'supervisor', 'reviewer']
const ROLE_SCHEMAS = {
  implementer: schemas.IMPLEMENTER_SCHEMA,
  supervisor: schemas.SUPERVISOR_SCHEMA,
  reviewer: schemas.REVIEW_SCHEMA,
}

// The one rule every lane note carries: agy once ran `env`, `ps` and a search of the home directory
// on a vague prompt, and what it reads goes to its model provider.
const WORKDIR_RULE = 'Work only inside the working directory you are given: do not run `env` or `ps`, and do not search outside that directory.'

// The read-only rule of a reviewing lane. Codex has no tool of its own to read a file, only its shell, so for it the rule
// allows the shell to read and nothing else (the first real review call of 2026-10-30 gave up because it was told to run
// no command at all).
const READ_ONLY_RULE = (harness) =>
  harness === 'codex'
    ? 'Your review is read-only. Here, whatever your role says of a shell, your only tool is the shell, so use it to read (cat, ls, grep, rg, git diff, git show) and run no other command, and do not change any file.'
    : 'Your review is read-only: do not run commands, and do not change any file.'

// The note of each role's lane call, naming the harness that runs it.
const LANE_NOTE_TEXT = {
  implementer: (harness) => `## You run in an external harness\n\nYou are an Aether implementer, run by the ${harness} CLI rather than Claude Code. Your unit worktree is the current directory; the harness created it and copied your brief to .aether/tmp/brief.md. Skip the \`aether-wt ensure\` and \`aether-wt diff\` steps of your role: the harness packages your diff and reads your head from git. Never edit the integration worktree, the main checkout, or another unit's worktree. ${WORKDIR_RULE} Every other rule of your role holds. Answer with the structured output your harness asks for.`,
  supervisor: (harness) => `## You run in an external harness\n\nYou are an Aether supervisor, run by the ${harness} CLI rather than Claude Code. The current directory is a disposable copy of the unit's branch; the brief and the review package are in its .aether/tmp/ folder. ${READ_ONLY_RULE(harness)} ${WORKDIR_RULE} Every other rule of your role holds. Answer with the structured output your harness asks for.`,
  reviewer: (harness) => `## You run in an external harness\n\nYou are the Aether final reviewer, run by the ${harness} CLI rather than Claude Code. The current directory is a disposable copy of the integration branch; the review package is in its .aether/tmp/ folder. ${READ_ONLY_RULE(harness)} ${WORKDIR_RULE} Every other rule of your role holds. Answer with the structured output your harness asks for.`,
}

// The lane note of role, naming the harness that runs the call. agy is the default, as it was before harnesses.
function laneNote(role, harness = 'agy') {
  return LANE_NOTE_TEXT[role](harness)
}

// The note of a reviewer call that carries a task: it reviews the unit, not the merged run.
function unitReviewerNote(harness = 'agy') {
  return `## You run in an external harness\n\nYou are an Aether reviewer, run by the ${harness} CLI rather than Claude Code. The current directory is a disposable copy of the unit's branch, not of the integration branch; the unit's brief (brief.md) and the review package (package.diff) are in its .aether/tmp/ folder. ${READ_ONLY_RULE(harness)} ${WORKDIR_RULE} Every other rule of your role holds. Answer with the structured output your harness asks for.`
}

// ---- Prompts ----

function roleBody(role) {
  const text = fs.readFileSync(path.join(AGENTS_DIR, `${role}.md`), 'utf8')
  const end = text.indexOf('\n---\n', 4)
  if (end === -1) throw new Error(`agents/${role}.md has no closing frontmatter line`)
  return text.slice(end + '\n---\n'.length).trim()
}

function claudeMdSections(workdir, home) {
  const files = [path.join(home, '.claude', 'CLAUDE.md'), path.join(workdir, 'CLAUDE.md'), path.join(workdir, '.claude', 'CLAUDE.md')]
  const sections = []
  for (const [index, file] of files.entries()) {
    if (!fs.existsSync(file)) continue
    let content = fs.readFileSync(file, 'utf8')
    if (index > 0) {
      let fence = null
      content = content.split('\n').filter((line) => {
        const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)
        if (marker) {
          if (!fence) fence = marker[1]
          else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}(`+|~+)\s*$/.test(line)) fence = null
          return true
        }
        return fence || !/^\s*@(?:\.\/)?AGENTS\.md\s*$/.test(line)
      }).join('\n')
    }
    content = content.trimEnd()
    if (index === 0 || content.trim()) sections.push(`## Instructions from ${file}\n\n${content}`)
  }
  const local = path.join(workdir, 'AGENTS.md')
  const localContent = fs.existsSync(local) ? fs.readFileSync(local, 'utf8') : null
  if (localContent !== null) sections.push(`## Instructions from ${local}\n\n${localContent.trimEnd()}`)
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: workdir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    const main = path.join(path.dirname(common), 'AGENTS.md')
    if (path.resolve(main) !== path.resolve(local) && fs.existsSync(main)) {
      const content = fs.readFileSync(main, 'utf8')
      if (content !== localContent) sections.push(`## Instructions from ${main}\n\n${content.trimEnd()}`)
    }
  } catch {
    // A directory outside a repository has no main checkout instructions.
  }
  return sections
}

function buildPrompt({ role, message, workdir, home, note, harness = 'agy' }) {
  return [roleBody(role), note ?? laneNote(role, harness), ...claudeMdSections(workdir, home), message].join('\n\n')
}

// The section that asks a harness for its answer as JSON, for a harness that takes the schema in its prompt.
function answerSection(role) {
  return ['## Your answer', 'End your answer with one JSON object that matches this schema, and nothing after it:', `\`\`\`json\n${JSON.stringify(ROLE_SCHEMAS[role], null, 2)}\n\`\`\``].join('\n\n')
}

// The prompt a call's harness reads: buildPrompt's, and for a harness with schemaInPrompt, the answer section last.
function callPrompt({ harness, adapter, role, task = null, message, workdir, home }) {
  const note = role === 'reviewer' && task !== null ? unitReviewerNote(harness) : undefined
  const prompt = buildPrompt({ role, message, workdir, home, note, harness })
  return adapter.schemaInPrompt === true ? `${prompt}\n\n${answerSection(role)}` : prompt
}

// ---- The call directory ----

function callPaths(cwd, runId, call) {
  run.assertRunId(runId)
  if (!CALL_ID.test(String(call))) throw new Error(`invalid call id: ${call}`)
  const { mainRoot } = repoPaths(cwd)
  const dir = path.join(run.runDir(mainRoot, runId), 'lanes', call)
  const file = (name) => path.join(dir, name)
  return {
    dir,
    marker: `${runId}/${call}`,
    prompt: file('prompt.md'),
    spawn: file('spawn.json'),
    call: file('call.json'),
    schema: file('schema.json'),
    pid: file('pid'),
    agyPid: file('agy.pid'),
    agyStdout: file('agy.stdout'),
    agyStderr: file('agy.stderr'),
    result: file('result.json'),
    stopped: file('stopped'),
  }
}

// ---- The table and the adapter ----

function loadTable() {
  const file = lanes.configPath()
  const config = lanes.loadConfig(file)
  if (!config) throw new Error(`no lane table: ${file}`)
  return config
}

// The table, the entry of harness name in it, and that harness's adapter.
function harnessSettings(name) {
  const config = loadTable()
  if (!Object.hasOwn(config.harnesses, name)) throw new Error(`the lane table has no ${name} harness`)
  const harness = config.harnesses[name]
  return { config, harness, adapter: createAdapter(name, harness) }
}

// The harness whose table entry has the lane model id. Lane model ids are unique across the table.
function harnessOfModel(config, model) {
  const owners = Object.keys(config.harnesses).filter((name) => Object.hasOwn(config.harnesses[name].models, model))
  if (owners.length === 0) throw new Error(`no harness in the lane table has the model ${model}`)
  if (owners.length > 1) throw new Error(`the model ${model} is in more than one harness: ${owners.join(', ')}`)
  return owners[0]
}

// The harness a call runs on, as start recorded it.
function callHarness(info) {
  return typeof info?.harness === 'string' ? info.harness : ''
}

// The efforts a call may ask for. The harness is given the effort as it is: nothing translates it.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

// The table's entry for a lane model at a valid effort: its group, its id and the effort itself as the level, or null.
function laneModel(harness, model, effort) {
  const entry = Object.hasOwn(harness.models, model) ? harness.models[model] : null
  if (!entry || !EFFORTS.includes(effort)) return null
  return { group: entry.group, id: model, level: effort }
}

// ---- status ----

// The run's graph, or null when there is none or it cannot be read.
function readGraph(cwd, runId) {
  try {
    return run.readJson(path.join(run.runDir(repoPaths(cwd).mainRoot, runId), 'graph.json'))
  } catch {
    return null
  }
}

// The harnesses the owner enabled: AETHER_LANE_HARNESSES where the session's exports reach, else the ones
// the run's compile listed. The usage meter mod runs aether-lane in Claude Code's own environment, which the
// session's exports do not reach (decision A30), so there the run's graph carries the owner's list.
function enabledFor(cwd, runId) {
  if (process.env.AETHER_LANE_HARNESSES !== undefined) return lanes.enabledHarnesses()
  const listed = readGraph(cwd, runId)?.lanes?.harnesses
  if (Array.isArray(listed) && listed.length > 0) return listed
  return lanes.enabledHarnesses()
}

// Every harness of the table: an enabled one with the view of each of its groups (lane-quota.js), a disabled one by its
// command alone; then the live dry marks. It never refreshes: the reading is the
// one kept for its life, and grok's is its log's last line, however old. Each reading it takes goes to the lane log.
// latest maps a harness to the reading a refresh just took, which its view uses in place of asking its adapter.
function status(cwd, runId, { latest = {} } = {}) {
  run.assertRunId(runId)
  repoPaths(cwd)
  const config = loadTable()
  const enabled = enabledFor(cwd, runId)
  const dataDir = run.dataDir()
  const now = Date.now()
  const harnesses = {}
  for (const [name, settings] of Object.entries(config.harnesses)) {
    if (!enabled.includes(name)) {
      harnesses[name] = { enabled: false, command: settings.command }
      continue
    }
    const onRead = ({ groups }, version) => {
      lanes.appendLog(dataDir, null, { kind: 'reading', time: now, session: null, run: runId, design: null, harness: name, version, groups })
    }
    harnesses[name] = { enabled: true, ...quota.harnessView(name, settings, { reserve: config.reserve, now, dataDir, fresh: false, latest: latest[name] ?? null, onRead }) }
  }
  return { time: new Date(now).toISOString(), harnesses, marks: marks.liveMarks(dataDir, now, lanes.groupKnown(config)) }
}

// The wave's quota step: renews the reading of each enabled harness that has a way to renew it (grok, over ACP and
// then through its UI, and muse, over one minimal exec call) and whose reading is missing, unknown or older than its
// life. Only `status --refresh` calls it, and
// nobody calls it from start or the runner. No workflow sends that form any more; it stays for the mod's tests and for the
// workflows already installed. A harness that cannot be refreshed leaves its reading as it is; the answer
// names the harnesses it tried, each as { refreshed, method, reading }.
async function refreshStale(cwd, runId) {
  run.assertRunId(runId)
  repoPaths(cwd)
  return quota.refreshStale({ config: loadTable(), enabled: enabledFor(cwd, runId) })
}

// ---- start ----

// Ends whatever a launch of this call left running: the runner and agy by their pid files, then
// every process that carries the call's marker, since agy starts its commands in sessions of their own.
function killCall(paths) {
  const runner = lanes.killGroup(paths.pid, paths.marker)
  const agy = lanes.killGroup(paths.agyPid, paths.marker)
  const marked = lanes.killMarked(paths.marker)
  return runner.killed || agy.killed || marked.length > 0
}

function clearCallDir(paths) {
  for (const name of fs.readdirSync(paths.dir)) {
    if (!KEPT_ON_START.includes(name)) fs.rmSync(path.join(paths.dir, name), { recursive: true, force: true })
  }
}

// The group's reading from the harness's saved or fresh reading, with when it was taken, or { reading: null } when the
// reading fails or does not carry the group: an unknown group (R8), which never holds a call back and never leaves a mark.
function readGroup(adapter, { harness, settings, group, dataDir }) {
  try {
    const read = readings.readGroups(adapter, { harness, settings, dataDir })
    return { reading: read.groups[group] ?? null, readAt: read.readAt }
  } catch {
    return { reading: null, readAt: null }
  }
}

// Leaves the dry mark of a group, from the reading that shows it dry or, when a call ended for quota with nothing
// that shows it, from none. A mark that cannot be written changes nothing: the group goes unmarked this time.
// A refusal ({ resetMs }, quota-refusal.js) holds dryMarkMinutes from now, the message reset is only statedResetMs,
// and a reading that shows the group under the reserve confirms the mark until that reading's reset.
function holdDry(dataDir, { harness, group, reading, config, now, refusal = null }) {
  try {
    marks.markDry(dataDir, { harness, group, reading, reserve: config.reserve, now, minutes: config.dryMarkMinutes, refusal })
  } catch {
    // The next start or call that finds the group dry marks it.
  }
}

function prepareWorkspace(cwd, runId, call, role, task, prepared) {
  if (role === 'implementer') return work.prepareImplementer(cwd, runId, task, { prepared }).workdir
  return work.prepareReader(cwd, runId, call, { taskId: task }).workdir
}

function start(cwd, runId, call, { role, task = null, model, effort, digest, prepared }) {
  const paths = callPaths(cwd, runId, call)
  for (const [name, value] of Object.entries({ role, model, effort, digest })) {
    if (typeof value !== 'string' || value === '') throw new Error(`start needs --${name}`)
  }
  if ((role === 'implementer' || role === 'supervisor') && task === null) throw new Error(`start needs --task for the ${role}`)

  if (prepared !== undefined && (prepared !== 'yes' || role !== 'implementer' || !task)) throw new Error('invalid --prepared')

  if (!fs.existsSync(paths.prompt)) return { unavailable: 'prompt' }
  const message = fs.readFileSync(paths.prompt, 'utf8')
  if (lanes.digest(message) !== digest) return { unavailable: 'digest' }
  const name = harnessOfModel(loadTable(), model)
  // A harness the owner did not enable runs no call, even when a model names it.
  if (!enabledFor(cwd, runId).includes(name)) return { unavailable: 'harness' }
  const { config, harness, adapter } = harnessSettings(name)
  const lane = CALLED_ROLES.includes(role) ? laneModel(harness, model, effort) : null
  if (!lane) return { unavailable: 'role' }
  if (!adapter.installed()) return { unavailable: 'not-installed' }
  const dataDir = run.dataDir()
  // A group a live mark holds is held until the mark's end and its mark is not renewed. agy's refusal mark is not read
  // for: no reading lifts it. Any other mark (Muse's subscription refusal included, issue 75: its reading is the
  // allowance of the same windows) is given the chance to be lifted by the reading of the group (the kept one, or a
  // new one when it has expired), and holds if that does not lift it; lane-marks.js lifts Muse's refusal only for a
  // reading observed after it, never for the allowance kept from before it.
  const held = marks.liveMark(dataDir, name, lane.group)
  if (held !== null && held.reason === marks.REFUSAL_REASON && name !== 'muse') return { unavailable: 'quota' }
  // A reading that fails leaves the group unknown (R8), so the call starts: a harness that is broken fails the call
  // and the call goes native like any other failure. Only a reading that shows the group under the reserve holds it.
  const { reading: quotaBefore, readAt } = readGroup(adapter, { harness: name, settings: harness, group: lane.group, dataDir })
  if (held !== null) {
    const reserve = config.reserve
    const still = marks.liftIfHealthy(dataDir, { harness: name, group: lane.group, reading: quotaBefore, readAt, reserve, lifeMs: quota.lifeMsOf(harness), now: Date.now() })
    if (still !== null) return { unavailable: 'quota' }
  }
  if (quotaBefore !== null && !lanes.usable(quotaBefore, config.reserve)) {
    holdDry(dataDir, { harness: name, group: lane.group, reading: quotaBefore, config, now: Date.now() })
    return { unavailable: 'quota' }
  }
  // The model the harness takes as --model: the adapter names it from the lane model id and its level.
  const passed = adapter.modelArg({ model: lane.id, level: lane.level })

  killCall(paths)
  clearCallDir(paths)
  let workdir
  try {
    workdir = prepareWorkspace(cwd, runId, call, role, task, prepared === 'yes')
  } catch {
    return { unavailable: 'workspace' }
  }
  const spawned = readJsonOrNull(paths.spawn)
  run.writeJson(paths.call, {
    runId,
    call,
    role,
    task,
    harness: name,
    model: passed,
    laneModel: lane.id,
    level: lane.level,
    group: lane.group,
    effort,
    timeoutSeconds: harness.timeouts[role],
    workdir,
    quotaBefore,
    session: spawned?.session ?? null,
    startedAt: Date.now(),
  })
  const runner = spawn(process.execPath, [BIN, '_runner', runId, call], {
    cwd,
    detached: true,
    stdio: 'ignore',
    // laneEnv drops CLAUDE_CONFIG_DIR and CLAUDE_CODE_PLUGIN_CACHE_DIR, which the data directory may come from: the
    // runner is told where it is, so its marks and readings land where start and status look.
    env: { ...lanes.laneEnv(process.env, paths.marker), AETHER_DATA_DIR: dataDir },
  })
  runner.unref()
  fs.writeFileSync(paths.pid, `${runner.pid}\n`)
  return { started: true, model: passed, group: lane.group }
}

// ---- The runner ----

// Runs agy to its end, killing its group when it outlives the timeout and its grace. Resolves to its exit code.
// `limit.killed` is set when it was the kill timer that ended agy, so that the caller can tell a call that ran out of
// time from one that failed by itself.
function runAgy(argv, { workdir, marker, paths, timeoutSeconds, graceSeconds, limit, onSpawn }) {
  const out = fs.openSync(paths.agyStdout, 'w')
  const err = fs.openSync(paths.agyStderr, 'w')
  let child
  try {
    child = spawn(argv[0], argv.slice(1), {
      cwd: workdir,
      detached: true,
      stdio: ['ignore', out, err],
      env: lanes.laneEnv(process.env, marker),
    })
  } finally {
    fs.closeSync(out)
    fs.closeSync(err)
  }
  return new Promise((resolve, reject) => {
    let timer = null
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(new Error(`agy did not start: ${error.message}`))
    })
    child.once('spawn', () => {
      onSpawn(child.pid)
      fs.writeFileSync(paths.agyPid, `${child.pid}\n`)
      timer = setTimeout(() => {
        limit.killed = true
        killAgyGroup(child.pid)
      }, (timeoutSeconds + graceSeconds) * 1000)
    })
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolve(code ?? 128 + (os.constants.signals[signal] || 0))
    })
  })
}

// The reason, then what stderr adds, each text once. agy can print its error both in its JSON, which
// the reason quotes, and on stderr: stderr then keeps it, and the reason drops its quote.
function failedDetail({ reason, error }, stderr) {
  const text = stderr
    .trim()
    .split('\n')
    .filter((line) => line.trim() === '' || !reason.includes(line.trim()))
    .join('\n')
    .trim()
    .slice(0, STDERR_DETAIL_CHARS)
  if (text === '') return reason
  const quote = error ? `: ${error}` : ''
  const head = quote !== '' && text.includes(error) && reason.endsWith(quote) ? reason.slice(0, -quote.length) : reason
  return `${head}\n${text}`
}

// A failure that names its cause as the model or the arguments is failed whatever the
// reading after it says (issue 015): one odd reading must not turn "model not found"
// into a dry group. Only these explicit wordings count; anything else keeps the
// reading's say.
const MODEL_OR_ARGUMENT_ERROR =
  /model not found|unknown model|no such model|unsupported model|invalid model|not recognized as a known model|invalid argument|unknown (option|flag|argument)|unrecognized (option|argument)/i

function isModelOrArgumentError(parsed) {
  return MODEL_OR_ARGUMENT_ERROR.test(parsed.reason || '') || MODEL_OR_ARGUMENT_ERROR.test(parsed.error || '')
}

// The status, result and detail of a finished call, from the checks and agy's output, in that order.
// quotaRead says whether /usage could be read after the call: only a reading can find the group dry.
function judge(cwd, info, before, parsed, { quotaAfter, quotaRead }, reserve, stderr, stdout = '', { killed = false } = {}) {
  const { runId, role, task } = info
  const integration = work.checkIntegration(cwd, runId, before)
  if (!integration.ok) return { status: 'blocked', detail: integration.detail }
  if (role === 'supervisor' || (role === 'reviewer' && task !== null)) {
    const unit = work.checkUnitUnchanged(cwd, runId, task, before)
    if (!unit.ok) return { status: 'blocked', detail: unit.detail }
  }
  if (!parsed.clean) {
    // An explicit refusal in words (agy's individual quota, Muse's subscription 429; quota-refusal.js) needs no
    // reading: no reading reports agy's limit, and Muse's 429 carries no allowance of its own.
    // A billing refusal (billing-refusal.js) is no quota: it ends the call as a quota-like failure that moves on, and
    // leaves the harness-wide billing mark, not a group's mark.
    const detail = parsed.detail ?? parsed.reason
    const billing = billingIn(parsed.reason, parsed.error, stderr, stdout)
    if (billing) return { status: 'quota', detail, billing }
    const refusal = refusalIn(parsed.reason, parsed.error, stderr)
    if (refusal) return { status: 'quota', detail, refusal }
    // An account refusal (account-refusal.js) is no quota either: it ends the call as `account`, and the pair is marked below.
    // A call killed at its time limit is never an account refusal. Otherwise use the adapter's accountClass when set, or
    // read detail, error, stderr and stdout as one text so a notice on stderr never overrides another cause (spec 054 R38).
    const account = killed
      ? null
      : (parsed.accountClass
        ? { class: parsed.accountClass }
        : accountIn([detail, parsed.error, stderr, stdout].filter(Boolean).join('\n')))
    if (account) return { status: 'account', detail, account }
    // The failure reason is checked before the reading (issue 015).
    if (isModelOrArgumentError(parsed)) return { status: 'failed', detail: failedDetail({ ...parsed, reason: detail }, stderr) }
    if (quotaRead && !lanes.usable(quotaAfter, reserve)) return { status: 'quota', detail }
    // A harness that reports no quota can only show it ran dry in its output, and so can grok, whose reading comes
    // from a log its headless calls do not update: a quota reason then ends the call as quota. agy's reasons never
    // start with `quota: `, so its reading alone decides.
    if (quotaRead && parsed.reason?.startsWith('quota: ')) return { status: 'quota', detail }
    return { status: 'failed', detail: failedDetail({ ...parsed, reason: detail }, stderr) }
  }
  // Changes outside Owns are a violation whatever the answer says, so they are checked first.
  // A commit the implementer left on a detached HEAD is moved onto the unit's branch first, so
  // checkOwns and the review package see it. A detached HEAD off the branch fails the attempt
  // with that reason: `failed` is a status the workflow logs and the delegate loop carries.
  if (role === 'implementer') {
    const { mainRoot } = repoPaths(cwd)
    const branch = run.unitBranch(runId, task)
    const reattached = work.reattachDetached(run.unitWorktree(mainRoot, runId, task), branch)
    // reattachDetached puts the worktree back on the branch tip when it rejects, so the next pair
    // starts from the branch. The off-branch commit stays named in the reason and the branch is not moved.
    if (reattached.rejected) return { status: 'failed', detail: reattached.reason }
    const owns = work.checkOwns(cwd, runId, task)
    if (!owns.ok) return { status: 'violation', files: owns.files, detail: 'changes outside Owns' }
  }
  // A clean run whose answer breaks its role's schema is failed before the implementer's head is added to it.
  const problem = schemas.validate(ROLE_SCHEMAS[role], parsed.structured)
  if (problem !== null) return { status: 'failed', detail: `invalid answer: ${problem}` }
  if (role === 'implementer') {
    const { head } = work.finishImplementer(cwd, runId, task)
    return { status: 'ok', result: { ...parsed.structured, head }, detail: '' }
  }
  return { status: 'ok', result: parsed.structured, detail: '' }
}

const NO_USAGE = { input: 0, output: 0, thinking: 0, cacheRead: 0, total: 0 }

// A call's lane-log entry, in the one shape the report reads, for the runner and for stop alike.
function callEntry(info, { time, status, usage, conversation, quotaAfter, detail, accountClass }) {
  return {
    kind: 'call',
    time,
    startedAt: info.startedAt,
    session: info.session,
    run: info.runId,
    design: null,
    call: info.call,
    role: info.role,
    task: info.task,
    harness: callHarness(info),
    model: info.model,
    group: info.group,
    effort: info.effort,
    status,
    durationMs: time - info.startedAt,
    usage,
    conversation,
    quotaBefore: info.quotaBefore,
    quotaAfter,
    detail,
    ...(accountClass ? { accountClass } : {}),
  }
}

// What a finished call tells of its group: the group view of its final reading, as the order rule reads it.
function quotaSummary(reading, { reserve, now, mark }) {
  const { usable, unknown, remaining, resetsAt, priority, usedPercentAbsent } = order.groupView(reading, { reserve, now, mark })
  return { usable, unknown, remaining, resetsAt, priority, usedPercentAbsent }
}

// graceSeconds is the grace before the kill; only a test shortens it.
async function runCall(cwd, runId, call, { graceSeconds = KILL_GRACE_SECONDS } = {}) {
  const paths = callPaths(cwd, runId, call)
  const info = JSON.parse(fs.readFileSync(paths.call, 'utf8'))
  const { role, task, workdir, group } = info
  const harness = callHarness(info)
  const limit = { killed: false }
  let agyPid = null
  const onSignal = () => {
    if (agyPid !== null) killAgyGroup(agyPid)
    process.exit(143)
  }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, onSignal)

  let outcome
  let parsed = { usage: NO_USAGE, conversation: null }
  let config = null
  let quotaAfter = null
  let quotaRead = false
  const dataDir = run.dataDir()
  try {
    const settings = harnessSettings(harness)
    const { adapter } = settings
    config = settings.config
    const schema = ROLE_SCHEMAS[role]
    fs.writeFileSync(paths.schema, `${JSON.stringify(schema, null, 2)}\n`)
    const before = work.snapshot(cwd, runId, { taskId: task })
    const message = fs.readFileSync(paths.prompt, 'utf8')
    const prompt = callPrompt({ harness, adapter, role, task, message, workdir, home: os.homedir() })
    // Only the implementer edits code, so only its call gets the network of the sandbox (issue 189).
    const argv = adapter.argv({ model: info.laneModel, level: info.level, schemaFile: paths.schema, timeoutSeconds: info.timeoutSeconds, prompt, editsCode: role === 'implementer' })
    const exitCode = await runAgy(argv, {
      workdir,
      marker: paths.marker,
      paths,
      timeoutSeconds: info.timeoutSeconds,
      graceSeconds,
      limit,
      onSpawn: (pid) => {
        agyPid = pid
      },
    })
    killAgyGroup(agyPid)
    // What agy started in sessions of its own outlives its group; nothing may write after the checks.
    lanes.killMarked(paths.marker)
    const stdout = readTextOrEmpty(paths.agyStdout)
    const stderr = readTextOrEmpty(paths.agyStderr)
    // The output is parsed before the quota is read: a harness that keeps in parse what the call reported of its quota
    // (muse's allowance) gives that to the reading below, and for the others the order changes nothing.
    parsed = adapter.parse({ stdout, stderr, exitCode }, { required: schema.required })
    try {
      // A fresh reading, which also renews the one kept for the starts that follow.
      quotaAfter = readings.readGroups(adapter, { harness, settings: settings.harness, dataDir, fresh: true }).groups[group] ?? null
      quotaRead = true
    } catch {
      // An unreadable /usage is an infrastructure failure, not a verdict on the quota.
      quotaAfter = null
    }
    outcome = judge(cwd, info, before, parsed, { quotaAfter, quotaRead }, config.reserve, stderr, stdout, { killed: limit.killed })
  } catch (err) {
    outcome = { status: 'failed', detail: `runner: ${err.message}` }
  } finally {
    if (agyPid !== null) killAgyGroup(agyPid)
    if (role !== 'implementer') {
      try {
        work.removeReader(cwd, runId, call)
      } catch {
        // stop removes it as well; the result matters more than the copy.
      }
    }
  }

  const time = Date.now()
  const result = outcome.status === 'ok' ? outcome.result : null
  const lane = {
    harness,
    model: info.model,
    group,
    effort: info.effort,
    durationMs: time - info.startedAt,
    usage: parsed.usage,
    conversation: parsed.conversation,
  }
  // A call that ended for quota holds its group, from its final reading: until the reset when that reading shows the
  // group under the reserve, for the default length otherwise. The summary below is taken after the mark.
  // A billing refusal holds no group (the harness is marked as a whole, below), so the group is not dry when the owner pays.
  if (outcome.status === 'quota' && !outcome.billing) holdDry(dataDir, { harness, group, reading: quotaAfter, config, now: time, refusal: outcome.refusal ?? null })
  if (outcome.billing) {
    try {
      marks.markBilling(dataDir, { harness, message: outcome.billing.message, now: time })
    } catch {
      // The next start or call that is refused again writes it.
    }
  }
  // An account refusal marks its pair for ACCOUNT_MARK_MINUTES (lib/router-slow.js), so the swarm's picks leave it out.
  if (outcome.account) {
    try {
      markSlow(dataDir, { harness, model: info.laneModel, effort: info.effort }, { now: time, minutes: ACCOUNT_MARK_MINUTES, cause: outcome.account.class })
    } catch {
      // A mark that cannot be written costs the next pick its memory of the refusal, not this call its result.
    }
  }
  // A call killed at its time cap says its pair ran out of time, not that its quota is dry: the pair is left out of the
  // swarm's picks for an hour (lib/router-slow.js), as the router leaves out a delegate's pair. Written before result.json,
  // so the workflow that reads the result finds the mark.
  if (limit.killed) {
    try {
      markSlow(dataDir, { harness, model: info.laneModel, effort: info.effort }, { now: time })
    } catch {
      // A mark that cannot be written costs the next pick its memory, not this call its result.
    }
  }
  if (quotaRead) lane.quota = quotaSummary(quotaAfter, { reserve: config.reserve, now: time, mark: marks.liveMark(dataDir, harness, group, time) })
  try {
    lanes.appendLog(
      dataDir,
      info.session,
      callEntry(info, { time, status: outcome.status, usage: lane.usage, conversation: lane.conversation, quotaAfter, detail: outcome.detail, accountClass: outcome.account?.class }),
    )
  } catch {
    // A log that cannot be written must not keep the result from the workflow.
  }

  // A later start of the same call rewrites call.json; this launch's result then belongs to no one.
  if (readJsonOrNull(paths.call)?.startedAt !== info.startedAt) return
  const done = { done: true, status: outcome.status, result, lane, detail: outcome.detail }
  if (outcome.files) done.files = outcome.files
  if (outcome.account) done.accountClass = outcome.account.class
  done.digest = lanes.resultDigest({ result, lane })
  fs.writeFileSync(paths.result, `${JSON.stringify(done)}\n`)
  fs.rmSync(paths.pid, { force: true })
  fs.rmSync(paths.agyPid, { force: true })
}

// ---- wait, result, stop ----

// The finished result, or null while there is none or it is still being written.
function finishedResult(paths) {
  const done = readJsonOrNull(paths.result)
  return done && done.done === true ? done : null
}

async function wait(cwd, runId, call, { maxSeconds = null } = {}) {
  const paths = callPaths(cwd, runId, call)
  if (!fs.existsSync(paths.call)) throw new Error(`no such lane call: ${call}`)
  const seconds = maxSeconds ?? harnessSettings(callHarness(readJsonOrNull(paths.call))).harness.waitSeconds
  const deadline = Date.now() + seconds * 1000
  for (;;) {
    const done = finishedResult(paths)
    if (done) return done
    if (Date.now() >= deadline) return { done: false }
    await sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())))
  }
}

function result(cwd, runId, call) {
  const paths = callPaths(cwd, runId, call)
  const done = finishedResult(paths)
  if (!done) throw new Error(`no result for lane call: ${call}`)
  return done
}

// The log entry of a call that stop ended before its runner wrote a result, written once. The usage is
// what agy reported, when it got as far as reporting; zeros otherwise.
function logStopped(paths) {
  const info = readJsonOrNull(paths.call)
  if (!info || fs.existsSync(paths.result) || fs.existsSync(paths.stopped)) return
  const time = Date.now()
  fs.writeFileSync(paths.stopped, `${time}\n`)
  const reported = harnessSettings(callHarness(info)).adapter.parse({ stdout: readTextOrEmpty(paths.agyStdout), stderr: '', exitCode: 0 })
  const detail = 'stopped by aether-lane stop before the call had a result'
  lanes.appendLog(run.dataDir(), info.session, callEntry(info, { time, status: 'stopped', usage: reported.usage, conversation: reported.conversation, quotaAfter: null, detail }))
}

function stopLinkedTask(dataDir, runId) {
  try {
    const link = readJsonOrNull(path.join(dataDir, 'lanes', 'links', `${runId}.json`))
    if (!link || typeof link.id !== 'string' || link.id === '') return
    // Dynamic path avoids a static require cycle in lib/ (delegate-run -> lane-delegate -> lane-calls).
    const { stopTask } = require(path.join(__dirname, 'delegate-run.js'))
    stopTask(dataDir, { id: link.id, session: typeof link.session === 'string' ? link.session : null })
  } catch {
    // A missing or unreadable link must not keep stop from returning.
  }
}

function stop(cwd, runId, call = null) {
  run.assertRunId(runId)
  const { mainRoot } = repoPaths(cwd)
  const lanesDir = path.join(run.runDir(mainRoot, runId), 'lanes')
  let calls = [call]
  if (call === null) {
    calls = fs.existsSync(lanesDir)
      ? fs
          .readdirSync(lanesDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && CALL_ID.test(entry.name))
          .map((entry) => entry.name)
          .sort()
      : []
  }
  const stopped = []
  for (const name of calls) {
    const paths = callPaths(cwd, runId, name)
    if (killCall(paths)) stopped.push(name)
    try {
      logStopped(paths)
    } catch {
      // A log that cannot be written must not keep stop from ending the call.
    }
    work.removeReader(cwd, runId, name)
  }
  stopLinkedTask(run.dataDir(), runId)
  return { stopped }
}

module.exports = { WORKDIR_RULE, laneNote, unitReviewerNote, roleBody, claudeMdSections, buildPrompt, enabledFor, status, refreshStale, start, wait, result, stop, runCall, finishedResult, loadTable }
