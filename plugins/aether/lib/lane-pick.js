'use strict'

// The commands that choose and account for a call under superdelegation: `pick` decides which pair takes a call
// (lib/superdelegation.js choose, over the pairs table and the quota views of the enabled harnesses, without the pairs
// that hold a live slow mark: lib/router-slow.js) and logs the decision; `took` logs who ran the call and why; `pause` waits,
// so that the workflow can time its agents without a clock of its own. `pick` starts no call: it reads the quotas, and renews and
// saves the readings a process cannot take anew on its own (grok's and muse's), because each `aether-lane pick`
// is a process of its own.
// Family: lane.

const fs = require('node:fs')
const path = require('node:path')
const { isObject, sleep } = require('./common.js')
const lanes = require('./lanes.js')
const run = require('./run.js')
const quota = require('./lane-quota.js')
const calls = require('./lane-calls.js')
const pairs = require('./pairs.js')
const { choose } = require('./superdelegation.js')
const { ladderCommand } = require('./wt-ladder.js')
const { loadLadder } = require('./ladder.js')
const levels = require('./levels.js')
const { peekReadings, staleHarnesses, readingFile } = require('./router-quota.js')
const { slowPairIds } = require('./router-slow.js')
const { createAdapter: defaultCreateAdapter } = require('./harness/index.js')

const CALL = /^(task-\d+-\d+-(implement|supervise|supervisor|reviewer)|final-review(-slice-\d+)?)$/
const ROLES = ['implementer', 'supervisor', 'reviewer']
const PAIR_ID = /^[a-z][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._-]*@(low|medium|high|xhigh|max)$/
const FAMILY = /^[a-z][a-z0-9.-]*$/
const BY = /^(native|[a-z][a-z0-9-]*:[A-Za-z0-9][A-Za-z0-9._-]*)$/
const CAUSES = ['chosen', 'no-candidate', 'failed']
const SECONDS = /^\d{1,3}$/
const MAX_PAUSE_SECONDS = 120
// The harnesses whose reading is renewed by a refresher (lane-quota.js REFRESHERS): when the kept reading is stale,
// one call takes a new one instead of rereading the harness's own record.
const REFRESHABLE = ['grok', 'muse']

// The quota view of the enabled harnesses of the table: what choose reads as `harnesses`.
function harnessViews(config, enabled, { dataDir = run.dataDir(), now = Date.now(), latest = {}, onRead = null } = {}) {
  const views = {}
  for (const name of enabled) {
    if (!Object.hasOwn(config.harnesses, name)) continue
    views[name] = quota.harnessView(name, config.harnesses[name], { reserve: config.reserve, now, dataDir, fresh: false, latest: latest[name] ?? null, onRead })
  }
  return views
}

let writeCounter = 0

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.${++writeCounter}.tmp`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`)
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

// The reading harnessView takes as `latest` for each enabled harness that has a refresher: the one a process left in
// the readings file of the quota module or the harness's own record while it is within its life, else a new one, saved where the quota module
// reads it so that no other pick (nor design round) renews it again within quotaLifeMinutes. Never throws: a
// reading that does not arrive leaves its harness without `latest`.
async function latestReadings(config, enabled, { dataDir = run.dataDir(), now = Date.now(), createAdapter = defaultCreateAdapter, refreshStale = quota.refreshStale } = {}) {
  const latest = {}
  try {
    const refreshable = enabled.filter((name) => REFRESHABLE.includes(name) && Object.hasOwn(config.harnesses, name))
    const readings = peekReadings({ dataDir, config, harnesses: refreshable, now, createAdapter })
    const stale = staleHarnesses({ readings, config, harnesses: refreshable, now })
    for (const name of refreshable) {
      const first = Object.values(readings[name]?.groups ?? {})[0]
      if (!stale.includes(name) && isObject(first)) latest[name] = first
    }
    if (stale.length === 0) return latest
    const done = await refreshStale({ config, enabled: stale, dataDir, now: () => now })
    for (const name of stale) {
      const reading = done?.[name]?.reading
      if (!isObject(reading)) continue
      latest[name] = reading
      try {
        const groups = Object.fromEntries(Object.keys(config.harnesses[name].groups ?? {}).map((key) => [key, { ...reading }]))
        writeAtomic(readingFile(dataDir, name), { readAt: now, groups })
      } catch {
        // A reading that is not saved is used by this pick only; the next one renews it.
      }
    }
  } catch {
    // A harness whose reading cannot be had stays without `latest`.
  }
  return latest
}

function oneOf(value, allowed, flag) {
  if (!allowed.includes(value)) throw new Error(`--${flag} must be one of ${allowed.join(', ')}, not ${value}`)
  return value
}

function checkCall(call) {
  if (!CALL.test(String(call))) throw new Error(`invalid call: ${call}`)
}

function checkFlags(flags, allowed) {
  for (const name of Object.keys(flags)) {
    if (!allowed.includes(name)) throw new Error(`unknown flag --${name}`)
  }
}

function excludeList(value) {
  if (value === undefined) return []
  const ids = String(value).split(',')
  const bad = ids.find((id) => !PAIR_ID.test(id))
  if (bad !== undefined) throw new Error(`--exclude must be pair ids like agy/model@effort, not ${JSON.stringify(bad)}`)
  return ids
}

function authorList(value) {
  if (value === undefined) return []
  if (!FAMILY.test(String(value))) throw new Error(`--author must be a model family, not ${JSON.stringify(value)}`)
  return [value]
}

const pickedOf = (pair) => pair && {
  id: pair.id, harness: pair.harness, model: pair.model, effort: pair.effort, group: pair.group, family: pair.family, intelligence: pair.intelligence, costPerTaskUsd: pair.costPerTaskUsd,
}

// Only the ladder can set targets. A CLI caller supplies the unit, never a lower floor.
// The same rule checks a review before launching a writer and again on the live quota at review.
function routedChoice(base, route, writer) {
  const ladder = loadLadder()
  const rows = base.pairs
  levels.checkCatalog(ladder, rows, route)
  const review = (author, exclude) => {
    const requirement = levels.reviewFor(ladder, rows, route, author, route.review)
    const reference = requirement.fallback ? levels.authorOf(rows, requirement.fallback) : base.reference
    const decision = choose({ ...base, reference, role: 'supervisor', route: requirement, authors: [author.family], exclude })
    if (!requirement.fallback) {
      decision.native = null
      if (!decision.picked) decision.blocked = decision.reason = `no independent supervisor reaches ${decision.route.minimum} points for ${author.id}`
    }
    return decision
  }
  if (writer) {
    const author = levels.writerOf(rows, writer, route)
    if (!base.authors.includes(author.family)) throw new Error('the writer does not match --author')
    return review(author, base.exclude)
  }
  const reference = levels.authorOf(rows, route.fallback)
  const excluded = new Set(base.exclude)
  const unreviewable = new Set()
  let result
  for (;;) {
    result = choose({ ...base, reference, route, exclude: [...excluded] })
    if (!result.picked || !review(result.picked, base.slow).blocked) break
    excluded.add(result.picked.id)
    unreviewable.add(result.picked.id)
  }
  for (const candidate of result.candidates) if (unreviewable.has(candidate.id)) candidate.why = 'no-supervisor'
  const backup = review(reference, base.slow)
  if (backup.blocked) {
    result.native = null
    if (!result.picked) result.blocked = result.reason = backup.blocked
  }
  return result
}

// Decides the pair for one call and logs the decision. Starts nothing.
async function pickCommand(cwd, runId, call, flags, { now = Date.now() } = {}) {
  run.assertRunId(runId)
  checkCall(call)
  checkFlags(flags, ['role', 'model', 'effort', 'exclude', 'author', 'task', 'writer'])
  const role = oneOf(flags.role, ROLES, 'role')
  const table = pairs.loadPairs().pairs
  const model = oneOf(flags.model, pairs.nativeModels(table), 'model')
  const effort = oneOf(flags.effort, pairs.EFFORTS, 'effort')
  const exclude = excludeList(flags.exclude)
  const authors = authorList(flags.author)
  let route = null
  if (flags.task !== undefined || flags.writer !== undefined) {
    if (!/^task-\d+$/.test(flags.task) || !call.startsWith(flags.task + '-') || role === 'reviewer' ||
        (role === 'supervisor' ? !PAIR_ID.test(flags.writer) : flags.writer !== undefined)) throw new Error('invalid routed task or writer')
    route = ladderCommand(cwd, runId, flags.task).route
    if (!route) throw new Error('no active policy for the requested task')
  }

  const config = calls.loadTable()
  const enabled = calls.enabledFor(cwd, runId)
  const dataDir = run.dataDir()
  const latest = await latestReadings(config, enabled, { dataDir, now })
  const harnesses = harnessViews(config, enabled, { dataDir, now, latest })
  // The pairs whose call ran out of time lately are left out as the flag's pairs are, so they show as excluded.
  const slow = slowPairIds(dataDir, table, now)
  const base = { pairs: table, reference: { model, effort }, harnesses, exclude: [...exclude, ...slow], authors, nativeDiffers: role !== 'implementer', role, lanes: config }
  const decision = route ? routedChoice({ ...base, slow }, route, flags.writer) : choose(base)

  lanes.appendLog(dataDir, null, {
    kind: 'choice',
    time: now,
    session: null,
    run: runId,
    design: null,
    call,
    role,
    requested: decision.requested,
    ...(route ? { route: decision.route, ...(decision.blocked ? { blocked: decision.blocked } : {}) } : {}),
    reference: decision.reference,
    picked: pickedOf(decision.picked),
    native: decision.native,
    reason: decision.reason,
    candidates: decision.candidates.map(({ id, outcome, why }) => ({ id, outcome, why })),
  })
  return { ...decision, call, role }
}

// Logs who ran a call and why.
function tookCommand(cwd, runId, call, flags, { now = Date.now() } = {}) {
  run.assertRunId(runId)
  checkCall(call)
  checkFlags(flags, ['by', 'cause'])
  if (typeof flags.by !== 'string' || !BY.test(flags.by)) throw new Error(`--by must be native or <harness>:<model>, not ${JSON.stringify(flags.by)}`)
  const cause = oneOf(flags.cause, CAUSES, 'cause')
  lanes.appendLog(run.dataDir(), null, { kind: 'took', time: now, session: null, run: runId, call, by: flags.by, cause })
  return { logged: true }
}

// Waits `seconds`, a whole number from 1 to 120.
async function pauseCommand(seconds, { sleep: sleepFn = sleep } = {}) {
  const text = String(seconds)
  const count = SECONDS.test(text) ? Number(text) : NaN
  if (!(count >= 1 && count <= MAX_PAUSE_SECONDS)) throw new Error(`--seconds must be a whole number from 1 to ${MAX_PAUSE_SECONDS}, not ${JSON.stringify(seconds)}`)
  await sleepFn(count * 1000)
  return { paused: count }
}

module.exports = { routedChoice, harnessViews, latestReadings, pickCommand, tookCommand, pauseCommand, CALL, excludeList }
