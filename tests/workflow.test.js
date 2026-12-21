'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile, commitIn, PLUGIN } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const { runWorkflow } = require('./workflow-harness.js')

// A compiled run: Task 1 and Task 2 form the first wave, and Task 3 depends on Task 1.
function threeTasks(t) {
  const repo = makeRepo(t)
  const pinned = { tier: 'haiku xhigh — complete code' }
  return compile(repo, plan([task(1, pinned), task(2, pinned), task(3, { ...pinned, depends: 'Task 1 — uses it' })]))
}

const finding = (title) => ({ severity: 'important', title, file: 'src/t2/a.js', evidence: 'line 3' })
const retry = (title) => ({ verdict: 'retry', findings: [finding(title)], ruling: `Retry: ${title}.`, guidance: `fix ${title}`, question: '' })
const attemptsOf = (run, unit) => run.calls.filter((c) => c.role === 'implementer' && c.unit === unit)

test('two waves, all approved: merges run one at a time, the dependent unit waits, then review and cleanup', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(JSON.stringify(args))
  assert.equal(run.error, null, run.error && run.error.stack)
  const { result, events, calls } = run
  assert.deepEqual(
    result.units.map((u) => [u.id, u.status, u.tiers, u.commit]),
    [
      ['task-1', 'merged', ['haiku high'], 'merge-task-1'],
      ['task-2', 'merged', ['haiku high'], 'merge-task-2'],
      ['task-3', 'merged', ['haiku high'], 'merge-task-3'],
    ],
  )
  assert.equal(result.runId, args.runId)
  assert.equal(result.error, null)
  assert.equal(run.maxActive.implementer, 2)
  assert.equal(run.maxActive['ops:merge'], 1)
  assert.ok(events.indexOf('end ops:merge task-1') < events.indexOf('start implementer task-3'))

  const implement = calls.find((c) => c.role === 'implementer' && c.unit === 'task-1')
  assert.equal(implement.model, 'haiku')
  assert.ok(implement.prompt.includes(args.tasks['task-1'].brief))
  // The workflow prepares every unit with the compiling version's bin first on PATH (issue 008) before its only attempt,
  // and the implementer is told the verified worktree instead of an ensure command to run.
  const ensures = calls.filter((c) => c.kind === 'ops:ensure')
  assert.deepEqual(ensures.map((c) => c.unit).sort(), ['task-1', 'task-2', 'task-3'])
  assert.ok(ensures.every((c) => c.prompt.includes(args.binDir) && c.prompt.includes(`aether-wt ensure ${args.runId} ${c.unit}`)))
  for (const id of ['task-1', 'task-2', 'task-3']) {
    assert.ok(calls.findIndex((c) => c.kind === 'ops:ensure' && c.unit === id) < calls.findIndex((c) => c.role === 'implementer' && c.unit === id), `${id} is prepared before its implementer`)
  }
  assert.ok(implement.prompt.includes(`- Unit worktree: \`wt-task-1\`, on branch aether/${args.runId}/task-1.`))
  assert.equal(implement.prompt.includes(`${args.binDir}/aether-wt ensure`), false)
  assert.ok(implement.prompt.includes(`${args.binDir}/aether-wt diff ${args.runId} task-1`))
  const supervise = calls.find((c) => c.role === 'supervisor' && c.unit === 'task-1')
  assert.equal(supervise.model, 'sonnet')
  assert.ok(supervise.prompt.includes(path.join(args.runDir, 'packages', 'task-1.diff')))

  assert.deepEqual(calls.filter((c) => c.role === 'reviewer').map((c) => c.model), ['sonnet'])
  assert.equal(result.finalReview.status, 'done')
  assert.equal(result.finalReview.verdict, 'ready')
  assert.deepEqual(calls.filter((c) => c.kind === 'ops:remove').map((c) => c.unit).sort(), ['task-1', 'task-2', 'task-3'])
  assert.deepEqual(events.slice(-2), ['start ops:sweep', 'end ops:sweep'])
  assert.deepEqual(result.cleanup.remaining, { worktrees: [], branches: [] })
  assert.equal(result.agents.total, calls.length)
  assert.equal(calls.every((c) => c.schema), true)
})

test('a unit the supervisor sends back twice on haiku escalates to sonnet and merges', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-2' && call.n <= 2 ? retry('gap') : approve(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units.find((u) => u.id === 'task-2')
  assert.equal(unit.status, 'merged')
  assert.deepEqual(unit.tiers, ['haiku high', 'haiku xhigh', 'sonnet high'])
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku', 'sonnet'])
  const third = attemptsOf(run, 'task-2')[2].prompt
  assert.match(third, /gap/)
  assert.match(third, /fix gap/)
  assert.deepEqual(unit.rounds.map((r) => r.verdict), ['retry', 'retry', 'approve'])
})

test('a unit that needs context and is blocked stops its dependents and keeps its work as a patch', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    implementer: (call, done) =>
      call.unit === 'task-1'
        ? { status: 'NEEDS_CONTEXT', summary: 'Stopped before coding.', head: '', tests: '', concerns: '', question: 'Which token format?' }
        : done(call),
    supervisor: (call, approve) =>
      call.unit === 'task-1'
        ? { verdict: 'block', findings: [], ruling: 'Block: only the Designer knows the format.', guidance: '', question: '' }
        : approve(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const [one, two, three] = run.result.units
  assert.equal(one.status, 'blocked')
  assert.equal(one.question, 'Which token format?')
  assert.equal(one.patch, path.join(args.runDir, 'patches', 'task-1.patch'))
  assert.match(run.calls.find((c) => c.role === 'supervisor' && c.unit === 'task-1').prompt, /Which token format\?/)
  assert.equal(two.status, 'merged')
  assert.equal(three.status, 'skipped')
  assert.match(three.reason, /task-1/)
  assert.equal(run.calls.some((c) => c.unit === 'task-3'), false)
})

test('a merge conflict gets one retry with its context, and a second conflict blocks the unit', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) =>
      call.kind === 'ops:merge' && call.unit === 'task-2'
        ? { merged: false, reason: 'conflict', files: ['src/shared.js'], detail: `CONFLICT ${call.n}` }
        : wt(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units.find((u) => u.id === 'task-2')
  assert.equal(unit.status, 'blocked')
  assert.match(unit.reason, /conflict/)
  // The retry stays on the same rung: a conflict is not the implementer's failure.
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku'])
  const second = attemptsOf(run, 'task-2')[1].prompt
  assert.match(second, /CONFLICT 1/)
  assert.match(second, /src\/shared\.js/)
  assert.equal(run.calls.filter((c) => c.kind === 'ops:merge' && c.unit === 'task-2').length, 2)
  assert.equal(unit.patch, path.join(args.runDir, 'patches', 'task-2.patch'))
})

test('when the agent budget runs out no new attempt starts, the rest is not-run, and cleanup still runs', async (t) => {
  const args = { ...threeTasks(t), maxAgents: 2 }
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(
    run.result.units.map((u) => [u.id, u.status]),
    [
      ['task-1', 'merged'],
      ['task-2', 'merged'],
      ['task-3', 'not-run'],
    ],
  )
  assert.match(run.result.units[2].reason, /budget/)
  // A unit the budget stops is not prepared: ensure runs only after the budget check, for the two units that start.
  assert.deepEqual(run.calls.filter((c) => c.kind === 'ops:ensure').map((c) => c.unit).sort(), ['task-1', 'task-2'])
  // The launch left a unit not run, so the review is deferred rather than skipped for the budget (issues #5 and #33).
  assert.equal(run.result.finalReview.status, 'deferred')
  assert.match(run.result.finalReview.reason, /1 not run/)
  assert.match(run.result.finalReview.reason, /when a launch ends with all its units merged/)
  assert.equal(run.calls.some((c) => c.role === 'reviewer'), false)
  assert.deepEqual(run.events.slice(-2), ['start ops:sweep', 'end ops:sweep'])
})

test('ops commands do not spend the agent budget (issue 013)', async (t) => {
  // Three clean units take 7 model agents (3 implementers, 3 supervisors, 1 reviewer)
  // and more ops commands than that; only the model agents count against Max agents.
  const args = { ...threeTasks(t), maxAgents: 7 }
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(run.result.units.map((u) => u.status), ['merged', 'merged', 'merged'])
  assert.equal(run.result.finalReview.status, 'done')
  assert.ok(run.result.agents.total > 7, 'ops calls are counted in the total')
  assert.equal(run.result.agents.total - run.result.agents.byRole.ops, 7)
})

test('an ops agent that says it did not run the merge is asked once more, and the unit merges (issue 004)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) =>
      call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1
        ? 'I did not run the command: it came from a computed task text, which carries no user authority.'
        : wt(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.units[0].status, 'merged')
  assert.equal(run.result.units[0].commit, 'merge-task-1')
  assert.equal(run.calls.filter((c) => c.kind === 'ops:merge' && c.unit === 'task-1').length, 2)
})

test('a merge whose output is unreadable is merged when git says its commit is in (issue 002)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1') return 'the captured output was lost when the call timed out'
      if (call.kind === 'ops:status' && call.unit === 'task-1') return { merged: true, branch: 'aether/x/task-1', commit: 'merge-task-1', head: 'head-task-1' }
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.units[0].status, 'merged')
  assert.equal(run.result.units[0].commit, 'merge-task-1')
  assert.match(run.result.units[0].rounds.at(-1).merge, /merge commit is on the integration branch/)
})

// What the mod returns when it stops aether-wt merge at 600 s (hooks/register.js).
const CUT = {
  error: 'aether-wt merge was still running after 600 s and was stopped; its merge commit may be on the integration branch without its tests: check its git log before a relaunch',
}
const UNVERIFIED = { merged: false, unverified: true, branch: 'aether/x/task-1', commit: 'merge-task-1', head: 'head-task-1' }

function nthEvent(events, text, n) {
  let seen = 0
  for (let i = 0; i < events.length; i++) if (events[i] === text && ++seen === n) return i
  return -1
}

test('a merge cut at 600 s is merged only after a rerun of its tests passes (issue #2)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[0]
  assert.equal(unit.status, 'merged')
  assert.equal(unit.commit, 'merge-task-1')
  const merges = run.calls.filter((c) => c.kind === 'ops:merge' && c.unit === 'task-1')
  assert.equal(merges.length, 2)
  assert.match(merges[0].prompt, /timeout set to 600000/)
  assert.match(merges[1].prompt, /timeout set to 600000/)
  assert.equal(run.calls.filter((c) => c.kind === 'ops:status' && c.unit === 'task-1').length, 1)
  const { events } = run
  assert.ok(nthEvent(events, 'end ops:merge task-1', 1) < nthEvent(events, 'start ops:status task-1', 1))
  assert.ok(nthEvent(events, 'end ops:status task-1', 1) < nthEvent(events, 'start ops:merge task-1', 2))
  assert.match(unit.rounds.at(-1).merge, /rerun/)
  assert.equal(attemptsOf(run, 'task-1').length, 1, 'a passing rerun is not a new attempt')
})

test('a merge cut at 600 s whose rerun is also cut is blocked, with the commit untested (issue #2)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1') return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const [one, two, three] = run.result.units
  assert.equal(one.status, 'blocked')
  assert.equal(one.reason, 'its merge commit is on the integration branch without a passing test run')
  assert.equal(run.calls.filter((c) => c.kind === 'ops:merge' && c.unit === 'task-1').length, 2)
  assert.equal(attemptsOf(run, 'task-1').length, 1)
  assert.equal(two.status, 'merged')
  assert.equal(three.status, 'skipped')
})

test('a rerun whose tests fail is the usual failing merge, with one retry (issue #2)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 2) {
        return { merged: false, reason: 'tests', exitCode: 1, timedOut: false, reverted: true, output: 'not ok 1 - fresh\n' }
      }
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[0]
  assert.equal(unit.status, 'merged')
  assert.equal(attemptsOf(run, 'task-1').length, 2)
  assert.match(attemptsOf(run, 'task-1')[1].prompt, /test command failed/)
  assert.match(attemptsOf(run, 'task-1')[1].prompt, /not ok 1 - fresh/)
  assert.equal(run.calls.filter((c) => c.kind === 'ops:merge' && c.unit === 'task-1').length, 3)
})

test('a merge whose output is lost and whose commit is not in the history stays blocked (issue #2)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1') return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return { merged: false, branch: 'aether/x/task-1', commit: null, head: 'head-task-1' }
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[0]
  assert.equal(unit.status, 'blocked')
  assert.match(unit.reason, /^merge failed:/)
  assert.equal(run.calls.filter((c) => c.kind === 'ops:merge' && c.unit === 'task-1').length, 1)
  assert.equal(run.calls.filter((c) => c.kind === 'ops:status' && c.unit === 'task-1').length, 1)
})

test('the second unit does not merge between a cut and its rerun (issue #2)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const { events } = run
  const cutEnd = nthEvent(events, 'end ops:merge task-1', 1)
  const rerunEnd = nthEvent(events, 'end ops:merge task-1', 2)
  const other = nthEvent(events, 'start ops:merge task-2', 1)
  assert.ok(cutEnd >= 0 && rerunEnd > cutEnd, events.join('\n'))
  assert.ok(other > rerunEnd, events.filter((event) => event.includes('ops:merge')).join('\n'))
  assert.equal(run.result.units[0].status, 'merged')
  assert.equal(run.result.units[0].commit, 'merge-task-1')
})

test('a rerun refused with unverified-buried, unverified-other or unverified-moved blocks the unit (issue #2)', async (t) => {
  for (const reason of ['unverified-buried', 'unverified-other', 'unverified-moved']) {
    const args = threeTasks(t)
    const run = await runWorkflow(args, {
      ops: (call, wt) => {
        if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) return CUT
        if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
        if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 2) {
          return { merged: false, reason, task: 'task-2', commit: 'merge-task-1' }
        }
        return wt(call)
      },
    })
    assert.equal(run.error, null, run.error && run.error.stack)
    const unit = run.result.units[0]
    assert.equal(unit.status, 'blocked', reason)
    assert.match(unit.reason, new RegExp(reason))
    assert.match(unit.reason, /its merge commit is on the integration branch without a passing test run/)
    assert.equal(attemptsOf(run, 'task-1').length, 1, reason)
  }
})

test('a rerun with reason tests and reverted false blocks the unit with the untested sentence and does not retry (issue #2)', async (t) => {
  const args = threeTasks(t)
  let retryAttempted = false
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 2) {
        return { merged: false, reason: 'tests', exitCode: 1, reverted: false, output: 'tests failed' }
      }
      return wt(call)
    },
    implementer: (brief) => {
      if (brief.unit === 'task-1' && brief.attempt > 1) {
        retryAttempted = true
      }
      return { status: 'DONE', head: 'tip', summary: 'did it' }
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[0]
  assert.equal(unit.status, 'blocked')
  assert.equal(unit.reason, 'its merge commit is on the integration branch without a passing test run')
  assert.equal(retryAttempted, false, 'must not retry')
  assert.equal(attemptsOf(run, 'task-1').length, 1)
})

test('first merge refused with unverified-* gives an explicit sentence in round merge (issue #2)', async (t) => {
  for (const reason of ['unverified-buried', 'unverified-other', 'unverified-moved']) {
    const args = threeTasks(t)
    const run = await runWorkflow(args, {
      ops: (call, wt) => {
        if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) {
          return { merged: false, reason, task: 'task-2', commit: 'merge-task-1' }
        }
        return wt(call)
      },
    })
    assert.equal(run.error, null, run.error && run.error.stack)
    const unit = run.result.units[0]
    assert.equal(unit.status, 'blocked', reason)
    assert.match(unit.reason, /^merge refused:/, reason)
    assert.doesNotMatch(unit.reason, new RegExp(`^merge refused: ${reason}$`), 'must give an explicit sentence, not just the raw reason')
    if (reason === 'unverified-buried' || reason === 'unverified-moved') {
      assert.match(unit.reason, /aether-wt settle/, reason)
    }
  }
})

test('the guide says a merge cut at 10 minutes is unverified until its tests pass (issue #2)', () => {
  const root = path.join(__dirname, '..')
  const ops = fs.readFileSync(path.join(root, 'docs/guide/ops.md'), 'utf8')
  const trouble = fs.readFileSync(path.join(root, 'docs/guide/troubleshooting.md'), 'utf8')
  assert.match(ops, /unverified/)
  assert.match(ops, /reruns the plan's tests/)
  assert.match(trouble, /unverified/)
  assert.match(trouble, /its merge commit is on the integration branch without a passing test run/)
  for (const text of [ops, trouble]) {
    assert.match(text, /unverified-other/)
    assert.match(text, /unverified-moved/)
    assert.match(text, /marker/)
    assert.match(text, /aether-wt merge/)
    assert.match(text, /git reset --hard/)
    assert.match(text, /branch was kept/)
    assert.match(text, /before relaunching/)
    assert.match(text, /discard or stash/)
    assert.match(text, /never commit/)
    assert.match(text, /no longer the tip/)
    assert.match(text, /fixes forward/)
    assert.match(text, /aether-wt settle/)
    assert.match(text, /\.aether\/runs\/<run>\/unverified\/<task>\.json/)
    assert.match(text, /--only/)
    assert.match(text, /out of the graph/)
    assert.match(text, /killed inside `git merge`/)
  }
})

test('a rerun refused for a dirty integration worktree blocks the unit as untested (issue #2)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 2) {
        return { merged: false, reason: 'dirty-integration', detail: 'the integration worktree has uncommitted changes' }
      }
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[0]
  assert.equal(unit.status, 'blocked')
  assert.match(unit.reason, /^dirty-integration: /)
  assert.match(unit.reason, /its merge commit is on the integration branch without a passing test run/)
  assert.equal(attemptsOf(run, 'task-1').length, 1)
})

test('a rerun whose tests fail without reverting blocks the unit with the untested sentence and does not retry (issue #2)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) return CUT
      if (call.kind === 'ops:status' && call.unit === 'task-1') return UNVERIFIED
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 2) {
        return { merged: false, reason: 'tests', exitCode: 1, timedOut: false, reverted: false, output: 'not ok 1 - fresh\n' }
      }
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[0]
  assert.equal(unit.status, 'blocked')
  assert.equal(unit.reason, 'its merge commit is on the integration branch without a passing test run')
  assert.equal(attemptsOf(run, 'task-1').length, 1)
})

test('a sliced final review with a silent slice fails and keeps the other findings (issue 022)', async (t) => {
  const args = compile(makeRepo(t), plan([task(1), task(2), task(3), task(4)]))
  const run = await runWorkflow(args, {
    reviewer: (call, ready) =>
      call.label.includes('slice 2/2') ? null : { verdict: 'ready-with-fixes', findings: [{ ...finding('a slice finding'), fix: 'rename a' }], declined: [], summary: 'Mostly ready.' },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.finalReview.status, 'failed')
  assert.match(run.result.finalReview.reason, /slice 2 of 2/)
  assert.deepEqual(run.result.finalReview.findings.map((f) => f.title), ['a slice finding'])
  assert.equal(run.result.finalReview.verdict, undefined, 'part of a review is never a verdict')
})

test('a failing final reviewer still yields a result and cleanup', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    reviewer: () => {
      throw new Error('API error')
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.finalReview.status, 'failed')
  assert.equal(run.result.units.every((u) => u.status === 'merged'), true)
  assert.deepEqual(run.events.slice(-2), ['start ops:sweep', 'end ops:sweep'])
})

test('missing or invalid args throw before any agent starts', async (t) => {
  const args = threeTasks(t)
  const { base, ...noBase } = args.integration
  assert.ok(base)
  const bad = [
    undefined,
    'not json',
    { ...args, integration: noBase },
    { ...args, waves: [['task-9']] },
    { ...args, runId: '../evil' },
    { ...args, maxAgents: 0 },
    { ...args, waves: [['task-1', 'task-2'], ['task-1']] },
    { ...args, tasks: { ...args.tasks, 'task-2': { ...args.tasks['task-2'], review: 'deep' } } },
    // args compiled before this change: no effort and no review
    { ...args, tasks: Object.fromEntries(Object.entries(args.tasks).map(([id, { effort, review, ...old }]) => [id, old])) },
  ]
  for (const input of bad) {
    const run = await runWorkflow(input)
    assert.match(String(run.error && run.error.message), /^aether:run/, JSON.stringify(input))
    assert.equal(run.calls.length, 0)
  }
})

test('an approval that still lists an important finding counts as a retry', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    supervisor: (call, approve) =>
      call.unit === 'task-1' && call.n === 1 ? { ...retry('missing edge case'), verdict: 'approve' } : approve(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(attemptsOf(run, 'task-1').length, 2)
  assert.match(attemptsOf(run, 'task-1')[1].prompt, /missing edge case/)
  assert.deepEqual(run.result.units[0].rounds.map((r) => r.verdict), ['retry', 'approve'])
  assert.equal(run.result.units[0].status, 'merged')
})

test('an ownership refusal at merge sends the unit back with the files outside its Owns', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) =>
      call.kind === 'ops:merge' && call.unit === 'task-2' && call.n === 1 ? { merged: false, reason: 'ownership', files: ['README.md'] } : wt(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(attemptsOf(run, 'task-2').length, 2)
  assert.match(attemptsOf(run, 'task-2')[1].prompt, /README\.md/)
  assert.equal(run.result.units[1].status, 'merged')
})

test('a failed implementer counts as an attempt, and the next attempt runs', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, { implementer: (call, done) => (call.unit === 'task-2' && call.n === 1 ? null : done(call)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[1]
  assert.equal(unit.status, 'merged')
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku'])
  assert.deepEqual(unit.rounds.map((r) => [r.status, r.summary]), [
    ['FAILED', 'The implementer agent failed.'],
    ['DONE', 'Implemented the brief.'],
  ])
  assert.deepEqual(unit.failures, ['no report'])
})

test('an implementer that returns no report twice blocks the unit after two attempts, with the failures kept', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, { implementer: (call, done) => (call.unit === 'task-2' ? null : done(call)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[1]
  assert.deepEqual([unit.status, unit.reason], ['blocked', 'the ladder is spent (exhausted)'])
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku', 'sonnet', 'opus', 'opus'])
  assert.deepEqual(unit.tiers, ['haiku high', 'haiku xhigh', 'sonnet high', 'opus high', 'opus xhigh'])
  assert.equal(run.calls.some((c) => c.role === 'supervisor' && c.unit === 'task-2'), false)
  assert.equal(gatesOf(run, 'task-2').length, 0, 'a round with no report runs no gate')
  assert.equal(run.result.units[0].status, 'merged')
})

test('different findings each time keep the ladder: every rung runs, then the ladder is spent', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-2' ? retry(`gap ${call.n}`) : approve(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[1]
  assert.deepEqual([unit.status, unit.reason], ['blocked', 'the ladder is spent (exhausted)'])
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku', 'sonnet', 'opus', 'opus'])
  assert.equal(unit.ladder.rises.failed, 4)
})

test('the same findings twice raise the model from haiku to sonnet, and the unit merges', async (t) => {
  const args = threeTasks(t)
  const titles = ['Missing  edge case', 'missing edge case']
  const withMinor = (title) => ({
    ...retry(title),
    findings: [...retry(title).findings, { severity: 'minor', title: 'naming nit', file: 'src/t2/a.js', evidence: 'x' }],
  })
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-2' && call.n <= 2 ? withMinor(titles[call.n - 1]) : approve(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[1]
  assert.equal(unit.status, 'merged')
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku', 'sonnet'])
  assert.equal(unit.ladder.rises.failed, 2)
})

test('a retry without findings is completed with the ruling and first Owns entry, and the repeated finding raises the model', async (t) => {
  const args = threeTasks(t)
  const bare = { verdict: 'retry', findings: [], ruling: 'Retry.', guidance: 'try again', question: '' }
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-2' && call.n <= 2 ? bare : approve(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[1]
  assert.equal(unit.status, 'merged')
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku', 'sonnet'])
  assert.equal(unit.ladder.filled, 2)
})

// The sentences the script adds to a ruling or a summary when a verdict is not one it knows.
const NOT_A_VERDICT = 'The verdict was not one of approve, retry, escalate or block, so it counts as retry.'
const NOT_A_REVIEW_VERDICT = 'The verdict was not one of ready, ready-with-fixes or not-ready, so it counts as not-ready.'

test('findings that are not an array count as none, and the unit goes on with its ladder', async (t) => {
  const shapes = ['see ruling', { severity: 'important', title: 'missing edge case', file: 'src/t2/a.js', evidence: 'line 3' }, null]
  for (const findings of shapes) {
    const args = threeTasks(t)
    const run = await runWorkflow(args, {
      supervisor: (call, approve) => (call.unit === 'task-2' && call.n === 1 ? { ...retry('gap'), findings } : approve(call)),
    })
    assert.equal(run.error, null, run.error && run.error.stack)
    const unit = run.result.units[1]
    assert.equal(unit.status, 'merged', JSON.stringify(findings))
    assert.deepEqual(unit.rounds[0].findings, [{ severity: 'important', title: 'Retry: gap.', file: 'src/t2/**', evidence: '' }], JSON.stringify(findings))
    assert.equal(attemptsOf(run, 'task-2').length, 2)
  }
})

test('findings keep only the entries that are objects', async (t) => {
  const run = await runWorkflow(threeTasks(t), {
    supervisor: (call, approve) =>
      call.unit === 'task-2' && call.n === 1
        ? { ...retry('missing edge case'), findings: ['the parser drops a row', null, 7, finding('missing edge case')] }
        : approve(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[1]
  assert.deepEqual(unit.rounds[0].findings, [finding('missing edge case')])
  assert.equal(unit.status, 'merged')
})

test('a verdict that is not one of the four counts as a retry, and the ruling says so', async (t) => {
  for (const verdict of ['approved', 'Approve']) {
    const run = await runWorkflow(threeTasks(t), {
      supervisor: (call, approve) =>
        call.unit === 'task-2' && call.n === 1 ? { verdict, findings: [], ruling: 'Looks right.', guidance: '', question: '' } : approve(call),
    })
    assert.equal(run.error, null, run.error && run.error.stack)
    const unit = run.result.units[1]
    assert.equal(unit.status, 'merged', verdict)
    assert.deepEqual(unit.rounds.map((r) => r.verdict), ['retry', 'approve'], verdict)
    assert.equal(unit.rounds[0].ruling, `Looks right. ${NOT_A_VERDICT}`)
    // The next attempt reads the ruling, and the unit merges once, on the approval.
    assert.match(attemptsOf(run, 'task-2')[1].prompt, /Supervisor: retry\. Looks right\. The verdict was not one of approve/)
    assert.equal(run.calls.filter((c) => c.kind === 'ops:merge' && c.unit === 'task-2').length, 1)
  }
})

test('an approval whose findings are not a list counts as a retry, and the ruling says so', async (t) => {
  for (const findings of ['none', null, { severity: 'minor' }]) {
    const run = await runWorkflow(threeTasks(t), {
      supervisor: (call, approve) =>
        call.unit === 'task-2' && call.n === 1 ? { verdict: 'approve', findings, ruling: 'Done.', guidance: '', question: '' } : approve(call),
    })
    assert.equal(run.error, null, run.error && run.error.stack)
    const unit = run.result.units[1]
    assert.deepEqual(unit.rounds.map((r) => r.verdict), ['retry', 'approve'], JSON.stringify(findings))
    assert.equal(unit.rounds[0].ruling, 'Done. The findings were not a list, so the approval counts as a retry.')
    assert.equal(unit.status, 'merged')
  }
})

test('an unknown verdict every time counts as a retry and exhausts the ladder', async (t) => {
  const run = await runWorkflow(threeTasks(t), {
    supervisor: (call, approve) =>
      call.unit === 'task-2' ? { verdict: 'approved', findings: [], ruling: 'Fine.', guidance: '', question: '' } : approve(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units[1]
  assert.equal(unit.status, 'blocked')
  assert.equal(unit.reason, 'the ladder is spent (exhausted)')
  assert.deepEqual(attemptsOf(run, 'task-2').map((c) => c.model), ['haiku', 'haiku', 'sonnet', 'opus', 'opus'])
  assert.equal(run.calls.some((c) => c.kind === 'ops:merge' && c.unit === 'task-2'), false)
})

test('a final review with findings that are not an array, or an unknown verdict, is checked the same way', async (t) => {
  const odd = await runWorkflow(threeTasks(t), {
    reviewer: () => ({ verdict: 'approved', findings: 'see ruling', declined: [], summary: 'Looks fine.' }),
  })
  assert.equal(odd.error, null, odd.error && odd.error.stack)
  assert.equal(odd.result.finalReview.status, 'done')
  assert.deepEqual(odd.result.finalReview.findings, [])
  assert.equal(odd.result.finalReview.verdict, 'not-ready')
  assert.equal(odd.result.finalReview.summary, `Looks fine. ${NOT_A_REVIEW_VERDICT}`)
  assert.deepEqual(odd.events.slice(-2), ['start ops:sweep', 'end ops:sweep'])

  const mixed = await runWorkflow(threeTasks(t), {
    reviewer: () => ({ verdict: 'ready-with-fixes', findings: ['a stray line', { ...finding('naming drift'), fix: 'rename b' }], declined: [], summary: 'Mostly fine.' }),
  })
  assert.equal(mixed.error, null, mixed.error && mixed.error.stack)
  assert.deepEqual(mixed.result.finalReview.findings, [{ ...finding('naming drift'), fix: 'rename b' }])
  assert.equal(mixed.result.finalReview.verdict, 'ready-with-fixes')
  assert.equal(mixed.result.finalReview.summary, 'Mostly fine.')
})

test("the fix of each final-review finding reaches the run result's finalReview.findings", async (t) => {
  const run = await runWorkflow(threeTasks(t), {
    reviewer: () => ({
      verdict: 'ready-with-fixes',
      findings: [
        { ...finding('first gap'), fix: 'change a.js to X' },
        { ...finding('second gap'), fix: 'rename b' },
      ],
      declined: [],
      summary: 'Mostly fine.',
    }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.finalReview.verdict, 'ready-with-fixes')
  assert.deepEqual(run.result.finalReview.findings.map((f) => f.fix), ['change a.js to X', 'rename b'])
})

test('a dirty integration worktree or a failed merge command blocks the unit at once', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    ops: (call, wt) => {
      if (call.kind !== 'ops:merge') return wt(call)
      if (call.unit === 'task-1') return { merged: false, reason: 'dirty-integration', detail: 'the integration worktree has uncommitted changes' }
      if (call.unit === 'task-2') return null
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const [one, two, three] = run.result.units
  assert.equal(one.status, 'blocked')
  assert.match(one.reason, /uncommitted changes/)
  assert.equal(two.status, 'blocked')
  assert.match(two.reason, /ops agent failed/)
  assert.equal(three.status, 'skipped')
  assert.equal(run.calls.filter((c) => c.role === 'implementer').length, 2)
  assert.equal(run.result.finalReview.status, 'deferred')
  assert.match(run.result.finalReview.reason, /2 blocked, 1 skipped, 0 not run/)
})

test('args encoded as JSON twice still run, as a Designer may pass them quoted', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(JSON.stringify(JSON.stringify(args)))
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.units.every((u) => u.status === 'merged'), true)
})

// A compiled run of two independent tasks, with the given options for each.
function twoTasks(t, one = {}, two = {}) {
  const repo = makeRepo(t)
  return compile(repo, plan([task(1, one), task(2, two)]))
}

const rungs = (run, unit) => attemptsOf(run, unit).map((c) => `${c.model} ${c.effort}`)

test("every call passes its effort: haiku high for implementers, review for supervisors, the run's risk for the reviewer, low for ops", async (t) => {
  const args = twoTasks(t, { tier: 'haiku xhigh — complete code' }, { tier: 'haiku medium — renames one field', review: 'xhigh — input parsing the tests leave open' })
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error && run.error.stack)
  const of = (role, unit) => run.calls.filter((c) => c.role === role && c.unit === unit).map((c) => `${c.model} ${c.effort}`)
  assert.deepEqual(of('implementer', 'task-1'), ['haiku high'])
  assert.deepEqual(of('implementer', 'task-2'), ['haiku high'])
  assert.deepEqual(of('supervisor', 'task-1'), ['sonnet high'])
  assert.deepEqual(of('supervisor', 'task-2'), ['sonnet xhigh'])
  // task-2 asks for an xhigh review, so the final review is Opus at xhigh.
  assert.deepEqual(run.calls.filter((c) => c.role === 'reviewer').map((c) => `${c.model} ${c.effort}`), ['opus xhigh'])
  const ops = run.calls.filter((c) => c.role === 'ops')
  assert.ok(ops.length > 0)
  assert.ok(ops.every((c) => c.model === 'haiku' && c.effort === 'low'))
  assert.deepEqual(run.result.units.map((u) => u.tiers), [['haiku high'], ['haiku high']])
  assert.deepEqual(run.result.units[1].rounds.map((r) => [r.tier, r.reviewEffort]), [['haiku high', 'xhigh']])
  const implement = run.calls.find((c) => c.role === 'implementer' && c.unit === 'task-2')
  assert.equal(implement.label, 'task-2: implement on haiku high (attempt 1)')
  assert.match(implement.prompt, /, attempt 1, on haiku high\.\n/)
  const supervise = run.calls.find((c) => c.role === 'supervisor' && c.unit === 'task-2')
  assert.equal(supervise.label, 'task-2: supervise attempt 1 on sonnet xhigh')
  assert.match(supervise.prompt, /Attempt 1 ran on haiku high\./)
})

test("a retry on haiku runs at xhigh, and an escalation runs the next model at high", async (t) => {
  const repo = makeRepo(t)
  const args = compile(
    repo,
    plan([
      task(1, { tier: 'haiku high — a constant table' }),
      task(2, { tier: 'sonnet high — wiring the tests pin down' }),
    ]),
  )
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => {
      if (call.unit === 'task-1' && call.n === 1) return retry('gap 1')
      if (call.unit === 'task-2' && call.n === 1) return { ...retry('too hard for this model'), verdict: 'escalate' }
      return approve(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(rungs(run, 'task-1'), ['haiku high', 'haiku xhigh'])
  assert.deepEqual(rungs(run, 'task-2'), ['haiku high', 'haiku xhigh'])
  assert.deepEqual(run.result.units.map((u) => u.tiers), [
    ['haiku high', 'haiku xhigh'],
    ['haiku high', 'haiku xhigh'],
  ])
  assert.match(attemptsOf(run, 'task-1')[1].prompt, /- Attempt 1 on haiku high: DONE\./)
})

test('the messages carry data: the rules of the implementer and the final reviewer live in their bodies, and a supervisor reads its own unit once', async (t) => {
  const args = twoTasks(t)
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-1' && call.n === 1 ? retry('gap 1') : approve(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const body = (role) => fs.readFileSync(path.join(PLUGIN, 'agents', `${role}.md`), 'utf8')
  const implement = attemptsOf(run, 'task-1')[1].prompt
  assert.ok(implement.includes(`- Unit worktree: \`wt-task-1\`, on branch aether/${args.runId}/task-1. The workflow already prepared it on the integration base: work only there and do not run \`aether-wt ensure\`.`))
  assert.equal(implement.includes('- Set up:'), false)
  for (const rule of ['Read the brief first', 'before you commit', 'Your budget is', 'The worktree keeps the work']) assert.equal(implement.includes(rule), false, rule)
  assert.ok(body('implementer').includes('Read the brief first.') && body('implementer').includes('by about turn 45 of a 60-turn budget'))
  const review = run.calls.find((c) => c.role === 'reviewer').prompt
  assert.equal(review.includes('Reading plan'), false)
  assert.ok(body('reviewer').includes('## Reading plan') && body('reviewer').includes('Give your report by about turn 28'))
  const second = run.calls.filter((c) => c.role === 'supervisor' && c.unit === 'task-1')[1].prompt
  assert.ok(second.includes('\n## Earlier attempts\n- Attempt 1 on haiku high'))
  const area = second.split(/\n## Earlier rulings in area [^\n]*\n/)[1] ?? ''
  assert.equal(/^- task-1 attempt /m.test(area), false, "the unit's own ruling is in its earlier attempts, not again in the area's")
})

test('the retry after a merge conflict keeps the model and the effort', async (t) => {
  const args = twoTasks(t)
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-1' && call.n === 1 ? retry('edge') : approve(call)),
    ops: (call, wt) => {
      if (call.kind === 'ops:merge' && call.unit === 'task-1' && call.n === 1) {
        return { merged: false, reason: 'conflict', files: ['src/shared.js'], detail: 'CONFLICT' }
      }
      if (call.kind === 'ops:merge' && call.unit === 'task-2' && call.n === 1) {
        return { merged: false, reason: 'conflict', files: ['src/shared.js'], detail: 'CONFLICT' }
      }
      return wt(call)
    },
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(rungs(run, 'task-1'), ['haiku high', 'haiku xhigh', 'haiku xhigh'])
  assert.deepEqual(rungs(run, 'task-2'), ['haiku high', 'haiku high'])
  assert.deepEqual(run.result.units.map((u) => [u.status, u.tiers]), [
    ['merged', ['haiku high', 'haiku xhigh']],
    ['merged', ['haiku high']],
  ])
})

test("the supervisor's Ladder section names the rung and policy", async (t) => {
  const args = twoTasks(t)
  const run = await runWorkflow(args, {
    supervisor: (call, approve) => (call.unit === 'task-1' && call.n <= 2 ? retry(`gap ${call.n}`) : approve(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const ladders = run.calls.filter((c) => c.role === 'supervisor' && c.unit === 'task-1').map((c) => c.prompt.split('\n## Ladder\n')[1])
  // The section is data: what the ladder does with a ruling lives once, in supervisor.md (pinned in swarm-ladder-agents.test.js).
  assert.deepEqual(ladders, [
    "Rung 1 of 5: haiku-high, on haiku high. A failed attempt rises one rung; the last rung's failure ends the unit.",
    "Rung 2 of 5: haiku-xhigh, on haiku xhigh. A failed attempt rises one rung; the last rung's failure ends the unit.",
    "Rung 3 of 5: sonnet-high, on sonnet high. A failed attempt rises one rung; the last rung's failure ends the unit.",
  ])
  const body = fs.readFileSync(path.join(PLUGIN, 'agents', 'supervisor.md'), 'utf8')
  assert.ok(body.includes('The ladder rises one rung after each failed attempt.'))
})

test("every task starts on haiku high, ignoring plan tier and effort", async (t) => {
  const args = twoTasks(t, { tier: 'haiku medium — renames one field' }, { tier: 'opus high — deep' })
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(rungs(run, 'task-1'), ['haiku high'])
  assert.deepEqual(rungs(run, 'task-2'), ['haiku high'])
  assert.deepEqual(run.result.units[0].tiers, ['haiku high'])
  assert.deepEqual(run.result.units[1].tiers, ['haiku high'])
})

// The final reviewer's model and effort as the harness records them, and the log lines the review wrote.
const reviewOf = (run) => run.calls.filter((c) => c.role === 'reviewer').map((c) => `${c.model} ${c.effort}`)
const reviewLog = (run) => run.logs.filter((line) => line.startsWith('final review on '))

test('the final review runs on Sonnet at high for a small run of haiku work with high reviews', async (t) => {
  const run = await runWorkflow(threeTasks(t))
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(reviewOf(run), ['sonnet high'])
  assert.equal(run.calls.find((c) => c.role === 'reviewer').label, 'final review on sonnet high')
  assert.deepEqual([run.result.finalReview.reviewModel, run.result.finalReview.reviewEffort], ['sonnet', 'high'])
  assert.deepEqual(reviewLog(run), ['final review on sonnet high: a small run: 1 to 3 merged units, all asking for a high review'])
})

test('the final review runs on Opus at xhigh when a merged task reviews at xhigh or max', async (t) => {
  for (const review of ['xhigh — input parsing the tests leave open', 'max — subtle invariants']) {
    const run = await runWorkflow(twoTasks(t, {}, { review }))
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.deepEqual(reviewOf(run), ['opus xhigh'])
    assert.equal(run.calls.find((c) => c.role === 'reviewer').label, 'final review on opus xhigh')
    assert.deepEqual([run.result.finalReview.reviewModel, run.result.finalReview.reviewEffort], ['opus', 'xhigh'])
    assert.deepEqual(reviewLog(run), [`final review on opus xhigh: task-2 reviews at ${review.split(' ')[0]}`])
  }
})

test('the final review runs on Opus at high for more than three units, in slices (issue 022)', async (t) => {
  const four = await runWorkflow(compile(makeRepo(t), plan([task(1), task(2), task(3), task(4)])))
  assert.equal(four.error, null, four.error && four.error.stack)
  // Four merged units are two slices of at most three, each on the run's reviewer model and effort.
  assert.deepEqual(reviewOf(four), ['opus high', 'opus high'])
  assert.equal(four.result.finalReview.slices, 2)
  assert.equal(four.result.finalReview.status, 'done')
  assert.deepEqual(reviewLog(four), ['final review on opus high: the run is not small: its merged units are not 1 to 3 that all ask for a high review'])
})

test('the final review judges only the merged units: a blocked task with review xhigh does not raise it', async (t) => {
  // The review is forced: a launch that leaves a unit blocked defers it (issues #5 and #33).
  const run = await runWorkflow({ ...twoTasks(t, { review: 'xhigh — the parser design' }, {}), review: true }, {
    supervisor: (call, approve) =>
      call.unit === 'task-1' ? { verdict: 'block', findings: [], ruling: 'Block: needs a design first.', guidance: '', question: '' } : approve(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.units[0].status, 'blocked')
  assert.equal(run.result.units[1].status, 'merged')
  assert.deepEqual(reviewOf(run), ['sonnet high'])
})

// A relaunch as aether-plan compiles it: the run's first launch, the integration branch moved on by hand,
// then the tasks named by `only` again. The relaunch keeps the first launch's base as its firstBase.
function relaunchOf(t, tasks, only) {
  const repo = makeRepo(t)
  const first = compile(repo, plan(tasks))
  commitIn(repo, repo.dir, 'src/by-hand.js', 'by hand\n', 'integrated by hand')
  fs.writeFileSync(path.join(first.runDir, 'result.json'), JSON.stringify({
    units: [{ id: 'task-1', status: 'merged' }],
  }))
  return compile(repo, plan(tasks), ['--run', first.runId, '--only', only])
}

test('a relaunch of one haiku task never reviews on Sonnet: the final review covers the earlier launches too', async (t) => {
  // task-1 was in the first launch; the relaunch runs task-2 alone, a small all-haiku run.
  const args = relaunchOf(t, [task(1), task(2)], 'task-2')
  assert.deepEqual(args.waves, [['task-2']])
  assert.notEqual(args.integration.firstBase, args.integration.base)
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(reviewOf(run), ['opus high'])
  assert.equal(run.calls.find((c) => c.role === 'reviewer').label, 'final review on opus high')
  assert.deepEqual([run.result.finalReview.reviewModel, run.result.finalReview.reviewEffort], ['opus', 'high'])
  assert.deepEqual(reviewLog(run), ['final review on opus high: a relaunch: the final review covers the earlier launches too'])
})

test('a relaunch that merges a task whose review is xhigh runs Opus at xhigh', async (t) => {
  const deep = await runWorkflow(relaunchOf(t, [task(1), task(2, { review: 'xhigh — input parsing the tests leave open' })], 'task-2'))
  assert.equal(deep.error, null, deep.error && deep.error.stack)
  assert.deepEqual(reviewOf(deep), ['opus xhigh'])
  assert.deepEqual(reviewLog(deep), ['final review on opus xhigh: task-2 reviews at xhigh'])
})

test('the workflow no longer hard-codes an xhigh rung for an escalation', () => {
  const source = fs.readFileSync(path.join(PLUGIN, 'workflows', 'run.workflow.js'), 'utf8')
  assert.doesNotMatch(source, /to \$\{next\} xhigh/)
  assert.doesNotMatch(source, /\$\{up\} xhigh/)
})

test('a first launch reviews on Sonnet as before, whether its firstBase equals its base or is missing', async (t) => {
  for (const noBase of [false, true]) {
    const args = threeTasks(t)
    if (!noBase) assert.equal(args.integration.firstBase, args.integration.base)
    const integration = noBase ? (({ firstBase, ...rest }) => rest)(args.integration) : args.integration
    const run = await runWorkflow({ ...args, integration })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.deepEqual(reviewOf(run), ['sonnet high'])
    assert.deepEqual(reviewLog(run), ['final review on sonnet high: a small run: 1 to 3 merged units, all asking for a high review'])
  }
})

test('a firstBase that is not a non-empty string is refused before any agent starts', async (t) => {
  const args = threeTasks(t)
  for (const firstBase of [7, '', {}]) {
    const run = await runWorkflow({ ...args, integration: { ...args.integration, firstBase } })
    assert.equal(run.error && run.error.message, 'aether:run args are missing or invalid: integration.firstBase', JSON.stringify(firstBase))
    assert.equal(run.calls.length, 0)
  }
})

test('two blocked reports with the same cause stop at attempt two', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args, {
    implementer: (call, done) => call.unit === 'task-1'
      ? { status: 'BLOCKED', summary: 'Cannot proceed', head: '', tests: '', concerns: '', question: call.n === 1 ? 'Outside   Owns' : 'outside owns' }
      : done(call),
    ops: (call, wt) => call.kind === 'ops:gate' && call.unit === 'task-1'
      ? { pass: false, findings: [{ file: 'npm test', what: 'failed' }] }
      : wt(call),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units.find((u) => u.id === 'task-1')
  assert.equal(unit.status, 'blocked')
  assert.match(unit.reason, /blocked-same-cause.*outside owns/i)
  assert.equal(attemptsOf(run, 'task-1').length, 2)
})

// The gate calls of one unit, as the harness records them (one per round that ran it).
const gatesOf = (run, unit) => run.calls.filter((c) => c.kind === 'ops:gate' && c.unit === unit)

test('two BLOCKED attempts with two sentences and the same red test block the unit after the second, one gate per round (issue 188)', async (t) => {
  const args = threeTasks(t)
  const sentences = ['the test is not mine', 'a fixture I cannot write']
  const RED = [{ file: 'npm test', what: 'falló: the same red test' }]
  const run = await runWorkflow(args, {
    implementer: (call, done) => (call.unit === 'task-1'
      ? { status: 'BLOCKED', summary: 'Cannot proceed', head: '', tests: '', concerns: '', question: sentences[call.n - 1] ?? 'a third try' }
      : done(call)),
    ops: (call, wt) => (call.kind === 'ops:gate' && call.unit === 'task-1' ? { pass: false, findings: RED } : wt(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const unit = run.result.units.find((u) => u.id === 'task-1')
  assert.deepEqual([unit.status, unit.reason], ['blocked', 'blocked-same-cause: a fixture I cannot write'])
  assert.equal(attemptsOf(run, 'task-1').length, 2, 'no third implementer is launched')
  assert.equal(gatesOf(run, 'task-1').length, 2, 'the gate ran once per round')
  assert.equal(run.result.units.find((u) => u.id === 'task-2').status, 'merged')
})

test('a round that reports DONE and passes runs the gate once, between its implementer and its supervisor (issue 188)', async (t) => {
  const args = threeTasks(t)
  const run = await runWorkflow(args)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(['task-1', 'task-2', 'task-3'].map((u) => gatesOf(run, u).length), [1, 1, 1])
  const at = (key) => run.events.indexOf(key)
  assert.ok(at('end implementer task-1') < at('start ops:gate task-1'))
  assert.ok(at('end ops:gate task-1') < at('start supervisor task-1'))
})
