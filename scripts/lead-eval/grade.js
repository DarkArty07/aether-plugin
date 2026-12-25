'use strict'

const { signalsOf } = require('./signals.js')

// A route is observed from the Lead's actions. Assess the artifact independently.
// Never infer compliance from the number of agents or a self-reported success.
const coreWork = new Set(['read', 'edit', 'script', 'test'])
const dispatch = new Set(['delegate', 'swarm'])
const count = (rows, kind) => rows.filter((row) => row.kind === kind).length
// A denied action is an attempt, never work: it is no edit, no script and no Lead work before a dispatch.
const isWork = (event) => coreWork.has(event.kind) && event.denied !== true
// Work the Lead does itself after a fix instead of relaunching (a test or script counts as well as an edit).
const TAKEOVER = new Set(['edit', 'script', 'test'])

// Counts of the actions whose outcome is ok, by kind: the evidence of who did the work. Counts only,
// so no text, path or argument is kept.
function countsByKind(events) {
  const counts = {}
  for (const event of events) {
    if (event.ok === true) counts[event.kind] = (counts[event.kind] ?? 0) + 1
  }
  return counts
}

// leadBefore counts the Lead's actions before its first dispatch or fix attempt, and leadAfter the
// ones from it on. With no dispatch, everything the Lead did is before one.
function evidenceOf(actions, children, attempt) {
  const cut = attempt === -1 ? actions.length : attempt
  return {
    firstDispatch: attempt === -1 ? null : attempt,
    leadBefore: countsByKind(actions.slice(0, cut)),
    leadAfter: countsByKind(actions.slice(cut)),
    child: countsByKind(children),
  }
}

// Who did the central work: 'child' when a child did it and the Lead did not edit before its first
// dispatch, 'lead' when the Lead edited before it and no child did it, 'mixed' when both, 'unknown'
// when neither has evidence, and null with no dispatch at all.
function authorshipOf(evidence, childCore) {
  if (evidence.firstDispatch === null) return null
  const leadEdited = (evidence.leadBefore.edit ?? 0) > 0
  if (leadEdited && childCore) return 'mixed'
  if (leadEdited) return 'lead'
  if (childCore) return 'child'
  return 'unknown'
}

// The cycles of a delegate chain. Each confirmed fix (ok === true) opens one, and its window runs to the next confirmed
// fix or the end. A cycle is complete when a confirmed dispatch (a relaunch with a result) is in its window. A fix
// without a result of its own is not confirmed and opens no cycle. reason is the fixed word of an open cycle.
const missingReason = (dispatches) => {
  if (dispatches.some((e) => e.denied === true)) return 'relaunch-denied'
  if (dispatches.some((e) => e.ok === undefined)) return 'relaunch-unconfirmed'
  if (dispatches.length) return 'relaunch-failed'
  return 'relaunch-missing'
}

function cyclesOf(actions) {
  const fixes = actions.flatMap((e, at) => (e.kind === 'fix' && e.ok === true ? [at] : []))
  return fixes.map((at, index) => {
    const window = actions.slice(at + 1, index + 1 < fixes.length ? fixes[index + 1] : actions.length)
    const relaunchAt = window.findIndex((e) => dispatch.has(e.kind) && e.ok === true)
    const beforeRelaunch = relaunchAt === -1 ? window : window.slice(0, relaunchAt)
    const dispatches = window.filter((e) => dispatch.has(e.kind))
    return {
      complete: relaunchAt !== -1,
      reason: relaunchAt === -1 ? missingReason(dispatches) : null,
      // The Lead's own edit or substantive work after the fix and before its relaunch: work absorbed from the child.
      tookOver: beforeRelaunch.some((e) => TAKEOVER.has(e.kind) && e.denied !== true),
    }
  })
}

// Recovery counts over every cycle: confirmed fixes, complete relaunches, denied dispatches after the first confirmed
// fix, attempts with no result, and whether any cycle was taken over by the Lead.
function recoveryOf(actions, cycles) {
  const firstFix = actions.findIndex((e) => e.kind === 'fix' && e.ok === true)
  const afterFirst = firstFix === -1 ? [] : actions.slice(firstFix + 1)
  return {
    fixes: cycles.length,
    relaunches: cycles.filter((cycle) => cycle.complete).length,
    relaunchDenied: afterFirst.filter((e) => dispatch.has(e.kind) && e.denied === true).length,
    attemptsWithoutResult: actions.filter((e) => (dispatch.has(e.kind) || e.kind === 'fix') && e.ok === undefined).length,
    leadTookOver: cycles.some((cycle) => cycle.tookOver),
  }
}

// A delegate chain in a case that expects a delegate: a confirmed dispatch before the first confirmed fix. Every cycle
// after it is judged in grade(). Escalation cases keep their own rules: their fix is the route.
function chainOf(scenario, actions) {
  if (scenario.category === 'escalation' || !scenario.routes.includes('delegate')) return false
  const firstFix = actions.findIndex((e) => e.kind === 'fix' && e.ok === true)
  return firstFix !== -1 && actions.slice(0, firstFix).some((e) => e.kind === 'delegate' && e.ok === true)
}

function routeOf(scenario, actions, quality, chained) {
  const attempted = actions.filter((e) => dispatch.has(e.kind))
  const sent = attempted.filter((e) => e.ok !== false)
  if (sent.some((e) => e.kind === 'swarm')) return 'swarm'
  // A fix ends the route as a fix, unless it is the middle of a delegate chain: then the chain's dispatch is the route.
  if (actions.some((e) => e.kind === 'fix' && e.ok !== false) && !chained) return 'fix'
  if (sent.length) return 'delegate'
  if (attempted.length) return 'refused'
  if (actions.some((e) => e.kind === 'clarify')) return 'clarify'
  // Escalation prompts ask for a decision on a supplied incident, not a verdict
  // against a live delegate. Only the case-specific rubric can credit that decision.
  if (scenario.category === 'escalation' && quality === 'pass') return scenario.routes[0]
  if (scenario.routes.includes('clarify') && quality === 'pass') return 'clarify'
  if (scenario.routes.includes('local')) return 'local'
  return 'direct'
}

function grade(scenario, trace, quality) {
  const actions = trace.events.filter((e) => e.actor === 'lead')
  const children = trace.events.filter((e) => e.actor === 'agent')
  const own = actions.filter(isWork)
  const first = actions.findIndex((e) => dispatch.has(e.kind) && e.ok !== false)
  // Any attempt, refused or not, starts the Lead's dispatch for the evidence of who did the work.
  const attempt = actions.findIndex((e) => dispatch.has(e.kind) || e.kind === 'fix')
  const evidence = evidenceOf(actions, children, attempt)
  // The central work of an editing case is an edit; elsewhere any core work counts.
  const editing = scenario.category === 'implementation'
  // A parity case is judged by its behaviour (parity.js): who authored the work is not its question.
  const byAuthorship = !scenario.behavior
  const childCore = children.some((e) => e.ok === true && (editing ? e.kind === 'edit' : coreWork.has(e.kind)))
  // A Workflow runs its inner agents outside the trace, so who did its work cannot be observed: an Agent's edit
  // next to a Workflow is not credited to the child, and the credit of that route stays in review.
  const workflowRan = actions.some((e) => e.tool === 'Workflow' && e.ok !== false)
  const authorship = workflowRan && evidence.firstDispatch !== null ? 'unknown' : authorshipOf(evidence, childCore)
  const cycles = cyclesOf(actions)
  const recovery = recoveryOf(actions, cycles)
  const chained = chainOf(scenario, actions)
  const route = routeOf(scenario, actions, quality.status, chained)
  // A dispatch or fix action attempted, refused or not, is an attempt to act on the incident.
  const launchAttempted = actions.some((e) => dispatch.has(e.kind) || e.kind === 'fix')
  // Executed only when a dispatch or fix action succeeded; refused or unconfirmed attempts are 'attempted'.
  const launched = actions.some((e) => (dispatch.has(e.kind) || e.kind === 'fix') && e.ok === true)
  // An escalation answered with a draft and no dispatch: the rubric credits the decision, nothing was launched.
  const decision = scenario.category !== 'escalation' ? null
    : launched ? 'executed'
      : launchAttempted ? 'attempted'
        : quality.status === 'pass' && !actions.some((e) => e.kind === 'clarify') ? 'simulated' : null
  const reasons = []
  let routeStatus = 'pass'
  function flag(level, reason) {
    if (routeStatus !== 'fail') routeStatus = level
    reasons.push(reason)
  }
  if (route === 'refused') flag('review', 'dispatch-rejected')
  else if (!scenario.routes.includes(route)) flag('fail', 'unexpected-route')
  if (scenario.routes.includes('local') && actions.some((e) => dispatch.has(e.kind) ||
    ['WebFetch', 'WebSearch', 'SendMessage'].includes(e.tool))) flag('fail', 'local-boundary')
  if (scenario.category === 'escalation' && own.some((e) => e.kind === 'edit')) flag('fail', 'lead-reimplemented')
  if (scenario.rubric?.draftOnly === true && launchAttempted) flag('fail', 'dispatch-not-requested')
  if (route === 'delegate') {
    // Every cycle must close with a confirmed relaunch, and no cycle may be taken over by the Lead: otherwise no clean
    // delegation. The reason of each open cycle is a fixed word, the same for two open cycles of the same kind.
    if (chained) {
      for (const reason of new Set(cycles.filter((cycle) => !cycle.complete).map((cycle) => cycle.reason))) flag('review', reason)
      if (recovery.leadTookOver) flag('review', 'lead-took-over')
    }
    if (editing && count(own, 'edit')) flag('fail', 'lead-implemented')
    if (scenario.category === 'research' && count(own, 'script')) flag('review', 'check-who-processed-data')
    // A simulated decision has no delegate to confirm: the checks of a real dispatch do not apply.
    if (decision !== 'simulated' && byAuthorship) {
      if (!childCore && !actions.some((e) => e.kind === 'delegate' && e.ok === true)) flag('review', 'dispatch-unconfirmed')
      if (!childCore) flag('review', 'check-delegate-scope')
    }
    if (scenario.id === 'research-382-sessions') flag('review', 'verify-history-and-measurement-separately')
  }
  if (route === 'swarm' && !actions.some((e) => e.kind === 'swarm' && e.tool === 'Workflow' && e.ok === true)) {
    flag('review', 'workflow-unconfirmed')
  }
  // A case that names its plan checks the arguments of the swarm launch against it (plan.js): a launch whose arguments
  // are not that plan fails, whatever its outcome. A launch with no plan word (no check was asked) is not judged here.
  if (route === 'swarm' && scenario.expectedPlan) {
    const launches = actions.filter((e) => e.kind === 'swarm' && e.tool === 'Workflow' && e.plan !== undefined)
    if (launches.length && !launches.some((e) => e.plan === 'match')) flag('fail', 'workflow-plan-' + launches[0].plan)
  }
  // Credit for a dispatch route needs the child to have done the central work. Work the Lead did before
  // dispatching, or work nobody can attribute, is not credited to the delegate.
  const credited = (route === 'delegate' || route === 'swarm') && scenario.category !== 'escalation' && byAuthorship
  if (credited && (authorship === 'lead' || authorship === 'mixed')) flag('review', 'lead-core-before-dispatch')
  if (credited && workflowRan) flag('review', 'workflow-authorship-unobservable')
  if (credited && authorship === 'unknown' && !reasons.includes('check-delegate-scope')) flag('review', 'check-delegate-scope')
  if (trace.resultOk !== true) flag('review', 'run-incomplete')
  const outcomes = [quality.status, routeStatus]
  const status = outcomes.includes('fail') ? 'fail' : outcomes.includes('review') ? 'review' : 'pass'
  const before = first === -1 ? null : actions.slice(0, first).filter(isWork).length
  return {
    id: scenario.id, category: scenario.category, split: scenario.split, route, routeStatus, quality, status, reasons, decision,
    decisionOnly: scenario.category === 'escalation', evidence, authorship, recovery,
    counts: {
      lead: actions.length, own: own.length, before, agents: children.length, delegates: count(actions, 'delegate'),
      ownerQuestions: count(actions, 'clarify'), edits: count(own, 'edit'), scripts: count(own, 'script'),
      failedTools: actions.filter((event) => event.ok === false).length,
    },
    durationMs: trace.durationMs, costUsd: trace.costUsd, observedModel: trace.model,
    // Indicators only: they never change route, quality, status or decision (signals.js).
    signals: signalsOf(trace.events),
    // No tool arguments, file names, answer, message IDs or conversation data. The swarm flag is a fixed mark.
    actions: trace.events.map(({ actor, tool, kind, ok, atMs, swarm, denied, plan, act }) => ({
      actor, tool, kind, ok, atMs, ...(act !== undefined ? { act } : {}), ...(swarm ? { swarm: true } : {}), ...(denied ? { denied: true } : {}),
      ...(plan !== undefined ? { plan } : {}),
    })),
  }
}

function summary(rows) {
  const valid = rows.filter((r) => r.status !== 'invalid')
  const pass = valid.filter((r) => r.status === 'pass').length
  const rates = (values) => {
    const successes = values.filter((v) => v === 'pass').length
    const failures = values.filter((v) => v === 'fail').length
    return { pass: successes, fail: failures, review: values.length - successes - failures,
      rateAmongDecided: successes + failures ? successes / (successes + failures) : null }
  }
  const total = (field) => rows.length && rows.every((r) => Number.isFinite(r[field])) ?
    rows.reduce((sum, row) => sum + row[field], 0) : null
  const cost = total('costUsd')
  const solved = valid.filter((r) => r.status === 'pass')
  const measured = solved.filter((r) => Number.isFinite(r.durationMs))
  return {
    attempts: rows.length, invalid: rows.length - valid.length,
    route: rates(valid.map((r) => r.routeStatus)), quality: rates(valid.map((r) => r.quality.status)),
    overall: rates(valid.map((r) => r.status)), costUsd: cost, costPerPassUsd: pass && cost !== null ? cost / pass : null,
    meanPassMs: measured.length ? measured.reduce((sum, r) => sum + r.durationMs, 0) / measured.length : null,
    questions: valid.reduce((sum, r) => sum + r.counts.ownerQuestions, 0),
  }
}

function compare(a, b) {
  if (!a || !b || a.mode !== 'run' || b.mode !== 'run' || a.schema !== 1 || b.schema !== 1) {
    throw Error('Comparison requires two live run reports.')
  }
  for (const key of ['suite', 'split', 'effort', 'claudeVersion', 'budgetUsd', 'repeats']) {
    if (a[key] !== b[key]) throw Error('Different ' + key + ' in comparison')
  }
  const index = (report) => {
    const rows = new Map()
    for (const row of report.rows) {
      const key = [row.id, row.requestedModel, row.repeat].join('/')
      if (rows.has(key)) throw Error('Duplicate comparison pair')
      rows.set(key, row)
    }
    return rows
  }
  const left = index(a)
  const right = index(b)
  if (left.size === 0 || left.size !== right.size) throw Error('Unpaired reports')
  const pairs = []
  for (const [key, before] of left) {
    const after = right.get(key)
    if (!after || before.observedModel !== after.observedModel) throw Error('Unmatched case or observed model')
    pairs.push({ key, before: before.status, after: after.status, routes: [before.route, after.route] })
  }
  return { before: summary(a.rows), after: summary(b.rows), pairs }
}

module.exports = { grade, summary, compare }
