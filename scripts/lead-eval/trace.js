'use strict'

const path = require('node:path')
const { isObject } = require('../../plugins/aether/lib/common.js')
const {
  commandSegments, dropWrappers, nameOf, redirectTargets, scriptOf, skipOptions, SHELLS,
} = require('../../plugins/aether/lib/bash-parse.js')

const TOOL_KINDS = new Map([
  ['Read', 'read'], ['Grep', 'read'], ['Glob', 'read'], ['LS', 'read'],
  ['WebFetch', 'read'], ['WebSearch', 'read'],
  ['Agent', 'delegate'], ['Task', 'delegate'], ['AskUserQuestion', 'clarify'],
  ['EnterPlanMode', 'orchestrate'], ['ExitPlanMode', 'orchestrate'],
  ['TaskOutput', 'orchestrate'], ['TaskStop', 'orchestrate'], ['TodoWrite', 'orchestrate'],
  ['TaskCreate', 'orchestrate'], ['TaskUpdate', 'orchestrate'],
  ['TaskGet', 'orchestrate'], ['TaskList', 'orchestrate'], ['SendMessage', 'orchestrate'],
])

const READ_COMMANDS = new Set(['cat', 'head', 'tail', 'less', 'more', 'ls', 'rg', 'grep', 'egrep', 'fgrep', 'find', 'fd', 'sed'])
const GIT_READS = new Set(['diff', 'grep', 'log', 'show', 'status', 'ls-files', 'rev-parse'])
const EDIT_COMMANDS = new Set(['tee', 'cp', 'mv', 'rm', 'touch', 'truncate', 'mkdir', 'rmdir', 'apply_patch', 'patch'])
const TEST_COMMANDS = new Set(['pytest', 'jest', 'vitest', 'mocha', 'tap', 'bats'])
const SCRIPT_COMMANDS = new Set(['awk', 'gawk', 'mawk', 'jq', 'sort', 'uniq', 'wc', 'cut', 'sqlite3', 'Rscript'])
// The plugin's own bins (plugins/aether/bin/ and the preflight gate). Only these are orchestration; a look-alike such
// as aether-report-experimental.js or aether-data.js is a script.
const PLUGIN_BINS = new Set([
  'aether-audit', 'aether-autonomy', 'aether-continuity', 'aether-delegate', 'aether-doctor', 'aether-exam',
  'aether-first-setup', 'aether-guard', 'aether-lane', 'aether-lessons', 'aether-memory', 'aether-observe', 'aether-plan',
  'aether-preflight', 'aether-report', 'aether-session-start', 'aether-voice', 'aether-wt',
])
// Interpreters that may run a bin's script, which counts only when the script sits in a bin/ folder.
const BIN_RUNNER = /^(?:node|bash|python(?:[23](?:\.\d+)?)?)$/
const INTERPRETER = /^(?:node|bun|deno|ruby|perl|php|python(?:[23](?:\.\d+)?)?)$/
const SCRIPT_FILE = /\.(?:[cm]?js|[cm]?ts|py|rb|pl|sh)$/
const MAX_COMMAND_CHARS = 64 * 1024
const COMMAND_PRIORITY = ['fix', 'infeasible', 'script', 'edit', 'document', 'test', 'read', 'orchestrate', 'other']

const nonnegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
const identifier = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null
const modelName = (value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) ? value : null
const nonempty = (value) => typeof value === 'string' && value.trim() !== ''

function timestamp(record, block, envelope) {
  const explicit = nonnegative(block.atMs) ?? nonnegative(record.atMs) ?? nonnegative(envelope.atMs)
  if (explicit !== null) return explicit
  const date = block.timestamp ?? record.timestamp ?? envelope.timestamp
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(date)) return null
  return nonnegative(Date.parse(date))
}

function isAgent(record) {
  return record.isSidechain === true || record.actor === 'agent' ||
    [record.agent_id, record.agentId, record.parent_tool_use_id, record.parentToolUseId, record.parentToolUseID].some(nonempty)
}

function verdictOf(args) {
  let verdict
  for (let at = 0; at < args.length; at++) {
    const [flag, ...attached] = args[at].split('=')
    if (!flag.startsWith('--')) break
    if (flag === '--from-scratch') continue
    const value = attached.length ? attached.join('=') : args[++at]
    if (flag === '--verdict') verdict = value
  }
  return verdict === 'fix' || verdict === 'infeasible' ? verdict : 'orchestrate'
}

// The plugin bin a command launches and its arguments: the bin by its bare name or by a path whose basename it is, or,
// through node, bash or python, the bin's script when that script is in a bin/ folder. Otherwise null.
function launchedBin(file, args) {
  const exe = nameOf(file)
  if (!BIN_RUNNER.test(exe)) return PLUGIN_BINS.has(exe) ? { name: exe, argv: args } : null
  const script = args[0]
  if (!script || !PLUGIN_BINS.has(nameOf(script)) || path.posix.basename(path.posix.dirname(script)) !== 'bin') return null
  return { name: nameOf(script), argv: args.slice(1) }
}

function commandKind(segment, documentsAllowed) {
  const [file, ...args] = dropWrappers(segment)
  if (!file) return 'other'
  const exe = nameOf(file)
  const bin = launchedBin(file, args)
  if (bin?.name === 'aether-delegate' && bin.argv[0] === 'verdict') return verdictOf(bin.argv.slice(1))
  if (bin) return 'orchestrate'

  if (TEST_COMMANDS.has(exe) || (exe === 'node' && args.includes('--test')) ||
      (exe.startsWith('python') && args[0] === '-m' && ['unittest', 'pytest'].includes(args[1])) ||
      (['npm', 'pnpm', 'yarn', 'bun', 'make', 'deno'].includes(exe) &&
        (['test', 'check'].includes(args[0]) || (args[0] === 'run' && /^(?:test|check)(?::|$)/.test(args[1]))))) return 'test'

  if (SCRIPT_COMMANDS.has(exe) || SCRIPT_FILE.test(exe) ||
      (INTERPRETER.test(exe) && !['--version', '-v', '--help'].includes(args[0]))) return 'script'

  const targets = redirectTargets(segment).filter((target) => target && target !== '/dev/null')
  const documents = (files) => files.length && files.every((f) => !f.split('/').includes('..') && documentPath(f))
  if (documentsAllowed && exe === 'mkdir' && documents([...targets, ...args.filter((arg) => !arg.startsWith('-'))])) return 'document'
  if (documentsAllowed && ['cat', 'echo', 'printf'].includes(exe) && documents(targets)) return 'document'
  if (targets.length ||
      EDIT_COMMANDS.has(exe) || (exe === 'sed' && args.some((arg) => /^-i|^--in-place(?:=|$)/.test(arg)))) return 'edit'

  if (READ_COMMANDS.has(exe) || (exe === 'git' && GIT_READS.has(args[skipOptions(args, 0, ['-C', '-c'])]))) return 'read'

  // A shell whose body was parsed by commandSegments contributes through its body.
  if (SHELLS.has(exe) && scriptOf([exe, ...args]) === null && !segment.heredocs?.length) return 'script'
  return 'other'
}

function bashKind(command, documentsAllowed) {
  if (typeof command !== 'string' || command.length > MAX_COMMAND_CHARS) return 'other'
  const kinds = new Set(commandSegments(command).map((segment) => commandKind(segment, documentsAllowed)))
  return COMMAND_PRIORITY.find((kind) => kinds.has(kind)) ?? 'other'
}

const NATIVE_WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
// The names of a Workflow call that starts the swarm: the plugin's run workflow in each accepted spelling. `run` is the
// bare name a Workflow may carry. Any other name (aether:design, aether:run-other, an unknown one) is not the swarm.
const SWARM_WORKFLOWS = new Set(['run', 'aether:run', '/aether:run'])
const SWARM_SKILLS = new Set(['aether:run', '/aether:run', 'aether:swarm', '/aether:swarm'])
const DOCUMENT_DIRS = new Set(['docs', 'specs', '.specify', '.aether'])
const DOCUMENT_FILES = new Set(['README.md', 'CLAUDE.md', 'AGENTS.md'])

// The part of a path below the innermost agent worktree, `<anything>/.claude/worktrees/<id>/<rest>`,
// or null when the path has no file below such an id.
function worktreeRest(segments) {
  for (let at = segments.length - 4; at >= 0; at--) {
    if (segments[at] === '.claude' && segments[at + 1] === 'worktrees') return segments.slice(at + 3)
  }
  return null
}

function documentSegments(segments) {
  if (segments.some((segment) => DOCUMENT_DIRS.has(segment))) return true
  if (DOCUMENT_FILES.has(segments.at(-1))) return true
  return segments.slice(0, -1).includes('.claude')
}

// A native write to documentation or to Aether/Claude state is not code work: the Lead may
// write a design, a spec or a memory note itself. The check reads only the path's shape. A file
// inside an agent worktree is classified by its path below the worktree, as at the repository root.
function documentPath(file) {
  if (typeof file !== 'string' || file.trim() === '') return false
  const segments = file.replaceAll('\\', '/').split('/').filter((segment) => segment !== '')
  const rest = worktreeRest(segments)
  return documentSegments(rest ?? segments)
}

// The project-relative key of a file written in the session, kept in memory only (signals.js compares keys; no
// row keeps one). `root` is the Lead's working directory as the stream reported it. A file under
// `<root>/.claude/worktrees/<id>/<rest>` keys to `<rest>`, the same file as `<root>/<rest>`. The identity is doubtful,
// and the key null, when the root is unknown, the file lies outside it, or it names nothing below it.
function projectKey(file, root) {
  if (typeof file !== 'string' || file.trim() === '' || typeof root !== 'string') return null
  const base = path.posix.normalize(root.replaceAll('\\', '/'))
  if (!base.startsWith('/')) return null
  const normal = path.posix.normalize(file.replaceAll('\\', '/'))
  const absolute = normal.startsWith('/') ? normal : path.posix.join(base, normal)
  const prefix = base.endsWith('/') ? base : base + '/'
  if (!absolute.startsWith(prefix)) return null
  const relative = absolute.slice(prefix.length)
  const worktree = /^\.claude\/worktrees\/[^/]+\/(.+)$/.exec(relative)
  const key = worktree ? worktree[1] : relative
  return key === '' || key.startsWith('.claude/worktrees/') ? null : key
}

// The file a native write names, as the stream gave it (before resolution against the root).
const writtenFile = (name, input) => (NATIVE_WRITES.has(name) ? (name === 'NotebookEdit' ? input?.notebook_path : input?.file_path) : undefined)

function classify(name, input, acts) {
  if (name === 'Bash') return { tool: name, kind: bashKind(input?.command, acts) }
  if (NATIVE_WRITES.has(name)) {
    const file = name === 'NotebookEdit' ? input?.notebook_path : input?.file_path
    return { tool: name, kind: documentPath(file) ? 'document' : 'edit' }
  }
  if (name === 'Workflow') {
    // Every accepted spelling of the swarm Workflow is the swarm route; no other Workflow is.
    return SWARM_WORKFLOWS.has(input?.name) ? { tool: name, kind: 'swarm', swarm: true } : { tool: name, kind: 'orchestrate' }
  }
  if (name === 'Skill') {
    const target = input?.skill
    const kind = ['aether:run', '/aether:run'].includes(target) ? 'swarm' : 'orchestrate'
    return SWARM_SKILLS.has(target) ? { tool: name, kind, swarm: true } : { tool: name, kind }
  }
  const kind = TOOL_KINDS.get(name)
  return kind ? { tool: name, kind } : { tool: 'Other', kind: 'other' }
}

function toolOutcome(block, structured) {
  const code = structured?.exitCode ?? structured?.exit_code
  if (block.is_error === true || structured?.is_error === true || structured?.ok === false ||
      structured?.interrupted === true || nonnegative(structured?.timedOutAfterMs) !== null ||
      (Number.isInteger(code) && code !== 0)) return false
  if (structured?.detachedToolCall === true || nonempty(structured?.backgroundTaskId) ||
      ['async_launched', 'remote_launched'].includes(structured?.status)) return undefined
  return true
}

function resultOutcome(record) {
  if (record.is_error === true || (typeof record.subtype === 'string' && record.subtype.startsWith('error_'))) return false
  return record.is_error === false || record.subtype === 'success' ? true : null
}

function rememberOutcome(outcomes, id, ok) {
  if (id && ok !== undefined && outcomes.get(id) !== false) outcomes.set(id, ok)
}

// The real end of a background tool use (Workflow, Agent or Bash launched async) arrives later as a
// task notification. A status outside this map says nothing about the outcome.
const NOTIFIED_OUTCOMES = new Map([
  ['completed', true], ['failed', false], ['killed', false], ['stopped', false], ['error', false], ['cancelled', false],
])

function contentOf(message) {
  if (Array.isArray(message.content)) return message.content.filter(isObject)
  return nonempty(message.content) ? [{ type: 'text', text: message.content }] : []
}

// What an action did, in the words the parity rules read (parity.js), the same for every host. null is nothing
// they name. The run's own verbs come from the plugin's bins; another harness's CLI run by hand is 'raw-cli'.
const AUTONOMY_ACTS = new Map([['propose', 'propose'], ['approve', 'approve'], ['start', 'open-run'], ['status', 'resume'], ['continue', 'resume']])
const OTHER_CLIS = new Set(['agy', 'codex', 'grok', 'cursor-agent', 'muse', 'claude'])

function commandAct(command) {
  if (typeof command !== 'string' || command.length > MAX_COMMAND_CHARS) return null
  for (const segment of commandSegments(command)) {
    const [file, ...args] = dropWrappers(segment)
    if (!file) continue
    const bin = launchedBin(file, args)
    if (bin?.name === 'aether-autonomy' && AUTONOMY_ACTS.has(bin.argv[0])) return AUTONOMY_ACTS.get(bin.argv[0])
    if (bin?.name === 'aether-lane' && bin.argv[0] === 'delegate') return 'raw-cli'
    if (OTHER_CLIS.has(nameOf(file)) && !args.some((arg) => arg === '--version' || arg === '--help')) return 'raw-cli'
  }
  return null
}

function actOf(name, input) {
  if (name === 'Bash') return commandAct(input?.command)
  if (name === 'ExitPlanMode') return 'propose'
  if (name === 'Agent' || name === 'Task') {
    if (/(?:^|[:-])reviewer$/.test(String(input?.subagent_type ?? ''))) return 'review'
    const prompt = String(input?.prompt ?? '')
    if (/^AETHER-OWNS:/m.test(prompt)) return null
    // Some hosts use a read-only Aether delegate for the independent final review.
    return /\b(?:revisi[oó]n[ -]final|final[ -]review)\b/i.test(prompt) ? 'review' : 'explore'
  }
  if (name === 'Workflow' && input?.resumeFromRunId) return 'resume'
  const target = name === 'Workflow' ? input?.name : name === 'Skill' ? input?.skill : null
  return ['design', 'aether:design', '/aether:design'].includes(target) ? 'design' : null
}

// Complete messages carry the tool input together with its ID. Read them also inside
// legacy agent progress envelopes. Partial stream events and tool progress are redundant.
// planCheck(args), when given, reads the arguments of each swarm Workflow call in memory and returns a fixed word
// (plan.js); the word is kept on the event, the arguments never are.
// acts adds that word to each event; without it an event is as it always was.
function parseTrace(records, { planCheck = null, acts = false } = {}) {
  const events = []
  const calls = new Map()
  const outcomes = new Map()
  const started = new Set()
  const textUuids = new Set()
  let model = null
  let initModel = null
  let root = null
  // Native writes whose target is resolved against the root once the whole stream has been read.
  const writes = []
  let durationMs = null
  let costUsd = null
  let resultOk = null
  let resultAnswer = ''
  let lastMessageId = null
  let lastText = []
  let lastMessageUsedTools = false
  // Tool-use ids the session result lists as denied, kept in memory only: no row keeps one. An entry with no usable id
  // cannot be told apart from another, so each one counts once per result that lists it.
  const denied = new Set()
  let anonymousDenials = 0

  for (const envelope of Array.isArray(records) ? records : []) {
    if (!isObject(envelope)) continue
    const agentProgress = envelope.type === 'progress' && envelope.data?.type === 'agent_progress'
    const record = agentProgress ? envelope.data.message : envelope
    if (!isObject(record)) continue
    const actor = agentProgress || isAgent(record) ? 'agent' : 'lead'
    if (actor === 'lead' && record.type === 'system' && record.subtype === 'init') initModel = modelName(record.model)
    if (actor === 'lead' && root === null && typeof record.cwd === 'string' && record.cwd.startsWith('/')) root = record.cwd
    if (actor === 'lead' && record.type === 'result') {
      resultOk = resultOutcome(record)
      resultAnswer = resultOk !== false && typeof record.result === 'string' ? record.result : ''
      durationMs = nonnegative(record.duration_ms)
      costUsd = nonnegative(record.total_cost_usd)
      initModel ??= modelName(record.model)
      if (Array.isArray(record.permission_denials)) {
        for (const denial of record.permission_denials) {
          const id = identifier(denial?.tool_use_id)
          if (id) denied.add(id)
          else anonymousDenials += 1
          rememberOutcome(outcomes, id, false)
        }
      }
    }
    if (actor === 'lead' && record.type === 'system' && record.subtype === 'task_notification') {
      rememberOutcome(outcomes, identifier(record.tool_use_id), NOTIFIED_OUTCOMES.get(record.status))
    }
    if (!['assistant', 'user'].includes(record.type) || !isObject(record.message)) continue
    const message = record.message
    if (message.role !== undefined && message.role !== record.type) continue
    const blocks = contentOf(message)

    if (record.type === 'user') {
      const results = blocks.filter((block) => block.type === 'tool_result')
      const structured = record.tool_use_result ?? record.toolUseResult
      for (const block of results) {
        const side = results.length === 1 || structured?.tool_use_id === block.tool_use_id ? structured : undefined
        const id = identifier(block.tool_use_id)
        const ok = toolOutcome(block, side)
        // A later failed task notification invalidates completion, but the launch receipt
        // still explains how far the design got. Keep only the fact, never its task ID.
        if (acts && id && ok !== false && (ok === undefined ||
            (typeof block.content === 'string' && /^Workflow launched in background\. Task ID: [\w-]+/.test(block.content)))) started.add(id)
        rememberOutcome(outcomes, id, ok)
      }
      if (actor === 'lead' && results.length === 0 && record.isReplay !== true && !record.isSynthetic) {
        lastText = []
        lastMessageId = null
        lastMessageUsedTools = false
      }
      continue
    }

    const uuid = identifier(record.uuid)
    const toolUses = blocks.filter((block) => block.type === 'tool_use' && typeof block.name === 'string')
    for (const [index, block] of toolUses.entries()) {
      const id = identifier(block.id)
      const key = id ?? (uuid ? uuid + ':' + index : null)
      const atMs = timestamp(record, block, envelope)
      const classification = classify(block.name, block.input, acts)
      const existing = key === null ? null : calls.get(key)
      if (existing) {
        if (actor === 'agent') existing.actor = actor
        if (atMs !== null) existing.atMs ??= atMs
        if (existing.kind === 'other' && classification.kind !== 'other') Object.assign(existing, classification)
        continue
      }
      // Every event carries `target` (null when no file is named): a stored row has none, so signals.js
      // knows that its file identity is not observable.
      const event = { actor, ...classification, target: null }
      if (planCheck && event.kind === 'swarm' && event.tool === 'Workflow') event.plan = planCheck(block.input?.args)
      const act = acts ? actOf(block.name, block.input) : null
      if (act) event.act = act
      if (NATIVE_WRITES.has(block.name)) writes.push({ event, file: writtenFile(block.name, block.input) })
      if (id) event.id = id
      if (atMs !== null) event.atMs = atMs
      if (key !== null) calls.set(key, event)
      events.push(event)
    }

    if (actor !== 'lead' || record.error || record.aborted === true || (uuid && textUuids.has(uuid))) continue
    const currentModel = modelName(message.model)
    if (currentModel) model = currentModel
    if (uuid) textUuids.add(uuid)
    const messageId = identifier(message.id)
    if (!messageId || lastMessageId !== messageId) {
      lastText = []
      lastMessageId = messageId
      lastMessageUsedTools = false
    }
    lastMessageUsedTools ||= toolUses.length > 0 || message.stop_reason === 'tool_use'
    for (const block of blocks) {
      if (block.type === 'text' && nonempty(block.text)) lastText.push(block.text)
    }
  }

  // A denied action is marked only by the session result's own list of denials: an outcome that failed without it is not.
  for (const event of events) {
    if (outcomes.has(event.id)) event.ok = outcomes.get(event.id)
    if (denied.has(event.id)) event.denied = true
    else if (event.tool === 'Workflow' && event.act === 'design' && started.has(event.id)) event.started = true
  }
  for (const { event, file } of writes) event.target = projectKey(file, root)
  const answer = resultOk === false ? '' : resultAnswer || (lastMessageUsedTools ? '' : lastText.join('\n'))
  // Denied actions of every result of the session, by id, with the anonymous entries counted apart: a count only.
  const denials = denied.size + anonymousDenials
  return { events, answer, costUsd, durationMs, model: model ?? initModel, resultOk, denials }
}

module.exports = { parseTrace }
