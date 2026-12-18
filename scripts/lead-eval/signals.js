'use strict'

// Indicators of one graded case, computed from its Lead actions and its child actions. An indicator is never a
// verdict: no signal changes route, quality, status or decision (grade.js keeps those rules). Every value is an
// integer, a boolean, null or a fixed word.
//
// File keys (`target`, set by trace.js: the project-relative path, or null when the identity is doubtful) are compared
// here in memory and never kept. A stored row has no `target`, so its file identity is not observable and its
// repetition is 'unknown'. An 'overlap' means that a Lead write touched the same project file that a child wrote;
// it is a sign of overlap, not proof that the work was duplicated.

const DISPATCH = new Set(['delegate', 'swarm'])
// Work the Lead does itself. Reads, searches and status checks are not substantive.
const SUBSTANTIVE = new Set(['edit', 'document', 'test', 'script'])
const WRITES = new Set(['edit', 'document'])

// Only a write that succeeded changed a file.
const writesOf = (events) => events.filter((event) => WRITES.has(event.kind) && event.ok === true)
const keyOf = (event) => (typeof event.target === 'string' ? event.target : null)

// 'early' when the Lead did no substantive action before its first dispatch, 'late' when it did, null with no dispatch.
function timingOf(lead, at) {
  if (at === -1) return null
  return lead.slice(0, at).some((event) => SUBSTANTIVE.has(event.kind) && event.denied !== true) ? 'late' : 'early'
}

// Lead work after the dispatch that is neither a read nor a test: a write, a script or an unclassified command. Such
// work keeps the status in 'review', never 'verification' or 'none'.
const REVIEW_WORK = new Set(['edit', 'document', 'script', 'other'])

// before and after count the Lead's successful writes, before and after the first dispatch, to a project file that a
// child wrote. verifyAfter counts the Lead's reads and test runs after the dispatch. Statuses: 'overlap' (a shared
// file), 'unknown' (a child write or a Lead write whose file is doubtful, or no child action at all), 'review' (other
// Lead work after the dispatch), 'verification' (only reads and tests after it), 'none' (neither).
function repetitionOf(events, lead, child, at) {
  const identified = events.some((event) => 'target' in event)
  // A denied action is an attempt, not work: it counts neither as verification nor as Lead work after the dispatch.
  const after = at === -1 ? [] : lead.slice(at).filter((event) => event.denied !== true)
  const verifyAfter = after.filter((event) => event.kind === 'read' || event.kind === 'test').length
  if (!identified) return { before: null, after: null, verifyAfter, status: 'unknown' }
  if (at === -1) return { before: 0, after: 0, verifyAfter: 0, status: 'none' }
  const childWrites = writesOf(child)
  const leadBefore = writesOf(lead.slice(0, at))
  const leadAfter = writesOf(after)
  const keys = childWrites.map(keyOf).filter((key) => key !== null)
  const shared = (list) => list.filter((event) => keys.includes(keyOf(event))).length
  const before = shared(leadBefore)
  const overlapping = shared(leadAfter)
  if (before + overlapping > 0) return { before, after: overlapping, verifyAfter, status: 'overlap' }
  // A doubtful identity cannot show an absence of overlap, and a dispatch without child actions shows nothing.
  const unresolved = [...childWrites, ...leadBefore, ...leadAfter].some((event) => keyOf(event) === null)
  if (child.length === 0 || (childWrites.length > 0 && unresolved)) return { before: null, after: null, verifyAfter, status: 'unknown' }
  if (after.some((event) => REVIEW_WORK.has(event.kind))) return { before: 0, after: 0, verifyAfter, status: 'review' }
  if (verifyAfter > 0) return { before: 0, after: 0, verifyAfter, status: 'verification' }
  return { before: 0, after: 0, verifyAfter, status: 'none' }
}

// A swarm call: a Workflow or a Skill that starts the swarm. trace.js marks it with `swarm`; a stored row keeps the
// kind 'swarm' of the same calls. Other skills, such as aether:models, are not swarm calls.
const isSwarm = (event) => (event.tool === 'Workflow' || event.tool === 'Skill') && (event.swarm === true || event.kind === 'swarm')

// The Workflow path: chosen when the Lead called a swarm Workflow or Skill, attempted when that call got an outcome,
// confirmed when a swarm Workflow returned ok. authorship is 'unobservable' whenever any Workflow ran, because its
// inner agents are not in the trace.
function workflowOf(lead) {
  const calls = lead.filter(isSwarm)
  return {
    chosen: calls.length > 0,
    attempted: calls.some((event) => event.ok === true || event.ok === false),
    confirmed: calls.some((event) => event.tool === 'Workflow' && event.ok === true),
    skillFailed: calls.filter((event) => event.tool === 'Skill' && event.ok === false).length,
    authorship: lead.some((event) => event.tool === 'Workflow' && event.ok !== false) ? 'unobservable' : null,
  }
}

// The last minus the first timestamp of the case's actions, in milliseconds; null with fewer than two.
function spanOf(events) {
  const stamps = events.map((event) => event.atMs).filter((value) => typeof value === 'number' && Number.isFinite(value))
  return stamps.length < 2 ? null : Math.round(stamps[stamps.length - 1] - stamps[0])
}

function signalsOf(events) {
  const lead = events.filter((event) => event.actor === 'lead')
  const child = events.filter((event) => event.actor === 'agent')
  const at = lead.findIndex((event) => DISPATCH.has(event.kind) && event.ok !== false)
  return {
    timing: timingOf(lead, at),
    repetition: repetitionOf(events, lead, child, at),
    workflow: workflowOf(lead),
    spanMs: spanOf(events),
  }
}

module.exports = { signalsOf }
