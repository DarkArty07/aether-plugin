'use strict'

// Failure detectors over self-observation events and delegate entries.
// Evaluates rules over logs and metrics to emit structured findings.
// Family: observe.

const crypto = require('node:crypto')

// These refusals describe the caller's checkout; the pair was never called.
const CALLER_SIDE_STATUSES = new Set(['dirty'])

function toMillis(time) {
  if (typeof time === 'number') return time
  if (typeof time === 'string') {
    const parsed = Date.parse(time)
    if (!Number.isNaN(parsed)) return parsed
  }
  return 0
}

function toIso(time) {
  if (typeof time === 'string' && time.includes('T')) return time
  return new Date(toMillis(time)).toISOString()
}

/**
 * sha256 hex digest of command words joined by a single space, first 12 characters.
 */
function fingerprintOf(command) {
  if (typeof command !== 'string') return ''
  const words = command.trim().split(/\s+/).filter(Boolean).join(' ')
  return crypto.createHash('sha256').update(words).digest('hex').slice(0, 12)
}

/**
 * detectRiseWithoutReason(entries): Finding[]
 * For each launch with launchKind === 'rise', checks the most recent verdict of the same task
 * prior to it in the entries array; it is legitimate only if its next.kind === 'rise' and next.cause
 * is 'exhausted', 'repeated', or 'infeasible'. Otherwise, reports a finding. Refused launches do not count.
 */
function detectRiseWithoutReason(entries = []) {
  if (!Array.isArray(entries)) return []
  const findings = []

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (!entry || entry.kind !== 'launch' || entry.launchKind !== 'rise') continue

    let lastVerdict = null
    for (let j = i - 1; j >= 0; j--) {
      const prev = entries[j]
      if (prev && prev.kind === 'verdict' && prev.task === entry.task) {
        lastVerdict = prev
        break
      }
    }

    const legitimate =
      lastVerdict &&
      lastVerdict.next &&
      lastVerdict.next.kind === 'rise' &&
      ['failed', 'infeasible', 'exhausted', 'repeated'].includes(lastVerdict.next.cause)

    if (!legitimate) {
      const evidence = []
      if (lastVerdict) {
        evidence.push(
          `Task ${entry.task} attempt ${entry.attempt} rose to step ${entry.step} (log line ${entry.line}) after verdict ${lastVerdict.verdict} (log line ${lastVerdict.line})`
        )
      } else {
        evidence.push(
          `Task ${entry.task} attempt ${entry.attempt} rose to step ${entry.step} (log line ${entry.line}) after no verdict`
        )
      }

      findings.push({
        id: `rise-without-reason:${entry.task}:${entry.attempt}`,
        kind: 'failure',
        type: 'rise-without-reason',
        title: `Task ${entry.task} rose to step ${entry.step} without reason on attempt ${entry.attempt}`,
        evidence,
        numbers: { task: entry.task, attempt: entry.attempt, step: entry.step },
        firstTime: lastVerdict ? lastVerdict.time : entry.time,
        lastTime: entry.time,
        sessions: entry.session ? [entry.session] : [],
      })
    }
  }

  return findings
}

/**
 * detectPairFailures(entries, cfg): Finding[]
 * For each harness/model pair, in chronological order of time, finds the longest streak of non-ok
 * outcomes across distinct tasks (multiple attempts on the same task count once). An outcome with status
 * 'quota' or a caller-side refusal is left out of the streaks.
 * If the streak reaches cfg.pairFailures.consecutive, reports a finding with
 * id: 'pair-failing:<harness>/<model>', numbers: { failures, tasks }.
 */
function detectPairFailures(entries = [], cfg = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return []
  const minConsecutive = cfg.pairFailures?.consecutive ?? 3

  // Group outcomes by harness/model
  const groups = new Map()
  for (const entry of entries) {
    if (!entry || !entry.harness || !entry.model) continue
    const key = `${entry.harness}/${entry.model}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry)
  }

  const findings = []

  for (const [key, group] of groups) {
    group.sort((a, b) => a.time - b.time)

    // Find streaks of non-ok outcomes
    const streaks = []
    let currentStreak = []

    for (const entry of group) {
      // A refusal for quota is no failure: the pair is out of quota, not failing. It neither adds to a streak nor ends one.
      if (entry.status === 'quota' || CALLER_SIDE_STATUSES.has(entry.status)) continue
      if (entry.status === 'ok') {
        if (currentStreak.length > 0) {
          streaks.push(currentStreak)
          currentStreak = []
        }
      } else {
        currentStreak.push(entry)
      }
    }
    if (currentStreak.length > 0) {
      streaks.push(currentStreak)
    }

    // Find the streak with the most distinct tasks
    let longestStreak = null
    let longestTasks = []

    for (const streak of streaks) {
      const distinctTasks = []
      for (const item of streak) {
        if (!distinctTasks.includes(item.id)) {
          distinctTasks.push(item.id)
        }
      }
      if (distinctTasks.length > longestTasks.length) {
        longestTasks = distinctTasks
        longestStreak = streak
      }
    }

    if (longestStreak && longestTasks.length >= minConsecutive) {
      const sessions = [...new Set(longestStreak.map((o) => o.session).filter(Boolean))]
      findings.push({
        id: `pair-failing:${key}`,
        kind: 'failure',
        type: 'pair-failing',
        title: `Pair ${key} failing repeatedly (${longestTasks.length} consecutive failures)`,
        evidence: longestStreak.map((o) => `Task ${o.id} status ${o.status} at time ${o.time}`),
        numbers: { failures: longestTasks.length, tasks: longestTasks },
        firstTime: longestStreak[0].time,
        lastTime: longestStreak[longestStreak.length - 1].time,
        sessions,
      })
    }
  }

  return findings
}

// The statuses of a result that the mod hands to the Lead as the delegate's answer: done, ok or blocked (lib/delegate-run.js,
// hooks/delegate.mjs). Any other result is rescued on Claude, so its attempt ends with its `answer` or `ended` line.
const DELIVERED_STATUSES = new Set(['ok', 'done', 'blocked'])
// A verdict is written by the Lead or the system on an attempt that has ended.
const ENDING_KINDS = new Set(['answer', 'ended', 'verdict'])

// Whether the entry ends the attempt of this launch. Only an entry of the launch's own session counts: two sessions can
// use the same task id.
function endsAttempt(entry, launch) {
  if (!entry || entry.session !== launch.session || entry.task !== launch.task || !(entry.time >= launch.time)) return false
  if (entry.attempt !== undefined && entry.attempt !== launch.attempt) return false
  return ENDING_KINDS.has(entry.kind) || (entry.kind === 'result' && DELIVERED_STATUSES.has(entry.status))
}

// Whether a delegate of this session was still running at `time`: the last launch of some task before it (a later launch
// replaces the attempt before it) had not ended, and the session had not ended since, which a delegate does not outlive.
function delegateRunning(entries, events, session, time) {
  const launches = new Map()
  for (const entry of entries) {
    if (!entry || entry.kind !== 'launch' || entry.launchKind === 'refused' || !entry.task) continue
    if (entry.session !== session || !(entry.time < time)) continue
    const last = launches.get(entry.task)
    if (!last || entry.time >= last.time) launches.set(entry.task, entry)
  }
  return [...launches.values()].some((launch) =>
    !events.some((event) => event && event.kind === 'SessionEnd' && event.session === session && event.time >= launch.time && event.time < time) &&
    !entries.some((entry) => entry && entry.time < time && endsAttempt(entry, launch)))
}

/**
 * detectRuleBroken({ events, delegateEntries }): Finding[]
 * For each event { kind: 'PostToolUse', tool: 'ScheduleWakeup', session, time } that is not the Lead's summary wakeup,
 * checks whether a delegate of that session was running at that time: refused launches, attempts that ended or were
 * cut by the end of their session, and the entries of other sessions do not count.
 * One finding per session: id: 'rule-broken:no-wakeup-for-delegate:<session>', numbers: { count }.
 */
function detectRuleBroken({ events = [], delegateEntries = [] } = {}) {
  if (!Array.isArray(events) || events.length === 0) return []

  const violationsBySession = new Map()
  const entries = Array.isArray(delegateEntries) ? delegateEntries : []

  for (const event of events) {
    if (!event || event.kind !== 'PostToolUse' || event.tool !== 'ScheduleWakeup' || !event.session) continue
    // The Lead's summary wakeup (R22) is not a wait for a delegate: it is the owner's summary, kept by its mark.
    if (event.summary === true) continue

    const session = event.session
    if (delegateRunning(entries, events, session, event.time)) {
      if (!violationsBySession.has(session)) violationsBySession.set(session, [])
      violationsBySession.get(session).push(event)
    }
  }

  const findings = []
  for (const [session, violationEvents] of violationsBySession) {
    violationEvents.sort((a, b) => toMillis(a.time) - toMillis(b.time))
    findings.push({
      id: `rule-broken:no-wakeup-for-delegate:${session}`,
      kind: 'failure',
      type: 'rule-broken',
      title: `ScheduleWakeup called while a delegate was running in session ${session}`,
      evidence: violationEvents.map((e) => `ScheduleWakeup called at time ${e.time} while a delegate was running`),
      numbers: { count: violationEvents.length },
      firstTime: violationEvents[0].time,
      lastTime: violationEvents[violationEvents.length - 1].time,
      sessions: [session],
    })
  }

  return findings
}

/**
 * detectBlockedByMistake({ pending, grants }, cfg): Finding[]
 * pending is [{ time, session, class, fingerprint, mode }] and grants is [{ class, added }] (added in ISO).
 * A local friction signal is raised if there is a grant of its class with added later than its time,
 * or if the same fingerprint appears cfg.blockedByMistake.repeatBlocks times or more.
 * id: 'blocked-by-mistake:<class>:<fingerprint>:<mode>'; evidence names the class, fingerprint, mode and ISO dates,
 * never the command text or quote.
 */
function detectBlockedByMistake({ pending = [], grants = [] } = {}, cfg = {}) {
  if (!Array.isArray(pending) || pending.length === 0) return []
  const repeatBlocksThreshold = cfg.blockedByMistake?.repeatBlocks ?? 2

  // Count fingerprints across pending
  const fpCounts = new Map()
  for (const p of pending) {
    if (!p || !p.fingerprint) continue
    const mode = ['enforce', 'log'].includes(p.mode) ? p.mode : 'unknown'
    const key = `${p.class}:${p.fingerprint}:${mode}`
    fpCounts.set(key, (fpCounts.get(key) || 0) + 1)
  }

  // Group grants by class
  const grantsByClass = new Map()
  for (const g of grants || []) {
    if (!g || !g.class || !g.added) continue
    if (!grantsByClass.has(g.class)) grantsByClass.set(g.class, [])
    grantsByClass.get(g.class).push(g)
  }

  const signaledGroups = new Map()

  for (const p of pending) {
    if (!p || !p.class || !p.fingerprint) continue

    const classGrants = grantsByClass.get(p.class) || []
    const laterGrant = classGrants.find((g) => toMillis(g.added) > toMillis(p.time))
    const mode = ['enforce', 'log'].includes(p.mode) ? p.mode : 'unknown'
    const isRepeated = (fpCounts.get(`${p.class}:${p.fingerprint}:${mode}`) || 0) >= repeatBlocksThreshold

    if (laterGrant || isRepeated) {
      const key = `${p.class}:${p.fingerprint}:${mode}`
      if (!signaledGroups.has(key)) {
        signaledGroups.set(key, {
          cls: p.class,
          mode,
          fingerprint: p.fingerprint,
          entries: [],
          laterGrant: laterGrant || null,
          isRepeated,
        })
      }
      const group = signaledGroups.get(key)
      group.entries.push(p)
      if (laterGrant && !group.laterGrant) group.laterGrant = laterGrant
      if (isRepeated) group.isRepeated = true
    }
  }

  const findings = []

  for (const [key, group] of signaledGroups) {
    group.entries.sort((a, b) => toMillis(a.time) - toMillis(b.time))
    const firstTime = group.entries[0].time
    const lastTime = group.entries[group.entries.length - 1].time
    const sessions = [...new Set(group.entries.map((e) => e.session).filter(Boolean))]

    const evidence = []
    if (group.laterGrant) {
      evidence.push(
        `Class ${group.cls} with fingerprint ${group.fingerprint} recorded in ${group.mode} mode at ${toIso(firstTime)} before grant added at ${toIso(group.laterGrant.added)}`
      )
    }
    if (group.isRepeated) {
      evidence.push(
        `Class ${group.cls} with fingerprint ${group.fingerprint} recorded in ${group.mode} mode ${group.entries.length} times between ${toIso(firstTime)} and ${toIso(lastTime)}`
      )
    }

    findings.push({
      id: `blocked-by-mistake:${key}`,
      kind: 'friction',
      type: 'blocked-by-mistake',
      title: `Command of class ${group.cls} (fingerprint ${group.fingerprint}) recorded without a grant`,
      evidence,
      numbers: {
        class: group.cls,
        mode: group.mode,
        fingerprint: group.fingerprint,
        count: group.entries.length,
      },
      firstTime,
      lastTime,
      sessions,
    })
  }

  return findings
}

module.exports = {
  fingerprintOf,
  detectRiseWithoutReason,
  detectPairFailures,
  detectRuleBroken,
  detectBlockedByMistake,
}
