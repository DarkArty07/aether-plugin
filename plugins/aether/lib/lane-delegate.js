'use strict'

// The `aether-lane delegate` command: a loose editing charge runs first on an external pair, in a
// one-unit run the command writes itself, and comes back as the unit's branch with the tests the
// command ran in its worktree and a review of its diff. The pair is the one rule's (choose in
// lib/superdelegation.js, over the views of lib/lane-pick.js); a pair that fails saves its work as a
// patch and passes to the next candidate, never the same one. When that patch is the work the pair
// left and the guards accept it, the next pair starts from that work instead of from a clean tree.
// A pair that answers BLOCKED ends the charge, unless it gave up: nothing done and no cause named
// passes on once, as a pair that did not deliver (issue 403).
// A harness has no limit on its calls in flight: an attempt starts at once on the pair that was chosen.
// The command never merges: the Lead reads the result, merges with aether-wt, or, on `no-candidate`,
// runs the charge natively under the same id.
// Family: lane.

const fs = require('node:fs')
const path = require('node:path')
const { git, repoPaths, currentBranch, head } = require('./git.js')
const { host } = require('./host/index.js')
const run = require('./run.js')
const { keepAttemptResults } = require('./common.js')
const lanes = require('./lanes.js')
const pairs = require('./pairs.js')
const superdelegation = require('./superdelegation.js')
const lanePick = require('./lane-pick.js')
const calls = require('./lane-calls.js')
const work = require('./lane-work.js')
const wt = require('./worktrees.js')
const { normalizePattern, ownsCover } = require('./globs.js')
const { readGenerated } = require('./plan.js')
const { failureSignatures } = require('./baseline.js')
const { DELEGATE_HARNESS_NAMES } = require('./harness-names.js')
const { findingsSection, ownsProblem, pathWord } = require('./delegate-task.js')
const { slowPairIds } = require('./router-slow.js')
const { IMPLEMENTER_SCHEMA } = require('./lane-schemas.js')

const ALLOWED_HARNESSES = [...DELEGATE_HARNESS_NAMES]
const DELEGATE_USAGE = 'delegate --brief <file> --model <haiku|sonnet|opus> --effort <low|medium|high|xhigh|max> --owns <glob>[,<glob>...] [--tests <command>] [--pair <pair id>] [--carry <patch file>] [--findings <file>] [--session <id>] [--task <id>]'
const TASK_ID = 'task-1'
const WAIT_MARGIN_SECONDS = 180
const TEST_TIMEOUT_MS = 15 * 60 * 1000
const OUTPUT_TAIL_CHARS = 4000

// The reviewer asks for Sonnet after Haiku and Opus otherwise, at the host's native equivalents.
function reviewerReference(model) {
  const tiers = host().workflowArgs?.('tiers') ?? {}
  const reviewer = model === (tiers.haiku ?? 'haiku') ? 'sonnet' : 'opus'
  return { model: tiers[reviewer] ?? reviewer, effort: 'high' }
}

// An Owns entry is a relative path or glob: no absolute path, no ".." segment,
// no whitespace, no backtick and no brackets. The same rule as a plan's Owns.
function isOwnsEntry(entry) {
  if (typeof entry !== 'string' || entry === '') return false
  if (entry.startsWith('/') || entry.split('/').includes('..')) return false
  return !/[\s`{}()[\]]/.test(entry)
}

// ---- The command ----

const usageError = () => new Error(`usage: aether-lane ${DELEGATE_USAGE}`)

// Whether name is a file of the charge: a flag value that is a path to a file that exists.
function isFile(cwd, name) {
  if (typeof name !== 'string' || name === '') return false
  try {
    return fs.statSync(path.resolve(cwd, name)).isFile()
  } catch {
    return false
  }
}

// The flags of the charge, checked. Throws the usage error the bin prints as { error }.
function checkFlags(cwd, flags) {
  const known = ['brief', 'model', 'effort', 'owns', 'tests', 'pair', 'carry', 'findings', 'session', 'task']
  for (const name of Object.keys(flags ?? {})) if (!known.includes(name)) throw usageError()
  const { brief, model, effort, owns, tests, pair, carry, findings, session, task } = flags ?? {}
  if (typeof brief !== 'string' || brief === '') throw usageError()
  if (!pairs.nativeModels(pairs.loadPairs().pairs).includes(model)) throw usageError()
  if (!pairs.EFFORTS.includes(effort)) throw usageError()
  if (typeof owns !== 'string' || owns === '') throw usageError()
  const entries = owns.split(',').map(normalizePattern).filter(Boolean)
  const ownsError = ownsProblem(entries)
  if (ownsError) throw new Error(ownsError)
  if (entries.length === 0 || !entries.every(isOwnsEntry)) throw usageError()
  if (tests !== undefined && (typeof tests !== 'string' || tests === '')) throw usageError()
  if (pair !== undefined && (typeof pair !== 'string' || pair === '')) throw usageError()
  if (carry !== undefined && !isFile(cwd, carry)) throw usageError()
  if (findings !== undefined && !isFile(cwd, findings)) throw usageError()
  if (session !== undefined && !/^[A-Za-z0-9_-]+$/.test(session)) throw usageError()
  if (task !== undefined && !/^[A-Za-z0-9_-]+$/.test(task)) throw usageError()
  return {
    brief,
    model,
    effort,
    owns: entries,
    tests: tests ?? null,
    pair: pair ?? null,
    carry: carry === undefined ? null : path.resolve(cwd, carry),
    findings: findings === undefined ? null : fs.readFileSync(path.resolve(cwd, findings), 'utf8').trimEnd(),
    session: session ?? null,
    task: task ?? null,
  }
}

// The command's clock: deps.now as a number or as a function of no arguments.
const nowOf = (deps) => (typeof deps.now === 'function' ? deps.now() : (deps.now ?? Date.now()))

const pickedOf = (pair) =>
  pair && {
    id: pair.id,
    harness: pair.harness,
    model: pair.model,
    effort: pair.effort,
    group: pair.group,
    family: pair.family,
    intelligence: pair.intelligence,
    costPerTaskUsd: pair.costPerTaskUsd,
  }

const pairOf = (pair) => ({ id: pair.id, harness: pair.harness, model: pair.model, effort: pair.effort })

// The line the swarm already gives a pair that takes over a unit (workflows/run.workflow.js,
// "Continue from it"): the work is in the tree, uncommitted, and the pair goes on from it.
const CONTINUATION_BLOCK = ['## An external agent began this attempt', 'An earlier agent began this task. Its uncommitted work, if any, is in the worktree. Continue from it.'].join('\n')

// The paragraph of an attempt whose earlier work the carry guards refused (settleCarry): that work is not in the
// worktree, so the pair is told why, where the patch is, and to rebuild it first.
function refusedCarryBlock(reason, patch, findings) {
  const why = reason.replace(/^the earlier work was not carried over: /, '')
  const then = findings ? 'the findings are about that work' : 'the brief goes on from that work'
  return [
    '## The earlier work is not in your worktree',
    `An earlier attempt left its work in the patch \`${patch}\`, but it could not be applied to your worktree: ${why}. Read that patch and rebuild in the worktree what it describes, within the paths you own, before anything else: ${then}.`,
  ].join('\n')
}

// The prompt of the pair that writes: the brief, then the paths the charge owns and, when it
// carries them, its test command and the findings the attempt is to fix.
function implementerPrompt(briefText, { owns, tests, findings }) {
  const parts = [
    briefText,
    [
      '## Paths you own',
      '',
      'You may change only these paths:',
      ...owns.map((entry) => `- ${entry}`),
      '',
      'If the tests cannot pass without changing a path outside that list, stop at once and report status `BLOCKED`, naming the path and the test in `question`, instead of working on.',
    ].join('\n'),
  ]
  if (tests !== null) parts.push(['## Tests', '', `Run these tests before you finish: \`${tests}\``].join('\n'))
  if (findings !== null) parts.push(findingsSection(findings))
  return parts.join('\n\n')
}

// The prompt of a reviewer of the unit: the instruction, what the implementer reported, and the
// result of the tests the command itself ran, in that order.
function reviewerPrompt({ implementer, tests }) {
  const reported = [
    '## What the implementer reported',
    '',
    `Status: ${implementer.status ?? ''}`,
    `Summary: ${implementer.summary ?? ''}`,
    `Tests: ${implementer.tests ?? ''}`,
    `Concerns: ${implementer.concerns ?? ''}`,
  ].join('\n')
  const ran =
    tests === null
      ? ['## Tests the command ran', '', 'The charge brought no test command, so the command ran none.'].join('\n')
      : [
          '## Tests the command ran',
          '',
          `Command: \`${tests.command}\``,
          `Exit code: ${tests.exitCode}`,
          `Passed: ${tests.passed}`,
          `Timed out: ${tests.timedOut}`,
          '',
          '```',
          tests.outputTail,
          '```',
        ].join('\n')
  return [
    [
      'Review `package.diff` against `brief.md`. This is one delegate unit, not a swarm run: there is no plan, spec, other unit or deferred finding.',
      '- Wherever your role names the plan, the spec, a criterion or an acceptance, read the brief: judge the diff against what it asks for, and nothing else.',
      '- Skip the checks between units. Where your role says the integration worktree, read your copy of the unit\'s branch.',
      '- `declined` lists what you set aside as outside the brief.',
    ].join('\n'),
    reported,
    ran,
  ].join('\n\n')
}

// Runs the charge's test command inside the unit worktree, as merge runs its own.
function runTests(worktree, command) {
  const done = host().runShell(command, { cwd: worktree, encoding: 'utf8', timeout: TEST_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })
  const output = `${done.stdout || ''}${done.stderr || ''}`
  const passed = done.status === 0
  const failures = !passed ? failureSignatures(output) : []
  return {
    command,
    exitCode: done.status,
    passed,
    timedOut: Boolean(done.error && done.error.code === 'ETIMEDOUT'),
    outputTail: output.slice(-OUTPUT_TAIL_CHARS),
    failures,
  }
}

// The patch of a failed harness call of the writer, renamed to its call index so the next call
// cannot overwrite it. patch is null when the call left nothing to save; error when the salvage
// itself failed, so the caller does not apply an older patch on top of a worktree that may remain.
function salvagePatch(ctx, callIndex) {
  // What the call left in its .aether/tmp/ is kept before the unit worktree goes (spec 056, R8).
  if (typeof ctx.deps?.keptDir === 'string') {
    try {
      keepAttemptResults(run.unitWorktree(repoPaths(ctx.cwd).mainRoot, ctx.id, TASK_ID), ctx.deps.keptDir)
    } catch {
      // A worktree that cannot be read keeps nothing; the salvage goes on.
    }
  }
  let saved
  try {
    saved = wt.removeUnit(ctx.cwd, ctx.id, TASK_ID, { keepPatch: true })
  } catch {
    return { patch: null, error: true }
  }
  if (!saved.patch) return { patch: null, error: false }
  const named = path.join(ctx.runDir, 'patches', `${TASK_ID}-attempt-${callIndex}.patch`)
  fs.mkdirSync(path.dirname(named), { recursive: true })
  if (path.resolve(saved.patch) !== path.resolve(named)) fs.renameSync(saved.patch, named)
  return { patch: named, error: false }
}

// The latest patch is already the whole diff from the base, including whatever that attempt
// continued from. Offering it replaces the previous offer, so the next pair applies one patch.
// An empty patch drops the offer only when this attempt started from that work and left the tree
// clean. An attempt that never received it leaves the offer for the pair after it.
function offerAfter(saved, offer, continued) {
  if (saved.error) return null
  if (saved.patch && work.patchHasDiff(saved.patch)) return saved.patch
  if (saved.patch && continued) return null
  return offer
}

// Whether a failed attempt left nothing of its own: a clean tree, or only the earlier work it started from.
function leftNothing(saved, startedFrom) {
  if (saved.error) return false
  if (!saved.patch || !work.patchHasDiff(saved.patch)) return true
  return startedFrom !== null && fs.readFileSync(saved.patch).equals(fs.readFileSync(startedFrom))
}

// What a BLOCKED answer can name besides a path: a quoted fragment, a question, a call or a qualified name, an error code,
// or a test.
const NAMED = /`[^`]+`|"[^"]+"|«[^»]+»|“[^”]+”|(?<!\p{L})'[^']+'(?!\p{L})|\?|\w\(\)|::|->|\bE[A-Z]{3,}\b|\b[A-Z]{1,4}\d{3,}\b|\btests?_\w|\w_(?:tests?|spec)\b|\btest[A-Z]|[a-z\d](?:Tests?|Spec)\b/u
const FILE_NAME = /(?:^|[^\s.])\.[A-Za-z]\w*$/

// Whether a BLOCKED answer names what stops the pair, as its prompt asks: a path outside the paths the charge owns, or one
// of NAMED. A path the pair may change stops nobody, so the owned ones do not count, and neither does the status itself.
// Only an answer that names nothing of this gave up; in doubt it is a cause, and the charge goes back to the Lead at once.
function namesCause(ctx, text, owns, generated) {
  const { worktree, mainRoot } = repoPaths(ctx.cwd)
  const roots = [run.unitWorktree(mainRoot, ctx.id, TASK_ID), worktree, mainRoot]
  const wordOf = (raw) => {
    const word = pathWord(raw)
    const root = roots.find((dir) => word.startsWith(`${dir}/`))
    return root === undefined ? word : word.slice(root.length + 1)
  }
  const isPath = (word) => FILE_NAME.test(word) || word.split('/').length > 2 || (word.includes('/') && fs.existsSync(path.resolve(worktree, word)))
  const isOwned = (word) => (isPath(word) && ownsCover(word, owns, generated)) || owns.some((entry) => entry === word || entry.endsWith(`/${word}`))
  const isStatus = (word) => IMPLEMENTER_SCHEMA.properties.status.enum.includes(word)
  const words = text.split(/\s+/).map((raw) => ({ raw, word: wordOf(raw) })).filter(({ word }) => !isStatus(word) && !isOwned(word))
  return NAMED.test(words.map(({ raw }) => raw).join(' ')) || words.some(({ word }) => isPath(word))
}

// The next pair starts from offer only when both guards accept that patch. A refusal is named in
// reason, so the result can say why the earlier work was not carried over.
function settleCarry(ctx, offer, owns, generated = []) {
  if (!offer) return { apply: false }
  const decision = work.assessCarry(ctx.cwd, offer, owns, ctx.id, generated)
  if (decision.apply) return { apply: true }
  if (decision.empty) return { apply: false }
  return { apply: false, reason: decision.reason }
}

// The cause with which a loop that found no pair ends: a failed attempt outranks the dry test choose
// itself makes for its reason, and what is left is no-pair.
function endCause({ tried, decision }) {
  if (tried.some((entry) => entry.pair !== null)) return 'failed'
  return decision !== null && decision.reason.includes('is dry') ? 'dry' : 'no-pair'
}

// One launched harness call: writes the prompt, starts the call, waits with the injected wait, and
// reads its result. Returns { result } on a lane `ok`, else { cause, detail }. answered marks a BLOCKED the
// pair itself reported: the lane's own checks end a call as `blocked` too, and that is no answer of the pair.
async function harnessCall(ctx, { role, call, picked, prompt }) {
  const dir = path.join(ctx.runDir, 'lanes', call)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'prompt.md'), prompt)
  run.writeJson(path.join(dir, 'spawn.json'), { session: ctx.session, workflowRunId: null, agentIndex: null })
  const started = calls.start(ctx.cwd, ctx.id, call, { role, task: TASK_ID, model: picked.model, effort: picked.effort, digest: lanes.digest(prompt) })
  if (started.unavailable) return { cause: `unavailable: ${started.unavailable}`, detail: `unavailable: ${started.unavailable}` }
  const harness = ctx.config.harnesses[picked.harness]
  await ctx.wait(ctx.cwd, ctx.id, call, { maxSeconds: harness.timeouts[role] + WAIT_MARGIN_SECONDS })
  let done
  try {
    done = calls.result(ctx.cwd, ctx.id, call)
  } catch (err) {
    // The wait gave up on a call still running: end it before its work is salvaged or retried.
    try {
      calls.stop(ctx.cwd, ctx.id, call)
    } catch {
      // The failure is already the attempt's cause; a stop that breaks changes nothing.
    }
    return { cause: 'failed', detail: err.message }
  }
  if (done.status !== 'ok') return { cause: done.status, detail: done.detail || done.status }
  if (role === 'implementer' && done.result?.status === 'NEEDS_CONTEXT') return { cause: 'needs-context', detail: done.result.question || done.result.summary || 'needs-context' }
  if (role === 'implementer' && done.result?.status === 'BLOCKED') return { cause: 'blocked', answered: true, detail: done.result.question || done.result.summary || 'blocked' }
  return { result: done.result }
}

// The table and the reference of a choice that can only pick the pair with this id: the Claude pairs stay in the
// table because a reference is one of them, and the lowest is the reference, so no other pair is asked for its points.
function pinnedChoice(table, id) {
  const native = table.filter((pair) => pair.harness === pairs.NATIVE_HARNESS)
  const lowest = native.reduce((low, pair) => (pair.intelligence < low.intelligence ? pair : low))
  return { table: [...native, ...table.filter((pair) => pair.id === id)], reference: { model: lowest.model, effort: lowest.effort } }
}

// The one choice loop of the writer and of the reviewer: choose, log the choice, run the attempt on the
// pair chosen, and on a failure exclude that pair and choose again.
//
// An implementer loop may start with an offer (the patch of earlier work) and with a pinned pair: the first
// choice is made over that pair alone (the table keeps the Claude pairs, which a reference needs, and the
// lowest of them is the reference, so that only the pair's own quota and marks count). A pinned pair that
// cannot be chosen is dropped, and the loop goes on with the whole table; one that fails is excluded as any.
// findings is true when the prompt carries findings to fix.
//
// An implementer's BLOCKED or NEEDS_CONTEXT ends the loop, and the charge goes back to the Lead. The one exception is the
// first pair that gave up (leftNothing and namesCause): the charge passes on, once, to another model, because the same
// model gives up at its other efforts too (issue 403). A second one goes back to the Lead.
async function runLoop(ctx, { role, reference, authors = [], exclude: initialExclude, prompt, callName, owns = null, generated = [], offer: initialOffer = null, pinned: pinnedPair = null, findings = false }) {
  const exclude = [...initialExclude]
  const tried = []
  let callCount = 0
  let decision = null
  let lastDetail = null
  let offer = initialOffer // the newest non-empty patch a writer left, which the next pair may start from
  const route = role === 'implementer' ? ctx.deps.route : null
  let pinned = pinnedPair
  let passedOn = false // whether a pair of this loop gave up and the charge went on to the next
  try {
    for (;;) {
      const now = nowOf(ctx.deps)
      const latest = await lanePick.latestReadings(ctx.config, ctx.enabled, { dataDir: ctx.dataDir, now })
      const harnesses = lanePick.harnessViews(ctx.config, ctx.enabled, { dataDir: ctx.dataDir, now, latest })
      decision = null
      if (pinned !== null && !exclude.includes(pinned)) {
        const only = pinnedChoice(ctx.table, pinned)
        decision = superdelegation.choose({ pairs: only.table, reference: route ? reference : only.reference, route, harnesses, exclude, authors, nativeDiffers: false, role, lanes: ctx.config })
        if (!decision.picked) decision = null
      }
      pinned = null
      if (decision === null) decision = superdelegation.choose({ pairs: ctx.table, reference, route, harnesses, exclude, authors, nativeDiffers: role !== 'implementer', role, lanes: ctx.config })
      const call = callName(callCount + 1)
      lanes.appendLog(ctx.dataDir, null, {
        kind: 'choice',
        time: now,
        session: null,
        run: ctx.id,
        design: null,
        call,
        role,
        requested: decision.requested,
        ...(decision.route ? { route: decision.route } : {}),
        reference: decision.reference,
        picked: pickedOf(decision.picked),
        native: decision.native,
        reason: decision.reason,
        candidates: decision.candidates.map(({ id, outcome, why }) => ({ id, outcome, why })),
      })
      if (!decision.picked) break
      const picked = decision.picked
      callCount += 1
      const carry = role === 'implementer' ? settleCarry(ctx, offer, owns, generated) : { apply: false }
      if (role === 'implementer') work.armCarry(ctx.cwd, ctx.id, TASK_ID, carry.apply ? offer : null)
      const callPrompt = carry.apply
        ? `${prompt}\n\n${CONTINUATION_BLOCK}`
        : carry.reason
          ? `${prompt}\n\n${refusedCarryBlock(carry.reason, offer, findings)}`
          : prompt
      const outcome = await harnessCall(ctx, { role, call, picked, prompt: callPrompt })
      const started = outcome.result !== undefined || !String(outcome.cause || '').startsWith('unavailable')
      let continued = false
      let carryNote = carry.reason || null
      // A harness call that never reached its worktree did not start from the earlier work, even when the
      // prompt was going to tell it to. The receipt is what the worktree actually received.
      if (role === 'implementer' && carry.apply && started) {
        const applied = work.consumeCarryResult(ctx.cwd, ctx.id, TASK_ID)
        continued = applied === true
        if (applied === false) carryNote = work.CARRY_UNAPPLICABLE
      }
      if (outcome.result !== undefined) return { result: outcome.result, picked, reason: decision.reason, tried, callCount, continued, carry: carryNote }
      lastDetail = outcome.detail
      if (role === 'implementer') {
        const saved = salvagePatch(ctx, callCount)
        const gaveUp = outcome.answered === true && leftNothing(saved, continued ? offer : null) && !namesCause(ctx, outcome.detail, owns, generated)
        const cause = gaveUp ? 'gave-up' : outcome.cause
        // A tree left clean has no work to name: the patch file of that attempt is empty.
        const entry = { pair: picked.id, cause, patch: saved.patch && work.patchHasDiff(saved.patch) ? saved.patch : null, continued }
        if (gaveUp) entry.detail = outcome.detail
        if (carryNote) entry.carry = carryNote
        tried.push(entry)
        if ((outcome.cause === 'blocked' || outcome.cause === 'needs-context') && (!gaveUp || passedOn)) {
          return { status: 'blocked', cause, picked, question: outcome.detail, reason: outcome.detail, tried, callCount }
        }
        if (gaveUp) {
          // The offer stands: this pair added nothing to the earlier work, whatever it left in the tree.
          passedOn = true
          exclude.push(...ctx.table.filter((pair) => pair.model === picked.model).map((pair) => pair.id))
        } else {
          offer = offerAfter(saved, offer, continued)
        }
      } else {
        tried.push({ pair: picked.id, cause: outcome.cause })
      }
      exclude.push(picked.id)
    }
    return { cause: endCause({ tried, decision }), reason: lastDetail ?? decision?.reason ?? '', tried, callCount }
  } finally {
    // A start that refuses the attempt leaves the arm file. The loop then exits when the next
    // choice finds no pair, and a later caller must not find that file and apply it.
    if (role === 'implementer') work.armCarry(ctx.cwd, ctx.id, TASK_ID, null)
  }
}

// Runs fn with env laid over process.env, restoring what was there: the libraries the command
// composes (the lane table's path, the data directory, the runner a start spawns) read the
// process environment, and a test that calls the command in its own process passes its own.
async function withEnv(env, fn) {
  const previous = new Map()
  for (const [name, value] of Object.entries(env)) {
    previous.set(name, Object.hasOwn(process.env, name) ? process.env[name] : undefined)
    process.env[name] = value
  }
  try {
    return await fn()
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

async function delegateWithEnv(cwd, flags, deps) {
  const charge = checkFlags(cwd, flags)
  const env = deps.env ?? process.env
  const gate = superdelegation.enabled(env)
  if (!gate.on) return { status: 'off', reason: gate.reason }

  const briefFile = path.resolve(cwd, charge.brief)
  let briefText
  try {
    briefText = fs.readFileSync(briefFile, 'utf8')
  } catch {
    throw new Error(`cannot read brief: ${briefFile}`)
  }
  const tableFile = lanes.configPath()
  const config = lanes.loadConfig(tableFile)
  if (!config) throw new Error(`no lane table: ${tableFile}`)
  const table = pairs.loadPairs().pairs
  if (charge.pair !== null && !table.some((pair) => pair.id === charge.pair && pair.harness !== pairs.NATIVE_HARNESS)) throw usageError()
  const enabled = lanes.enabledHarnesses(env).filter((name) => ALLOWED_HARNESSES.includes(name))

  const paths = repoPaths(cwd)
  const branch = currentBranch(cwd)
  if (!branch) throw new Error('the integration worktree has a detached HEAD; check out the integration branch first')
  const base = head(cwd)
  const id = typeof deps.newRunId === 'function' ? deps.newRunId() : run.newRunId()
  run.assertRunId(id)
  run.ensureExcluded(paths.gitCommonDir)
  if (charge.task !== null) {
    run.writeJson(path.join(run.dataDir(env), 'lanes', 'links', `${id}.json`), {
      id: charge.task,
      session: charge.session,
      writtenAt: nowOf(deps),
    })
  }
  const runDir = run.runDir(paths.mainRoot, id)
  const briefPath = path.join(runDir, 'briefs', `${TASK_ID}.md`)
  fs.mkdirSync(path.dirname(briefPath), { recursive: true })
  fs.writeFileSync(briefPath, briefText)
  // The carry guard only takes a patch from the run's own patches folder, so the earlier work is copied there.
  let offered = null
  if (charge.carry !== null) {
    offered = path.join(runDir, 'patches', `${TASK_ID}-carry.patch`)
    fs.mkdirSync(path.dirname(offered), { recursive: true })
    fs.copyFileSync(charge.carry, offered)
  }
  const generated = readGenerated(paths.worktree)
  const laneArgs = superdelegation.runArgs(config, table, { installed: (name, harness) => lanes.commandInstalled(harness.command, env), enabled })
  run.writeJson(path.join(runDir, 'graph.json'), {
    runId: id,
    binDir: path.join(__dirname, '..', 'bin'),
    repoRoot: paths.mainRoot,
    runDir,
    plan: null,
    spec: null,
    integration: { branch, worktree: paths.worktree, base, firstBase: base, watched: false },
    testCommand: charge.tests ?? 'true',
    ladder: { haiku: 2, sonnet: 2, opus: 1 },
    maxAgents: 1,
    waves: [[TASK_ID]],
    tasks: {
      [TASK_ID]: {
        number: 1,
        title: 'delegate',
        tier: charge.model,
        tierReason: 'delegate',
        effort: charge.effort,
        review: 'high',
        area: 'delegate',
        owns: charge.owns,
        generated,
        dependsOn: [],
        brief: briefPath,
      },
    },
    lanes: laneArgs,
  })
  run.writeJson(path.join(runDir, 'state.json'), {
    runId: id,
    status: 'compiled',
    plan: null,
    compiledAt: new Date(nowOf(deps)).toISOString(),
    launches: 1,
    session: charge.session ?? null,
  })

  const ctx = {
    cwd,
    id,
    runDir,
    config,
    table,
    enabled,
    dataDir: run.dataDir(env),
    session: charge.session,
    deps,
    wait: deps.wait ?? calls.wait,
  }

  // A command that is killed (the session ends, the Lead stops it) takes its calls with it: a runner is detached, and would go
  // on spending the other plan's quota with nobody to read what it writes.
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP']
  const endCalls = () => {
    try {
      calls.stop(cwd, id)
    } catch {
      // Nothing left to stop.
    }
    process.exit(143)
  }
  for (const signal of signals) process.once(signal, endCalls)
  try {
    const written = await runLoop(ctx, {
      role: 'implementer',
      reference: { model: charge.model, effort: charge.effort },
      // The pairs that ran out of time lately stay out, as they do for the launch that announced this run's pair.
      exclude: slowPairIds(ctx.dataDir, table, nowOf(deps)),
      prompt: implementerPrompt(briefText, charge),
      owns: charge.owns,
      generated,
      offer: offered,
      pinned: charge.pair,
      findings: charge.findings !== null,
      callName: (callIndex) => `${TASK_ID}-${callIndex}-implement`,
    })
    if (written.result === undefined) {
      if (written.status === 'blocked') {
        const result = { status: 'blocked', id, run: id, pair: pairOf(written.picked), cause: written.cause, question: written.question, reason: written.reason, tried: written.tried }
        lanes.appendLog(ctx.dataDir, charge.session, { kind: 'delegate', time: nowOf(deps), session: charge.session, run: id, id, status: 'blocked', cause: written.cause, tried: written.tried })
        return result
      }
      const result = { status: 'no-candidate', id, run: id, cause: written.cause, reason: written.reason, tried: written.tried }
      lanes.appendLog(ctx.dataDir, charge.session, { kind: 'delegate', time: nowOf(deps), session: charge.session, run: id, id, status: 'no-candidate', cause: written.cause, tried: written.tried })
      return result
    }

    const implementer = written.result
    const worktree = run.unitWorktree(paths.mainRoot, id, TASK_ID)
    const unitBranch = run.unitBranch(id, TASK_ID)
    // The implementer call already ran reattachDetached before its Owns check. This loop returns a
    // result only when that call's status is ok, so a detached HEAD off the branch never arrives here:
    // it is a failed attempt, and its reason is already `written.reason`.
    const tests = charge.tests === null ? null : runTests(worktree, charge.tests)
    const reviewed = await runLoop(ctx, {
      role: 'reviewer',
      reference: reviewerReference(charge.model),
      exclude: [written.picked.id],
      authors: deps.route ? [written.picked.family] : [],
      prompt: reviewerPrompt({ implementer, tests }),
      callName: (callIndex) => `${TASK_ID}-review-${callIndex}`,
    })
    const review =
      reviewed.result !== undefined
        ? { status: 'done', pair: pairOf(reviewed.picked), verdict: reviewed.result.verdict, findings: reviewed.result.findings, summary: reviewed.result.summary }
        : reviewed.callCount === 0
          ? { status: 'none', cause: reviewed.cause }
          : { status: 'no-verdict', tried: reviewed.tried }
    return {
      status: 'done',
      id,
      run: id,
      branch: unitBranch,
      worktree,
      base,
      head: typeof implementer.head === 'string' && implementer.head !== '' ? implementer.head : git(['rev-parse', unitBranch], paths.mainRoot).stdout,
      pair: pairOf(written.picked),
      reason: written.reason,
      summary: implementer.summary,
      implementer: { status: implementer.status, tests: implementer.tests, concerns: implementer.concerns, question: implementer.question },
      tests,
      review,
      tried: written.tried,
      continued: written.continued === true,
      ...(written.carry ? { carry: written.carry } : {}),
      merge: `aether-wt merge ${id} ${TASK_ID}`,
    }
  } finally {
    for (const signal of signals) process.off(signal, endCalls)
  }
}

// The delegate command: flags are the bin's --name values by name; deps carries the environment,
// the clock, the run id, the wait and the pid check a test replaces. Off, done and no-candidate
// all come back as a result; a bad usage throws, for the bin to print as { error }.
function delegateCommand(cwd, flags, deps = {}) {
  return withEnv(deps.env ?? {}, () => delegateWithEnv(cwd, flags, deps))
}

module.exports = { ALLOWED_HARNESSES, DELEGATE_USAGE, reviewerReference, isOwnsEntry, namesCause, delegateCommand }
