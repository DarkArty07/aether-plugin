'use strict'

// aether-flow's engine (spec 074, plan §5): runs the plugin's own design and run workflows in Node, for a host that
// has no workflow tool. It gives them the globals and the restrictions of that tool. An aether:ops call runs its
// command here, with no model; every other role goes to the host's worker. Each finished call is a line of
// .aether/runs/<id>/flow.jsonl, and a resume replays those instead of repeating them.

const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

// The plugin this engine serves: beside it in an assembled artifact (<root>/flow/), else this repository's core.
function pluginRoot() {
  const beside = path.join(__dirname, '..')
  return fs.existsSync(path.join(beside, 'workflows')) ? beside : path.join(__dirname, '..', '..', '..', 'plugins', 'aether')
}
const ROOT = pluginRoot()
const lib = (name) => require(path.join(ROOT, 'lib', name))

const WORKFLOWS = ['design', 'run']
const MAX_CALLS = 1000
const CONCURRENT = Math.min(10, Math.max(2, os.cpus().length - 2))
const OPS = 'aether:ops'
const EDITS = new Set(['implementer'])
const UNIT = /^(task-\d+):/
const ENSURE = /^aether-wt ensure \S+ (task-\d+)$/
// The one command of the workflows that is not an aether bin: the split pass lists its unit's tracked files.
const LS_FILES = /^cd '(\/[^'\n]*)' && (?:PATH='\/[^'\n]*\/bin':"\$PATH" )?git -C ('?)(\/[^'\n]*?)\2 ls-files$/

const sha = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')

function real(file) {
  try {
    return fs.realpathSync(file)
  } catch {
    return null
  }
}

// --- the workflow script ------------------------------------------------------------------------

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor

// A resumed run repeats its calls, so a workflow may read neither the clock nor chance.
function NoDate() {
  throw new Error('Date is not allowed in a workflow')
}
NoDate.now = NoDate.parse = NoDate.UTC = NoDate
const NoRandomMath = Object.create(Math)
NoRandomMath.random = () => {
  throw new Error('Math.random is not allowed in a workflow')
}

function loadWorkflow(name) {
  if (!WORKFLOWS.includes(name)) throw new Error(`not a workflow: ${name} (design or run)`)
  const source = fs.readFileSync(path.join(ROOT, 'workflows', `${name}.workflow.js`), 'utf8')
  if (!source.startsWith('export const meta = {')) throw new Error(`${name}.workflow.js must start with \`export const meta = {\``)
  return new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', 'Date', 'Math', 'require', 'process', source.replace('export const meta', 'const meta'))
}

// --- ops ----------------------------------------------------------------------------------------

let opsModule = null
const opsReader = () => (opsModule ||= import(pathToFileURL(path.join(ROOT, 'hooks', 'ops-command.mjs')).href))

// The command an ops prompt carries, or a refusal. The list is the one the Claude mod runs without a model.
async function opsCommand(prompt, repoRoot, runId) {
  const { parseOpsPrompt, PAYLOAD_PATH } = await opsReader()
  const refuse = (why) => {
    throw new Error(`ops refused: ${why}`)
  }
  const lines = String(prompt).split('\n')
  const listing = lines.length === 5 ? LS_FILES.exec(lines[2]) : null
  if (listing) {
    const [, cwd, , worktree] = listing
    const unit = runId ? path.join(repoRoot, '.aether', 'worktrees', runId) : null
    if (real(cwd) !== repoRoot || !unit || path.dirname(path.resolve(worktree)) !== unit) refuse('ls-files outside the unit worktrees of this run')
    return { cwd: repoRoot, argv: ['git', '-C', worktree, 'ls-files'], line: lines[2], timeoutMs: 60000 }
  }
  const command = parseOpsPrompt(prompt)
  if (!command) refuse(`the command is not on the allowed list: ${String(lines[2]).slice(0, 200)}`)
  if (real(command.cwd) !== repoRoot) refuse(`the command runs in ${command.cwd}, not in the repository of this flow`)
  if (command.binDir !== undefined && real(command.binDir) !== real(path.join(ROOT, 'bin'))) refuse(`the run was compiled by another plugin (${command.binDir}); compile it again`)
  const out = {
    cwd: repoRoot,
    argv: [process.execPath, path.join(ROOT, 'bin', command.bin), ...command.args],
    line: `${command.bin} ${command.args.join(' ')}`,
    timeoutMs: command.timeoutMs,
  }
  const marker = lines.length > 7 ? /^=== aether-lane payload: (.+) ===$/.exec(lines[7]) : null
  if (marker) {
    const file = marker[1]
    if (path.resolve(file) !== file || !file.startsWith(repoRoot + path.sep) || !PAYLOAD_PATH.test(file)) refuse(`not a place a payload is written: ${file}`)
    out.payload = { path: file, text: lines.slice(8).join('\n') }
  }
  return out
}

function execute({ argv, cwd, timeoutMs }, env, signal) {
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', 'pipe', 'ignore'], signal, timeout: timeoutMs })
    let stdout = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.on('error', (err) => resolve({ exitCode: 1, stdout: stdout || `${JSON.stringify({ error: err.message })}\n` }))
    child.on('close', (code) => resolve({ exitCode: code === null ? 124 : code, stdout }))
  })
}

// As the Claude mod does: the payload is written where the marker names it, with the record of who spawned it.
function writePayload({ path: file, text }, spawned) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  if (!/\/ladder\/[^/]+\.json$/.test(file)) fs.writeFileSync(path.join(path.dirname(file), 'spawn.json'), JSON.stringify(spawned))
}

// --- the journal ----------------------------------------------------------------------------------

function readJournal(file) {
  const done = new Map()
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  for (const line of text.split('\n')) {
    if (!line) continue
    let entry
    // A line the process died while writing is a call that never finished.
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    done.set(`${entry.key}#${entry.occurrence}`, entry)
  }
  return done
}

// --- running ----------------------------------------------------------------------------------------

function limiter(size) {
  let active = 0
  const waiting = []
  return async (task) => {
    while (active >= size) await new Promise((resolve) => waiting.push(resolve))
    active++
    try {
      return await task()
    } finally {
      active--
      const next = waiting.shift()
      if (next) next()
    }
  }
}

// Runs workflow `name` with `args` in `repoRoot`. `worker.run({role, tier, effort, schema, prompt, cwd})` resolves to
// {result, usage}. Resolves to {result, calls, replayed, usage}.
async function runFlow({ name, args, id, repoRoot, worker, env = process.env, session = null, log = () => {}, signal }) {
  const workflow = loadWorkflow(name)
  // A host names its own models (lib/host, `workflowArgs`); args that already carry `host` keep theirs.
  const port = lib(path.join('host', 'index.js')).host()
  const own = !args.host && port.workflowArgs ? port.workflowArgs(name) : null
  const given = own ? { ...args, host: own } : args
  const root = real(repoRoot)
  if (!root) throw new Error(`no repository at ${repoRoot}`)
  if (!lib('run.js').isRunId(id)) throw new Error(`not a flow id: ${id}`)
  const dir = lib('run.js').runDir(root, id)
  fs.mkdirSync(dir, { recursive: true })
  const journalFile = path.join(dir, 'flow.jsonl')
  const journal = readJournal(journalFile)
  const { extractJsonObject, missingField } = lib(path.join('harness', 'structured.js'))
  const runId = name === 'run' ? id : null
  const occurrences = new Map()
  const worktrees = new Map()
  const usage = {}
  const limit = limiter(CONCURRENT)
  let calls = 0
  let replayed = 0
  // Cuts what is still in flight when the workflow ends (the ticks of a cap clock), and at a stop.
  const over = new AbortController()
  const cut = () => over.abort()
  if (signal) signal.addEventListener('abort', cut, { once: true })

  // The worktree aether-wt gave for a unit, as the engine saw it answer.
  const noteWorktree = (prompt, reply) => {
    const line = String(prompt).split('\n')[2] || ''
    const asked = ENSURE.exec(line.slice(line.lastIndexOf('aether-wt ensure')))
    if (!asked || !reply || reply.exitCode !== 0) return
    const out = extractJsonObject(reply.stdout)
    if (out && typeof out.path === 'string' && !out.error && !out.conflict) worktrees.set(asked[1], out.path)
  }

  const worktreeOf = (label) => {
    const unit = UNIT.exec(label || '')
    const found = unit && worktrees.get(unit[1])
    const expected = unit && runId ? path.join(root, '.aether', 'worktrees', runId, unit[1]) : null
    const top = found && real(found) === expected ? spawnSync('git', ['-C', found, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }) : null
    if (!top || top.status !== 0 || real(top.stdout.trim()) !== expected) {
      throw new Error(`no unit worktree for «${label}»: a role that edits never runs in the main checkout`)
    }
    return expected
  }

  async function ops(prompt, number) {
    const command = await opsCommand(prompt, root, runId)
    if (command.payload) writePayload(command.payload, { session, workflowRunId: id, agentIndex: number })
    return execute(command, env, over.signal)
  }

  async function model(prompt, { role, tier, effort, schema, label }) {
    const cwd = EDITS.has(role) ? worktreeOf(label) : root
    let asked = prompt
    for (let attempt = 1; ; attempt++) {
      const answer = await limit(() => worker.run({ role, tier, effort, schema, prompt: asked, cwd }))
      const spent = (usage[role] ||= { calls: 0, tokens: 0 })
      spent.calls++
      spent.tokens += Number(answer && answer.usage && answer.usage.total) || 0
      const result = answer ? answer.result : null
      if (!schema) {
        if (typeof result === 'string') return result
        throw new Error('the worker gave no answer')
      }
      const value = typeof result === 'string' ? extractJsonObject(result) : result
      const missing = value ? missingField(value, schema.required) : null
      if (value && !missing) return value
      const why = value ? `it lacks «${missing}»` : 'it holds no JSON object'
      if (attempt === 2) throw new Error(`the answer does not match its schema: ${why}`)
      asked = `${prompt}\n\nYour previous answer did not match the required JSON: ${why}. Answer with only that JSON object.`
    }
  }

  async function agent(prompt, options = {}) {
    const type = options.agentType
    if (typeof type !== 'string' || !type.startsWith('aether:')) throw new Error(`every call names an aether agent, not ${type}`)
    if (over.signal.aborted) throw new Error('the flow was stopped')
    const number = ++calls
    if (number > MAX_CALLS) throw new Error(`the flow passed ${MAX_CALLS} calls`)
    const key = sha([type, options.model, options.effort, options.schema || null, prompt])
    const occurrence = (occurrences.get(key) || 0) + 1
    occurrences.set(key, occurrence)
    const known = journal.get(`${key}#${occurrence}`)
    let result
    if (known) {
      replayed++
      result = known.result
    } else {
      result = type === OPS
        ? await ops(prompt, number)
        : await model(prompt, { role: type.slice('aether:'.length), tier: options.model, effort: options.effort, schema: options.schema || null, label: options.label })
      // A call that was cut did not finish: it is not on record.
      if (over.signal.aborted) throw new Error('the flow was stopped')
      const command = type === OPS ? String(prompt).split('\n')[2] : undefined
      fs.appendFileSync(journalFile, JSON.stringify({ key, occurrence, type, label: options.label, model: options.model, effort: options.effort, command, result }) + '\n')
    }
    if (type === OPS) noteWorktree(prompt, result)
    return result
  }

  // As the workflow tool does: a thunk or a stage that fails is null, and the others go on.
  const settle = async (task) => {
    try {
      return await task()
    } catch (err) {
      log(err.message)
      return null
    }
  }
  const parallel = (thunks) => Promise.all(thunks.map((thunk) => settle(thunk)))
  const pipeline = (items, ...stages) => Promise.all(items.map((item, index) => settle(async () => {
    let value = item
    for (const stage of stages) value = await stage(value, item, index)
    return value
  })))
  const phase = (title) => log(`phase: ${title}`)

  let result
  try {
    result = await workflow(agent, parallel, pipeline, phase, (text) => log(String(text)), given, NoDate, NoRandomMath, undefined, undefined)
  } finally {
    cut()
  }
  if (signal && signal.aborted) throw new Error('the flow was stopped')
  return { result, calls, replayed, usage }
}

module.exports = { runFlow, opsCommand, ROOT, WORKFLOWS }
