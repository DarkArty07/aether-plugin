#!/usr/bin/env node
'use strict'

// aether-flow: starts a design or run workflow in a process of its own, so a long run depends on no tool's time
// limit, and reads it back. The worker that calls the host's model CLI is worker.js of the artifact's root.
//   aether-flow start <design|run> --args <json> [--session <id>] | wait <id> [--max <seconds>] | status <id>
//   | stop <id> | resume <id>

const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runFlow, ROOT, WORKFLOWS } = require('./engine.js')

const lib = (name) => require(path.join(ROOT, 'lib', name))
const USAGE = 'usage: aether-flow start <design|run> --args <json> [--session <id>] | wait <id> [--max <seconds>] | status <id> | stop <id> | resume <id>'
const WAIT_SECONDS = 540

const repoOf = (cwd) => lib('git.js').repoPaths(cwd).mainRoot
const fileOf = (repoRoot, id, name) => path.join(lib('run.js').runDir(repoRoot, id), name)

function readState(repoRoot, id) {
  lib('run.js').assertRunId(id)
  try {
    return JSON.parse(fs.readFileSync(fileOf(repoRoot, id, 'flow.json'), 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`no flow ${id} in this repository`)
    throw err
  }
}

function writeState(repoRoot, state) {
  const file = fileOf(repoRoot, state.id, 'flow.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2))
  fs.renameSync(`${file}.tmp`, file)
}

const pidOf = (repoRoot, id) => {
  try {
    return Number(fs.readFileSync(fileOf(repoRoot, id, 'flow.pid'), 'utf8')) || null
  } catch {
    return null
  }
}

// Whether the process of flow.pid is still this flow's runner: a number can be reused.
function alive(repoRoot, id) {
  const pid = pidOf(repoRoot, id)
  if (!pid) return false
  try {
    const line = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
    return line.includes('_runner') && line.includes(id)
  } catch {
    if (fs.existsSync('/proc/self/cmdline')) return false
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
}

// A runner that died without saying how it ended was interrupted: resume takes it up.
function current(repoRoot, id) {
  const state = readState(repoRoot, id)
  if (state.status !== 'running' || alive(repoRoot, id)) return state
  // It may have written its end just before it exited.
  const again = readState(repoRoot, id)
  return again.status === 'running' ? { ...again, status: 'interrupted' } : again
}

const featureOf = (repoRoot, plan) => (typeof plan === 'string' ? path.relative(repoRoot, path.dirname(path.resolve(repoRoot, plan))).split(path.sep).join('/') : null)

// Why a swarm may not be launched, or null. A host with plan approval the code can verify keeps its own gate.
function refusal(name, args, repoRoot, session, host = lib(path.join('host', 'index.js')).host()) {
  if (name !== 'run' || host.nativePlanApproval) return null
  const approval = lib('approval.js')
  const permission = session ? approval.permission(repoRoot, session) : null
  if (!permission) return 'no approval: record the proposal with aether-autonomy propose, and after the owner answers run aether-autonomy approve (or start, for an autonomous run)'
  const feature = featureOf(repoRoot, args.plan)
  const documents = feature ? ['spec.md', 'design.md'].some((doc) => fs.existsSync(path.join(repoRoot, feature, doc))) : false
  const designed = permission.route === null ? documents : permission.route !== 'none'
  if (designed && !(feature && approval.designApproved(repoRoot, feature))) {
    return `this route has a design, and no approved design of ${feature || 'the plan'} is on record: run aether-flow start design first (a change to its documents asks for it again)`
  }
  return null
}

function launch(repoRoot, state) {
  const log = fs.openSync(fileOf(repoRoot, state.id, 'flow.log'), 'a')
  writeState(repoRoot, { ...state, status: 'running' })
  const child = spawn(process.execPath, [__filename, '_runner', repoRoot, state.id], { cwd: repoRoot, env: process.env, detached: true, stdio: ['ignore', log, log] })
  fs.writeFileSync(fileOf(repoRoot, state.id, 'flow.pid'), String(child.pid))
  child.unref()
  fs.closeSync(log)
  return { id: state.id, name: state.name, status: 'running', pid: child.pid }
}

// The state as status and wait show it.
function view(repoRoot, id) {
  const state = current(repoRoot, id)
  const journal = fileOf(repoRoot, id, 'flow.jsonl')
  const done = fs.existsSync(journal) ? fs.readFileSync(journal, 'utf8').split('\n').filter(Boolean).length : 0
  let tail = []
  try {
    tail = fs.readFileSync(fileOf(repoRoot, id, 'flow.log'), 'utf8').split('\n').filter(Boolean).slice(-8)
  } catch {
    tail = []
  }
  const { args, ...shown } = state
  return { ...shown, finishedCalls: done, ...(state.status === 'running' ? { log: tail } : {}) }
}

// The external calls a stopped run may have left running: each was started and has no finished wait.
function stopLanes(repoRoot, id) {
  const lanes = path.join(lib('run.js').runDir(repoRoot, id), 'lanes')
  if (!fs.existsSync(lanes)) return []
  return fs.readdirSync(lanes).filter((call) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'aether-lane'), 'stop', id, call], { cwd: repoRoot, encoding: 'utf8' })
    return r.status === 0 && /"stopped":\s*true/.test(r.stdout)
  })
}

async function runner(repoRoot, id) {
  const state = readState(repoRoot, id)
  const abort = new AbortController()
  const end = (fields) => writeState(repoRoot, { ...state, ended: new Date().toISOString(), ...fields })
  process.on('SIGTERM', () => {
    abort.abort()
    end({ status: 'stopped' })
    process.exit(0)
  })
  try {
    const file = path.join(ROOT, 'worker.js')
    if (!fs.existsSync(file)) throw new Error(`no worker for this host: ${file}`)
    const out = await runFlow({
      name: state.name, args: state.args, id, repoRoot, worker: require(file), session: state.session, signal: abort.signal,
      log: (text) => process.stdout.write(`${text}\n`),
    })
    // The record a swarm of a route with design asks for is written here, by the engine that ran the design.
    if (state.name === 'design' && out.result && out.result.status === 'approved') {
      lib('approval.js').recordDesign(repoRoot, { feature: state.args.feature, flow: id })
    }
    // The swarm's result is where the next batch of the run and aether-report read it: with the workflow tool the
    // Lead saves it, here the engine does.
    if (state.name === 'run' && out.result) fs.writeFileSync(fileOf(repoRoot, id, 'result.json'), JSON.stringify(out.result, null, 2))
    end({ status: 'done', result: out.result, calls: out.calls, replayed: out.replayed, usage: out.usage })
  } catch (err) {
    end({ status: 'failed', error: err.message })
  }
}

function value(argv, flag) {
  const at = argv.indexOf(flag)
  if (at === -1) return null
  if (argv[at + 1] === undefined) throw new Error(`${flag} needs a value`)
  return argv[at + 1]
}

function start(argv, cwd) {
  const name = argv[0]
  const raw = value(argv, '--args')
  if (!WORKFLOWS.includes(name) || raw === null) throw new Error(USAGE)
  const args = JSON.parse(raw)
  const repoRoot = repoOf(cwd)
  if (typeof args.repoRoot !== 'string' || fs.realpathSync(args.repoRoot) !== repoRoot) throw new Error('args.repoRoot must be the repository of the working folder')
  const port = lib(path.join('host', 'index.js')).host()
  const session = value(argv, '--session') || args.session || port.sessionId(process.env)
  const refused = refusal(name, args, repoRoot, session, port)
  if (refused) return { code: 2, out: { refused } }
  const run = lib('run.js')
  const id = name === 'run' ? args.runId : run.newRunId(new Date())
  run.assertRunId(id)
  // A relaunch of the same run starts over: only resume repeats the calls of a journal.
  if (fs.existsSync(fileOf(repoRoot, id, 'flow.json'))) {
    const last = current(repoRoot, id).status
    if (last === 'running') throw new Error(`flow ${id} is running: use wait, status or stop`)
    if (last !== 'done') throw new Error(`flow ${id} ended ${last}: use resume`)
    const journal = fileOf(repoRoot, id, 'flow.jsonl')
    if (fs.existsSync(journal)) fs.renameSync(journal, fileOf(repoRoot, id, `flow-${Date.now()}.jsonl`))
  }
  lib('run.js').ensureExcluded(lib('git.js').repoPaths(cwd).gitCommonDir)
  fs.mkdirSync(run.runDir(repoRoot, id), { recursive: true })
  return { code: 0, out: launch(repoRoot, { id, name, args, session, started: new Date().toISOString() }) }
}

function resume(repoRoot, id) {
  const state = current(repoRoot, id)
  if (state.status === 'running' || alive(repoRoot, id)) return { code: 1, out: { error: `flow ${id} is still running` } }
  const refused = refusal(state.name, state.args, repoRoot, state.session)
  if (refused) return { code: 2, out: { refused } }
  const { result, error, ended, calls, replayed, usage, ...kept } = readState(repoRoot, id)
  return { code: 0, out: launch(repoRoot, kept) }
}

function stop(repoRoot, id) {
  const state = current(repoRoot, id)
  const pid = pidOf(repoRoot, id)
  if (!alive(repoRoot, id)) return { code: 0, out: { id, status: state.status, stopped: false } }
  // The runner leads its own group: its workers and commands go with it.
  process.kill(-pid, 'SIGTERM')
  const deadline = Date.now() + 5000
  while (alive(repoRoot, id) && Date.now() < deadline) spawnSync('sleep', ['0.1'])
  if (alive(repoRoot, id)) process.kill(-pid, 'SIGKILL')
  writeState(repoRoot, { ...readState(repoRoot, id), status: 'stopped', ended: new Date().toISOString() })
  return { code: 0, out: { id, status: 'stopped', stopped: true, lanes: state.name === 'run' ? stopLanes(repoRoot, id) : [] } }
}

async function wait(repoRoot, id, seconds) {
  const deadline = Date.now() + seconds * 1000
  for (;;) {
    const state = view(repoRoot, id)
    if (state.status !== 'running' || Date.now() >= deadline) return { code: 0, out: state }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

async function main(argv, cwd = process.cwd()) {
  const [verb, ...rest] = argv
  if (verb === 'start') return start(rest, cwd)
  if (!['wait', 'status', 'stop', 'resume'].includes(verb) || !rest[0]) throw new Error(USAGE)
  const repoRoot = repoOf(cwd)
  const id = rest[0]
  if (verb === 'wait') {
    const max = Number(value(rest, '--max') ?? WAIT_SECONDS)
    if (!(max >= 0)) throw new Error(USAGE)
    return wait(repoRoot, id, max)
  }
  if (verb === 'status') return wait(repoRoot, id, 0)
  return verb === 'stop' ? stop(repoRoot, id) : resume(repoRoot, id)
}

function run(argv) {
  if (argv[0] === '_runner') return runner(argv[1], argv[2])
  return main(argv).then(
    ({ code, out }) => {
      process.stdout.write(`${JSON.stringify(out)}\n`)
      process.exitCode = code
    },
    (err) => {
      process.stdout.write(`${JSON.stringify({ error: err.message })}\n`)
      process.exitCode = 1
    },
  )
}

if (require.main === module) run(process.argv.slice(2))

module.exports = { main, run, refusal }
