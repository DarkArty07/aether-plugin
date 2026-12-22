'use strict'

// The delegates report (R17): what `aether-report --delegates` prints. One row per task of the delegate log
// (lib/delegate-log.js) for the rows the /harnesses panel draws; and, per step of config/ladder.json, how the delegates
// of the log went. The ladder counts come from the log alone.
// Family: delegate.

const run = require('./run.js')
const { isObject, isText } = require('./common.js')
const { isLaunch, readAllEntries } = require('./delegate-log.js')
const { loadLadder } = require('./ladder.js')

const CAUSES = ['failed', 'infeasible']

const last = (list) => list[list.length - 1]

// Where a task of the log ran, by what came after its latest launch (an earlier attempt's pair says nothing of a later
// one that ran on Claude). A read-only external attempt writes `outcome` entries; one that ended ok ran on its pair. An
// editing one writes only a `result`, whose `pair` says where it ran. An external attempt that did not end ok was rerun
// on Claude (the step's model, the launch's effort) and the row says why in `fallback`; one that ended `blocked` was not:
// it ran on the pair that answered, and nothing reran it (issue 403). A launch with neither ran on Claude, rewritten.
function rowOfTask(id, entries, ladder = loadLadder()) {
  const launches = entries.filter(isLaunch)
  const first = launches[0]
  const latest = last(launches)
  const since = (entry) => entry.time >= latest.time
  const outcomes = entries.filter((e) => e.kind === 'outcome' && since(e))
  const results = entries.filter((e) => e.kind === 'result' && since(e))
  const outcome = outcomes.length > 0 ? last(outcomes) : null
  const result = outcome === null && results.length > 0 ? last(results) : null
  const rung = ladder.rungs.find((r) => r.step === latest.step)
  const claudeModel = rung ? rung.model : (latest.step ? latest.step.split('-')[0] : null)
  const onClaude = { harness: 'claude', model: latest.nativeModel ?? claudeModel, effort: latest.effort ?? null }
  let ranOn = onClaude
  let status = 'ok'
  // The reason of a failed attempt is in its result line (issue 240); an outcome line says none.
  let reason = null
  if (outcome) {
    status = outcome.status
    if (status === 'ok') ranOn = { harness: outcome.harness, model: outcome.model, effort: outcome.effort }
  } else if (result) {
    status = result.ok === true && result.pair ? 'ok' : result.status || 'failed'
    if (status === 'ok' || (status === 'blocked' && result.pair)) ranOn = { harness: result.pair.harness, model: result.pair.model, effort: result.pair.effort }
    if (isText(result.reason)) reason = result.reason
  }
  const external = outcome !== null || result !== null
  const row = {
    id,
    time: first.time,
    session: first.session,
    description: first.description,
    applied: external ? 'external' : 'rewritten',
    ranOn,
    fallback: external && status !== 'ok' ? `external ${status}${reason === null ? '' : `: ${reason}`}` : null,
    step: latest.step,
    ...(latest.route ? { route: latest.route } : {}),
    attempts: launches.length,
    unverdicted: isUnverdictedTask(entries),
  }
  // A task the owner placed on a model (spec 021) says so; no other row has the key.
  if (isObject(first.authorized)) row.authorized = { model: first.authorized.model, scope: first.authorized.scope }
  return row
}

// Two sessions may use the same task id (issue 148): a task is its session and its id.
const taskKey = (session, id) => `${session ?? ''}\u0000${id}`

// Arrivals must follow the latest launch in log order and time; Claude completions must name its attempt.
function isUnverdictedTask(entries) {
  const latest = last(entries.filter(isLaunch))
  const after = entries.slice(entries.lastIndexOf(latest) + 1)
  return after.some((entry) => entry.time >= latest.time && (
    (['answer', 'ended'].includes(entry.kind) && (latest.attempt === undefined || entry.attempt === latest.attempt)) ||
    (entry.kind === 'result' && entry.ok === true) || (entry.kind === 'outcome' && entry.status === 'ok'))) &&
    !after.some((entry) => entry.kind === 'verdict')
}

// Preserve log order within each session and task so launch, result and verdict positions remain meaningful.
function groupTasks(entries) {
  const byTask = new Map()
  for (const entry of entries) {
    const id = entry.kind === 'outcome' ? entry.id : entry.task
    if (id === undefined || id === null) continue
    const key = taskKey(entry.session, id)
    if (!byTask.has(key)) byTask.set(key, { id, list: [] })
    byTask.get(key).list.push(entry)
  }
  return [...byTask.values()].filter(({ list }) => list.some(isLaunch))
}

function unverdictedTasks(entries) {
  return groupTasks(entries).filter(({ list }) => isUnverdictedTask(list)).map(({ id, list }) => {
    const launches = list.filter(isLaunch)
    const latest = last(launches)
    return { task: id, session: latest.session ?? null, attempt: latest.attempt ?? launches.length, step: latest.step ?? null }
  })
}

function unverdictedDelegates({ dataDir = run.dataDir(), session = null, since = 0 } = {}) {
  return unverdictedTasks(readAllEntries(dataDir, { session, since }))
}

function stepCounts(rung, entries) {
  const launches = entries.filter((e) => e.kind === 'launch' && e.step === rung.step)
  const verdicts = entries.filter((e) => e.kind === 'verdict' && e.step === rung.step)
  const rises = Object.fromEntries(CAUSES.map((cause) => [cause, 0]))
  for (const v of verdicts) {
    const next = v.next
    if (next && next.kind === 'rise' && CAUSES.includes(next.cause)) rises[next.cause] += 1
  }
  return {
    step: rung.step,
    model: rung.model,
    effort: rung.effort,
    tasks: new Set(launches.map((e) => taskKey(e.session, e.task))).size,
    attempts: launches.length,
    approved: verdicts.filter((v) => v.verdict === 'approved').length,
    rises,
    infeasible: verdicts.filter((v) => v.verdict === 'infeasible').map((v) => ({ task: v.task, reason: v.reason ?? null })),
  }
}

function delegatesReport({ dataDir = run.dataDir(), session = null, since = 0, levels = false } = {}) {
  const entries = readAllEntries(dataDir, { session, since })
  if (levels) return require('./delegate-observations.js').observations(dataDir, groupTasks(entries))
  const ladder = loadLadder()
  const delegations = groupTasks(entries).map(({ id, list }) => rowOfTask(id, list, ladder))
  const unverdicted = unverdictedTasks(entries)
  return {
    delegations,
    unverdicted,
    ladder: {
      steps: ladder.rungs.map((rung) => stepCounts(rung, entries)),
      relaunches: entries.filter((e) => e.kind === 'relaunch').map((e) => ({ task: e.task, of: e.of })),
    },
  }
}

module.exports = { delegatesReport, unverdictedTasks, unverdictedDelegates }
