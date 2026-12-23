// Aether delegate ladder, the mod's side (spec 013). register.js calls it from three hooks of an Aether session:
// tool.call of Agent, agent.spawn and turn.step. It never imports lib/: it talks to bin/aether-delegate through
// $.process.run, one JSON line per verb, and the wait loop of a delegate outside Claude Code is delegate-wait.mjs.
//
// tool.call: an Agent call whose subagent_type is not aether:* is written to <data dir>/delegates/in/ and given to
// `aether-delegate begin`. The plan that comes back fixes the model and the effort of the call (the step of the ladder
// is the system's, never the Lead's) and may rewrite its prompt (a correction on Claude carries the findings) and put an
// isolation on it. Its notes are added to the call's result, for the Lead. A plan with `external` names a delegate that
// runs on another harness; a plan with `answerOf` names a delegate that runs on Claude. The call is
// remembered by its final prompt with either.
//
// agent.spawn and turn.step: the spawn binds the agent to the call by its prompt. The first step of an `external`
// delegate is the whole delegate: `aether-delegate start` launches it, waitSteps waits for it, and a text event, a
// heartbeat, goes out after every wait that did not end, because the engine kills an agent whose step emits nothing for
// 600 s (Task 17 measured it). The delegate's text is the agent's answer, with no model request. A `blocked` end
// of an external delegate is handed straight to the Lead as the answer with no rescue, and a `paused` end (the quota
// brake stopped the run) is answered with the pause and the relaunch, likewise with no rescue and no Claude agent.
// Any other external failure is left to the model, at the model of the plan, which is already the one of the step;
// the model's step that ends the turn then yields one line naming the attempt that did not deliver, as a text chunk
// before its stop. Every later step of an
// `external` agent and every step of an `answerOf` agent goes through the model unchanged, and the last one records
// its end with `aether-delegate answer`: read-only answers are checked by `verdict` (R6). When the answer cannot be
// recorded, the Lead is told on the answer it gets. The record is run again only when nothing could have been written
// (the answer file, or a start of the bin that never happened), so no answer is ever sent twice.
//
// A skipped `begin` (`skip: true`) leaves the call as the Lead made it. A `begin` that times out denies the call: it does
// not run outside the ladder, and the Lead is asked to launch the task again. A failed `begin` (an exception, a non-zero
// exit, a line that is not JSON) keeps the Lead's model if named or falls back to `haiku`, adds a note for the Lead, and
// leaves a trace through ctx.fault (fault-trace.mjs), which the caller may not give. Other failures of the mod leave
// the call as the Lead made it and trace through ctx.fault.
//
// The `$` the methods take is the three calls the mod makes ($.clock.now, $.fs.write, $.process.run): the engine loads a
// hooks module only when $ goes to functions declared at the top of its files, so register.js hands a method an object
// of those calls, spelled there, and never $ itself. No model is asked here.

import { waitSteps, heartbeatText } from './delegate-wait.mjs'
import { retryTransient } from './fault-trace.mjs'

const DELEGATE_BIN = 'aether-delegate'
// begin may ask for the quota of a pair before it answers.
const BEGIN_TIMEOUT_MS = 25000
// start launches the run in a process of its own and returns at once.
const START_TIMEOUT_MS = 15000
// answer appends a line to the log and, for a read-only task, checks the work and writes its verdict: it takes the log's
// lock twice, waiting up to 10 s each time (delegate-log.js LOCK_OPTIONS), and reads git. A shorter limit kills a run
// that was about to succeed. The log keeps the text up to its own limit (delegate-log.js MAX_TEXT).
const ANSWER_TIMEOUT_MS = 30000
// The line the Lead gets when the answer could not be recorded.
const ANSWER_WRITE_FAILED = 'Aether: the answer of this delegate could not be recorded (write-failed); aether-delegate verdict finds no answer for this attempt.'
// The line it gets when the record ran out of time: the bin was stopped, and the line may or may not be in the log.
const ANSWER_UNCONFIRMED = `Aether: recording the answer of this delegate did not finish in ${ANSWER_TIMEOUT_MS / 1000} s (handler-timeout); it may or may not be recorded, so check with aether-delegate verdict.`
// The deny of a call whose begin ran out of time: the Agent call does not run outside the ladder.
const BEGIN_TIMEOUT_DENY = `aether-delegate begin did not finish in ${BEGIN_TIMEOUT_MS / 1000} s under load; launch the same task again.`
// The Agent call's fields the plan reads; only the defined ones are written.
const EVENT_FIELDS = ['subagent_type', 'description', 'prompt', 'model', 'effort', 'run_in_background', 'isolation']

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = (value) => typeof value === 'string' && value !== ''

// The last line of a bin's output, parsed: an object, or an error.
function lastJsonLine(stdout) {
  const lines = typeof stdout === 'string' ? stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '') : []
  if (lines.length === 0) throw new Error(`${DELEGATE_BIN} printed nothing`)
  const value = JSON.parse(lines[lines.length - 1])
  if (!isObject(value)) throw new Error(`${DELEGATE_BIN} printed no JSON object`)
  return value
}

// The process of one verb. It rejects only when the process did not run to an end: it never started, or it was stopped.
const runBin = ($, ctx, args, timeoutMs) => $.process.run(['node', `${ctx.root}/bin/${DELEGATE_BIN}`, ...args], { timeoutMs })

// The line the verb's run printed, or an error when it failed.
function lineOf(out, verb) {
  if (!out || out.exitCode !== 0) throw new Error(`${DELEGATE_BIN} ${verb} exited ${out ? out.exitCode : 'without a result'}`)
  return lastJsonLine(out.stdout)
}

const delegate = async ($, ctx, args, timeoutMs) => lineOf(await runBin($, ctx, args, timeoutMs), args[0])

// What a plan puts on the call, or null when it puts nothing: the model and effort of the step, and the prompt and
// isolation when the plan carries them.
function rewriteOf(plan) {
  const args = plan.args
  if (!isObject(args) || !isText(args.model) || !isText(args.effort)) return null
  const rewrite = { model: args.model, effort: args.effort }
  if (isText(args.prompt)) rewrite.prompt = args.prompt
  if (isText(args.isolation)) rewrite.isolation = args.isolation
  return rewrite
}

// The answer text goes to a JSON file under delegates/answers/, which answer reads with --input: a command line has a
// size limit, and a text that starts with -- would be read as a flag.
let answersWritten = 0
async function answerFileOf($, ctx, text) {
  answersWritten += 1
  const file = `${ctx.dataDir}/delegates/answers/${await $.clock.now()}-${answersWritten}.json`
  const body = JSON.stringify({ text })
  // The file is written whole, so writing it again is safe.
  await retryTransient(() => $.fs.write(file, body))
  return file
}

const notesOf = (plan) => (Array.isArray(plan.notes) ? plan.notes.filter(isText) : [])

const nowOf = ($) => Promise.resolve().then(() => $.clock.now()).then((t) => (Number.isFinite(t) ? t : null), () => null)

// Whether a failed call ran out of its time: the engine says it was still running, or it took the whole limit.
const ranOutOfTime = (err, began, ended, limitMs) =>
  /still running after/.test(String(err && err.message)) || (began !== null && ended !== null && ended - began >= limitMs)

// Records the end of a delegate on Claude, its answer in a file: null when it was recorded, else { cls, thrown } for the
// fault. The bin is run again only when its process never started (a transient code); a timeout or a failed run is not
// repeated, since the line may be in the log already. `route.recorded` tells the second end of an editing attempt, which
// the log keeps only once, from a write that failed: the bin answers both with recorded: false.
async function recordAnswer($, ctx, answerOf, route, result) {
  let began = null
  try {
    const file = await answerFileOf($, ctx, result.answer)
    const args = [
      'answer',
      '--session',
      ctx.session,
      // Pass every non-empty stop reason (`end_turn` included) so only an answer
      // with a truly unknown stop reason is held pending; spaces become underscores
      // (the CLI takes one token).
      ...(result.stopReason !== '' ? ['--stop-reason', result.stopReason.replace(/\s+/g, '_')] : []),
      '--task',
      answerOf.task,
      '--attempt',
      String(answerOf.attempt),
      '--input',
      file,
    ]
    began = await nowOf($)
    // Only the start of the process is run again: what it printed is read once, whatever it says.
    const written = lineOf(await retryTransient(() => runBin($, ctx, args, ANSWER_TIMEOUT_MS), { spawn: true }), 'answer')
    if (written.recorded === true) {
      if (route !== null) route.recorded = true
      return null
    }
    // An editing attempt's `ended` line is written once: a later end of the same attempt has nothing to write.
    if (route !== null && route.edits && route.recorded) return null
    return { cls: 'write-failed' }
  } catch (err) {
    const timedOut = began !== null && ranOutOfTime(err, began, await nowOf($), ANSWER_TIMEOUT_MS)
    return { cls: timedOut ? 'handler-timeout' : 'write-failed', thrown: err }
  }
}

function beginFailureNote(failClass, model) {
  const why = failClass === 'handler-timeout' ? 'timed out' : 'failed'
  return `Aether could not register this delegate task because begin ${why}; the call ran as a plain agent on ${model}, outside the ladder; there is no task to judge with aether-delegate, and its result carries no checks.`
}

// The external pair of an external plan, from plan.external.pair ({ harness, model, effort }, as lib/delegate-task.js
// writes it). Null when the plan holds none.
function pairOf(external) {
  const pair = external.pair
  return isObject(pair) && isText(pair.harness) && isText(pair.model) && isText(pair.effort)
    ? { harness: pair.harness, model: pair.model, effort: pair.effort }
    : null
}

// The Claude model and effort a plan runs the step on, or null.
function claudeOf(plan) {
  const args = plan.args
  return isObject(args) && isText(args.model) && isText(args.effort) ? { model: args.model, effort: args.effort } : null
}

// The end of an external attempt that did not deliver: its status and its reason, each one line, and the pairs that ran it
// as the wait gives them. A wait that gives no status is "failed"; an ok end with no text is an "empty answer".
function endOf(done) {
  if (!isObject(done)) return { status: 'failed', reason: '' }
  const reason = isText(done.reason) ? done.reason.replace(/\s+/g, ' ').trim() : ''
  if (done.ok === true) return { status: 'empty answer', reason, ran: done.ran }
  return { status: isText(done.status) ? done.status : 'failed', reason, ran: done.ran }
}

// The end of an attempt whose start failed or threw, before any wait.
const START_FAILED = { status: 'start failed', reason: '' }

// The external pairs that ran an attempt, in order, each as `harness model effort`. The run chooses its pair again, so the
// pair of the plan is only the one the call was launched on (issue 403): it stands for an end that names no pairs, as that
// of a run that died. `ran` holds pair ids, `harness/model@effort`.
function ranOf(route, done) {
  if (Array.isArray(done.ran)) return done.ran.filter(isText).map((id) => id.replace('/', ' ').replace(/@(?=[^@]*$)/, ' '))
  return route.pair ? [`${route.pair.harness} ${route.pair.model} ${route.pair.effort}`] : []
}

// The line a rescued attempt puts first on its answer: the external pairs that did not deliver, why, and the Claude model
// and effort the task ran on instead. A part that neither the end nor the route holds is left out, never guessed.
function rescueLine(route, end) {
  const ran = ranOf(route, end)
  const pair = ran.length > 0 ? ` on ${ran.join(', then ')}` : ''
  const detail = end.reason !== '' ? `${end.status}: ${end.reason}` : end.status
  const claude = route.claude ? ` ${route.claude.model} ${route.claude.effort}` : ''
  return `Aether: the external attempt${pair} did not deliver (${detail}); this task ran on Claude${claude} instead.`
}

// The answer handed to the Lead when an external delegate returns BLOCKED or NEEDS_CONTEXT: the pair that answered, the
// pairs that tried the task before it, if any, and that no Claude agent did, followed by the delegate's text (its question
// and any salvaged patch path).
function blockedText(route, done) {
  const ran = ranOf(route, done)
  const pair = ran.length > 0 ? ` on ${ran[ran.length - 1]}` : ''
  const others = ran.length > 1 ? `${ran.slice(0, -1).join(', then ')} tried it before, and no Claude agent did` : 'no other pair and no Claude agent tried it'
  const head = `Aether: the external delegate${pair} answered BLOCKED; ${others}.`
  const body = typeof done.text === 'string' && done.text.trim() !== '' ? done.text : isText(done.reason) ? done.reason : ''
  return body !== '' ? `${head}\n\n${body}` : head
}

// The answer handed to the Lead when the quota brake paused the task's run: one line saying the task was paused and is
// relaunched with the same AETHER-TASK after the reset. No Claude agent runs: rescuing on Claude during the pause would
// spend the very windows the brake protects, and nothing is recorded, so the ladder does not climb.
function pausedText(route, done) {
  const reason = isText(done.reason) ? done.reason.replace(/\s+/g, ' ').trim() : ''
  const head = `Aether: the external delegate task ${route.id} was paused by the quota brake and is relaunched with the same AETHER-TASK after the reset.`
  return reason !== '' ? `${head} ${reason}` : head
}

// The delegate of an external harness: the whole first step of its agent. Yields a heartbeat after every wait that did
// not end, before it waits again, and the delegate's text as the answer when it delivers; any other end is the model's,
// which records the end of the attempt like any step on Claude (answerOf: { task, attempt }). A failed attempt leaves
// its line on the route, for the model's step that ends the turn. `seen` is the step's block record (see runAnswering).
async function* runExternal($, e, next, ctx, route, answerOf, seen) {
  const external = route.external
  let delivered = null
  let end = START_FAILED
  try {
    const started = await delegate($, ctx, ['start', '--id', external.id, '--session', ctx.session], START_TIMEOUT_MS)
    if (started.blocked === true) {
      delivered = 'Aether: BLOCKED. The previous runner could not be verified as stopped. Check it before relaunching this task.'
    } else if (started.started === true || started.alive === true) {
      end = { status: 'failed', reason: '' }
      const steps = waitSteps($, { root: ctx.root, id: external.id, session: ctx.session })
      for (;;) {
        const step = await steps.next()
        if (step.done) {
          const done = step.value
          if (done && done.ok === true && typeof done.text === 'string' && done.text.trim() !== '') delivered = done.text
          else if (done && done.status === 'blocked') delivered = blockedText(route, done)
          else if (done && done.status === 'paused') delivered = pausedText(route, done)
          else end = endOf(done)
          break
        }
        seen.top = Math.max(seen.top, 0)
        yield { kind: 'text', index: 0, text: heartbeatText(step.value.waitedMs) }
      }
    }
  } catch (err) {
    ctx.fault?.('delegate.step', 'handler-threw', err)
    delivered = null
  }
  if (delivered === null) {
    route.rescue = rescueLine(route, end)
    return yield* runAnswering($, e, next, ctx, answerOf, route, seen)
  }
  yield { kind: 'text', index: 0, text: delivered }
  yield { kind: 'stop', stopReason: 'end_turn', usage: null }
  return { turnId: e.turnId, index: e.index, answer: delivered, toolUses: [], stopReason: 'end_turn', usage: null }
}

// A stop chunk that ends the agent's turn: the response's stop reason is known and is not a tool call.
const isEndingStop = (chunk) => isObject(chunk) && chunk.kind === 'stop' && typeof chunk.stopReason === 'string' && chunk.stopReason !== 'tool_use'

// One step of a delegate on Claude: the model's chunks, unchanged, up to the stop. When the step ends the agent's turn,
// its answer is sent for recording. A failed record never changes the step. On a route that was rescued from an external
// attempt, the step that ends the turn yields the route's line once, as a text chunk in a content block of its own, just
// before its stop chunk; the step's answer ends with the same line. The record keeps the model's own answer. `seen` is
// the step's block record: the highest content block index it has yielded (a heartbeat is block 0), so the line takes
// the block after it.
async function* runAnswering($, e, next, ctx, answerOf, route = null, seen = { top: -1 }) {
  const stream = next(e)
  let result
  let line = null
  let endingStop = null
  let finished = false
  try {
    for (;;) {
      const item = await stream.next()
      if (item.done) {
        result = item.value
        finished = true
        break
      }
      const chunk = item.value
      if (isObject(chunk) && typeof chunk.index === 'number') seen.top = Math.max(seen.top, chunk.index)
      if (isEndingStop(chunk)) {
        if (route !== null && route.rescue !== null) {
          line = route.rescue
          route.rescue = null
          seen.top += 1
          yield { kind: 'text', index: seen.top, text: line }
        }
        // Hold the ending stop until after answer recording so its notice can be yielded as a text chunk before it.
        endingStop = chunk
        continue
      }
      yield chunk
    }
  } catch (err) {
    // The provider may emit its stop and then fail while returning the final
    // result. Preserve that chunk, propagate the error and record no answer.
    if (endingStop !== null) yield endingStop
    throw err
  } finally {
    // A consumer that stops early closes the model's stream too, as yield* would.
    if (!finished) await stream.return?.()
  }
  let notice = null
  if (answerOf !== null && isObject(result) && typeof result.stopReason === 'string' && result.stopReason !== 'tool_use' && typeof result.answer === 'string') {
    const failure = await recordAnswer($, ctx, answerOf, route, result)
    if (failure !== null) {
      // A fault with nothing thrown has no kind, so none is passed for it.
      ctx.fault?.('delegate.answer', failure.cls, ...('thrown' in failure ? [failure.thrown] : []))
      // The notice tells the Lead on the answer it gets, before it judges the attempt.
      notice = failure.cls === 'handler-timeout' ? ANSWER_UNCONFIRMED : ANSWER_WRITE_FAILED
    }
  }
  if (notice !== null) {
    seen.top += 1
    yield { kind: 'text', index: seen.top, text: notice }
  }
  if (endingStop !== null) yield endingStop
  const extra = [line, notice].filter((text) => text !== null)
  if (extra.length === 0) return result
  const body = typeof result.answer === 'string' ? result.answer : ''
  return { ...result, answer: [body, ...extra].filter((text) => text !== '').join('\n\n') }
}

export function createDelegates() {
  let written = 0
  // prompt → the { id, external, answerOf } of the calls that carry it, oldest first, until their spawn binds them.
  const byPrompt = new Map()
  // agent id → its { id, attempt, external, answerOf }; only the agents that have a first step to run or a last answer to record.
  const byAgent = new Map()

  // Only a call with something to do at its agent is remembered. A task has one attempt at a time: a record of the same
  // task under the same prompt that no spawn took is an earlier call, and the new one replaces it.
  function remember(prompt, plan) {
    const external = isObject(plan.external) && isText(plan.external.id) ? plan.external : null
    const answerOf = isObject(plan.answerOf) && isText(plan.answerOf.task) ? plan.answerOf : null
    if (typeof prompt !== 'string' || !isText(plan.id) || (external === null && answerOf === null)) return null
    // An editing task works in a worktree: the plan puts that isolation on the call, or names it on the external run.
    const edits = external?.edits === true || (isObject(plan.args) && plan.args.isolation === 'worktree')
    // pair and claude name the attempt for its rescue line; rescue is the line still to put on the route's answer;
    // recorded says that the end of the attempt was written once (recordAnswer).
    const routed = { id: plan.id, attempt: plan.attempt, external, answerOf, pair: external === null ? null : pairOf(external), claude: claudeOf(plan), rescue: null, edits, recorded: false }
    const waiting = (byPrompt.get(prompt) ?? []).filter((other) => other.id !== routed.id)
    waiting.push(routed)
    byPrompt.set(prompt, waiting)
    return routed
  }

  function forget(prompt, routed) {
    if (routed === null) return
    const waiting = byPrompt.get(prompt)
    if (!waiting) return
    const at = waiting.indexOf(routed)
    if (at !== -1) waiting.splice(at, 1)
    if (waiting.length === 0) byPrompt.delete(prompt)
  }

  return {
    async toolCall($, e, next, ctx) {
      if (!isObject(e) || (typeof e.subagent_type === 'string' && e.subagent_type.startsWith('aether:'))) return next(e)
      let plan = null
      let failClass = null
      let began = null
      try {
        const input = {}
        for (const key of EVENT_FIELDS) if (e[key] !== undefined) input[key] = e[key]
        written += 1
        const inputFile = `${ctx.dataDir}/delegates/in/${await $.clock.now()}-${written}.json`
        await $.fs.write(inputFile, JSON.stringify(input))
        began = await nowOf($)
        const begun = await delegate($, ctx, ['begin', '--session', ctx.session, '--input', inputFile], BEGIN_TIMEOUT_MS)
        plan = begun.skip === true ? null : begun
      } catch (err) {
        const timedOut = ranOutOfTime(err, began, await nowOf($), BEGIN_TIMEOUT_MS)
        failClass = timedOut ? 'handler-timeout' : 'handler-threw'
        ctx.fault?.('delegate.begin', failClass, err)
        plan = null
      }
      if (failClass === 'handler-timeout') return { deny: BEGIN_TIMEOUT_DENY }
      if (plan === null && failClass === null) return next(e)
      if (plan !== null && typeof plan.deny === 'string' && plan.deny !== '') return { deny: plan.deny }
      const rewrite = plan !== null ? rewriteOf(plan) : null
      const call = plan !== null ? (rewrite ? { ...e, ...rewrite } : e) : (isText(e.model) ? e : { ...e, model: 'haiku' })
      const routed = plan !== null ? remember(call.prompt, plan) : null
      const notes = plan !== null ? notesOf(plan) : [beginFailureNote(failClass, call.model)]
      let result
      try {
        result = await next(call)
      } catch (err) {
        forget(call.prompt, routed)
        throw err
      }
      // A refused call spawns nothing and carries no context.
      if (!isObject(result) || result.deny !== undefined) {
        forget(call.prompt, routed)
        return result
      }
      if (notes.length === 0) return result
      return { ...result, context: [...(Array.isArray(result.context) ? result.context : []), ...notes] }
    },

    // The agent that spawned for a call the mod remembered: the call is found by its prompt.
    bind($, e, agentId, ctx) {
      try {
        if (!isObject(e) || typeof e.prompt !== 'string' || !isText(agentId)) return
        const waiting = byPrompt.get(e.prompt)
        if (!waiting) return
        const routed = waiting.shift()
        if (waiting.length === 0) byPrompt.delete(e.prompt)
        if (routed) {
          byAgent.set(agentId, routed)
          return { task: routed.id, attempt: routed.attempt }
        }
      } catch (err) {
        ctx.fault?.('delegate.bind', 'handler-threw', err)
        // The agent runs as it was going to.
      }
    },

    has(agentId) {
      return isText(agentId) && byAgent.has(agentId)
    },

    async *step($, e, next, ctx) {
      const routed = isObject(e) && isText(e.agentId) ? byAgent.get(e.agentId) : undefined
      if (!routed) return yield* next(e)
      // A rescued external route records its end on the model's last step, as a Claude route does.
      const answerOf = routed.external === null ? routed.answerOf : { task: routed.id, attempt: routed.attempt }
      // The highest content block this step has yielded, so a rescue line takes the block after it.
      const seen = { top: -1 }
      // The delegate runs once, and only as the first step of its agent; the route stays for the later steps.
      if (routed.external !== null && e.index === 0) return yield* runExternal($, e, next, ctx, routed, answerOf, seen)
      return yield* runAnswering($, e, next, ctx, answerOf, routed, seen)
    },

    // Nothing runs in the background any more; the method stays so that its callers do not change.
    async drain() {},
  }
}
