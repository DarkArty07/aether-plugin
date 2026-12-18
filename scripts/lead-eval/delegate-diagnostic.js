'use strict'

// The delegate-log diagnostic of one eval row (h4): what the synthetic session's delegates did, read from the
// session's own log (<data>/delegates/log.jsonl), as counts only. It is a measurement field: no verdict, status,
// quality, route or score reads it. Counts and fixed words only: no task id, session id, text, path or reason
// from the log is ever returned, and nothing is written to disk. Pure over the text it is given.

const { loadLadder } = require('../../plugins/aether/lib/ladder.js')

// The verdict labels of an edit task: 'exhausted' is the label of a fix or infeasible that ran out of the ladder.
const VERDICTS = ['approved', 'fix', 'infeasible', 'exhausted']

// The rung numbers of the ladder, 1 for the first rung: a step is named by its position, never by its identifier.
function rungNumbers() {
  const { rungs } = loadLadder()
  return new Map(rungs.map((rung, index) => [rung.step, index + 1]))
}

// The field with every count at zero, for a given source state.
function emptyDelegateLog(source = 'absent') {
  const byStep = Object.fromEntries([...rungNumbers().values()].map((number) => [String(number), 0]))
  return {
    source,
    launches: {
      accepted: { edit: 0, read: 0 },
      refused: 0,
      firstRung: { edit: 0, read: 0 },
      higherRung: { edit: 0, read: 0 },
      byStep,
    },
    verdicts: { edit: { approved: 0, fix: 0, infeasible: 0, exhausted: 0 }, unmatched: 0 },
    ignored: 0,
  }
}

const isEntry = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isTask = (value) => typeof value === 'string' && value !== ''
const isAttempt = (value) => Number.isInteger(value) && value >= 1

// The field of one session's delegate log. `text` is the raw log (null when the file does not exist); `session` is the
// synthetic session's id, which only selects lines and is never returned. A log with no lines is 'absent'; a line that
// is not valid JSON, a launch without a task, an attempt or a known step, or a verdict without a task or an attempt makes
// it 'incomplete', and the readable lines still count. Lines of other sessions, and of kinds this diagnostic does not
// count, add to `ignored`.
function summarizeDelegateLog(text, session) {
  if (text === null || text === undefined || text.trim() === '') return emptyDelegateLog('absent')
  const rungs = rungNumbers()
  const result = emptyDelegateLog('present')
  const accepted = []
  const verdicts = []
  let complete = true
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      complete = false
      continue
    }
    if (!isEntry(entry)) {
      complete = false
      continue
    }
    if (entry.session !== session) {
      result.ignored += 1
      continue
    }
    if (entry.kind === 'launch') {
      if (!isTask(entry.task) || !isAttempt(entry.attempt)) {
        complete = false
        continue
      }
      if (entry.launchKind === 'refused') {
        result.launches.refused += 1
        continue
      }
      const edit = entry.edits === true
      const kind = edit ? 'edit' : 'read'
      result.launches.accepted[kind] += 1
      accepted.push({ task: entry.task, attempt: entry.attempt, edit })
      const number = rungs.get(entry.step)
      if (number === undefined) {
        // An accepted launch that names no rung of the ladder is counted as accepted, and not placed on a rung.
        complete = false
        continue
      }
      result.launches.byStep[String(number)] += 1
      if (number === 1) result.launches.firstRung[kind] += 1
      else result.launches.higherRung[kind] += 1
    } else if (entry.kind === 'verdict') {
      if (!isTask(entry.task) || !isAttempt(entry.attempt)) {
        complete = false
        continue
      }
      verdicts.push({ task: entry.task, attempt: entry.attempt, verdict: entry.verdict })
    } else {
      result.ignored += 1
    }
  }
  for (const verdict of verdicts) {
    const same = accepted.filter((launch) => launch.task === verdict.task && launch.attempt === verdict.attempt)
    if (same.length === 0) {
      result.verdicts.unmatched += 1
    } else if (same.some((launch) => launch.edit) && VERDICTS.includes(verdict.verdict)) {
      result.verdicts.edit[verdict.verdict] += 1
    } else if (!same.some((launch) => launch.edit)) {
      result.verdicts.unmatched += 1
    }
  }
  if (!complete) result.source = 'incomplete'
  return result
}

module.exports = { summarizeDelegateLog, emptyDelegateLog }
