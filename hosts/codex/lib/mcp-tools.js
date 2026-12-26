'use strict'
// From aether-codex 67bc838, lib/mcp-tools.js, adapted to Codex CLI.

// MCP tool implementations for aether-codex (8 tools: 4 eager core + 4 lazy utility).
// Family: none.

const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isObject } = require('./common.js')
const configLib = require('./config.js')
const { designArgs } = require('../flow/design-args.js')
const runLib = require('./run.js')
const sessionLib = require('./session.js')
const delegateTask = require('./delegate-task.js')
const delegateRun = require('./delegate-run.js')
const delegateLog = require('./delegate-log.js')
const delegateReport = require('./delegate-report.js')
const delegateAuth = require('./delegate-authorize.js')
const { EXTERNAL_LIMIT_MS } = require('./delegate-limits.js')
const checksLib = require('./delegate-checks.js')
const { readGenerated } = require('./plan.js')
const ladderLib = require('./ladder.js')
const lessonsLib = require('./lessons.js')
const memoryLib = require('./memory.js')
const codexSpend = require('./codex-spend.js')
const { readThread } = require('./codex-hooks.js')
const worker = require('../worker.js')
const { createCodex } = require('./harness/codex.js')
const spendLib = require('./spend.js')
const reportLib = require('./report.js')
const doctorLib = require('./doctor.js')
const observeRead = require('./observe-read.js')
const wtLib = require('./worktrees.js')
const voiceLib = require('./voice.js')
const { git, repoPaths, currentBranch } = require('./git.js')
const { host } = require('./host/index.js')

const TOOL_DEFINITIONS = [
  {
    name: 'aether_delegate',
    description:
      'Hybrid Pareto-ladder delegation tool. Actions: begin (plan rung & inject lessons), run (execute on external harness via superdelegation or native exact-model `codex exec` inside isolated unit worktree when editing), verdict (approve|fix|infeasible, advances ladder & captures pending lessons), approve (approve editing task, merge its worktree into current branch, and run tests), authorize (verify owner quote for higher rung), status, list.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['begin', 'run', 'verdict', 'approve', 'authorize', 'status', 'list'] },
        taskId: { type: 'string', description: 'Task identifier (e.g. d-1 or task-1).' },
        session: { type: 'string', description: 'Session/conversation UUID.' },
        prompt: { type: 'string', description: 'Task prompt (supports AETHER-TASK:, AETHER-OWNS:, AETHER-TESTS:, AETHER-SKILLS:).' },
        description: { type: 'string', description: 'Short task description.' },
        owns: { type: 'array', items: { type: 'string' }, description: 'Owned file globs for editing tasks.' },
        tests: { type: 'array', items: { type: 'string' }, description: 'Test commands or paths.' },
        readOnly: { type: 'boolean', description: 'True for read-only tasks.' },
        mode: { type: 'string', enum: ['hybrid', 'native', 'external'], description: 'Execution mode override.' },
        model: { type: 'string', description: 'Requested model (for authorize or explicit override check).' },
        effort: { type: 'string', enum: ['low', 'medium', 'high', 'xhigh', 'max'] },
        verdict: { type: 'string', enum: ['approve', 'fix', 'infeasible'] },
        reason: { type: 'string' },
        findings: { type: 'array', items: { type: 'string' }, description: 'Findings as "file[:line]: what is missing".' },
        fromScratch: { type: 'boolean' },
        worktree: { type: 'string' },
        ignore: { type: 'array', items: { type: 'string' } },
        ownsReason: { type: 'string', description: 'Reason when correcting Owns via --owns.' },
        quote: { type: 'string', description: 'Owner quote for authorize.' },
        scope: { type: 'string', enum: ['session'] },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_flow',
    description: 'Run the design or swarm (run) workflow of Aether in its own process. Actions: start, wait, status, stop, resume. For design give feature (specs/NNN-topic) or full args; for run give planPath or the JSON of aether_plan compile as args.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['start', 'wait', 'status', 'stop', 'resume'] },
        name: { type: 'string', enum: ['design', 'run'] },
        feature: { type: 'string' },
        planPath: { type: 'string' },
        only: { type: 'array', items: { type: 'string' } },
        runId: { type: 'string', description: 'start run: the run a later batch of --only belongs to.' },
        args: { type: 'object', description: 'Workflow arguments.' },
        id: { type: 'string', description: 'Flow id, for wait, status, stop and resume.' },
        maxSeconds: { type: 'number' },
        session: { type: 'string' },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_plan',
    description: 'Check, compile, inspect next spec number, or build design workflow args. Actions: check, compile, next-spec, design-args, requirements.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['check', 'compile', 'next-spec', 'design-args', 'requirements'] },
        planPath: { type: 'string', description: 'Path to tasks.md / plan.md.' },
        feature: { type: 'string', description: 'Feature path specs/NNN-topic.' },
        only: { type: 'array', items: { type: 'string' } },
        runId: { type: 'string' },
        allowMain: { type: 'boolean' },
        session: { type: 'string', description: 'Session/conversation UUID.' },
        args: { type: 'array', items: { type: 'string' }, description: 'Extra CLI flags for aether-plan.' },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_wt',
    description: 'Transactional unit worktree & swarm gate operations. Actions: ensure, gate, ladder, merge, settle, salvage, remove, status, diff, sweep, save, list, hygiene (remove the worktrees and branches that main already contains; args: --dry-run, --no-fetch).',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['ensure', 'gate', 'ladder', 'merge', 'settle', 'salvage', 'remove', 'status', 'diff', 'sweep', 'save', 'list', 'hygiene'] },
        runId: { type: 'string' },
        taskId: { type: 'string' },
        verdict: { type: 'string' },
        payload: { type: 'string' },
        digest: { type: 'string' },
        args: { type: 'array', items: { type: 'string' } },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_memory',
    description: 'Manage cross-harness shared memory (~/.aether/memory/) and universal lessons (.agents/lessons.jsonl).',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'path',
            'show',
            'init-owner',
            'link',
            'lessons_record',
            'lessons_list',
            'lessons_match',
            'lessons_candidates',
            'lessons_promote',
            'lessons_retire',
            'lessons_prune',
            'lessons_pending',
            'lessons_ingest',
          ],
        },
        keep: { type: 'array', items: { type: 'string' }, description: 'lessons_ingest: finding (pen-…) or case (cas-…) ids to keep as project rules. Without keep or drop, ingest only previews.' },
        drop: { type: 'array', items: { type: 'string' }, description: 'lessons_ingest: finding (pen-…) or case (cas-…) ids to drop.' },
        to: { type: 'string', enum: ['skill', 'agents', 'hook'], description: 'lessons_promote: where the lesson goes (default skill).' },
        reason: { type: 'string', description: 'lessons_retire: why the lesson is retired.' },
        maxLines: { type: 'integer' },
        dryRun: { type: 'boolean' },
        rule: { type: 'string' },
        scope: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
        id: { type: 'string' },
        target: { type: 'string' },
        status: { type: 'string' },
        args: { type: 'array', items: { type: 'string' } },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_autonomy',
    description: 'Manage irreversible grants, autonomous run lifecycle, trusted skill authors, and owner quote verification (`voice`).',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['propose', 'approve', 'grant', 'revoke', 'check', 'list', 'start', 'extend', 'spend', 'status', 'end', 'continue', 'trust', 'voice'] },
        file: { type: 'string', description: 'propose: the proposal file.' },
        proposal: { type: 'string', description: 'approve and start: the code P-XXXXXX of the proposal.' },
        cls: { type: 'string', description: 'Irreversible class (push, merge-main, publish, deploy, delete, credentials, paid-call, skill-install).' },
        quote: { type: 'string' },
        scope: { type: 'string' },
        session: { type: 'string' },
        hours: { type: 'number' },
        usd: { type: 'number' },
        author: { type: 'string' },
        runId: { type: 'string' },
        args: { type: 'array', items: { type: 'string' } },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_exam',
    description: 'Hidden acceptance exam operations. Actions: store, run, recover, ids.',
    inputSchema: {
      type: 'object',
      required: ['action', 'feature'],
      properties: {
        action: { type: 'string', enum: ['store', 'run', 'recover', 'ids'] },
        feature: { type: 'string', description: 'specs/NNN-topic' },
        ref: { type: 'string' },
        from: { type: 'string' },
        replace: { type: 'boolean' },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_report',
    description: 'Reports, spend accounting, audit, diagnostics, quota check, and observation proposals.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['spend', 'delegates', 'seats', 'run', 'finalize', 'progress', 'audit', 'doctor', 'observe_proposals', 'quota'] },
        session: { type: 'string' },
        runId: { type: 'string' },
        noTests: { type: 'boolean' },
        cwd: { type: 'string' },
      },
    },
  },
  {
    name: 'aether_config',
    description: 'Inspect or update aether-codex options (superdelegation, harnesses, quotabrake, leadModel, delegateMode) and optionally install shell wrappers in ~/.local/bin.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'get', 'set', 'path', 'install_wrappers'] },
        key: { type: 'string' },
        value: { type: ['string', 'boolean', 'number'] },
        scope: { type: 'string', enum: ['shared', 'data'] },
        cwd: { type: 'string' },
      },
    },
  },
]

// Never shorter than the longest wrapped call (external delegate limit or 15m merge/test limit) plus a 60s margin.
const DEFAULT_RUN_BIN_TIMEOUT_MS = Math.max(EXTERNAL_LIMIT_MS, 900000) + 60000

function runBin(binDir, binName, argv, { cwd, env, timeoutMs = DEFAULT_RUN_BIN_TIMEOUT_MS }) {
  const binPath = path.join(binDir, binName)
  try {
    const stdout = execFileSync(process.execPath, [binPath, ...argv], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const trimmed = stdout.trim()
    try {
      return JSON.parse(trimmed)
    } catch {
      return { ok: true, stdout: trimmed }
    }
  } catch (err) {
    if (err.code === 'ETIMEDOUT') {
      return { ok: false, exitCode: err.status ?? 124, timedOut: true, error: `bin/${binName} timed out after ${timeoutMs}ms` }
    }
    const out = String(err.stdout || '').trim()
    const errText = String(err.stderr || '').trim()
    if (out) {
      try {
        return { ok: false, exitCode: err.status ?? 1, ...JSON.parse(out) }
      } catch {}
    }
    return { ok: false, exitCode: err.status ?? 1, error: errText || out || err.message }
  }
}

function defaultSubprocess(argv, { cwd, env, timeoutMs = 600000 }) {
  try {
    const stdout = execFileSync(argv[0], argv.slice(1), {
      cwd,
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { status: 0, stdout, stderr: '' }
  } catch (err) {
    return { status: err.status ?? 1, stdout: String(err.stdout || ''), stderr: String(err.stderr || err.message || '') }
  }
}

function resolveSession(args, env) {
  return args.session || host().sessionId(env) || readThread(runLib.dataDir(env))?.session || 'mcp-session'
}

// The contract of a delegate has one reader, the core's parseBrief (spec 074, D6): the arguments only complete the
// message, and arguments that say other than it are refused.
function briefOf(args) {
  let prompt = String(args.prompt || '').trim()
  const said = delegateTask.parseBrief(prompt)
  const owns = Array.isArray(args.owns) ? args.owns.map((o) => String(o).trim()).filter(Boolean) : []
  const tests = Array.isArray(args.tests) ? args.tests.join(' && ').trim() : ''
  const same = (x, y) => [...x].sort().join('\n') === [...y].sort().join('\n')
  if (owns.length && said.owns.length && !same(owns, said.owns)) return { refusal: `the owns argument (${owns.join(', ')}) and AETHER-OWNS of the message (${said.owns.join(', ')}) differ: send one` }
  if (tests && said.tests && tests !== said.tests) return { refusal: 'the tests argument and AETHER-TESTS of the message differ: send one' }
  if (args.readOnly && (owns.length || said.owns.length)) return { refusal: 'a read-only task has no Owns: drop readOnly or the Owns' }
  if (args.taskId && said.task && args.taskId !== said.task) return { refusal: `taskId ${args.taskId} and AETHER-TASK ${said.task} differ` }
  const lines = []
  if (args.taskId && !said.task) lines.push(`AETHER-TASK: ${args.taskId}`)
  if (owns.length && !said.owns.length) lines.push(`AETHER-OWNS: ${owns.join(', ')}`)
  if (tests && !said.tests) lines.push(`AETHER-TESTS: ${tests}`)
  if (lines.length) prompt = `${lines.join('\n')}\n\n${prompt}`
  return { prompt, ...delegateTask.parseBrief(prompt) }
}

// A worktree given by the caller must be a linked worktree of this repository, never the checkout it works from.
function linkedWorktree(cwd, given) {
  const real = (dir) => fs.realpathSync(dir)
  const repo = repoPaths(cwd)
  const other = repoPaths(path.resolve(cwd, given))
  const top = real(other.worktree)
  if (real(other.mainRoot) !== real(repo.mainRoot) || top === real(repo.mainRoot) || top === real(repo.worktree)) return null
  return top
}

function ensureDelegateWorktree(cwd, owns, testsCmd = null) {
  try {
    const repo = repoPaths(cwd)
    const runId = runLib.newRunId()
    const runDir = runLib.runDir(repo.mainRoot, runId)
    const branch = currentBranch(cwd) || 'main'
    const base = git(['rev-parse', 'HEAD'], repo.worktree).stdout.trim()
    runLib.writeJson(path.join(runDir, 'graph.json'), {
      runId,
      plan: null,
      integration: { branch, worktree: repo.worktree, base, firstBase: base, watched: false },
      testCommand: testsCmd || 'true',
      tasks: {
        'task-1': {
          owns: Array.isArray(owns) ? owns : [],
          area: 'delegate',
          tierReason: 'delegate',
        },
      },
    })
    const ensured = wtLib.ensure(repo.mainRoot, runId, 'task-1')
    return ensured && ensured.path ? { path: ensured.path, branch: ensured.branch } : null
  } catch {
    return null
  }
}

function existingTaskWorktree(dataDir, taskId, session) {
  try {
    const entries = delegateLog.readEntries(dataDir, { task: taskId, session })
    for (let i = entries.length - 1; i >= 0; i--) {
      const wt = entries[i]?.worktree
      if (typeof wt === 'string' && wt && fs.existsSync(wt)) {
        return { path: wt, branch: entries[i].branch || currentBranch(wt) || null }
      }
    }
  } catch {}
  return null
}

async function handleDelegate(args, { env, cwd, pluginRoot, runSubprocess }) {
  const binDir = path.join(pluginRoot, 'bin')
  const dataDir = runLib.dataDir(env, pluginRoot)
  const session = resolveSession(args, env)
  const action = args.action

  if (action === 'status' || action === 'list') {
    const rep = delegateReport.delegatesReport({ dataDir, session: args.session || null })
    if (args.taskId && Array.isArray(rep.delegations)) {
      const hit = rep.delegations.find((d) => d.id === args.taskId)
      if (hit) return { taskId: args.taskId, ...hit }
    }
    return rep
  }

  if (action === 'authorize') {
    if (!args.model || !args.quote) throw new Error('authorize requires model and quote')
    return delegateAuth.authorize(
      {
        model: args.model,
        effort: args.effort,
        quote: args.quote,
        task: args.scope === 'session' ? undefined : args.taskId,
        scope: args.scope,
        session,
      },
      { dataDir },
    )
  }

  if (action === 'approve') {
    if (!args.taskId) throw new Error('approve requires taskId')
    const argv = ['approve', '--task', args.taskId]
    if (args.worktree) argv.push('--worktree', args.worktree)
    for (const ig of args.ignore || []) argv.push('--ignore', ig)
    if (Array.isArray(args.owns) && args.owns.length > 0) {
      for (const ow of args.owns) argv.push('--owns', ow)
      if (args.ownsReason) argv.push('--owns-reason', args.ownsReason)
    }
    return runBin(binDir, 'aether-delegate', argv, { cwd, env })
  }

  if (action === 'verdict') {
    if (!args.taskId || !args.verdict) throw new Error('verdict requires taskId and verdict')
    const argv = ['verdict', '--task', args.taskId, '--verdict', args.verdict, '--session', session]
    if (args.reason) argv.push('--reason', args.reason)
    if (args.fromScratch) argv.push('--from-scratch')
    if (args.worktree) argv.push('--worktree', args.worktree)
    for (const f of args.findings || []) argv.push('--finding', f)
    for (const ig of args.ignore || []) argv.push('--ignore', ig)
    if (args.verdict === 'approve' && Array.isArray(args.owns) && args.owns.length > 0) {
      for (const ow of args.owns) argv.push('--owns', ow)
      if (args.ownsReason) argv.push('--owns-reason', args.ownsReason)
    }
    return runBin(binDir, 'aether-delegate', argv, { cwd, env })
  }

  if (action === 'begin' || action === 'run') {
    if (!String(args.prompt || '').trim()) throw new Error(`${action} requires prompt`)
    const brief = briefOf(args)
    if (brief.refusal) return { ok: false, refused: 'contract', reason: brief.refusal }
    const taskPrompt = brief.prompt
    const settings = sessionLib.readDelegateSettings(dataDir, session) || sessionLib.delegateSettingsFrom(env)
    const plan = await delegateTask.begin(
      {
        session,
        event: {
          prompt: taskPrompt,
          description: args.description || '',
          model: args.model || undefined,
          effort: args.effort || undefined,
          subagent_type: 'general-purpose',
        },
      },
      { dataDir, cwd, env, settings, pluginRoot },
    )
    if (action === 'begin' || plan.skip || plan.kind === 'refused') return { ok: !plan.skip && plan.kind !== 'refused', plan }

    // Hybrid execution (`run`): an external lane through superdelegation, or `codex exec` with the exact model.
    const edits = brief.owns.length > 0
    const testsCmd = brief.tests
    const cfg = configLib.loadConfig({ env })
    const pick = plan.external && (plan.external.pair || plan.external.picked)
    const useExternal = Boolean((args.mode === 'external' || (args.mode !== 'native' && cfg.superdelegation)) && pick)
    if (useExternal) {
      const extEnv = {
        ...env,
        AETHER_DATA_DIR: dataDir,
        ...(settings?.lanes ? { AETHER_SUPERDELEGATION: 'on', AETHER_LANE_HARNESSES: (settings.harnesses || []).join(',') } : {}),
      }
      const extRes = runBin(binDir, 'aether-delegate', ['run', '--id', plan.id, '--session', session], { cwd, env: extEnv })
      const resultEntry = delegateLog
        .readEntries(dataDir, { task: plan.id, session })
        .filter((e) => e.kind === 'result' && e.attempt === plan.attempt)
        .at(-1)
      return {
        ok: extRes.ok === true && !extRes.error,
        mode: 'external',
        picked: pick,
        plan,
        worktree: resultEntry?.worktree || null,
        branch: resultEntry?.branch || null,
        result: extRes,
      }
    }

    let runCwd = cwd
    let unitWorktree = null
    let unitBranch = null
    if (edits) {
      if (args.worktree) {
        unitWorktree = linkedWorktree(cwd, args.worktree)
        if (!unitWorktree) return { ok: false, refused: 'worktree', reason: `${args.worktree} is not a linked worktree of this repository: a delegate that edits never works in the checkout`, plan }
        unitBranch = currentBranch(unitWorktree)
      } else {
        const wtInfo = existingTaskWorktree(dataDir, plan.id, session) || ensureDelegateWorktree(cwd, brief.owns, testsCmd)
        if (!wtInfo || !wtInfo.path) return { ok: false, refused: 'worktree', reason: 'no isolated worktree could be made: nothing was started', plan }
        unitWorktree = wtInfo.path
        unitBranch = wtInfo.branch
      }
      runCwd = unitWorktree
    }

    const modelFlag = `${plan.args.model}@${plan.args.effort}`
    const execPrompt = plan.args.prompt || taskPrompt
    const argv = worker.argvOf({ role: edits ? 'implementer' : 'reviewer', tier: plan.args.model, effort: plan.args.effort, prompt: execPrompt })
    const sub = await runSubprocess(argv, { cwd: runCwd, env })
    const parsedOut = createCodex().parse({ stdout: sub.stdout, stderr: sub.stderr, exitCode: sub.status }, { required: [] })
    const answerText = parsedOut.response || sub.stdout
    const childConversationId = null
    const usage = isObject(parsedOut.usage) ? parsedOut.usage : null
    const stopReason = sub.status === 0 ? 'end_turn' : 'error'
    // Codex's sandbox leaves the changes of an editing delegate uncommitted.
    if (edits && sub.status === 0) worker.commitAll(unitWorktree, `aether: ${plan.id} attempt ${plan.attempt} by the Codex delegate`)

    if (childConversationId || usage) {
      delegateLog.appendEntry(dataDir, {
        kind: 'meter',
        time: Date.now(),
        session,
        task: plan.id,
        attempt: plan.attempt,
        model: plan.args.model,
        effort: plan.args.effort,
        conversationId: childConversationId,
        usage,
      })
    }

    if (!edits) {
      delegateRun.recordAnswer(
        {
          session,
          task: plan.id,
          attempt: plan.attempt,
          text: answerText || '(empty)',
          stopReason,
        },
        { dataDir, cwd },
      )
    } else {
      let checks = null
      if (unitWorktree) {
        try {
          const launchEntry = delegateLog
            .readEntries(dataDir, { task: plan.id, session })
            .filter((e) => delegateLog.isLaunch(e) && e.attempt === plan.attempt)
            .at(-1)
          const launchBase = launchEntry?.base || git(['rev-parse', 'HEAD'], cwd, { allowFail: true }).stdout?.trim() || null
          const base = checksLib.worktreeBase(unitWorktree, launchBase)
          const files = checksLib.changedFiles(unitWorktree, base)
          const tests = testsCmd ? checksLib.runTests(unitWorktree, testsCmd) : null
          checks = checksLib.checkEdits({ files, owns: brief.owns, tests, generated: readGenerated(unitWorktree) })
        } catch {}
      }
      delegateLog.appendEntry(dataDir, {
        kind: 'result',
        time: Date.now(),
        session,
        task: plan.id,
        attempt: plan.attempt,
        ok: sub.status === 0,
        status: sub.status === 0 ? 'ok' : 'failed',
        native: true,
        harness: 'codex',
        worktree: unitWorktree,
        branch: unitBranch,
        model: plan.args.model,
        effort: plan.args.effort,
        ...(checks ? { checks } : {}),
        ...(childConversationId ? { conversationId: childConversationId } : {}),
      })
    }

    return {
      ok: sub.status === 0,
      mode: 'hybrid-native',
      model: modelFlag,
      step: plan.step,
      taskId: plan.id,
      attempt: plan.attempt,
      worktree: unitWorktree,
      branch: unitBranch,
      conversationId: childConversationId,
      usage,
      response: answerText,
      stderr: sub.stderr || '',
      plan,
    }
  }

  throw new Error(`unknown aether_delegate action: ${action}`)
}

// aether-flow of the artifact (flow/): design args get the session and the repository; Codex's models come from the port.
function handleFlow(args, { env, cwd, pluginRoot }) {
  const flowDir = path.join(pluginRoot, 'flow')
  const session = resolveSession(args, env)
  const known = session && session !== 'mcp-session' ? session : null
  const flowEnv = known ? { ...env, CODEX_THREAD_ID: known } : env
  const action = args.action
  if (action !== 'start') {
    if (!args.id) throw new Error(`${action} requires id`)
    const argv = [action, args.id]
    if (action === 'wait' && Number.isFinite(args.maxSeconds)) argv.push('--max', String(args.maxSeconds))
    return runBin(flowDir, 'aether-flow', argv, { cwd, env: flowEnv })
  }
  const name = args.name
  if (name !== 'design' && name !== 'run') throw new Error('start requires name: design or run')
  let flowArgs = isObject(args.args) ? args.args : {}
  const binDir = path.join(pluginRoot, 'bin')
  if (name === 'design') {
    if (args.feature && !flowArgs.repoRoot) {
      const built = handlePlan({ action: 'design-args', feature: args.feature, session: known }, { cwd, env: flowEnv, pluginRoot })
      if (built.ok === false) return built
      flowArgs = { ...built, ...flowArgs }
    }
    if (known && !flowArgs.session) flowArgs.session = known
  } else if (args.planPath && !flowArgs.plan) {
    const argv = ['compile', args.planPath]
    if (Array.isArray(args.only) && args.only.length) argv.push('--only', args.only.join(','))
    // A later batch of the same run: the engine reviews once, when the plan is complete.
    if (args.runId) argv.push('--run', args.runId)
    const built = runBin(binDir, 'aether-plan', argv, { cwd, env: flowEnv })
    if (built.ok === false) return built
    flowArgs = { ...built, ...flowArgs }
  }
  const argv = ['start', name, '--args', JSON.stringify(flowArgs)]
  if (known) argv.push('--session', known)
  return runBin(flowDir, 'aether-flow', argv, { cwd, env: flowEnv })
}

function handlePlan(args, { env, cwd, pluginRoot }) {
  const binDir = path.join(pluginRoot, 'bin')
  const action = args.action
  const extra = Array.isArray(args.args) ? args.args : []
  const resolvedSession = resolveSession(args, env)
  const planEnv = resolvedSession && resolvedSession !== 'mcp-session'
    ? { ...env, CODEX_THREAD_ID: env.CODEX_THREAD_ID || resolvedSession }
    : env
  if (action === 'next-spec') return runBin(binDir, 'aether-plan', ['next-spec', ...extra], { cwd, env: planEnv })
  if (action === 'design-args') {
    const argv = ['design-args']
    if (args.feature) argv.push(args.feature)
    const built = runBin(binDir, 'aether-plan', [...argv, ...extra], { cwd, env: planEnv })
    return designArgs(built, configLib.loadConfig({ env: planEnv }))
  }
  if (action === 'check' || action === 'compile') {
    const targetPlan = args.planPath || args.file
    if (!targetPlan) throw new Error(`${action} requires planPath`)
    const argv = [action, targetPlan]
    if (Array.isArray(args.only) && args.only.length > 0) argv.push('--only', args.only.join(','))
    if (args.runId) argv.push('--run', args.runId)
    if (args.allowMain) argv.push('--allow-main')
    return runBin(binDir, 'aether-plan', [...argv, ...extra], { cwd, env: planEnv })
  }
  if (action === 'requirements') {
    const argv = ['requirements']
    if (args.feature) argv.push(args.feature)
    return runBin(binDir, 'aether-plan', [...argv, ...extra], { cwd, env: planEnv })
  }
  throw new Error(`unknown aether_plan action: ${action}`)
}

function handleWt(args, { env, cwd, pluginRoot }) {
  const binDir = path.join(pluginRoot, 'bin')
  const action = args.action
  const extra = Array.isArray(args.args) ? args.args : []
  if (action === 'list') {
    const out = git(['worktree', 'list', '--porcelain'], cwd, { allowFail: true })
    return { ok: out.status === 0, stdout: out.stdout }
  }
  if (action === 'hygiene') return runBin(binDir, 'aether-wt', ['hygiene', ...extra], { cwd, env })
  const argv = [action]
  if (action === 'sweep') {
    if (args.runId) argv.push('--run', args.runId)
    else argv.push('--stale')
  } else {
    if (args.runId) argv.push(args.runId)
    if (args.taskId) argv.push(args.taskId)
  }
  if (args.verdict) argv.push('--verdict', args.verdict)
  if (args.payload) argv.push('--payload', args.payload)
  if (args.digest) argv.push('--digest', args.digest)
  return runBin(binDir, 'aether-wt', [...argv, ...extra], { cwd, env })
}

// The lessons actions (spec 061). The ledger is the one of the worktree that cwd lies in, and the pending list is the main
// checkout's, as `aether-lessons` reads them; outside a repository both are cwd.
function handleLessons(args, cwd) {
  let roots = { mainRoot: cwd, ledgerRoot: cwd }
  try {
    const paths = repoPaths(cwd)
    roots = { mainRoot: paths.mainRoot, ledgerRoot: paths.worktree }
  } catch {}
  const { mainRoot, ledgerRoot } = roots
  const action = args.action
  if (action === 'lessons_record') return lessonsLib.recordLesson(ledgerRoot, { rule: args.rule, scope: args.scope || '*', harness: 'codex' })
  if (action === 'lessons_list') {
    const status = args.status || 'all'
    return { lessons: lessonsLib.readLessons(ledgerRoot).filter((lesson) => status === 'all' || lesson.status === status) }
  }
  if (action === 'lessons_match') return { lessons: lessonsLib.matchLessons(ledgerRoot, { paths: args.paths || [] }) }
  if (action === 'lessons_candidates') return lessonsLib.candidates(ledgerRoot)
  if (action === 'lessons_promote') return { promoted: lessonsLib.promoteLesson(ledgerRoot, { id: args.id, to: args.to || 'skill', target: args.target }) }
  if (action === 'lessons_retire') return { retired: lessonsLib.retireLesson(ledgerRoot, { id: args.id, reason: args.reason, archiveRoot: mainRoot }) }
  if (action === 'lessons_prune') return lessonsLib.pruneLessons(ledgerRoot, { dryRun: Boolean(args.dryRun), archiveRoot: mainRoot })
  if (action === 'lessons_pending') return { pending: lessonsLib.listPending(mainRoot) }
  if (action === 'lessons_ingest') {
    const keep = Array.isArray(args.keep) ? args.keep : []
    const drop = Array.isArray(args.drop) ? args.drop : []
    return lessonsLib.ingestPending(mainRoot, { ledgerRoot, keep, drop })
  }
  throw new Error(`unknown aether_memory action: ${action}`)
}

function handleMemory(args, { env, cwd }) {
  const action = args.action
  if (action === 'path') return memoryLib.memoryPaths({ cwd, env })
  if (action === 'init-owner') return memoryLib.initOwner({ cwd, env })
  if (action === 'show') return memoryLib.readSharedMemory({ cwd, env, maxLines: args.maxLines || memoryLib.DEFAULT_MAX_LINES })
  if (action === 'link') return memoryLib.linkClaudeMemory({ cwd, env, dryRun: Boolean(args.dryRun) })

  if (typeof action === 'string' && action.startsWith('lessons_')) return handleLessons(args, cwd)
  throw new Error(`unknown aether_memory action: ${action}`)
}

function handleAutonomy(args, { env, cwd, pluginRoot }) {
  const binDir = path.join(pluginRoot, 'bin')
  const action = args.action
  const extra = Array.isArray(args.args) ? args.args : []
  const resolved = resolveSession(args, env)
  const session = resolved && resolved !== 'mcp-session' ? resolved : null
  if (action === 'voice') {
    const argv = []
    if (session) argv.push('--session', session)
    let out = ''
    let err = ''
    const code = voiceLib.main(argv, {
      env,
      stdout: { write: (s) => { out += s } },
      stderr: { write: (s) => { err += s } },
    })
    return { ok: code === 0, transcript: out, error: err || undefined }
  }
  if (action === 'propose') {
    if (!args.file) throw new Error('propose requires file')
    return runBin(binDir, 'aether-autonomy', ['propose', args.file, ...(session ? ['--session', session] : [])], { cwd, env })
  }
  const argv = [action]
  // Positional parameters must precede flags (`assertNoLatePositionals` in autonomy-command.js).
  if (args.cls) {
    if (action === 'check') argv.push(args.cls)
    else if (!extra.includes('--class')) argv.push('--class', args.cls)
  }
  if (args.runId) argv.push(args.runId)
  if (action === 'spend' && Number.isFinite(args.usd)) {
    argv.push(String(args.usd))
  }
  if (args.proposal) argv.push('--proposal', args.proposal)
  if (args.quote) argv.push('--quote', args.quote)
  if (args.scope) argv.push('--scope', args.scope)
  if (session && action !== 'list' && !extra.includes('--session')) argv.push('--session', session)
  if (Number.isFinite(args.hours)) argv.push('--hours', String(args.hours))
  if (action !== 'spend' && Number.isFinite(args.usd)) argv.push('--usd', String(args.usd))
  if (args.author) argv.push('--author', args.author)
  return runBin(binDir, 'aether-autonomy', [...argv, ...extra], { cwd, env })
}

function handleExam(args, { env, cwd, pluginRoot }) {
  const binDir = path.join(pluginRoot, 'bin')
  const argv = [args.action, args.feature]
  if (args.from) argv.push('--from', args.from)
  if (args.ref) argv.push('--ref', args.ref)
  if (args.replace) argv.push('--replace')
  return runBin(binDir, 'aether-exam', argv, { cwd, env })
}

function handleReport(args, { env, cwd, pluginRoot, runSubprocess }) {
  const binDir = path.join(pluginRoot, 'bin')
  const dataDir = runLib.dataDir(env, pluginRoot)
  const action = args.action
  if (action === 'spend') {
    const session = resolveSession(args, env)
    codexSpend.ingest({ dataDir, session, env })
    return spendLib.spendReport({ dataDir, session, env })
  }
  if (action === 'delegates') {
    return delegateReport.delegatesReport({ dataDir, session: args.session || null })
  }
  if (action === 'seats') {
    return reportLib.seatsReport({ dataDir, session: args.session || null })
  }
  if (action === 'doctor') {
    return doctorLib.run({ env, cwd })
  }
  if (action === 'observe_proposals') {
    return observeRead.readObservations({ dataDir, repoRoot: cwd })
  }
  if (action === 'quota') {
    return runBin(binDir, 'aether-lane', ['quota'], { cwd, env })
  }
  if (action === 'audit') {
    return runBin(binDir, 'aether-audit', ['analyze', ...(args.noTests ? ['--no-tests'] : [])], { cwd, env })
  }
  if (action === 'progress') {
    return runBin(binDir, 'aether-report', ['--progress', ...(args.session ? ['--session', args.session] : [])], { cwd, env })
  }
  if (action === 'run' || action === 'finalize') {
    if (!args.runId) throw new Error(`${action} requires runId`)
    const argv = action === 'finalize' ? ['finalize', '--run', args.runId] : ['--run', args.runId]
    if (args.session) argv.push('--session', args.session)
    if (args.noTests) argv.push('--no-tests')
    return runBin(binDir, 'aether-report', argv, { cwd, env })
  }
  throw new Error(`unknown aether_report action: ${action}`)
}

function installWrappers({ pluginRoot, home }) {
  const localBin = path.join(home || os.homedir(), '.local', 'bin')
  fs.mkdirSync(localBin, { recursive: true })
  const srcBin = path.join(pluginRoot, 'bin')
  const installed = []
  const skipped = []
  const PROTECTED = new Set(['aeth', 'aeth-ext', 'aeth-codex', 'aether', 'codex'])
  for (const name of fs.readdirSync(srcBin)) {
    if (PROTECTED.has(name)) {
      skipped.push(name)
      continue
    }
    const target = path.join(localBin, name)
    const source = path.join(srcBin, name)
    const content = `#!/bin/sh\n# aether-codex wrapper\nexec node "${source}" "$@"\n`
    if (fs.existsSync(target)) {
      try {
        const cur = fs.readFileSync(target, 'utf8')
        if (!cur.includes('# aether-codex wrapper')) {
          skipped.push(name)
          continue
        }
      } catch {
        skipped.push(name)
        continue
      }
    }
    fs.writeFileSync(target, content, { mode: 0o755 })
    installed.push(target)
  }
  return { ok: true, installed, skipped }
}

function handleConfig(args, { env, pluginRoot }) {
  const action = args.action
  if (action === 'list') return { config: configLib.loadConfig({ env }), paths: configLib.configPaths({ env }) }
  if (action === 'path') return configLib.configPaths({ env })
  if (action === 'get') {
    if (!args.key) throw new Error('get requires key')
    return { key: args.key, value: configLib.getOption(args.key, { env }) }
  }
  if (action === 'set') {
    if (!args.key || args.value === undefined) throw new Error('set requires key and value')
    return configLib.setOption(args.key, args.value, { env, scope: args.scope || 'shared' })
  }
  if (action === 'install_wrappers') {
    return installWrappers({ pluginRoot, home: env.HOME || os.homedir() })
  }
  throw new Error(`unknown aether_config action: ${action}`)
}

// The first line of a rollout is its session_meta. It carries the base instructions, so it is read up to its newline.
function rolloutCwd(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(65536)
    const chunks = []
    let read
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      const end = buffer.subarray(0, read).indexOf(10)
      chunks.push(Buffer.from(buffer.subarray(0, end === -1 ? read : end)))
      if (end !== -1) break
    }
    const record = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const cwd = record.type === 'session_meta' ? record.payload?.cwd : null
    return typeof cwd === 'string' && cwd !== '' ? cwd : null
  } catch {
    return null
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

// Whether `dir` is a folder that exists and does not lie in the plugin's own.
function projectFolder(dir, pluginRoot) {
  try {
    const inside = path.relative(fs.realpathSync(pluginRoot), fs.realpathSync(dir))
    return fs.statSync(dir).isDirectory() && (inside.startsWith('..') || path.isAbsolute(inside))
  } catch {
    return false
  }
}

// The folder of the thread when the call names none. The server runs in the plugin's cache, so its own folder is the
// last resort: the hook's record of the thread comes first; before any hook ran, the thread's rollout says it; the
// last thread recorded counts only when it is a folder outside the plugin.
function threadCwd(env, threadId, pluginRoot) {
  const dataDir = runLib.dataDir(env)
  if (threadId) {
    const own = readThread(dataDir, threadId)?.cwd || rolloutCwd(voiceLib.findTranscript(threadId, { harness: 'codex', env }))
    if (own) return own
  }
  const last = readThread(dataDir)?.cwd
  return projectFolder(last, pluginRoot) ? last : null
}

async function callTool(name, rawArgs = {}, { env = process.env, cwd = null, pluginRoot = path.resolve(__dirname, '..'), runSubprocess = defaultSubprocess, threadId = null } = {}) {
  const args = isObject(rawArgs) ? rawArgs : {}
  const resolvedCwd = typeof args.cwd === 'string' && args.cwd.trim() !== '' ? args.cwd.trim() : (cwd || threadCwd(env, threadId, pluginRoot) || process.cwd())
  const effectiveEnv = threadId ? { ...env, CODEX_THREAD_ID: threadId, AETHER_PLUGIN_ROOT: pluginRoot, AETHER_HARNESS: 'codex' } : { ...env, AETHER_PLUGIN_ROOT: pluginRoot, AETHER_HARNESS: 'codex' }
  const ctx = { env: effectiveEnv, cwd: resolvedCwd, pluginRoot, runSubprocess }

  if (name === 'aether_delegate') return handleDelegate(args, ctx)
  if (name === 'aether_flow') return handleFlow(args, ctx)
  if (name === 'aether_plan') return handlePlan(args, ctx)
  if (name === 'aether_wt') return handleWt(args, ctx)
  if (name === 'aether_memory') return handleMemory(args, ctx)
  if (name === 'aether_autonomy') return handleAutonomy(args, ctx)
  if (name === 'aether_exam') return handleExam(args, ctx)
  if (name === 'aether_report') return handleReport(args, ctx)
  if (name === 'aether_config') return handleConfig(args, ctx)
  throw new Error(`unknown tool: ${name}`)
}

module.exports = {
  TOOL_DEFINITIONS,
  DEFAULT_RUN_BIN_TIMEOUT_MS,
  runBin,
  callTool,
}
