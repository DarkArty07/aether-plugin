'use strict'

// Dispatches and executes lane CLI commands for superdelegation and external harnesses.
// Called by bin/aether-lane to handle status, start, wait, result, pick, and seats.
// Family: lane.

// aether-lane status <run> [--refresh]   (the quota view of each group of every enabled harness, a disabled harness by its
//   command alone, and the dry marks; it never refreshes by itself: --refresh, which no workflow sends any more, first
//   renews grok's and muse's readings when they are stale, and says how, as refreshed and refreshMethod)
// aether-lane start <run> <call> --role <role> --model <lane model> --effort <effort> --digest <digest> [--task <task>]
// aether-lane wait <run> <call> [--max <seconds>]
// aether-lane result <run> <call>
// aether-lane stop <run> [<call>]
// aether-lane pick <run> <call> --role <implementer|supervisor|reviewer> --model <haiku|sonnet|opus> --effort <low|medium|high|xhigh|max>
//   [--exclude <id>[,<id>...]] [--author <family>]   (superdelegation: the pair for a call, from the points of its native
//   reference pair and the quotas of the enabled harnesses; logs the choice and starts nothing)
// aether-lane took <run> <call> --by <native|harness:model> --cause <chosen|no-candidate|failed>
//   (logs who ran the call and why)
// aether-lane delegate --brief <file> --model <haiku|sonnet|opus> --effort <low|medium|high|xhigh|max> --owns <glob>[,<glob>...] [--tests <command>] [--pair <pair id>] [--carry <patch file>] [--findings <file>] [--session <id>]
//   (no run: a loose editing charge on an external pair, in its own one-unit run; prints its result, merges nothing)
// aether-lane pause --seconds <1 to 120>   (no run: waits, so that the workflow can time its agents)
// aether-lane quota [<harness>...] [--refresh] [--json]   (no run: each harness's quota as text, or as JSON;
//   --refresh first asks grok over ACP for a new reading, and opens its UI for a few seconds, with no prompt,
//   only if that gives none; and muse over one minimal exec call)
// aether-lane seat <judge|writer|examiner> --session <id> [--author <model>] [--exclude <id>[,<id>...]] [--feature specs/NNN-<topic>] [--cwd <dir>]
//   (the message on stdin; exit 0 an external answer, 3 the native agent takes the round, 4 the external round
//   failed and was undone, 1 the command broke)
// aether-lane seat-start <judge|writer|examiner> --session <id> [--author <model>] --feature specs/NNN-<topic> [--doc <spec|plan>]
//   --superdelegation <on|off> --harnesses <h1,h2> [--exclude <id>[,<id>...]] --digest <digest>
//   (the same round as seat, in the background: the message is the file the mod saved at <checkout>/.aether/tmp/seats/<session>/message.md,
//   and the options come in flags because the mod's bins have none of the session's exports; prints { started, id },
//   or { unavailable: message | digest } when the file is missing or is not the one the digest names)
// aether-lane seat-wait <id> [--max <seconds>]   (the round's { done, exitCode, value }, with seat's exit and answer as
//   exitCode and value, or { done: false } when it still runs after --max seconds, by default 540)
// aether-lane seat-stop <id>   (ends the round, its harness and its worktree; prints { stopped })
// aether-lane billing-clear <harness>   (no run: removes the billing mark of a harness whose owner has paid again, and says
//   what it removed; the harness's pairs are chosen again at the next call; billing-refusal.js)
// aether-lane _runner <run> <call>   (internal: the detached runner that start launches)
// aether-lane _seat <id>   (internal: the detached runner that seat-start launches)

const calls = require('./lane-calls.js')
const seats = require('./seats.js')
const seatCalls = require('./seat-calls.js')
const quota = require('./lane-quota.js')
const pick = require('./lane-pick.js')
const delegate = require('./lane-delegate.js')
const laneMarks = require('./lane-marks.js')
const run = require('./run.js')

// Each command's usage. <run>, and <call> where it is not in brackets, are required.
const COMMANDS = {
  status: 'status <run> [--refresh]',
  start: 'start <run> <call> --role <role> --model <lane model> --effort <effort> --digest <digest> [--task <task>]',
  wait: 'wait <run> <call> [--max <seconds>]',
  result: 'result <run> <call>',
  stop: 'stop <run> [<call>]',
  pick: 'pick <run> <call> --role <role> --model <haiku|sonnet|opus> --effort <effort> [--exclude <id>[,<id>...]] [--author <family>]',
  took: 'took <run> <call> --by <native|harness:model> --cause <chosen|no-candidate|failed>',
}
const PAUSE_USAGE = 'pause --seconds <1 to 120>'
const BILLING_CLEAR_USAGE = 'billing-clear <harness>'
const USAGE = `usage: aether-lane ${[...Object.values(COMMANDS), delegate.DELEGATE_USAGE, PAUSE_USAGE, quota.USAGE, BILLING_CLEAR_USAGE].join(' | ')} | ${seats.USAGE.replace('usage: aether-lane ', '')} | ${Object.values(seatCalls.COMMANDS).join(' | ')}`

// Throws the command's own usage when an argument it requires is missing.
function requireArgs(verb, runId, call) {
  const needsCall = COMMANDS[verb].split(' ').includes('<call>')
  if (runId === undefined || (needsCall && call === undefined)) throw new Error(`usage: aether-lane ${COMMANDS[verb]}`)
}

// The value after each --name in args, keyed by name.
function flags(args) {
  const parsed = {}
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
    if (i + 1 >= args.length) throw new Error(`${arg} needs a value`)
    parsed[arg.slice(2)] = args[++i]
  }
  return parsed
}

// Whether status was asked to refresh. --refresh, once, is the only argument it takes after the run.
function wantsRefresh(args) {
  if (args.length === 0) return false
  if (args.length === 1 && args[0] === '--refresh') return true
  throw new Error(`usage: aether-lane ${COMMANDS.status}`)
}

// The view of status, with each harness the quota step refreshed marked as such. The reading the refresh took is the
// harness's reading in the view, so that grok's answer over ACP does not depend on a line in its log.
async function statusCommand(cwd, runId, args) {
  const refresh = wantsRefresh(args)
  const refreshed = refresh ? await calls.refreshStale(cwd, runId) : {}
  const latest = Object.fromEntries(Object.entries(refreshed).map(([name, done]) => [name, done.reading]))
  const view = calls.status(cwd, runId, { latest })
  for (const [name, done] of Object.entries(refreshed)) {
    if (Object.hasOwn(view.harnesses, name)) Object.assign(view.harnesses[name], { refreshed: done.refreshed, refreshMethod: done.method })
  }
  return view
}

function maxSeconds(value) {
  if (value === undefined) return null
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('--max needs a number of seconds')
  return seconds
}

// seat-wait and seat-stop, which take the round's id and, for wait, --max.
function seatRoundCommand(verb, cwd, [id, ...rest]) {
  const name = verb.slice('seat-'.length)
  if (id === undefined) throw new Error(`usage: aether-lane ${seatCalls.COMMANDS[name]}`)
  if (name === 'stop') return seatCalls.stop(cwd, id)
  return seatCalls.wait(cwd, id, { maxSeconds: maxSeconds(flags(rest).max) })
}

// The billing mark of a harness, removed: what it said, or that there was none (billing-refusal.js).
function billingClearCommand(args, env) {
  if (args.length !== 1 || args[0].startsWith('-')) throw new Error(`usage: aether-lane ${BILLING_CLEAR_USAGE}`)
  const [harness] = args
  let removed = null
  for (const dir of run.sharedReadDirs(env)) {
    const cleared = laneMarks.clearBilling(dir, harness)
    if (removed === null && cleared !== null) removed = cleared
  }
  if (removed === null) return `${harness}: no billing mark, nothing to clear\n`
  return `${harness}: billing mark cleared (sin pago desde ${String(removed.at).slice(0, 10)}, «${removed.message}»). Its pairs are chosen again from the next call.\n`
}

async function command(argv, { cwd, env }) {
  const [verb, runId, call, ...rest] = argv
  if (Object.hasOwn(COMMANDS, verb)) requireArgs(verb, runId, call)
  if (verb === 'status') return statusCommand(cwd, runId, argv.slice(2))
  if (verb === 'start') return calls.start(cwd, runId, call, flags(rest))
  if (verb === 'wait') return calls.wait(cwd, runId, call, { maxSeconds: maxSeconds(flags(rest).max) })
  if (verb === 'result') return calls.result(cwd, runId, call)
  if (verb === 'stop') return calls.stop(cwd, runId, call ?? null)
  if (verb === 'pick') return pick.pickCommand(cwd, runId, call, flags(rest))
  if (verb === 'took') return pick.tookCommand(cwd, runId, call, flags(rest))
  if (verb === 'seat-start') return seatCalls.start(cwd, { ...flags(argv.slice(2)), seat: runId }, { env })
  if (verb === 'seat-wait' || verb === 'seat-stop') return seatRoundCommand(verb, cwd, argv.slice(1))
  throw new Error(USAGE)
}

// All of stdin, read only when a round needs it.
function readStdin(stdin = process.stdin) {
  if (stdin.isTTY) return Promise.resolve('')
  return new Promise((resolve, reject) => {
    let data = ''
    stdin.setEncoding('utf8')
    stdin.on('data', (chunk) => {
      data += chunk
    })
    stdin.once('end', () => resolve(data))
    stdin.once('error', reject)
  })
}

async function main(argv, { cwd = process.cwd(), env = process.env, stdin = process.stdin, stdout = process.stdout } = {}) {
  if (argv[0] === '_runner') {
    await calls.runCall(cwd, argv[1], argv[2])
    return { exitCode: 0 }
  }
  if (argv[0] === '_seat') {
    await seatCalls.runSeat(cwd, argv[1])
    return { exitCode: 0 }
  }
  if (argv[0] === 'billing-clear') {
    stdout.write(billingClearCommand(argv.slice(1), env))
    return { exitCode: 0 }
  }
  if (argv[0] === 'quota') {
    stdout.write(await quota.quotaCommand(argv.slice(1)))
    return { exitCode: 0 }
  }
  if (argv[0] === 'delegate') {
    stdout.write(`${JSON.stringify(await delegate.delegateCommand(cwd, flags(argv.slice(1))))}\n`)
    return { exitCode: 0 }
  }
  if (argv[0] === 'pause') {
    const { seconds, ...unknown } = flags(argv.slice(1))
    if (Object.keys(unknown).length > 0) throw new Error(`usage: aether-lane ${PAUSE_USAGE}`)
    stdout.write(`${JSON.stringify(await pick.pauseCommand(seconds))}\n`)
    return { exitCode: 0 }
  }
  if (argv[0] === 'seat') {
    const { exitCode, value } = await seats.seatCommand(argv.slice(1), { input: () => readStdin(stdin) })
    stdout.write(`${JSON.stringify(value)}\n`)
    return { exitCode }
  }
  stdout.write(`${JSON.stringify(await command(argv, { cwd, env }))}\n`)
  return { exitCode: 0 }
}

module.exports = {
  main,
}
