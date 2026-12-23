'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN } = require('./helpers.js')
const { runWorkflow } = require('./workflow-harness.js')
const lanes = require('../plugins/aether/lib/lanes.js')
const seats = require('../plugins/aether/lib/seats.js')
const schemas = require('../plugins/aether/lib/lane-schemas.js')

const FEATURE = 'specs/007-demo'
const SCOPE = 'Deliver what was asked, at the scope asked. When that work is done and checked, stop and report. Do not add features, tests, files, docs or refactors that were not asked for. If you think one would help, say so at the end instead of doing it.'
const ARGS = { feature: FEATURE, session: 'sess-1', repoRoot: '/repo', superdelegation: 'off', harnesses: 'agy' }
const SHORT = { ...ARGS, mode: 'short', document: `${FEATURE}/design.md`, intent: 'Understanding: add a retry. Owner: «hazlo robusto»', author: 'opus' }
const ROLES = ['writer', 'judge', 'examiner', 'mapper', 'skill-scout', 'skill-reviewer', 'ops']

let parseOpsPrompt
let PAYLOAD_PATH
test.before(async () => {
  ;({ parseOpsPrompt, PAYLOAD_PATH } = await import(path.join(PLUGIN, 'hooks', 'ops-command.mjs')))
})

const COMMAND = /^cd '[^']*' && (?:PATH='[^']*':"\$PATH" )?(aether-lane|aether-plan|aether-exam) ([a-z-]+)(.*)$/m
function commandOf(prompt) {
  const m = COMMAND.exec(prompt)
  return m ? { tool: m[1], verb: m[2], rest: m[3].trim().split(' ').filter(Boolean), line: `${m[1]} ${m[2]}${m[3]}` } : null
}

const SPEC_ANSWER = { spec: `${FEATURE}/spec.md`, commit: 'c1', clarify: [], assumptions: ['A1. a default'], proposals: ['P1. a proposal'], questions: [], disagreements: [] }
const PLAN_ANSWER = { plan: `${FEATURE}/plan.md`, tasks: `${FEATURE}/tasks.md`, commit: 'c2', check: '{"ok":true}', complexity: '| Violation | Why needed | Simpler alternative rejected because |', assumptions: [], questions: [], disagreements: [] }
const APPROVE = { verdict: 'approve', findings: [], openQuestions: [] }
const finding = (title) => ({ severity: 'major', type: 'wrong', title, evidence: '`R1`', fix: `fix ${title}` })
const EXAM = { tests: [{ id: 'c1', criterion: 'C1', command: 'node --test .aether/exam/c1.test.js', files: ['c1.test.js'] }], notes: 'none' }
const CHECK_OK = { ok: true, tasks: 3, waves: [['task-1', 'task-2', 'task-3']], warnings: [] }
const nativeSeat = (seat) => ({ unavailable: 'no-external', seat, native: { ...seats.NATIVE[seat] }, tried: [] })
const handedBack = (seat) => ({ done: true, exitCode: 3, value: nativeSeat(seat) })

// The fakes: every seat round is handed back to the native agent (exit 3), the Examiner's too.
function handlers() {
  let starts = 0
  return {
    writer: (call) => {
      if (call.label.startsWith('spec:')) return SPEC_ANSWER
      if (call.label.startsWith('plan: writer tasks')) return { tasks: `${FEATURE}/tasks.md`, commit: 'c3', check: '{"ok":true}', assumptions: [], questions: [] }
      return { plan: `${FEATURE}/plan.md`, commit: 'c2', complexity: PLAN_ANSWER.complexity, assumptions: [], questions: [] }
    },
    judge: () => APPROVE,
    examiner: () => EXAM,
    'skill-scout': () => ({ topics: [] }),
    ops: (call) => {
      const { verb, rest } = call.command
      if (verb === 'seat-start') return { started: true, id: `${rest[0]}-20261015-12000${++starts}-ab12` }
      if (verb === 'seat-wait') return handedBack(rest[0].split('-')[0])
      if (verb === 'seat-stop') return { stopped: true }
      if (verb === 'check') return CHECK_OK
      if (verb === 'requirements') return { requirements: 8, threshold: 15, map: false }
      if (verb === 'skills' && rest[0] === 'topics') return { ok: true, topics: [], errors: [], warnings: [] }
      if (verb === 'skills' && rest[0] === 'find') return { ok: true, topics: [], candidates: [], rejected: [], pending: [], errors: [] }
      if (verb === 'store') return { stored: '/data/exams/007-demo' }
      if (verb === 'recover') return { feature: rest[0], tests: [] }
      if (verb === 'ids') return { feature: rest[0], tests: [] }
      throw new Error(`unexpected ops command: ${call.command.line}`)
    },
  }
}
const go = (args, overrides = {}) => runWorkflow(JSON.stringify(args), overrides, { script: 'design.workflow.js', roles: ROLES, commandOf, defaults: handlers })

const nativeCalls = (run) => run.calls.filter((c) => c.role !== 'ops')
const opsCalls = (run, verb) => run.calls.filter((c) => c.role === 'ops' && c.command.verb === verb)
const startOf = (run, seat) => opsCalls(run, 'seat-start').find((c) => c.command.rest[0] === seat)
const flag = (call, name) => call.command.rest[call.command.rest.indexOf(name) + 1]
const waitFor = (seat, answer) => (call, fallback) => (call.command.verb === 'seat-wait' && call.command.rest[0].startsWith(seat) ? answer(call) : fallback(call))
const front = (name) => {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(fs.readFileSync(path.join(PLUGIN, 'agents', `${name}.md`), 'utf8'))[1]
  const get = (key) => new RegExp(`^${key}: (.+)$`, 'm').exec(block)[1].trim()
  return [get('model'), get('effort')]
}

// The rules of each seat live in its agents/*.md, which is the native agent's system prompt and an external seat's
// role body (lib/seats.js seatPrompt): the message carries the round's data only. tests/agents-design.test.js pins
// the rules in the bodies; ruleIsInBody pins that the call goes to the agent whose body holds them, and that the
// message does not repeat them.
const body = (name) => fs.readFileSync(path.join(PLUGIN, 'agents', `${name}.md`), 'utf8')
const ruleIsInBody = (run, label, role, texts) => {
  const call = run.calls.find((c) => c.label === label)
  assert.equal(call.role, role, label)
  for (const text of texts) {
    assert.ok(body(role).includes(text), `${role}.md has: ${text}`)
    assert.equal(call.prompt.includes(text), false, `${label} does not repeat: ${text}`)
  }
}

test('one run takes the card to an approved plan with no turn of the Lead in between (E1)', async () => {
  const run = await go(ARGS)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(nativeCalls(run).map((c) => c.role), ['writer', 'judge', 'skill-scout', 'writer', 'writer', 'judge', 'examiner'])
  const r = run.result
  assert.equal(r.status, 'approved')
  assert.equal(r.skill, 'aether:designing')
  assert.deepEqual([r.spec, r.plan, r.tasks], [`${FEATURE}/spec.md`, `${FEATURE}/plan.md`, `${FEATURE}/tasks.md`])
  assert.deepEqual(r.verdicts.map((v) => [v.document, v.round, v.seat, v.verdict]), [['spec', 1, 'native', 'approve'], ['plan', 1, 'native', 'approve']])
  assert.equal(r.verdicts[0].text, '## Verdict\napprove\n## Findings\nnone\n## Open questions\n- none')
  assert.equal(r.complexity, PLAN_ANSWER.complexity)
  assert.deepEqual(r.proposals, ['P1. a proposal'])
  assert.deepEqual(r.exam, { status: 'stored', dir: '/data/exams/007-demo' })
  assert.deepEqual(r.rounds.map((x) => [x.document, x.seat, x.provider]), [['spec', 'writer', 'native'], ['spec', 'judge', 'native'], ['plan', 'writer', 'native'], ['plan', 'judge', 'native'], ['exam', 'examiner', 'native']])
  assert.equal(opsCalls(run, 'check').length, 1)
})

test('with superdelegation off every seat round is started off, and the Examiner runs native and stores its exam (C2)', async () => {
  const run = await go(ARGS)
  const starts = opsCalls(run, 'seat-start')
  assert.deepEqual(starts.map((c) => c.command.rest[0]), ['writer', 'judge', 'writer', 'judge', 'examiner'])
  for (const start of starts) assert.equal(flag(start, '--superdelegation'), 'off', start.command.rest[0])
  assert.equal(opsCalls(run, 'store').length, 1)
})

test('the native agents carry the model and effort of their definitions, the Writer at high (R11), and the schemas of the lib', async () => {
  const run = await go(ARGS)
  for (const role of ['writer', 'judge', 'examiner']) {
    assert.deepEqual([seats.NATIVE[role].model, seats.NATIVE[role].effort], front(role), role)
    for (const call of run.calls.filter((c) => c.role === role)) assert.deepEqual([call.model, call.effort], front(role), call.label)
  }
  assert.deepEqual(front('writer'), ['sonnet', 'high'])
  const by = (label) => run.calls.find((c) => c.label === label).schema
  assert.deepEqual(by('spec: writer write'), schemas.SPEC_WRITER_SCHEMA)
  assert.deepEqual(by('plan: writer write').required.sort(), ['assumptions', 'commit', 'plan', 'questions'])
  assert.deepEqual(by('plan: writer tasks write').required.sort(), ['assumptions', 'check', 'commit', 'questions', 'tasks'])
  assert.deepEqual(by('spec: judge review 1'), schemas.JUDGE_SCHEMA)
  assert.deepEqual(by('exam: examiner'), schemas.EXAMINER_SCHEMA)
  const stored = opsCalls(run, 'store')
  assert.equal(stored.length, 1)
  assert.equal(stored[0].command.rest[0], FEATURE)
  assert.deepEqual(stored[0].command.rest, [FEATURE, '--replace'], 'the full exam replaces the stored one')
  assert.deepEqual(run.result.exam, { status: 'stored', dir: '/data/exams/007-demo' })
})

test('issue 64: a Judge that answered from the author family keeps that note on the round', async () => {
  const note = 'the same family that wrote the document judged it: no other external pair could'
  const lane = '- Lane: muse muse-wonder-full-1.0, seat judge-20261015-120002-ab12'
  const answer = `## Verdict\napprove\n## Findings\nnone\n## Open questions\n- none\n${lane}`
  const external = waitFor('judge', (call) => ({
    done: true,
    exitCode: 0,
    value: { seat: 'judge', id: call.command.rest[0], harness: 'muse', model: 'muse-wonder-full-1.0', answer, result: APPROVE, lane, note },
  }))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops: external })
  assert.equal(run.error, null, run.error && run.error.stack)
  const records = run.result.rounds.filter((entry) => entry.seat === 'judge')
  assert.ok(records.length >= 1)
  for (const record of records) {
    assert.equal(record.provider, 'muse muse-wonder-full-1.0')
    assert.equal(record.note, note)
  }
})

test('an external answer is the verdict as it is, the switch travels in flags, and no native Judge runs', async () => {
  const lane = '- Lane: agy gemini-4-argon-high, seat judge-20261015-120002-ab12; 9 tokens, $? at list price; Gemini Models used 0.0 % of the 5 h window and 0.0 % of the weekly one'
  const answer = `## Verdict\napprove\n## Findings\nnone\n## Open questions\n- none\n${lane}`
  const external = waitFor('judge', (call) => ({ done: true, exitCode: 0, value: { seat: 'judge', id: call.command.rest[0], harness: 'agy', model: 'gemini-4-argon', answer, result: APPROVE, lane } }))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops: external })
  assert.equal(run.result.status, 'approved')
  assert.equal(run.calls.filter((c) => c.role === 'judge').length, 0)
  assert.deepEqual(run.result.verdicts.map((v) => [v.seat, v.text]), [['agy gemini-4-argon', answer], ['agy gemini-4-argon', answer]])
  assert.equal(run.result.rounds.find((x) => x.document === 'spec' && x.seat === 'judge').lane, lane)
  const start = startOf(run, 'judge')
  assert.deepEqual(['--session', '--author', '--feature', '--superdelegation', '--harnesses'].map((f) => flag(start, f)), ['sess-1', 'sonnet', FEATURE, 'on', 'agy'])
  assert.equal(flag(start, '--digest'), lanes.digest(start.payload.text))
  assert.equal(start.payload.path, '/repo/.aether/tmp/seats/sess-1/message.md')
})

for (const [exit, wait] of [
  ['3', { done: true, exitCode: 3, value: nativeSeat('judge') }],
  ['4', { done: true, exitCode: 4, value: { failed: 'failed', seat: 'judge', id: 'judge-20261015-120002-ab12', harness: 'agy', model: 'gemini-4-argon', detail: 'x', undone: true, native: { ...seats.NATIVE.judge } } }],
  ['1', { done: true, exitCode: 1, value: { error: 'boom' } }],
]) {
  test(`exit ${exit} of a seat round is a result: the native Judge takes it with the same message (E3)`, async () => {
    const run = await go(ARGS, { ops: waitFor('judge', () => wait) })
    assert.equal(run.error, null)
    assert.equal(run.result.status, 'approved')
    const message = startOf(run, 'judge').payload.text
    const native = run.calls.find((c) => c.role === 'judge').prompt
    assert.ok(native.startsWith(message), 'the same message')
    assert.equal(native.slice(message.length).trim(), 'Your checkout is /repo: the paths above are relative to it.')
  })
}

test('a round with no time cap (the exam) is waited for in steps of 540 s, at most 12, then stopped and handed to the native agent', async () => {
  const run = await go(ARGS, { ops: waitFor('examiner', () => ({ done: false })) })
  const waits = opsCalls(run, 'seat-wait').filter((c) => c.command.rest[0].startsWith('examiner'))
  assert.equal(waits.length, 12)
  for (const w of waits) assert.deepEqual(w.command.rest.slice(1), ['--max', '540'])
  assert.ok(waits[0].prompt.startsWith("Run this command with the Bash tool, once, exactly as written, with the Bash tool's timeout set to 600000:"))
  assert.equal(opsCalls(run, 'seat-stop').length, 1)
  assert.equal(run.calls.filter((c) => c.role === 'examiner').length, 1)
  assert.equal(run.result.status, 'approved')
})

test('a third review that does not approve ends in a dispute with both positions (E2)', async () => {
  let n = 0
  const writer = (call, fallback) => (call.label.startsWith('spec: writer revision') ? { ...SPEC_ANSWER, disagreements: ['gap 1: kept, the card says so'] } : fallback(call))
  const run = await go(ARGS, { judge: () => ({ verdict: 'revise', findings: [finding(`gap ${++n}`)], openQuestions: [] }), writer })
  const r = run.result
  assert.equal(r.status, 'dispute')
  assert.deepEqual([r.dispute.document, r.dispute.kind, r.dispute.judge.verdict], ['spec', 'limit', 'revise'])
  assert.ok(r.dispute.judge.text.includes('gap 3'))
  assert.deepEqual(r.dispute.writer.disagreements, ['gap 1: kept, the card says so'])
  assert.deepEqual(nativeCalls(run).map((c) => c.label), ['spec: writer write', 'spec: judge review 1', 'spec: writer revision 1', 'spec: judge review 2', 'spec: writer revision 2', 'spec: judge review 3'])
  assert.equal(r.verdicts.length, 3)
  assert.ok(nativeCalls(run)[3].prompt.includes('The earlier verdict, of review 1: revise') && nativeCalls(run)[3].prompt.includes('gap 1'))
  assert.ok(nativeCalls(run)[2].prompt.includes('gap 1'))
  ruleIsInBody(run, 'spec: writer revision 1', 'writer', ['`disagreements`: each Judge finding you did not apply, with why.'])
})

test('a limit dispute says whether the Lead may fix its last findings itself: mechanical only when no finding of the last review blocks (#91)', async () => {
  const minor = { ...finding('a typo'), severity: 'minor' }
  const blocking = { ...finding('a gap'), severity: 'blocking' }
  const noFix = { ...finding('no fix'), fix: '' }
  const majorWithFix = finding('a limit')
  const cases = [
    ['only minor findings in the last review', [minor], true],
    ['a major finding with a stated fix, and a minor one', [majorWithFix, minor], true],
    ['one blocking finding in the last review', [minor, blocking], false],
    ['a major finding with no fix', [minor, noFix], false],
    ['no finding at all', [], false],
  ]
  for (const [name, last, expected] of cases) {
    let n = 0
    const judge = () => ({ verdict: 'revise', findings: ++n === 3 ? last : [blocking], openQuestions: [] })
    const run = await go(ARGS, { judge })
    assert.equal(run.result.status, 'dispute', name)
    assert.equal(run.result.dispute.kind, 'limit', name)
    assert.equal(run.result.dispute.mechanical, expected, name)
  }
})

test('a reject is never mechanical, and its dispute says so (#91)', async () => {
  const run = await go(ARGS, { judge: () => ({ verdict: 'reject', findings: [{ ...finding('the approach is wrong'), severity: 'minor' }], openQuestions: [] }) })
  assert.deepEqual([run.result.dispute.kind, run.result.dispute.mechanical], ['reject', false])
})

test('a reject ends the design at once with the direction of the Judge, in the spec or in the plan (E2)', async () => {
  const reject = { verdict: 'reject', findings: [finding('the approach is wrong')], openQuestions: [] }
  const first = await go(ARGS, { judge: () => reject })
  assert.deepEqual([first.result.status, first.result.dispute.kind, first.result.dispute.writer], ['dispute', 'reject', null])
  assert.ok(first.result.dispute.direction.includes('fix the approach is wrong'))
  assert.equal(first.calls.filter((c) => c.role === 'writer').length, 1)
  const plan = await go(ARGS, { judge: (call, fallback) => (call.label.startsWith('plan:') ? reject : fallback(call)) })
  assert.deepEqual([plan.result.status, plan.result.dispute.document], ['dispute', 'plan'])
  assert.deepEqual(plan.result.verdicts.map((v) => [v.document, v.verdict]), [['spec', 'approve'], ['plan', 'reject']])
})

test('a mark the Writer could not settle goes back as a clarify, before any review (E4)', async () => {
  const mark = '[NEEDS CLARIFICATION: Which database holds the cards?]'
  const run = await go(ARGS, { writer: (call, fallback) => (call.label === 'spec: writer write' ? { ...SPEC_ANSWER, clarify: [mark] } : fallback(call)) })
  assert.deepEqual([run.result.status, run.result.questions, run.result.spec], ['clarify', [mark], `${FEATURE}/spec.md`])
  assert.equal(run.calls.filter((c) => c.role === 'judge').length, 0)
})

test('an agent that ends without an answer is tried again once, and the second time the design fails (R3)', async () => {
  const none = await go(ARGS, { writer: (call, fallback) => (call.label.startsWith('spec: writer write') ? null : fallback(call)) })
  assert.equal(none.result.status, 'failed')
  assert.equal(none.result.step, 'spec-writer')
  assert.deepEqual(nativeCalls(none).map((c) => c.label), ['spec: writer write', 'spec: writer write (retry)'])
  let first = true
  const once = await go(ARGS, { judge: (call, fallback) => (first && call.label === 'spec: judge review 1' ? ((first = false), null) : fallback(call)) })
  assert.equal(once.result.status, 'approved')
  assert.ok(once.calls.some((c) => c.label === 'spec: judge review 1 (retry)'))
})

test('a plan that fails aether-plan check gets one more try with the errors, then the design fails', async () => {
  const error = 'Task 2 serves no requirement: add a "- Serves: R1" line to its Aether block.'
  const failing = (call, fallback) => (call.command.verb === 'check' ? { raw: { exitCode: 1, stdout: `${JSON.stringify({ ok: false, errors: [error], warnings: [] })}\n` } } : fallback(call))
  const run = await go(ARGS, { ops: failing })
  assert.deepEqual([run.result.status, run.result.step], ['failed', 'plan-check'])
  assert.ok(run.result.reason.includes(error))
  const writes = nativeCalls(run).filter((c) => c.label.startsWith('plan: writer'))
  assert.deepEqual(writes.map((c) => c.label), ['plan: writer write', 'plan: writer tasks write', 'plan: writer tasks write (retry)'])
  assert.ok(writes[2].prompt.includes(error))
  assert.equal(run.calls.filter((c) => c.label === 'plan: writer write').length, 1, 'the plan call is not repeated')
  assert.equal(run.calls.filter((c) => c.label.startsWith('plan: judge')).length, 0)
})

const PLAN_ONLY = { plan: `${FEATURE}/plan.md`, commit: 'c2', complexity: PLAN_ANSWER.complexity, assumptions: [], questions: [] }
const TASKS_ONLY = { tasks: `${FEATURE}/tasks.md`, commit: 'c3', check: '{"ok":true}', assumptions: [], questions: [] }
const twoStep = (call) => (call.label.startsWith('spec:') ? SPEC_ANSWER : call.label === 'plan: writer write' ? PLAN_ONLY : TASKS_ONLY)

test('the native two-call path fails at plan-writer when the tasks call ends without an answer', async () => {
  const run = await go(ARGS, { writer: (call, fallback) => (call.label.startsWith('plan: writer tasks') ? null : fallback(call)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'failed')
  assert.equal(run.result.step, 'plan-writer')
  assert.match(run.result.reason, /ended twice without an answer/)
  assert.equal(opsCalls(run, 'check').length, 0, 'no check runs when the tasks call never answered')
})

test('the native two-call path fails at plan-check when aether-plan check does not run', async () => {
  const run = await go(ARGS, { writer: twoStep, ops: (call, fallback) => (call.command.verb === 'check' ? { error: 'boom' } : fallback(call)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'failed')
  assert.equal(run.result.step, 'plan-check')
  assert.match(run.result.reason, /aether-plan check did not run/)
})

test('the native two-call path fails at plan-writer when the check fails and its retry ends without an answer', async () => {
  let checks = 0
  const run = await go(ARGS, {
    writer: (call, fallback) => (call.label.startsWith('plan: writer tasks write (retry)') ? null : twoStep(call)),
    ops: (call, fallback) => (call.command.verb === 'check' && ++checks === 1 ? { ok: false, errors: ['task 2 has no Owns'], warnings: [] } : fallback(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'failed')
  assert.equal(run.result.step, 'plan-writer')
  assert.match(run.result.reason, /ended twice without an answer/)
})

test('R7: the native Writer makes two calls for the plan, each with its own schema, and the second gets the path of plan.md', async () => {
  const run = await go(ARGS, { writer: twoStep })
  assert.equal(run.error, null, run.error && run.error.stack)
  const calls = run.calls.filter((c) => c.role === 'writer' && c.label.startsWith('plan:'))
  assert.deepEqual(calls.map((c) => c.label), ['plan: writer write', 'plan: writer tasks write'])
  assert.deepEqual(calls[0].schema.required.sort(), ['assumptions', 'commit', 'plan', 'questions'])
  assert.deepEqual(calls[1].schema.required.sort(), ['assumptions', 'check', 'commit', 'questions', 'tasks'])
  assert.ok(calls[1].prompt.includes(`${FEATURE}/plan.md`))
  assert.ok(calls[0].prompt.includes('Write only plan.md'))
  assert.equal(calls[0].prompt.includes('and the tasks'), false, 'the first native call asks only for plan.md')
  assert.deepEqual([calls[1].model, calls[1].effort], [calls[0].model, calls[0].effort])
  assert.deepEqual([run.result.plan, run.result.tasks], [`${FEATURE}/plan.md`, `${FEATURE}/tasks.md`])
  assert.equal(run.result.complexity, PLAN_ONLY.complexity)
})

test('R7: an external seat that answers keeps one call, with plan and tasks together', async () => {
  const docs = {}
  const ops = (call, fallback) => {
    const out = fallback(call)
    if (call.command.verb === 'seat-start' && call.command.rest[0] === 'writer') docs[out.id] = flag(call, '--doc')
    if (call.command.verb === 'seat-wait' && docs[call.command.rest[0]] === 'plan') {
      return { done: true, exitCode: 0, value: { seat: 'writer', id: call.command.rest[0], harness: 'agy', model: 'gemini-4-argon', answer: 'x', result: PLAN_ANSWER, lane: '- Lane: agy gemini-4-argon-high' } }
    }
    return out
  }
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops, writer: twoStep })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'writer' && flag(c, '--doc') === 'plan').length, 1)
  assert.equal(run.calls.filter((c) => c.role === 'writer' && c.label.startsWith('plan:')).length, 0, 'no native Writer call for the plan')
  assert.equal(run.calls.some((c) => c.label === 'plan: writer tasks write'), false)
  assert.deepEqual([run.result.plan, run.result.tasks], [PLAN_ANSWER.plan, PLAN_ANSWER.tasks])
})

test('R8: a check that fails the first time repeats the second call once, with the errors, and the Judge gets both documents in one round', async () => {
  let checks = 0
  const run = await go(ARGS, {
    writer: twoStep,
    ops: (call, fallback) => (call.command.verb === 'check' && ++checks === 1 ? { ok: false, errors: ['task 2 has no Owns'], warnings: [] } : fallback(call)),
  })
  const tasksCalls = run.calls.filter((c) => c.label.startsWith('plan: writer tasks'))
  assert.equal(tasksCalls.length, 2)
  assert.ok(tasksCalls[1].prompt.includes('task 2 has no Owns'))
  assert.equal(run.calls.filter((c) => c.label === 'plan: writer write').length, 1, 'the plan call is not repeated')
  const reviews = run.calls.filter((c) => c.role === 'judge' && c.label.startsWith('plan:'))
  assert.equal(reviews.length, 1)
  assert.ok(reviews[0].prompt.includes(`${FEATURE}/plan.md`) && reviews[0].prompt.includes(`${FEATURE}/tasks.md`))
})

test('an external plan answer whose check fails retries in one native call with both documents, not the plan-only form', async () => {
  let checks = 0
  let plans = 0
  const docs = {}
  const ops = (call, fallback) => {
    if (call.command.verb === 'check') return ++checks === 1 ? { ok: false, errors: ['task 2 has no Owns'], warnings: [] } : CHECK_OK
    const out = fallback(call)
    if (call.command.verb === 'seat-start' && call.command.rest[0] === 'writer') docs[out.id] = flag(call, '--doc')
    if (call.command.verb === 'seat-wait' && docs[call.command.rest[0]] === 'plan' && ++plans === 1) {
      return { done: true, exitCode: 0, value: { seat: 'writer', id: call.command.rest[0], harness: 'agy', model: 'gemini-4-argon', answer: 'x', result: PLAN_ANSWER, lane: '- Lane: agy gemini-4-argon-high' } }
    }
    return out
  }
  const writer = (call, fallback) => (call.label === 'plan: writer write (retry)' ? PLAN_ANSWER : fallback(call))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops, writer })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const starts = opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'writer' && flag(c, '--doc') === 'plan')
  assert.equal(starts.length, 2, 'the first round and its check retry')
  const native = run.calls.filter((c) => c.role === 'writer' && c.label.startsWith('plan:'))
  assert.deepEqual(native.map((c) => c.label), ['plan: writer write (retry)'])
  assert.deepEqual(native[0].schema.required.sort(), ['assumptions', 'check', 'commit', 'plan', 'questions', 'tasks'])
  assert.ok(native[0].prompt.startsWith(starts[1].payload.text), 'the retry message with the check errors')
  assert.ok(native[0].prompt.includes('task 2 has no Owns'))
  assert.equal(native[0].prompt.includes('Write only plan.md'), false, 'the retry writes both documents, not only plan.md')
  assert.equal(run.calls.some((c) => c.label === 'plan: writer tasks write'), false, 'no tasks call follows the one-call retry')
  assert.deepEqual([run.result.plan, run.result.tasks], [`${FEATURE}/plan.md`, `${FEATURE}/tasks.md`])
})

test('R7: the plan call and the tasks call of the Writer carry two schemas whose properties are those of the lib WRITER_SCHEMA, which does not change', async () => {
  const run = await go(ARGS, { writer: twoStep })
  const [planCall, tasksCall] = run.calls.filter((c) => c.role === 'writer' && c.label.startsWith('plan:'))
  const lib = schemas.WRITER_SCHEMA
  assert.deepEqual(lib.required, ['plan', 'tasks', 'commit', 'check', 'assumptions', 'questions'])
  for (const [call, names] of [[planCall, ['plan', 'commit', 'assumptions', 'questions', 'complexity']], [tasksCall, ['tasks', 'commit', 'check', 'assumptions', 'questions']]]) {
    assert.deepEqual(Object.keys(call.schema.properties).sort(), [...names].sort(), call.label)
    for (const name of names) {
      assert.equal(call.schema.properties[name].type, lib.properties[name].type, `${call.label} ${name}`)
      assert.deepEqual(call.schema.properties[name].items, lib.properties[name].items, `${call.label} ${name} items`)
    }
  }
  assert.equal(planCall.schema.properties.commit.description, 'your commit of plan.md', 'the plan-only commit names only its file')
  assert.equal(tasksCall.schema.properties.commit.description, 'your commit of tasks.md', 'the tasks-only commit names only its file')
  const external = fs.readFileSync(path.join(PLUGIN, 'workflows', 'design.workflow.js'), 'utf8')
  assert.ok(external.includes('WRITER_SCHEMA') && external.includes('PLAN_WRITER_SCHEMA') && external.includes('TASKS_WRITER_SCHEMA'))
})

const mapOps = (n) => (call, fallback) => (call.command.verb === 'requirements' ? { requirements: n, threshold: 15, map: n >= 15 } : fallback(call))
const MAP_TEXT = 'R1: plugins/aether/agents/writer.md:7, one line, tests/agents.test.js\nR2: plugins/aether/agents/examiner.md:7, one line, tests/examiner-order.test.js'
const planWriter = (run) => run.calls.find((c) => c.label === 'plan: writer write')

test('R3 R5: a spec of 15 requirements runs the map step once, before the plan Writer, and the Writer message carries the map', async () => {
  const run = await go(ARGS, { ops: mapOps(15), mapper: () => ({ map: MAP_TEXT }) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(nativeCalls(run).map((c) => c.role), ['writer', 'judge', 'skill-scout', 'mapper', 'writer', 'writer', 'judge', 'examiner'])
  assert.equal(run.calls.filter((c) => c.label === 'plan: map').length, 1)
  assert.ok(planWriter(run).prompt.includes('## Mapa del código'))
  assert.ok(planWriter(run).prompt.includes(MAP_TEXT))
  assert.equal(run.result.status, 'approved')
})

test('R3 R5: a spec of 14 requirements has no map step and the Writer message is the one of today', async () => {
  const run = await go(ARGS, { ops: mapOps(14), mapper: () => { throw new Error('the mapper must not run') } })
  assert.deepEqual(nativeCalls(run).map((c) => c.role), ['writer', 'judge', 'skill-scout', 'writer', 'writer', 'judge', 'examiner'])
  const baseline = await go(ARGS)
  assert.equal(planWriter(run).prompt, planWriter(baseline).prompt)
  assert.ok(!planWriter(run).prompt.includes('Mapa del código'))
})

test('R4: the map step runs on the cheapest rung, as aether:mapper, with a schema that asks for a map, and with no write tool', async () => {
  const run = await go(ARGS, { ops: mapOps(15), mapper: () => ({ map: MAP_TEXT }) })
  const call = run.calls.find((c) => c.label === 'plan: map')
  const rung = require('../plugins/aether/lib/ladder.js').loadLadder().rungs[0]
  assert.deepEqual([call.model, call.effort], [rung.model, rung.effort])
  assert.deepEqual([call.model, call.effort], front('mapper'))
  assert.equal(call.role, 'mapper')
  assert.deepEqual(call.schema.required, ['map'])
  const tools = fs.readFileSync(path.join(PLUGIN, 'agents', 'mapper.md'), 'utf8').match(/^tools: (.+)$/m)[1]
  assert.ok(!/Write|Edit|Bash/.test(tools))
})

for (const [name, mapper] of [['rejects', () => null], ['answers empty', () => ({ map: '' })], ['throws', () => { throw new Error('boom') }]]) {
  test(`R6: a map that ${name} leaves the plan written without a map, the result of the same shape, and the log says it`, async () => {
    const run = await go(ARGS, { ops: mapOps(15), mapper })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.equal(run.result.status, 'approved')
    assert.ok(!planWriter(run).prompt.includes('Mapa del código'))
    assert.ok(run.logs.some((line) => /plan: map: .*the plan is written without a map/.test(line)), run.logs.join('\n'))
    const baseline = await go(ARGS)
    assert.deepEqual(Object.keys(run.result).sort(), Object.keys(baseline.result).sort())
  })
}

for (const [name, mapper] of [['answers no map', () => ({})], ['answers a non-string map', () => ({ map: 5 })]]) {
  test(`R6: a map that ${name} leaves the plan written without a map, the result of the same shape, and the log says it`, async () => {
    const run = await go(ARGS, { ops: mapOps(15), mapper })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.equal(run.result.status, 'approved')
    assert.equal(run.calls.filter((c) => c.label === 'plan: map').length, 1)
    assert.ok(!planWriter(run).prompt.includes('Mapa del código'))
    assert.ok(run.logs.some((line) => /plan: map: .*the plan is written without a map/.test(line)), run.logs.join('\n'))
    const baseline = await go(ARGS)
    assert.deepEqual(Object.keys(run.result).sort(), Object.keys(baseline.result).sort())
  })
}

for (const [name, requirements] of [['fails', { raw: { exitCode: 1, stdout: '{}\n' } }], ['returns an error', { error: 'boom' }]]) {
  test(`R6: a requirements step that ${name} writes the plan without a map and the log says it`, async () => {
    const ops = (call, fallback) => (call.command.verb === 'requirements' ? requirements : fallback(call))
    const run = await go(ARGS, { ops, mapper: () => { throw new Error('the mapper must not run') } })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.equal(run.result.status, 'approved')
    assert.deepEqual(nativeCalls(run).map((c) => c.role), ['writer', 'judge', 'skill-scout', 'writer', 'writer', 'judge', 'examiner'])
    assert.equal(run.calls.filter((c) => c.label === 'plan: map').length, 0)
    assert.ok(!planWriter(run).prompt.includes('Mapa del código'))
    assert.ok(run.logs.some((line) => /plan: map: .*the plan is written without a map/.test(line)), run.logs.join('\n'))
  })
}

test('the plan Judge reads what check printed, and the author of each document is the model that wrote it', async () => {
  const warn = { ...CHECK_OK, warnings: ['R3 has no task that serves it.'] }
  let docs = {}
  const ops = (call, fallback) => {
    if (call.command.verb === 'check') return warn
    const out = fallback(call)
    if (call.command.verb === 'seat-start' && call.command.rest[0] === 'writer') docs[out.id] = flag(call, '--doc')
    if (call.command.verb === 'seat-wait' && docs[call.command.rest[0]] === 'plan') {
      return { done: true, exitCode: 0, value: { seat: 'writer', id: call.command.rest[0], harness: 'agy', model: 'gemini-4-argon', answer: 'x', result: { ...PLAN_ANSWER, commit: 'c9' }, lane: '- Lane: agy gemini-4-argon-high' } }
    }
    return out
  }
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops })
  assert.equal(run.result.status, 'approved')
  const judges = opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'judge')
  assert.deepEqual(judges.map((c) => flag(c, '--author')), ['sonnet', 'gemini-4-argon'])
  assert.equal(flag(startOf(run, 'examiner'), '--author'), 'gemini-4-argon')
  const planJudge = judges[1].payload.text
  assert.ok(planJudge.includes('aether-plan check printed:') && planJudge.includes('R3 has no task that serves it.'))
})

test('the messages carry what each seat needs, and the scope instruction reaches each seat from its role (R10)', async () => {
  const run = await go(ARGS)
  const prompt = (label) => run.calls.find((c) => c.label === label).prompt
  for (const [label, role] of [['spec: writer write', 'writer'], ['spec: judge review 1', 'judge'], ['plan: writer write', 'writer'], ['plan: judge review 1', 'judge'], ['exam: examiner', 'examiner']]) {
    ruleIsInBody(run, label, role, [SCOPE])
  }
  for (const text of [`${FEATURE}/intent.md`, `${FEATURE}/spec.md`]) assert.ok(prompt('spec: writer write').includes(text), text)
  ruleIsInBody(run, 'spec: writer write', 'writer', ['`aether:specify`', '[NEEDS CLARIFICATION: <question>]'])
  for (const text of [`${FEATURE}/spec.md`, `${FEATURE}/intent.md`]) assert.ok(prompt('spec: judge review 1').includes(text), text)
  ruleIsInBody(run, 'spec: judge review 1', 'judge', ["each criterion comes from the owner's words", '[blocking | major | minor] [missing | extra | wrong]'])
  for (const text of [`${FEATURE}/spec.md`, `${FEATURE}/plan.md`, `${FEATURE}/tasks.md`]) assert.ok(prompt('plan: writer write').includes(text), text)
  ruleIsInBody(run, 'plan: writer write', 'writer', ['`aether:plan`', '`aether:tasks`', '## Gate', '## Complexity', '- Serves:'])
  ruleIsInBody(run, 'plan: judge review 1', 'judge', ['Complexity table', 'Your budget is 30 turns'])
  assert.ok(prompt('exam: examiner').includes(`${FEATURE}/intent.md`) && prompt('exam: examiner').includes(`${FEATURE}/plan.md`))
  ruleIsInBody(run, 'exam: examiner', 'examiner', ['**Never read `tasks.md`**', 'Do not commit'])
  assert.equal(prompt('exam: examiner').includes('tasks.md'), false, 'the Examiner is not pointed at tasks.md')
  assert.ok(prompt('exam: examiner').includes('Write the exam under /repo/.aether/exam/ and nothing else.'))
  assert.ok(prompt('spec: writer write').includes('Your checkout is /repo: the paths above are relative to it.'))
})

// The plan Judge names the inputs its helpers are assumed to return (#91), and the existing tests each task touches
// (#92): judge.md states the words (tests/agents-design.test.js), and the plan Judge's message does not repeat them.
test('the plan Judge names the inputs its helpers are assumed to return, in the words its file states (#91)', async () => {
  const run = await go(ARGS)
  ruleIsInBody(run, 'plan: judge review 1', 'judge', ['the inputs it assumes its helpers return', '`makeRepo` returns `{ dir, git }`, not a path'])
})

test('the plan Judge names the existing tests each task touches, and flags a task whose brief contradicts one (#92)', async () => {
  const run = await go(ARGS)
  ruleIsInBody(run, 'plan: judge review 1', 'judge', ['the existing tests that exercise the files the task changes', 'a task whose brief contradicts one of them'])
})

test('the Examiner gets the rules for a check on prose from its file, and its message does not repeat them (#99)', async () => {
  const run = await go(ARGS)
  ruleIsInBody(run, 'exam: examiner', 'examiner', [
    'tolerant of markdown',
    'bold, backticks, line breaks, plural and inflected forms',
    'compare on the text with the markup stripped',
    'any line or sentence of the document',
    'never the first line that matches',
    'which of its checks are about wording',
  ])
})

test('with binDir, a Writer checks the plan with the aether-plan the workflow checks with (issue 13)', async () => {
  const bin = '/plugins/aether/bin'
  let n = 0
  const revise = (call, fallback) => (call.label.startsWith('plan:') && ++n === 1 ? { verdict: 'revise', findings: [finding('gap')], openQuestions: [] } : fallback(call))
  const run = await go({ ...ARGS, binDir: bin }, { judge: revise })
  assert.equal(run.error, null, run.error && run.error.stack)
  const line = `Run aether-plan as \`${bin}/aether-plan\`.`
  for (const label of ['plan: writer write', 'plan: writer revision 1']) assert.ok(run.calls.find((c) => c.label === label).prompt.includes(line), label)
  assert.equal(run.calls.find((c) => c.label === 'spec: writer write').prompt.includes('aether-plan'), false)
  for (const check of opsCalls(run, 'check')) assert.ok(check.prompt.includes(`PATH='${bin}':"$PATH" aether-plan check`), check.prompt)
  const bare = await go(ARGS)
  assert.equal(bare.calls.find((c) => c.label === 'plan: writer write').prompt.includes('Run aether-plan as'), false, 'without binDir the bare name of writer.md holds')
})

test('a short design runs only the Judge, with the native Writer to correct design.md, and the author of the Lead', async () => {
  const run = await go(SHORT)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(run.result.status, 'approved')
  assert.deepEqual(run.result.verdicts.map((v) => [v.document, v.round]), [['design', 1]])
  assert.equal('plan' in run.result, false)
  assert.equal(run.calls.filter((c) => c.role !== 'ops' && c.role !== 'skill-scout').length, 1)
  const start = startOf(run, 'judge')
  assert.equal(flag(start, '--author'), 'opus')
  assert.ok(start.payload.text.includes(`${FEATURE}/design.md`) && start.payload.text.includes('hazlo robusto'))
  let n = 0
  const revised = await go(SHORT, { judge: (call, fallback) => (++n === 1 ? { verdict: 'revise', findings: [finding('gap')], openQuestions: [] } : fallback(call)) })
  assert.deepEqual(nativeCalls(revised).map((c) => c.label).filter((label) => label !== 'skills: scout'), ['design: judge review 1', 'design: writer revision 1', 'design: judge review 2'])
  assert.deepEqual(revised.calls.find((c) => c.label === 'design: writer revision 1').schema, schemas.REVISION_SCHEMA)
  assert.equal(startOf(revised, 'writer'), undefined, 'design.md is a document no Writer seat can write: its correction is the native Writer\'s')
  assert.deepEqual(revised.calls.filter((c) => c.role === 'writer').map((c) => [c.model, c.effort]), [['sonnet', 'high']])
  assert.equal(revised.result.status, 'approved')
})

test('a short design on plan.md runs only the Judge, the Writer revises in a seat round, and the changed plan gets a new exam', async () => {
  const PLAN = { ...SHORT, document: `${FEATURE}/plan.md` }
  let n = 0
  const revise = (call, fallback) => (++n === 1 ? { verdict: 'revise', findings: [finding('gap')], openQuestions: [] } : fallback(call))
  const run = await go(PLAN, { judge: revise })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.deepEqual(nativeCalls(run).map((c) => c.label).filter((label) => label !== 'skills: scout'), ['plan: judge review 1', 'plan: writer revision 1', 'plan: judge review 2', 'exam: examiner'])
  assert.deepEqual(run.calls.find((c) => c.label === 'plan: writer revision 1').schema, schemas.REVISION_SCHEMA)
  assert.equal(flag(startOf(run, 'writer'), '--doc'), 'plan')
  assert.equal(opsCalls(run, 'check').length, 2, 'before the first review and after the revision')
  assert.deepEqual(run.result.verdicts.map((v) => [v.document, v.round]), [['plan', 1], ['plan', 2]])
  assert.deepEqual(run.result.exam, { status: 'stored', dir: '/data/exams/007-demo' })
  const spec = await go({ ...SHORT, document: `${FEATURE}/spec.md` })
  assert.equal(spec.result.status, 'approved')
  assert.equal(opsCalls(spec, 'check').length, 0)
  assert.equal('exam' in spec.result, false)
})

test('a short design on tasks.md stores the exam without --replace and passes --mode short to seat-start examiner', async () => {
  const TASKS_DOC = { ...SHORT, document: `${FEATURE}/tasks.md` }
  const run = await go(TASKS_DOC)
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.deepEqual(run.result.exam, { status: 'stored', dir: '/data/exams/007-demo' })
  const store = opsCalls(run, 'store')
  assert.equal(store.length, 1)
  assert.deepEqual(store[0].command.rest, [FEATURE])
  assert.equal(flag(startOf(run, 'examiner'), '--mode'), 'short')
  const fullRun = await go(ARGS)
  assert.deepEqual(opsCalls(fullRun, 'store')[0].command.rest, [FEATURE, '--replace'])
  assert.equal(startOf(fullRun, 'examiner').command.rest.includes('--mode'), false)
})

test('every ops prompt is one the mod runs without a model, and every payload goes where the mod saves it', async () => {
  const scout = { 'skill-scout': () => ({ topics: ['godot'] }) }
  const run = await go({ ...ARGS, superdelegation: 'on', harnesses: 'agy,codex' }, scout)
  const failed = await go({ ...ARGS, superdelegation: 'on', harnesses: 'agy,codex' }, { examiner: () => null, ...scout })
  const ops = [...run.calls, ...failed.calls].filter((c) => c.role === 'ops')
  assert.deepEqual([...new Set(ops.map((c) => c.command.verb))].sort(), ['check', 'recover', 'requirements', 'seat-start', 'seat-wait', 'skills', 'store'])
  for (const c of ops) {
    const parsed = parseOpsPrompt(c.prompt)
    assert.ok(parsed, c.prompt)
    assert.equal(parsed.cwd, '/repo')
    if (c.command.verb === 'seat-start') assert.ok(PAYLOAD_PATH.test(c.payload.path), c.payload.path)
    else assert.equal(c.payload, null)
  }
})

test('the questions of every Writer answer reach the Lead as writerQuestions, in order and without duplicates', async () => {
  const writer = (call, fallback) => {
    if (call.label === 'spec: writer write') return { ...SPEC_ANSWER, questions: ['Q1. which database?'] }
    if (call.label === 'plan: writer write') return { ...PLAN_ANSWER, questions: ['Q2. is the spec wrong on R3?', 'Q1. which database?'] }
    return fallback(call)
  }
  const run = await go(ARGS, { writer })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.deepEqual(run.result.writerQuestions, ['Q1. which database?', 'Q2. is the spec wrong on R3?'])
})

test('the questions of an external Writer answer, a check retry and a correction are kept too', async () => {
  const docs = {}
  let n = 0
  let checks = 0
  const ops = (call, fallback) => {
    const out = fallback(call)
    const [verb, id] = [call.command.verb, call.command.rest[0]]
    if (verb === 'check') return ++checks === 1 ? { raw: { exitCode: 1, stdout: `${JSON.stringify({ ok: false, errors: ['e'], warnings: [] })}\n` } } : CHECK_OK
    if (verb === 'seat-start' && id === 'writer') docs[out.id] = flag(call, '--doc')
    if (verb === 'seat-wait' && docs[id] === 'spec') {
      return { done: true, exitCode: 0, value: { seat: 'writer', id, harness: 'agy', model: 'gemini-4-argon', answer: 'x', result: { ...SPEC_ANSWER, questions: ['external spec'] }, lane: '- Lane: agy gemini-4-argon-high' } }
    }
    return out
  }
  const writer = (call, fallback) => {
    if (call.label === 'plan: writer write') return { plan: `${FEATURE}/plan.md`, commit: 'c2', complexity: PLAN_ANSWER.complexity, assumptions: [], questions: ['plan first'] }
    if (call.label === 'plan: writer tasks write (retry)') return { tasks: `${FEATURE}/tasks.md`, commit: 'c3', check: '{"ok":true}', assumptions: [], questions: ['plan retry', 'plan first'] }
    if (call.label === 'plan: writer revision 1') return { document: `${FEATURE}/tasks.md`, commit: 'c3', assumptions: [], questions: ['correction'], disagreements: [] }
    return fallback(call)
  }
  const judge = (call, fallback) => (call.label === 'plan: judge review 1' ? { verdict: 'revise', findings: [finding('gap')], openQuestions: [] } : fallback(call))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops, writer, judge })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.ok(nativeCalls(run).some((c) => c.label === 'plan: writer revision 1'))
  assert.deepEqual(run.result.writerQuestions, ['external spec', 'plan first', 'plan retry', 'correction'])
})

test('a design that ends failed still carries the questions the Writer raised before it', async () => {
  const failing = (call, fallback) => (call.command.verb === 'check' ? { raw: { exitCode: 1, stdout: `${JSON.stringify({ ok: false, errors: ['e'], warnings: [] })}\n` } } : fallback(call))
  const writer = (call, fallback) => (call.label.startsWith('plan: writer') ? { ...PLAN_ANSWER, questions: [`asked in ${call.label}`] } : fallback(call))
  const run = await go(ARGS, { ops: failing, writer })
  assert.equal(run.result.status, 'failed')
  assert.deepEqual(run.result.writerQuestions, ['asked in plan: writer write', 'asked in plan: writer tasks write', 'asked in plan: writer tasks write (retry)'])
})

test('a design whose Writers raise no questions has no writerQuestions key', async () => {
  for (const args of [ARGS, SHORT, { ...SHORT, document: `${FEATURE}/plan.md` }]) {
    const run = await go(args)
    assert.equal(run.result.status, 'approved')
    assert.equal('writerQuestions' in run.result, false)
  }
  const failed = await go(ARGS, { writer: () => null })
  assert.equal(failed.result.status, 'failed')
  assert.equal('writerQuestions' in failed.result, false)
})

test('the args are checked', async () => {
  const bad = async (change) => {
    const run = await go({ ...ARGS, ...change })
    assert.equal(run.error, null)
    assert.equal(run.result.status, 'failed')
    assert.equal(run.result.step, 'validation')
    assert.equal(run.result.skill, 'aether:designing')
    assert.equal(run.calls.length, 0)
    return run.result.reason
  }
  for (const change of [{ feature: 'docs/x' }, { session: 'a b' }, { repoRoot: 'repo' }, { superdelegation: 'maybe' }, { superdelegation: true }, { harnesses: 'AGY' }, { mode: 'short' }, { mode: 'short', document: `${FEATURE}/other.md`, intent: 'i' }]) {
    assert.match(await bad(change), /^aether:design args are missing or invalid: /, JSON.stringify(change))
  }
})

test('a refusal says the args are a JSON object that the Lead builds, for a bare path and for a bad field (issue 90)', async () => {
  const shape = /must be a JSON object \{feature, session, repoRoot, superdelegation, harnesses, binDir\?\}.*Lead builds.*bare feature path/
  const barePath = await go(FEATURE)
  assert.match(barePath.result && barePath.result.reason, /^aether:design args are missing or invalid: args\. /)
  assert.match(barePath.result.reason, shape)
  assert.equal(barePath.result.skill, 'aether:designing')
  assert.equal(barePath.calls.length, 0)
  const badField = await go({ ...ARGS, session: 'a b' })
  assert.match(badField.result && badField.result.reason, /^aether:design args are missing or invalid: session\. /)
  assert.match(badField.result.reason, shape)
})

test('the workflow description, which the skill listing shows, says the Lead launches it with a JSON object (issue 90)', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'aether', 'workflows', 'design.workflow.js'), 'utf8')
  const description = /^\s*description:\s*\n?\s*"([^\n]*)",$/m.exec(source)
  assert.ok(description, 'the description is one string literal of meta')
  assert.match(description[1], /The Lead launches it with a JSON object/)
  assert.match(description[1], /a bare feature path does not work/)
})

test('a seat round is started with --superdelegation and --harnesses, and never with --seats or --lanes', async () => {
  const run = await go({ ...ARGS, superdelegation: 'on' })
  assert.equal(run.error, null, run.error && run.error.stack)
  for (const seat of ['writer', 'judge', 'examiner']) {
    const start = startOf(run, seat)
    assert.equal(flag(start, '--superdelegation'), 'on', seat)
    assert.equal(flag(start, '--harnesses'), 'agy', seat)
    assert.equal(start.command.rest.includes('--seats') || start.command.rest.includes('--lanes'), false, seat)
  }
})

test('harnesses "" with superdelegation off is accepted and the first seat round runs', async () => {
  const run = await go({ ...ARGS, superdelegation: 'off', harnesses: '' })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.notEqual(run.result && run.result.step, 'validation')
  const starts = opsCalls(run, 'seat-start')
  assert.ok(starts.length > 0, 'the first seat round is started')
  for (const start of starts) {
    assert.equal(flag(start, '--superdelegation'), 'off')
    assert.equal(flag(start, '--harnesses'), 'none', start.command.line)
  }
})

test('harnesses "" with superdelegation on is rejected', async () => {
  const run = await go({ ...ARGS, superdelegation: 'on', harnesses: '' })
  assert.equal(run.result.status, 'failed')
  assert.equal(run.result.step, 'validation')
  assert.equal(run.calls.length, 0)
  assert.match(run.result.reason, /^aether:design args are missing or invalid: harnesses\. /)
  const bad = await go({ ...ARGS, superdelegation: 'on', harnesses: 'AGY' })
  assert.equal(run.result.reason, bad.result.reason)
})

test("'AGY' is rejected with superdelegation off", async () => {
  const run = await go({ ...ARGS, superdelegation: 'off', harnesses: 'AGY' })
  assert.equal(run.result.status, 'failed')
  assert.equal(run.result.step, 'validation')
  assert.match(run.result.reason, /^aether:design args are missing or invalid: harnesses\. /)
  assert.equal(run.calls.length, 0)
})

test('a non-empty valid list keeps its value in the seat command', async () => {
  const run = await go({ ...ARGS, superdelegation: 'off', harnesses: 'agy,codex' })
  assert.equal(run.error, null, run.error && run.error.stack)
  const starts = opsCalls(run, 'seat-start')
  assert.ok(starts.length > 0, 'the first seat round is started')
  for (const start of starts) assert.equal(flag(start, '--harnesses'), 'agy,codex', start.command.line)
})

test('args with seats or lanes, or a superdelegation that is neither on nor off, are refused before any agent starts', async () => {
  for (const bad of [{ ['sea' + 'ts']: 'bal' + 'anced' }, { lanes: 'on' }, { superdelegation: 'maybe' }, { superdelegation: undefined }]) {
    const run = await go({ ...ARGS, superdelegation: 'on', ...bad })
    assert.equal(run.error, null, JSON.stringify(bad))
    assert.equal(run.result.status, 'failed')
    assert.equal(run.result.skill, 'aether:designing')
    assert.match(run.result.reason, /^aether:design args are missing or invalid: /)
    assert.equal(run.calls.length, 0, JSON.stringify(bad))
  }
})

test('E7: a Judge handed back to the native agent runs in the model and effort the seat reply names', async () => {
  const reply = { unavailable: 'no-external', seat: 'judge', native: { ...seats.NATIVE.judge, model: 'sonnet', effort: 'high' }, tried: [] }
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops: waitFor('judge', () => ({ done: true, exitCode: 3, value: reply })) })
  assert.equal(run.error, null, run.error && run.error.stack)
  for (const call of run.calls.filter((c) => c.role === 'judge')) assert.deepEqual([call.model, call.effort], ['sonnet', 'high'], call.label)
})

test('a failed external round (exit 4) hands the native agent its model and effort from the reply, and a reply with none leaves the reference of the workflow', async () => {
  const failed = { failed: 'failed', seat: 'examiner', id: 'examiner-20261015-120005-ab12', harness: 'agy', model: 'gemini-4-argon', detail: 'x', undone: true, native: { ...seats.NATIVE.examiner, model: 'sonnet', effort: 'xhigh' } }
  const exam = await go(ARGS, { ops: waitFor('examiner', () => ({ done: true, exitCode: 4, value: failed })) })
  assert.deepEqual(exam.calls.filter((c) => c.role === 'examiner').map((c) => [c.model, c.effort]), [['sonnet', 'xhigh']])
  const handBack = (native) => ({ done: true, exitCode: 3, value: { unavailable: 'no-external', seat: 'examiner', native, tried: [] } })
  for (const native of [null, { ...seats.NATIVE.examiner, model: 'gpt-5', effort: 'high' }, { ...seats.NATIVE.examiner, effort: 'ultra' }]) {
    const run = await go(ARGS, { ops: waitFor('examiner', () => handBack(native)) })
    assert.deepEqual(run.calls.filter((c) => c.role === 'examiner').map((c) => [c.model, c.effort]), [['opus', 'high']], JSON.stringify(native))
  }
  const broke = await go(ARGS, { ops: waitFor('writer', () => ({ done: true, exitCode: 1, value: { error: 'boom' } })) })
  assert.deepEqual(broke.calls.filter((c) => c.role === 'writer').map((c) => [c.model, c.effort]).slice(0, 1), [['sonnet', 'high']])
})

test('an external Examiner stores its own exam, and no native Examiner or aether-exam store runs', async () => {
  const external = waitFor('examiner', (call) => ({ done: true, exitCode: 0, value: { seat: 'examiner', id: call.command.rest[0], harness: 'agy', model: 'gemini-4-argon', answer: 'x', result: EXAM, lane: '- Lane: agy gemini-4-argon-high', stored: '/data/exams/007-demo' } }))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops: external })
  assert.equal(run.calls.filter((c) => c.role === 'examiner').length, 0)
  assert.equal(opsCalls(run, 'store').length, 0)
  assert.deepEqual(run.result.exam, { status: 'stored', dir: '/data/exams/007-demo' })
})

test('C3: the corrections of the Writer are seat rounds too, and fall to the native agent with the revision schema only when the seat is handed back', async () => {
  let n = 0
  const revise = (call, fallback) => (++n === 1 ? { verdict: 'revise', findings: [finding('gap')], openQuestions: [] } : fallback(call))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { judge: revise })
  assert.equal(run.error, null, run.error && run.error.stack)
  const writers = opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'writer')
  assert.deepEqual(writers.map((c) => flag(c, '--doc')), ['spec', 'spec', 'plan'])
  assert.ok(writers[1].payload.text.includes('Revise '), 'the second round of the Writer carries the correction message')
  assert.deepEqual(run.calls.find((c) => c.label === 'spec: writer revision 1').schema, schemas.REVISION_SCHEMA)
})

test('an external correction of the Writer answers with the schema of its document, and its model is the next author', async () => {
  const docs = {}
  const revisions = []
  const ops = (call, fallback) => {
    const out = fallback(call)
    const [verb, id] = [call.command.verb, call.command.rest[0]]
    if (verb === 'seat-start' && id === 'writer') docs[out.id] = { doc: flag(call, '--doc'), text: call.payload.text }
    if (verb === 'seat-wait' && docs[id] && docs[id].text.startsWith('Revise ')) {
      revisions.push(docs[id].doc)
      const result = docs[id].doc === 'plan' ? { ...PLAN_ANSWER, commit: 'c9', disagreements: ['kept'] } : { ...SPEC_ANSWER, commit: 'c8' }
      return { done: true, exitCode: 0, value: { seat: 'writer', id, harness: 'agy', model: 'gemini-4-argon', answer: 'x', result, lane: '- Lane: agy gemini-4-argon-high' } }
    }
    return out
  }
  const revise = (call, fallback) => (/review 1$/.test(call.label) ? { verdict: 'revise', findings: [finding('gap')], openQuestions: [] } : fallback(call))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { ops, judge: revise })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.deepEqual(revisions, ['spec', 'plan'])
  assert.equal(nativeCalls(run).some((c) => c.label.includes('revision')), false, 'an external Writer needs no native correction')
  const judges = opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'judge')
  assert.deepEqual(judges.map((c) => flag(c, '--author')), ['sonnet', 'gemini-4-argon', 'sonnet', 'gemini-4-argon'])
  assert.ok(judges[1].payload.text.includes('in commit c8'))
  assert.ok(judges[3].payload.text.includes('in commit c9') && judges[3].payload.text.includes('- kept'))
  assert.equal(opsCalls(run, 'check').length, 2, 'after the first plan write and after its correction')
})

const EDIT_ONLY = 'Edit the document in place. Change only what the findings need. Do not rewrite, reorder or reformat the rest. Keep everything the Judge did not flag.'

test('issue 67: a revision names the findings and where they touch, and the Writer\'s role tells it to edit only those; the first round does not', async () => {
  const findings = [
    { severity: 'major', type: 'wrong', title: 'the limit', evidence: '`plan.md:12-14`', fix: 'raise it' },
    { severity: 'minor', type: 'extra', title: 'the table', evidence: 'see `## Complexity`', fix: 'drop the row' },
    { severity: 'blocking', type: 'missing', title: 'a gap', evidence: '`R1`', fix: 'name it' },
  ]
  const judge = (call, fallback) => (/ review 1$/.test(call.label) ? { verdict: 'revise', findings, openQuestions: ['Which limit?'] } : fallback(call))
  const run = await go({ ...ARGS, superdelegation: 'on' }, { judge })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')

  const writers = opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'writer')
  const first = run.calls.find((c) => c.label === 'spec: writer write').prompt
  const planFirst = run.calls.find((c) => c.label === 'plan: writer write').prompt
  for (const prompt of [first, planFirst]) {
    assert.equal(prompt.includes(EDIT_ONLY), false, prompt.slice(0, 80))
    assert.equal(prompt.includes('names no line'), false)
    assert.equal(prompt.includes('Findings:'), false)
  }

  const specPayload = writers[1].payload.text
  const specNative = run.calls.find((c) => c.label === 'spec: writer revision 1').prompt
  assert.ok(specNative.startsWith(specPayload), 'the native Writer and the external seat get the same revision message')
  assert.ok(specPayload.startsWith(`Revise ${FEATURE}/spec.md `))
  ruleIsInBody(run, 'spec: writer revision 1', 'writer', [EDIT_ONLY])
  assert.equal(specPayload.includes(EDIT_ONLY), false, 'the edit rule is writer.md\'s, not the message\'s')
  assert.ok(specPayload.includes(`- ${FEATURE}/spec.md`))
  assert.ok(specPayload.includes('[major] [wrong] the limit — lines 12-14'))
  assert.ok(specPayload.includes('[minor] [extra] the table — ## Complexity'))
  assert.ok(specPayload.includes('[blocking] [missing] a gap — names no line'))
  assert.ok(specPayload.includes('Which limit?'))
  assert.equal(specPayload.includes('Write the spec of'), false)

  const planPayload = writers[3].payload.text
  assert.ok(planPayload.startsWith('Revise '))
  ruleIsInBody(run, 'plan: writer revision 1', 'writer', [EDIT_ONLY])
  assert.equal(planPayload.includes(EDIT_ONLY), false)
  assert.ok(planPayload.includes(`- ${FEATURE}/plan.md`))
  assert.ok(planPayload.includes(`- ${FEATURE}/tasks.md`))
  assert.ok(planPayload.includes('names no line'))
  assert.ok(planPayload.includes(seats.revisionBrief({ paths: [`${FEATURE}/plan.md`, `${FEATURE}/tasks.md`], findings, openQuestions: ['Which limit?'] })))

  // The next Judge review gets the same places. A git diff of the document is not in the message: the workflow
  // can only shell out through the ops commands the mod allowlists, and that list is outside this task.
  const judgeFirst = run.calls.find((c) => c.label === 'spec: judge review 1').prompt
  const judgeNext = run.calls.find((c) => c.label === 'spec: judge review 2').prompt
  assert.equal(judgeFirst.includes('Its findings, and where each touches:'), false)
  assert.equal(judgeFirst.includes('The earlier verdict'), false)
  assert.ok(judgeNext.includes('The earlier verdict, of review 1: revise'))
  assert.ok(judgeNext.includes('Its findings, and where each touches:'))
  assert.ok(judgeNext.includes('[major] [wrong] the limit — lines 12-14 — `plan.md:12-14` — raise it'))
  assert.ok(judgeNext.includes('[blocking] [missing] a gap — names no line'))
  assert.ok(judgeNext.includes('Its open questions:\n- Which limit?'))
  // The earlier findings are listed once, with their places: not once as the verdict and again as where they touch.
  assert.equal(judgeNext.split('the limit').length, 2, judgeNext)
  assert.equal(judgeNext.split('Which limit?').length, 2, judgeNext)

  const guide = fs.readFileSync(path.join(PLUGIN, '..', '..', 'docs', 'guide', 'design-seats.md'), 'utf8')
  assert.ok(guide.includes('edit the document in place'))
  assert.ok(guide.includes('names no line'))
})

test('from the second review on, the Judge brief carries the whole previous list, and the answering rule stays in judge.md (#103)', async () => {
  const first = [
    { severity: 'major', type: 'wrong', title: 'first gap', evidence: '`R1`', fix: 'name it' },
    { severity: 'minor', type: 'extra', title: 'first extra', evidence: '`R2`', fix: 'drop it' },
  ]
  const second = [
    { severity: 'major', type: 'wrong', title: 'second gap', evidence: '`R3`', fix: 'name it' },
  ]
  let n = 0
  const judge = (call, fallback) => {
    if (!/ review \d$/.test(call.label)) return fallback(call)
    if (call.label.startsWith('plan:')) return fallback(call)
    n++
    if (n === 1) return { verdict: 'revise', findings: first, openQuestions: [] }
    if (n === 2) return { verdict: 'revise', findings: second, openQuestions: [] }
    return fallback(call)
  }
  const run = await go(ARGS, { judge })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const prompt = (label) => run.calls.find((c) => c.label === label).prompt
  const review2 = prompt('spec: judge review 2')
  assert.ok(review2.includes('The earlier verdict, of review 1: revise'))
  for (const title of ['first gap', 'first extra']) assert.ok(review2.includes(title), `review 2 carries: ${title}`)
  const review3 = prompt('spec: judge review 3')
  assert.ok(review3.includes('The earlier verdict, of review 2: revise'))
  assert.ok(review3.includes('second gap'), 'review 3 carries the whole list of review 2')
  // Spec 025: the prompts carry data, the rules live in the agent bodies. The answering rule is judge.md's,
  // and no review brief repeats it.
  ruleIsInBody(run, 'spec: judge review 2', 'judge', ['Answer for each finding of that list whether it is resolved or still open'])
  for (const label of ['spec: judge review 2', 'spec: judge review 3']) {
    assert.equal(prompt(label).includes('counts as still open'), false, `${label} carries the list, not the rule`)
  }
})

test('the design workflow holds no copy of the seat profiles and no native correction by rule', () => {
  const source = fs.readFileSync(path.join(PLUGIN, 'workflows', 'design.workflow.js'), 'utf8')
  for (const gone of ['SEAT_CHOICES', 'nativeRevision', 'with no seat round', "'balanced'", "'robust'", 'input.seats', 'input.lanes']) assert.equal(source.includes(gone), false, gone)
})

// R17: a Judge or an Examiner is never the model that wrote what it reviews, also when the seat round names no native
// agent (it broke, or did not start). The workflow holds a small rule of its own for that case, and these tests pin it to
// the real choice: the model it falls back to is the `native` that lib/seats.js chooseSeat gives for the same seat and author.
function brokenRound(seat) {
  return (call, fallback) => {
    const { verb, rest } = call.command
    if (verb === 'seat-wait' && rest[0].startsWith(seat)) return { done: true, exitCode: 1, value: { error: 'boom' } }
    return fallback(call)
  }
}

const realNative = (seat, author) => {
  const pairs = require('../plugins/aether/lib/pairs.js').loadPairs().pairs
  return seats.chooseSeat({ config: null, pairs, seat, author, harnesses: {} }).native
}

for (const seat of ['judge', 'examiner']) {
  test(`R17: a native ${seat} taken after a seat round that names no native pair is the model chooseSeat gives, not the author's`, async () => {
    const document = `${FEATURE}/${seat === 'judge' ? 'design' : 'plan'}.md`
    const run = await go({ ...SHORT, superdelegation: 'on', author: 'opus', document }, { ops: brokenRound(seat) })
    assert.equal(run.error, null, run.error && run.error.stack)
    const taken = run.calls.filter((c) => c.role === seat)
    assert.ok(taken.length >= 1, `a native ${seat} ran`)
    const real = realNative(seat, 'opus')
    assert.notEqual(real.model, 'opus')
    for (const call of taken) assert.deepEqual([call.model, call.effort], [real.model, real.effort], call.label)
  })

  test(`R17: the fallback of the ${seat} is chooseSeat's native for every author, the reference pair when the author is another model`, async () => {
    const document = `${FEATURE}/${seat === 'judge' ? 'design' : 'plan'}.md`
    for (const author of ['haiku', 'sonnet', 'opus', 'claude-opus-5-5', 'agy/claude-opus-5-5', 'gemini-4-argon']) {
      const run = await go({ ...SHORT, superdelegation: 'on', author, document }, { ops: brokenRound(seat) })
      assert.equal(run.error, null, run.error && run.error.stack)
      const taken = run.calls.filter((c) => c.role === seat)
      assert.ok(taken.length >= 1, `a native ${seat} ran for ${author}`)
      const real = realNative(seat, author)
      for (const call of taken) assert.deepEqual([call.model, call.effort], [real.model, real.effort], `${author}: ${call.label}`)
    }
  })
}

// A seat round that fails asks for the next pair before the native agent takes it. The fakes below script the replies of
// `aether-lane seat-wait` as seats.js prints them: exit 4 for a round that failed (the pair is `decision.picked`), exit 0
// for one that answered, exit 3 when no pair is left.
const AGY = 'agy/gemini-4-argon@high'
const GROK = 'grok/grok-4.7@high'
const MUSE = 'muse/muse-wonder-full-1.0@high'
const QUOTA = 'Individual quota reached for this model. Resets in 133h5m24s'

const parts = (pair) => {
  const [harness, rest] = pair.split('/')
  const [model, effort] = rest.split('@')
  return { harness, model, effort }
}
const failedWait = (seat, id, pair, { status = 'failed', detail = 'exit 4: the harness failed' } = {}) => {
  const { harness, model, effort } = parts(pair)
  return { done: true, exitCode: 4, value: { failed: status, seat, id, harness, model, detail, undone: true, native: { ...seats.NATIVE[seat] }, decision: { picked: { id: pair, harness, model, effort } } } }
}
const answeredWait = (seat, id, pair, result, answer = 'x') => {
  const { harness, model, effort } = parts(pair)
  return { done: true, exitCode: 0, value: { seat, id, harness, model, answer, result, lane: `- Lane: ${harness} ${model}-${effort}` } }
}
const verdictText = '## Verdict\napprove\n## Findings\nnone\n## Open questions\n- none'

// The replies for the rounds whose seat-start `match` accepts: replies[n] answers the n-th of them, as a function of its
// id. A round past the script, and every other command, gets the default fakes.
function scripted(match, replies) {
  const order = new Map()
  return (call, fallback) => {
    const { verb, rest } = call.command
    if (verb === 'seat-start' && match(call)) {
      const out = fallback(call)
      order.set(out.id, order.size)
      return out
    }
    if (verb === 'seat-wait' && order.has(rest[0]) && replies[order.get(rest[0])] !== undefined) return replies[order.get(rest[0])](rest[0])
    return fallback(call)
  }
}
const SPEC_WRITER = (call) => call.command.rest[0] === 'writer' && flag(call, '--doc') === 'spec'
const FIRST_JUDGE = (call) => call.command.rest[0] === 'judge' && call.payload.text.startsWith(`Review the spec ${FEATURE}/spec.md`)
const specStarts = (run) => opsCalls(run, 'seat-start').filter(SPEC_WRITER)
const exclusionOf = (start) => (start.command.rest.includes('--exclude') ? flag(start, '--exclude') : null)
const ON = { ...ARGS, superdelegation: 'on', harnesses: 'agy,grok,muse' }

test('a Writer seat refused for quota asks for the next pair, and the native Writer does not run', async () => {
  const replies = [(id) => failedWait('writer', id, AGY, { status: 'quota', detail: `exit 3: ${QUOTA}` }), (id) => answeredWait('writer', id, GROK, SPEC_ANSWER)]
  const run = await go(ON, { ops: scripted(SPEC_WRITER, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.equal(nativeCalls(run).some((c) => c.label.startsWith('spec: writer')), false, 'no native Writer wrote the spec')
  const starts = specStarts(run)
  assert.equal(starts.length, 2)
  assert.deepEqual(starts.map(exclusionOf), [null, AGY])
  assert.equal(starts[1].command.rest.indexOf('--exclude') + 2, starts[1].command.rest.indexOf('--digest'), '--exclude is the token pair just before --digest')
  assert.equal(starts[1].payload.text, starts[0].payload.text, 'the same message')
  assert.equal(flag(starts[1], '--digest'), lanes.digest(starts[1].payload.text))
  assert.ok(parseOpsPrompt(starts[1].prompt), 'the mod runs the start with --exclude without a model')
  assert.deepEqual(['--session', '--feature', '--doc', '--superdelegation', '--harnesses'].map((f) => flag(starts[1], f)), ['sess-1', FEATURE, 'spec', 'on', 'agy,grok,muse'])
  const record = run.result.rounds[0]
  assert.deepEqual([record.document, record.seat, record.provider, record.note], ['spec', 'writer', 'grok grok-4.7', null])
  assert.equal(record.tries.length, 1)
  assert.deepEqual([record.tries[0].pair, record.tries[0].next], [AGY, true])
  assert.ok(record.tries[0].reason.includes('Individual quota reached'), record.tries[0].reason)
  assert.equal(record.tries[0].id, 'writer-20261015-120001-ab12')
  assert.equal(record.id, 'writer-20261015-120002-ab12')
  assert.deepEqual(run.result.rounds.map((x) => [x.document, x.seat]), [['spec', 'writer'], ['spec', 'judge'], ['plan', 'writer'], ['plan', 'judge'], ['exam', 'examiner']], 'the order of the rounds is the same')
})

// The ops agent of a real run reported the round's own exit (3 or 4) as the exit of `aether-lane seat-wait`, whose process
// exits 0: the wait handler returns the reply as that raw result.
const reportingRoundExit = (ops) => (call, fallback) => {
  const out = ops(call, fallback)
  return call.command.verb === 'seat-wait' && out && out.done === true ? { raw: { exitCode: out.exitCode, stdout: `${JSON.stringify(out)}\n` } } : out
}

test('a wait whose reported exit is the round\'s own (3 or 4) is read at once: no twelve waits, no stop, the next pair is asked', async () => {
  const replies = [(id) => failedWait('writer', id, AGY, { status: 'quota', detail: `exit 3: ${QUOTA}` }), (id) => answeredWait('writer', id, GROK, SPEC_ANSWER)]
  const run = await go(ON, { ops: reportingRoundExit(scripted(SPEC_WRITER, replies)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.equal(opsCalls(run, 'seat-wait').length, opsCalls(run, 'seat-start').length, 'every round is waited for once')
  assert.equal(opsCalls(run, 'seat-stop').length, 0, 'no round was stopped')
  assert.deepEqual(specStarts(run).map(exclusionOf), [null, AGY])
  assert.equal(nativeCalls(run).some((c) => c.label.startsWith('spec: writer')), false, 'no native Writer wrote the spec')
  assert.deepEqual([run.result.rounds[0].provider, run.result.rounds[0].note], ['grok grok-4.7', null])
  // A round handed back (exit 3) is read the same way, and its note says why, not that it did not finish.
  assert.ok(run.result.rounds[1].note.startsWith('handed back to the native agent'), run.result.rounds[1].note)
})

test('a Judge seat that fails with exit 4 asks for the next pair, and the second one answers as the verdict', async () => {
  const replies = [(id) => failedWait('judge', id, MUSE, { detail: 'exit 4: the harness failed' }), (id) => answeredWait('judge', id, GROK, APPROVE, verdictText)]
  const run = await go(ON, { ops: scripted(FIRST_JUDGE, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.equal(run.calls.some((c) => c.label === 'spec: judge review 1'), false, 'no native Judge took the review')
  const starts = opsCalls(run, 'seat-start').filter(FIRST_JUDGE)
  assert.deepEqual(starts.map(exclusionOf), [null, MUSE])
  assert.deepEqual(starts.map((c) => flag(c, '--author')), ['sonnet', 'sonnet'])
  assert.deepEqual(run.result.verdicts.map((v) => [v.document, v.round, v.seat]), [['spec', 1, 'grok grok-4.7'], ['plan', 1, 'native']])
  assert.equal(run.result.verdicts[0].text, verdictText)
  assert.deepEqual(run.result.rounds[1].tries.map((t) => [t.pair, t.next]), [[MUSE, true]])
})

test('three external tries in all: the native agent takes the round after the third, with the same message', async () => {
  const replies = [(id) => failedWait('writer', id, AGY, { status: 'quota', detail: QUOTA }), (id) => failedWait('writer', id, GROK), (id) => failedWait('writer', id, MUSE, { detail: 'exit 4: muse failed' }), (id) => answeredWait('writer', id, AGY, SPEC_ANSWER)]
  const run = await go(ON, { ops: scripted(SPEC_WRITER, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const starts = specStarts(run)
  assert.equal(starts.length, 3, 'never a fourth try')
  assert.deepEqual(starts.map(exclusionOf), [null, AGY, `${AGY},${GROK}`])
  assert.ok(parseOpsPrompt(starts[2].prompt), 'the mod runs a start with two excluded pairs too')
  const native = nativeCalls(run).filter((c) => c.label.startsWith('spec: writer'))
  assert.deepEqual(native.map((c) => c.label), ['spec: writer write'])
  assert.ok(native[0].prompt.startsWith(starts[0].payload.text), 'the same message')
  assert.equal(native[0].prompt.slice(starts[0].payload.text.length).trim(), 'Your checkout is /repo: the paths above are relative to it.')
  const record = run.result.rounds[0]
  assert.equal(record.provider, 'native')
  assert.ok(record.note.includes('muse') && record.note.includes('exit 4: muse failed'), record.note)
  assert.deepEqual(record.tries.map((t) => [t.pair, t.next]), [[AGY, true], [GROK, true], [MUSE, false]])
  assert.deepEqual(record.tries.map((t) => t.id), starts.map((_, i) => `writer-20261015-12000${i + 1}-ab12`))
  assert.ok(record.tries[0].reason.includes('Individual quota reached') && record.tries[1].reason.includes('grok') && record.tries[2].reason.includes('muse'))
  assert.equal(record.id, 'writer-20261015-120003-ab12')
})

test('a seat-start that says no pair is left hands the round to the native agent with no retry, and the reply names the native pair', async () => {
  const noneLeft = { unavailable: 'no-external', seat: 'judge', native: { ...seats.NATIVE.judge, model: 'sonnet', effort: 'high' }, tried: [] }
  const first = await go(ON, { ops: scripted(FIRST_JUDGE, [() => ({ done: true, exitCode: 3, value: noneLeft })]) })
  assert.equal(opsCalls(first, 'seat-start').filter(FIRST_JUDGE).length, 1, 'no pair is asked for again')
  assert.deepEqual(first.calls.filter((c) => c.label === 'spec: judge review 1').map((c) => [c.model, c.effort]), [['sonnet', 'high']])
  assert.equal('tries' in first.result.rounds[1], false, 'a round that never asked for a second pair has no tries')
  const after = await go(ON, { ops: scripted(FIRST_JUDGE, [(id) => failedWait('judge', id, AGY, { status: 'quota', detail: QUOTA }), () => ({ done: true, exitCode: 3, value: noneLeft })]) })
  assert.equal(after.error, null, after.error && after.error.stack)
  const starts = opsCalls(after, 'seat-start').filter(FIRST_JUDGE)
  assert.deepEqual(starts.map(exclusionOf), [null, AGY], 'asked once for the next pair, which was none')
  assert.deepEqual(after.calls.filter((c) => c.label === 'spec: judge review 1').map((c) => [c.model, c.effort]), [['sonnet', 'high']])
  const record = after.result.rounds[1]
  assert.deepEqual(record.tries.map((t) => [t.pair, t.next]), [[AGY, true]])
  assert.ok(record.note.startsWith('handed back to the native agent (sonnet high): no-external'), record.note)
})

// The exam has no time cap (issue 62), so a round of it that never finishes ends at the waits' limit, not at a cap.
const EXAMINER = (call) => call.command.rest[0] === 'examiner'
test('a round that does not finish by its waits goes native with no retry, also after a failed first try', async () => {
  const timed = await go(ON, { ops: scripted(EXAMINER, [() => ({ done: false })]) })
  assert.equal(opsCalls(timed, 'seat-start').filter(EXAMINER).length, 1)
  assert.equal(opsCalls(timed, 'seat-stop').length, 1)
  assert.ok(timed.calls.some((c) => c.label === 'exam: examiner'))
  assert.equal('tries' in timed.result.rounds[4], false)
  const replies = [(id) => failedWait('examiner', id, AGY, { status: 'quota', detail: QUOTA }), () => ({ done: false })]
  const after = await go(ON, { ops: scripted(EXAMINER, replies) })
  const starts = opsCalls(after, 'seat-start').filter(EXAMINER)
  assert.deepEqual(starts.map(exclusionOf), [null, AGY], 'a second try that times out is not followed by a third')
  assert.equal(opsCalls(after, 'seat-stop').length, 1)
  assert.ok(after.calls.some((c) => c.label === 'exam: examiner'), 'the native Examiner took it')
  const record = after.result.rounds[4]
  assert.deepEqual(record.tries.map((t) => [t.pair, t.next]), [[AGY, true], [null, false]])
  assert.ok(record.tries[1].reason.includes('did not finish'), record.tries[1].reason)
  assert.ok(typeof record.tries[1].id === 'string' && record.tries[1].id.startsWith('examiner-'))
  assert.ok(record.note.includes('did not finish'), record.note)
})

test('an answer that does not fit goes native with no retry', async () => {
  const unfit = (id) => answeredWait('judge', id, AGY, { verdict: 'maybe' })
  const run = await go(ON, { ops: scripted(FIRST_JUDGE, [unfit]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(opsCalls(run, 'seat-start').filter(FIRST_JUDGE).length, 1)
  assert.ok(run.calls.some((c) => c.label === 'spec: judge review 1'))
  assert.equal('tries' in run.result.rounds[1], false)
})

test('a round that broke (exit 1) asks again with no new exclusion, and the second pair answers', async () => {
  const broke = () => ({ done: true, exitCode: 1, value: { error: 'boom' } })
  const replies = [broke, (id) => answeredWait('judge', id, GROK, APPROVE, verdictText)]
  const run = await go(ON, { ops: scripted(FIRST_JUDGE, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.equal(run.calls.some((c) => c.label === 'spec: judge review 1'), false, 'no native Judge took the review')
  const starts = opsCalls(run, 'seat-start').filter(FIRST_JUDGE)
  assert.equal(starts.length, 2)
  assert.deepEqual(starts.map(exclusionOf), [null, null], 'a broken round names no pair, so the second start carries no new exclusion')
  assert.equal(run.result.verdicts[0].seat, 'grok grok-4.7')
  assert.deepEqual(run.result.rounds[1].tries.map((t) => [t.pair, t.next]), [[null, true]])
  assert.ok(run.result.rounds[1].tries[0].reason.includes('boom'), run.result.rounds[1].tries[0].reason)
})

test('a round that broke three times goes native with the same message, and the record lists three tries', async () => {
  const broke = () => ({ done: true, exitCode: 1, value: { error: 'boom' } })
  const replies = [broke, broke, broke, (id) => answeredWait('judge', id, GROK, APPROVE, verdictText)]
  const run = await go(ON, { ops: scripted(FIRST_JUDGE, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const starts = opsCalls(run, 'seat-start').filter(FIRST_JUDGE)
  assert.equal(starts.length, 3, 'never a fourth try')
  assert.deepEqual(starts.map(exclusionOf), [null, null, null])
  const native = run.calls.filter((c) => c.label === 'spec: judge review 1')
  assert.equal(native.length, 1, 'the native Judge took it after the third')
  assert.ok(native[0].prompt.startsWith(starts[0].payload.text), 'the same message')
  assert.deepEqual(run.result.rounds[1].tries.map((t) => [t.pair, t.next]), [[null, true], [null, true], [null, false]])
  for (const t of run.result.rounds[1].tries) assert.ok(t.reason.includes('boom'), t.reason)
})

test('a failed round (exit 4) that names no usable pair asks again with the same exclusion', async () => {
  const unnamed = (id) => ({ done: true, exitCode: 4, value: { failed: 'failed', seat: 'judge', id, harness: 'agy', model: 'gemini-4-argon', detail: 'x', undone: true, native: { ...seats.NATIVE.judge } } })
  const badPair = (id) => ({ done: true, exitCode: 4, value: { failed: 'failed', seat: 'judge', id, harness: 'agy', model: 'gemini-4-argon', detail: 'x', undone: true, native: { ...seats.NATIVE.judge }, decision: { picked: { id: 'agy; rm -rf /' } } } })
  for (const reply of [unnamed, badPair]) {
    const run = await go(ON, { ops: scripted(FIRST_JUDGE, [reply, (id) => answeredWait('judge', id, GROK, APPROVE, verdictText)]) })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.equal(run.calls.some((c) => c.label === 'spec: judge review 1'), false, reply.name)
    const starts = opsCalls(run, 'seat-start').filter(FIRST_JUDGE)
    assert.deepEqual(starts.map(exclusionOf), [null, null], reply.name)
    assert.deepEqual(run.result.rounds[1].tries.map((t) => [t.pair, t.next]), [[null, true]], reply.name)
  }
})

test('once the next pair was asked, a try whose answer does not fit is listed as the last try', async () => {
  const replies = [(id) => failedWait('judge', id, AGY, { status: 'quota', detail: QUOTA }), (id) => answeredWait('judge', id, GROK, { verdict: 'maybe' })]
  const run = await go(ON, { ops: scripted(FIRST_JUDGE, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(opsCalls(run, 'seat-start').filter(FIRST_JUDGE).length, 2, 'no third try after an unfit answer')
  assert.ok(run.calls.some((c) => c.label === 'spec: judge review 1'), 'the native Judge took it')
  assert.deepEqual(run.result.rounds[1].tries.map((t) => [t.pair, t.next]), [[AGY, true], [null, false]])
  assert.ok(run.result.rounds[1].tries[1].reason.includes('fits its schema'), run.result.rounds[1].tries[1].reason)
})

test('a start that fails counts as a try: the next start carries the same exclusion, and the native agent takes the round after the third', async () => {
  const starting = (failures) => {
    let n = 0
    return (call, fallback) => {
      if (call.command.verb === 'seat-start' && SPEC_WRITER(call) && ++n <= failures) return { error: 'the digest does not match' }
      if (call.command.verb === 'seat-wait' && call.command.rest[0].startsWith('writer')) return answeredWait('writer', call.command.rest[0], AGY, SPEC_ANSWER)
      return fallback(call)
    }
  }
  const once = await go(ON, { ops: starting(1) })
  assert.equal(once.error, null, once.error && once.error.stack)
  assert.equal(specStarts(once).length, 2)
  assert.equal(nativeCalls(once).some((c) => c.label.startsWith('spec: writer')), false)
  const record = once.result.rounds[0]
  assert.equal(record.provider, 'agy gemini-4-argon')
  assert.deepEqual(record.tries.map((t) => [t.pair, t.id, t.next]), [[null, null, true]])
  assert.ok(record.tries[0].reason.includes('the digest does not match'), record.tries[0].reason)
  const always = await go(ON, { ops: starting(9) })
  assert.equal(specStarts(always).length, 3)
  assert.ok(always.calls.some((c) => c.label === 'spec: writer write'), 'the native Writer took the round')
  assert.deepEqual(always.result.rounds[0].tries.map((t) => t.next), [true, true, false])
})

test('a pair the reply names twice is not tried twice, and the loop always ends', async () => {
  const same = (id) => failedWait('writer', id, AGY, { status: 'quota', detail: QUOTA })
  const run = await go(ON, { ops: scripted(SPEC_WRITER, [same, same, same, same]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 2, 'the second try failed on a pair that was already excluded: the reply is broken, so the native agent takes it')
  assert.ok(run.calls.some((c) => c.label === 'spec: writer write'))
  assert.deepEqual(run.result.rounds[0].tries.map((t) => [t.pair, t.next]), [[AGY, true], [AGY, false]])
})

test('the author rule holds with the exclusion: the retry keeps --author, and the native Judge after the last try is not the author', async () => {
  const pairs = require('../plugins/aether/lib/pairs.js').loadPairs().pairs
  const left = seats.chooseSeat({ config: null, pairs, seat: 'judge', author: 'opus', harnesses: {}, exclude: [AGY, GROK] })
  assert.notEqual(left.native.model, 'opus')
  const noneLeft = { unavailable: 'no-external', seat: 'judge', native: left.native, tried: left.tried, decision: left.decision }
  const replies = [(id) => failedWait('judge', id, AGY, { status: 'quota', detail: QUOTA }), (id) => failedWait('judge', id, GROK), () => ({ done: true, exitCode: 3, value: noneLeft })]
  const run = await go({ ...SHORT, superdelegation: 'on', harnesses: 'agy,grok,muse', author: 'opus' }, { ops: scripted((call) => call.command.rest[0] === 'judge', replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  const starts = opsCalls(run, 'seat-start')
  assert.deepEqual(starts.map(exclusionOf), [null, AGY, `${AGY},${GROK}`])
  assert.deepEqual(starts.map((c) => flag(c, '--author')), ['opus', 'opus', 'opus'])
  const judges = run.calls.filter((c) => c.role === 'judge')
  assert.equal(judges.length, 1)
  assert.deepEqual([judges[0].model, judges[0].effort], [left.native.model, left.native.effort])
  assert.notEqual(judges[0].model, 'opus')
  assert.deepEqual(run.result.rounds[0].tries.map((t) => [t.pair, t.next]), [[AGY, true], [GROK, true]])
})

// --- Issue 62: a seat round has a time cap that scales with the document ---

const maxes = (run, idPrefix) => opsCalls(run, 'seat-wait').filter((c) => c.command.rest[0].startsWith(idPrefix)).map((c) => flag(c, '--max'))
const PLAN_WRITER = (call) => call.command.rest[0] === 'writer' && flag(call, '--doc') === 'plan'
// seat-stop names the pair the round ran on, as the bin does once the round had one.
const stopNaming = (pair, ops) => (call, fallback) => (call.command.verb === 'seat-stop' ? { stopped: true, pair } : ops(call, fallback))
const took = (ms, reply) => ({ ...reply, durationMs: ms })
const silentRound = () => ({ done: false })

test('a spec round with no changedMs still stops at 10 minutes, and that cut goes straight to the native Writer (issue 62, issue 103)', async () => {
  // The second reply would be the next pair. A time cut must not ask for it.
  const replies = [silentRound, (id) => took(184000, answeredWait('writer', id, GROK, SPEC_ANSWER))]
  const run = await go(ON, { ops: stopNaming(AGY, scripted(SPEC_WRITER, replies)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  assert.equal(specStarts(run).length, 1, 'a round cut for time does not ask for the next pair')
  // The round was waited for 540 s and then the 60 s that were left of the 600.
  assert.deepEqual(maxes(run, 'writer-20261015-120001'), ['540', '60'])
  assert.equal(opsCalls(run, 'seat-stop').filter((c) => c.command.rest[0] === 'writer-20261015-120001-ab12').length, 1)
  assert.equal(nativeCalls(run).filter((c) => c.label.startsWith('spec: writer')).length, 1)
  const record = run.result.rounds[0]
  assert.equal(record.provider, 'native')
  assert.match(record.note, /reached its time cap of 10 min/)
  assert.equal('tries' in record, false, 'the next pair was never asked')
  assert.deepEqual(record.durations, [600000])
  assert.equal(record.durationMs, 600000)
})

test('a plan round with no changedMs has 25 minutes: the waits are 540, 540 and what is left, then the native Writer', async () => {
  const replies = [silentRound, (id) => took(300000, answeredWait('writer', id, GROK, PLAN_ANSWER))]
  const run = await go(ON, { ops: stopNaming(AGY, scripted(PLAN_WRITER, replies)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  const plans = opsCalls(run, 'seat-start').filter(PLAN_WRITER)
  assert.equal(plans.length, 1, 'a round cut for time does not ask for the next pair')
  const planRound = run.result.rounds.find((x) => x.document === 'plan' && x.seat === 'writer')
  assert.match(planRound.note, /reached its time cap of 25 min/)
  assert.equal(planRound.provider, 'native')
  assert.equal('tries' in planRound, false)
  assert.deepEqual(planRound.durations, [1500000])
  assert.deepEqual(maxes(run, 'writer-20261015-120003'), ['540', '540', '420'])
})

test('the time of a round that seat-wait reports (elapsedMs) is the clock, not the sum of the waits', async () => {
  let n = 0
  const replies = [() => ({ done: false, elapsedMs: [560000, 601000][n++] }), (id) => answeredWait('writer', id, GROK, SPEC_ANSWER)]
  const run = await go(ON, { ops: stopNaming(AGY, scripted(SPEC_WRITER, replies)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(maxes(run, 'writer-20261015-120001'), ['540', '40'])
  assert.equal(specStarts(run).length, 1, 'crossing the cap goes to the native Writer, not the next pair')
  assert.deepEqual(run.result.rounds[0].durations, [601000])
  assert.equal(run.result.rounds[0].provider, 'native')
})

test('a round whose stop names no pair is a time cut: the native agent takes it, with no second start', async () => {
  const run = await go(ON, { ops: scripted(SPEC_WRITER, [silentRound, silentRound, silentRound]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 1)
  assert.equal(nativeCalls(run).filter((c) => c.label.startsWith('spec: writer')).length, 1)
  assert.equal('tries' in run.result.rounds[0], false)
  assert.equal(run.result.status, 'approved')
})

test('the Judge of a spec has 10 minutes too, and the Judge of a plan 25, and each cut goes native at once', async () => {
  const run = await go(ARGS, { ops: waitFor('judge', silentRound) })
  const judgeWaits = opsCalls(run, 'seat-wait').filter((c) => c.command.rest[0].startsWith('judge'))
  // One try of 540 + 60 for the spec, then one of 540 + 540 + 420 for the plan. A cut does not ask for the next pair.
  assert.deepEqual(judgeWaits.map((c) => flag(c, '--max')), ['540', '60', '540', '540', '420'])
  assert.equal(opsCalls(run, 'seat-stop').filter((c) => c.command.rest[0].startsWith('judge')).length, 2)
  assert.equal(opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'judge').length, 2)
  assert.equal(run.calls.filter((c) => c.role === 'judge').length, 2)
  assert.equal(run.result.status, 'approved')
})

test('a round that answers carries its duration in its record', async () => {
  const run = await go(ON, { ops: scripted(SPEC_WRITER, [(id) => took(125000, answeredWait('writer', id, GROK, SPEC_ANSWER))]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual([run.result.rounds[0].durations, run.result.rounds[0].durationMs], [[125000], 125000])
  assert.equal(run.result.rounds[1].durationMs, undefined, 'a round only the native agent took has none')
})

// Issue 68: the record of each try says whether it started from an earlier partial, and the native Writer
// gets that partial in its message when no pair is left. A Judge's reply never hands a partial on.
const NATIVE_PARTIAL = 'An earlier writer began this round. Its partial document is below. It may be incomplete or wrong. Continue from it after checking it against the intent.'
const writerPartial = (text) => [{ path: `${FEATURE}/spec.md`, text }]
const noneLeft = (seat) => ({ done: true, exitCode: 3, value: { unavailable: 'no-external', seat, native: { ...seats.NATIVE[seat] }, tried: [] } })
const withPartial = (reply, partial, continued = false) => {
  if (continued) reply.value.continued = true
  if (partial !== undefined) reply.value.partial = partial
  return reply
}

test('issue 68: each Writer try says whether it started from a partial, and the native Writer gets the latest one', async () => {
  const replies = [
    (id) => withPartial(failedWait('writer', id, AGY, { status: 'quota', detail: QUOTA }), writerPartial('FIRST-PARTIAL')),
    (id) => withPartial(failedWait('writer', id, GROK), writerPartial('SECOND-PARTIAL'), true),
    () => noneLeft('writer'),
  ]
  const run = await go(ON, { ops: scripted(SPEC_WRITER, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  const record = run.result.rounds[0]
  assert.deepEqual(record.tries.map((entry) => entry.continued), [false, true])
  assert.equal(record.continued, true)
  const native = nativeCalls(run).find((call) => call.label === 'spec: writer write')
  assert.ok(native.prompt.includes(NATIVE_PARTIAL))
  assert.ok(native.prompt.includes('## Partial document: ' + `${FEATURE}/spec.md`))
  assert.ok(native.prompt.includes('SECOND-PARTIAL'))
  assert.equal(native.prompt.includes('FIRST-PARTIAL'), false)
  assert.ok(native.prompt.startsWith(specStarts(run)[0].payload.text), 'the round message is still the start of the prompt')
})

test('issue 68: a Writer try that leaves no partial drops the earlier one, so the native Writer does not get it', async () => {
  const replies = [
    (id) => withPartial(failedWait('writer', id, AGY, { status: 'quota', detail: QUOTA }), writerPartial('FIRST-PARTIAL')),
    (id) => withPartial(failedWait('writer', id, GROK), undefined, true),
    () => noneLeft('writer'),
  ]
  const run = await go(ON, { ops: scripted(SPEC_WRITER, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(run.result.rounds[0].tries.map((entry) => entry.continued), [false, true])
  assert.equal(run.result.rounds[0].continued, undefined)
  const native = nativeCalls(run).find((call) => call.label === 'spec: writer write')
  assert.equal(native.prompt.includes('FIRST-PARTIAL'), false)
  assert.equal(native.prompt.includes(NATIVE_PARTIAL), false)
})

test('issue 68: a stop that omits partial keeps the partial the round already holds, and a cap asks for no further pair', async () => {
  const held = writerPartial('held partial')
  // An exit 4 that is not a timeout still asks for the next pair and keeps the partial. The next try is cut for
  // time; its stop names no partial, so the round keeps the one it holds, and there is no third start.
  const stopOmits = (ops) => (call, fallback) => (call.command.verb === 'seat-stop' ? { stopped: true } : ops(call, fallback))
  const replies = [
    (id) => withPartial(failedWait('writer', id, AGY, { status: 'quota', detail: QUOTA }), held),
    silentRound,
    (id) => answeredWait('writer', id, MUSE, SPEC_ANSWER),
  ]
  const run = await go(ON, { ops: stopOmits(scripted(SPEC_WRITER, replies)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 2, 'the time cut ends the external tries')
  assert.deepEqual(specStarts(run).map(exclusionOf), [null, AGY])
  const native = nativeCalls(run).find((call) => call.label === 'spec: writer write')
  assert.ok(native.prompt.includes(NATIVE_PARTIAL))
  assert.ok(native.prompt.includes('held partial'))
  assert.equal(native.prompt.includes('capped partial'), false)
  assert.equal(run.result.rounds[0].continued, true)
})

test('issue 68: a Writer round stopped at its cap goes straight to the native Writer with the partial seat-stop names', async () => {
  const partial = writerPartial('capped partial')
  const stopPartial = (ops) => (call, fallback) => (call.command.verb === 'seat-stop' ? { stopped: true, pair: AGY, partial } : ops(call, fallback))
  const run = await go(ON, { ops: stopPartial(scripted(SPEC_WRITER, [silentRound, () => noneLeft('writer')])) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 1, 'a cap does not ask for the next pair')
  const record = run.result.rounds[0]
  assert.equal('tries' in record, false)
  assert.equal(record.continued, true)
  assert.equal(record.provider, 'native')
  const native = nativeCalls(run).find((call) => call.label === 'spec: writer write')
  assert.ok(native.prompt.includes('capped partial'))
  assert.ok(native.prompt.includes(NATIVE_PARTIAL))
})

test('issue 68: a partial outside this round, or an empty one, is not given to the native Writer', async () => {
  const specReplies = [
    (id) => withPartial(failedWait('writer', id, AGY), [
      { path: `${FEATURE}/spec.md`, text: '' },
      { path: `${FEATURE}/plan.md`, text: 'PLAN-NOT-IN-SPEC-ROUND' },
      { path: 'src/nope.js', text: 'SECRET' },
      { path: `${FEATURE}/spec.md`, text: 'KEPT-SPEC' },
    ]),
    () => noneLeft('writer'),
  ]
  const specRun = await go(ON, { ops: scripted(SPEC_WRITER, specReplies) })
  assert.equal(specRun.error, null, specRun.error && specRun.error.stack)
  const specNative = nativeCalls(specRun).find((call) => call.label === 'spec: writer write')
  assert.ok(specNative.prompt.includes('KEPT-SPEC'))
  assert.equal(specNative.prompt.includes('PLAN-NOT-IN-SPEC-ROUND'), false)
  assert.equal(specNative.prompt.includes('SECRET'), false)
  const emptyReplies = [
    (id) => withPartial(failedWait('writer', id, AGY), [{ path: `${FEATURE}/spec.md`, text: '' }, { path: 'src/nope.js', text: 'SECRET' }]),
    () => noneLeft('writer'),
  ]
  const emptyRun = await go(ON, { ops: scripted(SPEC_WRITER, emptyReplies) })
  assert.equal(emptyRun.error, null, emptyRun.error && emptyRun.error.stack)
  const emptyNative = nativeCalls(emptyRun).find((call) => call.label === 'spec: writer write')
  assert.equal(emptyNative.prompt.includes(NATIVE_PARTIAL), false)
  assert.equal(emptyNative.prompt.includes('SECRET'), false)
  assert.equal(emptyRun.result.rounds[0].continued, undefined)
})

test('issue 68: the native Writer of a plan round gets plan.md and tasks.md, and not the spec', async () => {
  const partial = [
    { path: `${FEATURE}/plan.md`, text: 'PLAN-PART' },
    { path: `${FEATURE}/tasks.md`, text: 'TASKS-PART' },
    { path: `${FEATURE}/spec.md`, text: 'SPEC-SHOULD-NOT' },
  ]
  const replies = [(id) => withPartial(failedWait('writer', id, AGY), partial), () => noneLeft('writer')]
  const run = await go(ON, { ops: scripted(PLAN_WRITER, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const native = nativeCalls(run).find((call) => call.label === 'plan: writer write')
  assert.ok(native.prompt.includes(NATIVE_PARTIAL))
  assert.ok(native.prompt.includes('## Partial document: ' + `${FEATURE}/plan.md`))
  assert.ok(native.prompt.includes('PLAN-PART'))
  assert.ok(native.prompt.includes('## Partial document: ' + `${FEATURE}/tasks.md`))
  assert.ok(native.prompt.includes('TASKS-PART'))
  assert.equal(native.prompt.includes('SPEC-SHOULD-NOT'), false)
  assert.ok(native.prompt.includes('Write the plan and the tasks of'), 'the continuing call carries the one-call form')
  assert.equal(native.prompt.includes('Write only plan.md'), false, 'the continuing call is not the plan-only form')
  assert.deepEqual(native.schema.required.sort(), ['assumptions', 'check', 'commit', 'plan', 'questions', 'tasks'])
  assert.equal(run.calls.some((c) => c.label === 'plan: writer tasks write'), false, 'no second tasks call happens')
  const planRound = run.result.rounds.find((round) => round.document === 'plan' && round.seat === 'writer' && round.tries)
  assert.equal(planRound.tries[0].continued, false)
  assert.equal(planRound.continued, true)
})

test('issue 68: a continued plan partial whose check fails retries in one native call, still with no tasks call', async () => {
  let checks = 0
  let plans = 0
  const docs = {}
  const ops = (call, fallback) => {
    if (call.command.verb === 'check') return ++checks === 1 ? { ok: false, errors: ['task 2 has no Owns'], warnings: [] } : CHECK_OK
    const out = fallback(call)
    if (call.command.verb === 'seat-start' && call.command.rest[0] === 'writer') docs[out.id] = flag(call, '--doc')
    if (call.command.verb === 'seat-wait' && docs[call.command.rest[0]] === 'plan' && ++plans === 1) {
      return withPartial(failedWait('writer', call.command.rest[0], AGY), [
        { path: `${FEATURE}/plan.md`, text: 'PLAN-PART' },
        { path: `${FEATURE}/tasks.md`, text: 'TASKS-PART' },
      ])
    }
    return out
  }
  const writer = (call, fallback) => (call.label === 'plan: writer write (retry)' ? PLAN_ANSWER : fallback(call))
  const run = await go(ON, { ops, writer })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const native = run.calls.filter((c) => c.role === 'writer' && c.label.startsWith('plan:'))
  assert.deepEqual(native.map((c) => c.label), ['plan: writer write', 'plan: writer write (retry)'])
  assert.ok(native[1].prompt.includes('task 2 has no Owns'), 'the retry carries the check errors')
  assert.ok(native[1].prompt.includes('Write the plan and the tasks of'), 'the retry keeps the one-call form')
  assert.deepEqual(native[1].schema.required.sort(), ['assumptions', 'check', 'commit', 'plan', 'questions', 'tasks'])
  assert.equal(run.calls.some((c) => c.label === 'plan: writer tasks write'), false, 'no tasks call happens')
})

test('issue 68: a failed Judge round does not hand a partial to the native Judge', async () => {
  const replies = [
    (id) => withPartial(failedWait('judge', id, AGY), writerPartial('SECRET-PARTIAL')),
    () => noneLeft('judge'),
  ]
  const run = await go(ON, { ops: scripted(FIRST_JUDGE, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.rounds[1].tries[0].continued, false)
  const native = run.calls.find((call) => call.label === 'spec: judge review 1')
  assert.equal(native.prompt.includes('SECRET-PARTIAL'), false)
  assert.equal(native.prompt.includes(NATIVE_PARTIAL), false)
  assert.equal(run.result.rounds[1].continued, undefined)
})

// --- Issue 103: a seat that is still writing is not cut, and a time cut keeps the work ---

// One seat-start's waits all call the same reply function, so a round that changes across waits counts here.
const noWrite = () => ({ done: false, changedMs: null })
const EXAMINER_LINE = 'An earlier examiner began this exam. Its partial tests are in'
const EXAM_SECRET = 'EXAM TEXT THAT MUST NOT TRAVEL'

test('issue 103: a Writer that is still changing is not stopped past its old cap', async () => {
  let n = 0
  const replies = [(id) => {
    n += 1
    if (n === 1) return { done: false, elapsedMs: 700000, changedMs: 1000 }
    return answeredWait('writer', id, GROK, SPEC_ANSWER)
  }]
  const run = await go(ON, { ops: scripted(SPEC_WRITER, replies) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 1)
  assert.equal(opsCalls(run, 'seat-stop').filter((c) => c.command.rest[0].startsWith('writer-20261015-120001')).length, 0)
  assert.deepEqual(maxes(run, 'writer-20261015-120001'), ['540', '540'])
  assert.equal(run.result.rounds[0].provider, 'grok grok-4.7')
  assert.equal(nativeCalls(run).some((c) => c.label.startsWith('spec: writer')), false)
})

test('issue 103: a Writer with changedMs at 10 minutes is stopped for inactivity, not for the first-write cap', async () => {
  const replies = [() => ({ done: false, elapsedMs: 700000, changedMs: 600000 })]
  const run = await go(ON, { ops: stopNaming(AGY, scripted(SPEC_WRITER, replies)) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 1)
  assert.match(run.result.rounds[0].note, /no change for 10 min/)
  assert.equal(run.result.rounds[0].note.includes('no first write'), false)
  assert.equal(run.result.rounds[0].provider, 'native')
})

test('issue 103: a Writer with changedMs null is stopped at its first-write cap', async () => {
  const run = await go(ON, { ops: scripted(SPEC_WRITER, [noWrite]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 1)
  assert.deepEqual(maxes(run, 'writer-20261015-120001'), ['540', '60'])
  assert.match(run.result.rounds[0].note, /no first write in 10 min/)
  assert.equal(run.result.rounds[0].provider, 'native')
})

test('issue 103: a plan Writer with changedMs null is stopped at 25 minutes', async () => {
  const run = await go(ON, { ops: scripted(PLAN_WRITER, [noWrite]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(maxes(run, 'writer-20261015-120003'), ['540', '540', '420'])
  const planRound = run.result.rounds.find((round) => round.document === 'plan' && round.seat === 'writer')
  assert.match(planRound.note, /no first write in 25 min/)
  assert.equal(opsCalls(run, 'seat-start').filter(PLAN_WRITER).length, 1)
})

test('issue 103: an Examiner with changedMs null is stopped at 25 minutes and goes native, with no second start', async () => {
  const run = await go(ON, { ops: scripted(EXAMINER, [noWrite, (id) => answeredWait('examiner', id, GROK, EXAM)]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(opsCalls(run, 'seat-start').filter(EXAMINER).length, 1)
  assert.deepEqual(maxes(run, 'examiner-'), ['540', '540', '420'])
  const record = run.result.rounds.find((round) => round.seat === 'examiner')
  assert.match(record.note, /no first write in 25 min/)
  assert.equal(record.provider, 'native')
  assert.ok(run.calls.some((call) => call.label === 'exam: examiner'))
})

test('issue 103: a Judge is still stopped at its total cap', async () => {
  const run = await go(ON, { ops: scripted(FIRST_JUDGE, [silentRound]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  const starts = opsCalls(run, 'seat-start').filter(FIRST_JUDGE)
  assert.equal(starts.length, 1)
  assert.deepEqual(maxes(run, 'judge-20261015-120002'), ['540', '60'])
  assert.match(run.result.rounds[1].note, /reached its time cap of 10 min/)
  assert.equal(run.calls.some((call) => call.label === 'spec: judge review 1'), true)
})

test('issue 103: a try that reported a change and then changedMs null is cut for inactivity, not the first-write cap', async () => {
  const steps = [
    { done: false, elapsedMs: 200000, changedMs: 0 },
    { done: false, elapsedMs: 700000, changedMs: null },
    { done: false, elapsedMs: 800000, changedMs: null },
  ]
  let n = 0
  const run = await go(ON, { ops: scripted(SPEC_WRITER, [() => steps[n++]]) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(specStarts(run).length, 1)
  // The second wait is already past the 10 minute first-write cap, and the round is still going.
  assert.deepEqual(maxes(run, 'writer-20261015-120001'), ['540', '540', '540'])
  assert.match(run.result.rounds[0].note, /no change for 10 min/)
  assert.equal(run.result.rounds[0].note.includes('no first write'), false)
  assert.equal(run.result.rounds[0].provider, 'native')
})

test('issue 103: an exit 4 with timedOut goes straight to the native agent, and one without still asks for the next pair', async () => {
  const timed = (id) => {
    const reply = failedWait('writer', id, AGY)
    reply.value.timedOut = true
    return reply
  }
  const cut = await go(ON, { ops: scripted(SPEC_WRITER, [timed, (id) => answeredWait('writer', id, GROK, SPEC_ANSWER)]) })
  assert.equal(cut.error, null, cut.error && cut.error.stack)
  assert.equal(specStarts(cut).length, 1)
  assert.equal(cut.result.rounds[0].provider, 'native')
  assert.equal(nativeCalls(cut).filter((call) => call.label === 'spec: writer write').length, 1)

  const plain = (id) => failedWait('writer', id, AGY)
  const again = await go(ON, { ops: scripted(SPEC_WRITER, [plain, (id) => answeredWait('writer', id, GROK, SPEC_ANSWER)]) })
  assert.equal(again.error, null, again.error && again.error.stack)
  assert.deepEqual(specStarts(again).map(exclusionOf), [null, AGY])
  assert.equal(again.result.rounds[0].provider, 'grok grok-4.7')
  assert.equal(nativeCalls(again).some((call) => call.label.startsWith('spec: writer')), false)
})

test('issue 103: each seat cut by the workflow goes to the native agent with no second seat-start', async () => {
  const writer = await go(ON, { ops: scripted(SPEC_WRITER, [() => ({ done: false, elapsedMs: 600000, changedMs: 600000 })]) })
  assert.equal(specStarts(writer).length, 1)
  assert.equal(writer.result.rounds[0].provider, 'native')

  const judge = await go(ON, { ops: scripted(FIRST_JUDGE, [silentRound, (id) => answeredWait('judge', id, GROK, APPROVE, verdictText)]) })
  assert.equal(opsCalls(judge, 'seat-start').filter(FIRST_JUDGE).length, 1)
  assert.ok(judge.calls.some((call) => call.label === 'spec: judge review 1'))

  const examiner = await go(ON, { ops: scripted(EXAMINER, [() => ({ done: false, elapsedMs: 1500000, changedMs: null })]) })
  assert.equal(opsCalls(examiner, 'seat-start').filter(EXAMINER).length, 1)
  assert.equal(examiner.result.rounds.find((round) => round.seat === 'examiner').provider, 'native')
})

test('issue 103: an Examiner partial reaches the native Examiner as a folder and paths, and the exam text is nowhere else', async () => {
  const dir = '/data/exam-carry/repo/sess-1/007-demo'
  const paths = ['.aether/exam/c1.test.js', '.aether/exam/nested/c2.test.js']
  const leaked = (value) => {
    const reply = { ...value }
    reply.examText = EXAM_SECRET
    return reply
  }
  const timed = (id) => {
    const reply = failedWait('examiner', id, AGY)
    reply.value.timedOut = true
    reply.value.continued = true
    reply.value.partialPaths = paths
    reply.value.partialDir = dir
    reply.value.examText = EXAM_SECRET
    return leaked(reply)
  }
  const fromReply = await go(ON, { ops: scripted(EXAMINER, [timed]) })
  assert.equal(fromReply.error, null, fromReply.error && fromReply.error.stack)
  const native = fromReply.calls.find((call) => call.label === 'exam: examiner')
  assert.ok(native.prompt.includes(`${EXAMINER_LINE} ${dir}:`))
  for (const filePath of paths) assert.ok(native.prompt.includes(filePath))
  assert.ok(native.prompt.includes('Read them there.'))
  assert.equal(native.prompt.includes(EXAM_SECRET), false)
  const packed = JSON.stringify({ rounds: fromReply.result.rounds, result: fromReply.result })
  assert.equal(packed.includes(EXAM_SECRET), false)
  for (const call of fromReply.calls) {
    if (call.label === 'exam: examiner') continue
    assert.equal(String(call.prompt).includes(EXAM_SECRET), false, call.label)
  }
  assert.equal(opsCalls(fromReply, 'seat-start').filter(EXAMINER).length, 1)

  const stopNames = (ops) => (call, fallback) => {
    if (call.command.verb !== 'seat-stop') return ops(call, fallback)
    return { stopped: true, pair: AGY, continued: true, partialPaths: paths, partialDir: dir, examText: EXAM_SECRET }
  }
  const fromStop = await go(ON, { ops: stopNames(scripted(EXAMINER, [noWrite])) })
  assert.equal(fromStop.error, null, fromStop.error && fromStop.error.stack)
  const stoppedNative = fromStop.calls.find((call) => call.label === 'exam: examiner')
  assert.ok(stoppedNative.prompt.includes(dir))
  for (const filePath of paths) assert.ok(stoppedNative.prompt.includes(filePath))
  assert.equal(JSON.stringify(fromStop.result).includes(EXAM_SECRET), false)
  assert.equal(stoppedNative.prompt.includes(EXAM_SECRET), false)

  const bad = (id) => {
    const reply = failedWait('examiner', id, AGY)
    reply.value.timedOut = true
    reply.value.partialPaths = ['../secret.test.js']
    reply.value.partialDir = dir
    reply.value.examText = EXAM_SECRET
    return reply
  }
  const rejected = await go(ON, { ops: scripted(EXAMINER, [bad]) })
  const rejectedNative = rejected.calls.find((call) => call.label === 'exam: examiner')
  assert.equal(rejectedNative.prompt.includes(EXAMINER_LINE), false)
  assert.equal(rejectedNative.prompt.includes('secret.test.js'), false)
})

test('an Examiner legacy partial path reaches the native Examiner', async () => {
  const dir = '/data/exam-carry/repo/sess-1/007-demo'
  const paths = ['.aether-exam/c1.test.js']
  const timed = (id) => {
    const reply = failedWait('examiner', id, AGY)
    reply.value.timedOut = true
    reply.value.partialPaths = paths
    reply.value.partialDir = dir
    return reply
  }
  const result = await go(ON, { ops: scripted(EXAMINER, [timed]) })
  assert.equal(result.error, null, result.error && result.error.stack)
  const native = result.calls.find((call) => call.label === 'exam: examiner')
  assert.ok(native.prompt.includes(`${EXAMINER_LINE} ${dir}:`))
  assert.ok(native.prompt.includes(paths[0]))
  assert.ok(native.prompt.includes('Read them there.'))
})

test('issue 103: times holds each stage, complete is false when the last stage ended native, and null when no reply is dated', async () => {
  let t = 0
  const stamp = (call, fallback) => {
    const out = fallback(call)
    if (out && !out.error && (call.command.verb === 'seat-start' || call.command.verb === 'seat-wait')) {
      t += 1000
      out.at = t
    }
    return out
  }
  const run = await go(ON, { ops: stamp })
  assert.equal(run.error, null, run.error && run.error.stack)
  const times = run.result.times
  assert.deepEqual(times.map((row) => row.stage), ['spec', 'plan', 'exam'])
  assert.deepEqual(times.map((row) => row.providers), [['native', 'native'], ['native', 'native'], ['native']])
  assert.equal(times[0].startedAt, 1000)
  assert.equal(times[0].endedAt, times[1].startedAt)
  assert.equal(times[0].durationMs, times[0].endedAt - times[0].startedAt)
  assert.equal(times[0].complete, true)
  assert.equal(times[1].complete, true)
  assert.equal(times[1].durationMs, times[1].endedAt - times[1].startedAt)
  assert.equal(times[2].complete, false)
  assert.equal(times[2].durationMs, times[2].endedAt - times[2].startedAt)
  assert.ok(times[2].endedAt > times[2].startedAt)

  const off = await go(ARGS)
  assert.equal(off.error, null, off.error && off.error.stack)
  assert.deepEqual(off.result.times.map((row) => [row.stage, row.startedAt, row.endedAt, row.durationMs, row.complete]), [
    ['spec', null, null, null, true],
    ['plan', null, null, null, true],
    ['exam', null, null, null, true],
  ])

  const externalExam = (call, fallback) => {
    if (call.command.verb === 'seat-wait' && call.command.rest[0].startsWith('examiner')) {
      const reply = answeredWait('examiner', call.command.rest[0], AGY, EXAM)
      reply.value.stored = '/data/exams/007-demo'
      return reply
    }
    return fallback(call)
  }
  t = 0
  const finished = await go(ON, { ops: (call, fallback) => stamp(call, (inner) => externalExam(inner, fallback)) })
  assert.equal(finished.error, null, finished.error && finished.error.stack)
  const exam = finished.result.times.find((row) => row.stage === 'exam')
  assert.deepEqual(exam.providers, ['agy gemini-4-argon'])
  assert.equal(exam.complete, true)
  assert.equal(typeof exam.durationMs, 'number')
})

test('design workflow aborts without native fallback on autonomous run refusal', async () => {
  for (const stop of ['time', 'cost', 'quota']) {
    const reason = `autonomous run stopped: ${stop}`
    let writerCalled = false
    const run = await go(ARGS, {
      ops: (call, fallback) => call.command.verb === 'seat-start' ? { started: false, refused: true, stop, run: 'run-1', reason } : fallback(call),
      writer: () => { writerCalled = true; return {} },
    })
    assert.equal(writerCalled, false)
    assert.equal(run.result.status, 'failed')
    assert.equal(run.result.stop, stop)
    assert.equal(run.result.run, 'run-1')
    assert.equal(run.result.skill, 'aether:designing')
    assert.equal(run.result.reason, reason)
  }
})

test('refusals in later seats retain their stop and do not invoke that native seat', async () => {
  for (const target of [2, 3, 4, 5]) {
    let starts = 0
    const run = await go(ARGS, {
      ops: (call, fallback) => {
        if (call.command.verb === 'seat-start' && ++starts === target) return { started: false, refused: true, stop: 'quota', run: 'run-1', reason: 'paused' }
        return fallback(call)
      },
    })
    assert.equal(run.result.status, 'failed')
    assert.equal(run.result.stop, 'quota')
    assert.equal(run.result.run, 'run-1')
    assert.equal(run.result.reason, 'paused')
    assert.equal(run.result.rounds.length, target)
  }
})

// #232 8: every failed design has { status: 'failed', step, reason }. The rows reuse the
// failure situations this file already builds: a seat that never answers, a Judge that never
// answers, an Examiner that never answers, and a seat-start the autonomous run refuses.
test('every failed design has status, a string step and a string reason (#232 8)', async () => {
  const refusal = { started: false, refused: true, stop: 'quota', run: 'run-1', reason: 'paused' }
  const cases = [
    ['seat failure', { writer: () => null }, (run) => run.result],
    ['judge failure', { judge: () => null }, (run) => run.result],
    // A failed exam does not undo the approval: the failed return is the exam field.
    ['exam failure', { examiner: () => null }, (run) => run.result.exam],
    ['refusal', { ops: (call, fallback) => (call.command.verb === 'seat-start' ? refusal : fallback(call)) }, (run) => run.result],
  ]
  for (const [name, overrides, failedOf] of cases) {
    const run = await go(ARGS, overrides)
    assert.equal(run.error, null, run.error && run.error.stack)
    const result = failedOf(run)
    assert.equal(result.status, 'failed', `${name}: ${JSON.stringify(run.result)}`)
    assert.equal(typeof result.step, 'string', name)
    assert.equal(typeof result.reason, 'string', name)
    assert.ok(result.step.length > 0, name)
    assert.ok(result.reason.length > 0, name)
  }
})

// #232 10: a refused seat-start is recorded before the try returns, and must not look native.
test('a refused seat-start records provider null and refused, never native (#232 10)', async () => {
  const run = await go(ARGS, {
    ops: (call, fallback) => (call.command.verb === 'seat-start' ? { started: false, refused: true, stop: 'time', run: 'run-1', reason: 'autonomous run stopped: time' } : fallback(call)),
  })
  assert.equal(run.result.status, 'failed')
  assert.equal(run.result.rounds.length, 1)
  const round = run.result.rounds[0]
  assert.equal(round.provider, null)
  assert.equal(round.refused, true)
  assert.notEqual(round.provider, 'native')
})

// #232 12: the comment above seatRound names the refused { stop, run } path.
test('the seatRound comment names the refused stop and run path (#232 12)', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'aether', 'workflows', 'design.workflow.js'), 'utf8')
  const at = source.indexOf('async function seatRound(')
  assert.ok(at > 0)
  const lines = source.slice(0, at).split('\n')
  const comment = []
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    if (line === '') continue
    if (!line.startsWith('//')) break
    comment.unshift(line)
  }
  const text = comment.map((line) => line.replace(/^\/\/\s?/, '')).join(' ')
  assert.match(text, /A seat-start the autonomous run refuses returns \{ failed, refused, stop, run \} and does not hand the round to the native agent\./)
})

const PROJECT_SKILLS = [{ name: 'direccion-de-arte', description: 'Paleta y tipografia' }]
const PROJECT_BLOCK = [
  '## Project skills',
  '',
  'Available project skills in this repository (use `- Skills: <name>` in tasks where one applies, at most 3 per task):',
  '- `direccion-de-arte`: Paleta y tipografia',
].join('\n')

function assertPlanRoundsGetSkills(run) {
  const prompt = (label) => run.calls.find((c) => c.label === label).prompt
  assert.equal(prompt('spec: writer write').includes('## Project skills'), false)
  assert.equal(prompt('spec: judge review 1').includes('## Project skills'), false)
  assert.ok(prompt('plan: writer write').includes(PROJECT_BLOCK))
  assert.ok(prompt('plan: judge review 1').includes(PROJECT_BLOCK))
}

test('design.workflow.js passes the project skills of the exit-3 reply (no external pair) to the native plan Writer and plan Judge, and not to the spec rounds (R8, C4)', async () => {
  const run = await go(ARGS, {
    ops: (call, fallback) => {
      if (call.command.verb === 'seat-wait') {
        const seat = call.command.rest[0].split('-')[0]
        return { done: true, exitCode: 3, value: { ...nativeSeat(seat), projectSkills: PROJECT_SKILLS, projectSkillsBlock: seats.boundedProjectSkillsBlock(PROJECT_SKILLS) } }
      }
      return fallback(call)
    },
  })
  assertPlanRoundsGetSkills(run)
})

test('design.workflow.js also takes the project skills from the seat-start reply (R8, C4)', async () => {
  const run = await go(ARGS, {
    ops: (call, fallback) => (call.command.verb === 'seat-start' ? { ...fallback(call), projectSkills: PROJECT_SKILLS, projectSkillsBlock: seats.boundedProjectSkillsBlock(PROJECT_SKILLS) } : fallback(call)),
  })
  assertPlanRoundsGetSkills(run)
})

// Exercise revision and Examiner isolation through both native skill-delivery paths.
for (const source of ['seat-start', 'seat-wait']) {
  test(`design.workflow.js passes ${source} project skills to a native plan Writer revision, and excludes them from the native Examiner (R8, C4)`, async () => {
    const run = await go(ARGS, {
      ops: (call, fallback) => {
        const out = fallback(call)
        if (call.command.verb !== source) return out
        return source === 'seat-start'
          ? { ...out, projectSkills: PROJECT_SKILLS, projectSkillsBlock: seats.boundedProjectSkillsBlock(PROJECT_SKILLS) }
          : { ...out, value: { ...out.value, projectSkills: PROJECT_SKILLS, projectSkillsBlock: seats.boundedProjectSkillsBlock(PROJECT_SKILLS) } }
      },
      judge: (call, fallback) => (call.label === 'plan: judge review 1'
        ? { verdict: 'revise', findings: [finding('gap')], openQuestions: [] }
        : fallback(call)),
    })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.equal(run.result.status, 'approved')
    const prompt = (label) => {
      const call = nativeCalls(run).find((c) => c.label === label)
      assert.ok(call, `${label} invokes a native agent`)
      return call.prompt
    }
    assertPlanRoundsGetSkills(run)
    for (const label of ['plan: writer revision 1', 'plan: judge review 2']) {
      assert.ok(prompt(label).includes('\n\n' + PROJECT_BLOCK), label)
      assert.equal(prompt(label).split('## Project skills').length - 1, 1, label)
    }
    assert.equal(prompt('exam: examiner').includes('## Project skills'), false)
    assert.equal(prompt('exam: examiner').includes('direccion-de-arte'), false)
  })
}

test('design.workflow.js gives the native Judge of a short design the project skills, matching an external Judge', async () => {
  const run = await go(SHORT, {
    ops: (call, fallback) => (call.command.verb === 'seat-start' ? { ...fallback(call), projectSkills: PROJECT_SKILLS, projectSkillsBlock: seats.boundedProjectSkillsBlock(PROJECT_SKILLS) } : fallback(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const call = nativeCalls(run).find((c) => c.label === 'design: judge review 1')
  assert.ok(call, 'design: judge review 1 invokes native judge')
  assert.ok(call.prompt.includes(PROJECT_BLOCK))
})


test('native and external Judges receive the same bounded skills block', async (t) => {
  const { makeRepo } = require('./helpers.js')
  const { listProjectSkills } = require('../plugins/aether/lib/skill-brief.js')
  const repo = makeRepo(t)
  for (let i = 0; i < seats.MAX_PROJECT_SKILLS + 2; i++) {
    const name = `skill-${String(i).padStart(3, '0')}`
    const dir = path.join(repo.dir, '.agents', 'skills', name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Description ${i}\n---\n`)
  }
  const skills = listProjectSkills(repo.dir)
  const handed = await seats.seatCommand(['judge', '--session', 'cap'], {
    cwd: repo.dir, env: { ...process.env, AETHER_SUPERDELEGATION: 'off', AETHER_DATA_DIR: path.join(repo.dir, '.aether', 'data') },
  })
  const run = await go(SHORT, {
    ops: (call, fallback) => call.command.verb === 'seat-wait'
      ? { done: true, exitCode: 3, value: handed.value } : fallback(call),
  })
  assert.equal(run.error, null)
  const native = nativeCalls(run).find((c) => c.role === 'judge').prompt
  const external = seats.seatPrompt({ seat: 'judge', harness: 'agy', adapter: {}, message: 'Review the short design.', workdir: repo.dir })
  const block = external.slice(external.indexOf('## Project skills'))
  assert.ok(native.includes(block), native)
  assert.match(block, /Showing 30 of 32 project skills; 2 more omitted/)
  assert.equal(native.includes('`skill-031`'), false)
  assert.equal(skills.length, 32)
})

test('real workflow spec and plan review messages agree with the seat skills detector', async () => {
  const run = await go(ARGS)
  assert.equal(run.error, null)
  for (const [doc, expected] of [['spec', false], ['plan', true]]) {
    const message = nativeCalls(run).find((c) => c.label === `${doc}: judge review 1`).prompt
    assert.equal(seats.wantsProjectSkills('judge', null, message), expected, message)
  }
})

test('an Examiner that ends without a valid answer recovers checkout tests without losing them (R22, R23)', async () => {
  const marks = [
    { path: 'a.test.js', inIndex: true },
    { path: 'b.test.js', inIndex: true },
    { path: 'c.test.js', inIndex: false },
  ]
  const recovered = await go(ARGS, {
    examiner: () => null,
    ops: (call, fallback) => (call.command.verb === 'recover' ? { feature: FEATURE, tests: marks } : fallback(call)),
  })
  assert.equal(recovered.error, null, recovered.error && recovered.error.stack)
  assert.equal(recovered.result.status, 'approved')
  assert.equal(opsCalls(recovered, 'recover').length, 2, 'recover runs before the relaunch and again after it fails')
  assert.equal(opsCalls(recovered, 'store').length, 0)
  assert.deepEqual(recovered.calls.filter((c) => c.role === 'examiner').map((c) => c.label), ['exam: examiner', 'exam: examiner (retry)', 'exam: examiner (relaunch)'])
  assert.equal(recovered.result.exam.status, 'failed')
  assert.equal(recovered.result.exam.step, 'examiner')
  assert.deepEqual(recovered.result.exam.tests, marks)

  const recoverFailed = await go(ARGS, {
    examiner: () => null,
    ops: (call, fallback) => (call.command.verb === 'recover' ? { raw: { exitCode: 1, stdout: '{"error":"recover boom"}\n' } } : fallback(call)),
  })
  assert.equal(recoverFailed.error, null)
  assert.equal(recoverFailed.result.exam.status, 'failed')
  assert.equal(recoverFailed.result.exam.step, 'examiner')
  assert.equal('tests' in recoverFailed.result.exam, false)
  assert.match(recoverFailed.result.exam.reason, /recover boom/)
  assert.deepEqual(recoverFailed.calls.filter((c) => c.role === 'examiner').map((c) => c.label), ['exam: examiner', 'exam: examiner (retry)'], 'a failed recover means no relaunch: the single launch and its retry')

  const ok = await go(ARGS)
  assert.equal(opsCalls(ok, 'recover').length, 0)
  assert.deepEqual(ok.result.exam, { status: 'stored', dir: '/data/exams/007-demo' })
})

const LEFT = [{ path: 'c1.test.js', inIndex: true }, { path: 'c2.test.js', inIndex: false }] // the shape `aether-exam recover` returns (lib/exam.js:120)
const examinerCalls = (run) => run.calls.filter((c) => c.role === 'examiner')

// nativeAnswer makes two calls for one launch (the label, then `${label} (retry)`): a launch is a call whose label does not end in `(retry)`.
const launchesOf = (run) => examinerCalls(run).filter((c) => !c.label.endsWith('(retry)'))
const relaunchAnswers = (call) => (call.label === 'exam: examiner (relaunch)' ? EXAM : null)

test('R9: an Examiner that ends with no answer after writing tests is relaunched once with those tests, and the Lead is not asked to resume', async () => {
  const run = await go(ARGS, {
    examiner: relaunchAnswers,
    ops: (call, fallback) => (call.command.verb === 'recover' ? { feature: FEATURE, tests: LEFT } : fallback(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const calls = examinerCalls(run)
  assert.deepEqual(calls.map((c) => c.label), ['exam: examiner', 'exam: examiner (retry)', 'exam: examiner (relaunch)'])
  assert.equal(launchesOf(run).length, 2)
  assert.ok(calls[2].prompt.includes('c1.test.js') && calls[2].prompt.includes('c2.test.js'))
  assert.ok(calls[2].prompt.includes('Your checkout is /repo: the paths above are relative to it.'), 'the relaunch names the checkout like the first launch')
  assert.ok(calls[2].prompt.includes('Write the exam under /repo/.aether/exam/ and nothing else.'), 'the relaunch names the exam folder like the first launch')
  assert.equal(opsCalls(run, 'store').length, 1)
  assert.equal(run.result.status, 'approved')
  assert.equal(run.result.exam.status, 'stored')
})

test('R10: an Examiner that does not finish twice gives one relaunch only, and the result lists the existing tests with their index mark', async () => {
  const run = await go(ARGS, {
    examiner: () => null,
    ops: (call, fallback) => (call.command.verb === 'recover' ? { feature: FEATURE, tests: LEFT } : fallback(call)),
  })
  assert.equal(launchesOf(run).length, 2)
  assert.equal(examinerCalls(run).length, 3, 'the first launch and its retry, then the relaunch with no retry')
  assert.equal(opsCalls(run, 'recover').length, 2)
  assert.equal(opsCalls(run, 'store').length, 0)
  assert.equal(run.result.exam.status, 'failed')
  assert.deepEqual(run.result.exam.tests.map((t) => [t.path, t.inIndex]), [['c1.test.js', true], ['c2.test.js', false]])
})

test('R10: an Examiner that ends with no answer and left no tests is not relaunched', async () => {
  const run = await go(ARGS, { examiner: () => null })
  assert.equal(launchesOf(run).length, 1)
  assert.equal(examinerCalls(run).length, 2, 'the launch and its own retry, and no relaunch')
  assert.equal(run.result.exam.status, 'failed')
})

test('R9: an external Examiner seat that already fell to the native one still gets one relaunch in total', async () => {
  // superdelegation on: the Examiner seat is started, and the default handler hands the round back (exit 3, handedBack('examiner')).
  const run = await go({ ...ARGS, superdelegation: 'on' }, {
    examiner: relaunchAnswers,
    ops: (call, fallback) => (call.command.verb === 'recover' ? { feature: FEATURE, tests: LEFT } : fallback(call)),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(opsCalls(run, 'seat-start').filter((c) => c.command.rest[0] === 'examiner').length, 1)
  assert.deepEqual(launchesOf(run).map((c) => c.label), ['exam: examiner', 'exam: examiner (relaunch)'])
  assert.equal(opsCalls(run, 'store').length, 1)
  assert.equal(run.result.exam.status, 'stored')
})

test('R36: short design on tasks.md passes stored exam ids and criteria to the Examiner, or says when none is stored', async () => {
  const shortTasks = { ...SHORT, document: `${FEATURE}/tasks.md` }
  const stored = [
    { id: 'c1-login', criterion: 'C1', files: ['login.js'] },
    { id: 'c3-rate', criterion: 'C3' },
  ]
  const withStored = await go(shortTasks, {
    ops: (call, fallback) => (call.command.verb === 'ids' ? { feature: FEATURE, tests: stored } : fallback(call)),
  })
  assert.equal(withStored.error, null, withStored.error && withStored.error.stack)
  assert.equal(opsCalls(withStored, 'ids').length, 1)
  const promptWithStored = withStored.calls.find((c) => c.label === 'exam: examiner').prompt
  assert.ok(promptWithStored.includes('c1-login') && promptWithStored.includes('C1'))
  assert.ok(promptWithStored.includes('c3-rate') && promptWithStored.includes('C3'))
  assert.ok(promptWithStored.includes('login.js'))
  const unreadable = await go(shortTasks, {
    ops: (call, fallback) => (call.command.verb === 'ids' ? { feature: FEATURE, tests: [{}] } : fallback(call)),
  })
  const unclear = unreadable.calls.find((c) => c.label === 'exam: examiner').prompt
  assert.match(unclear, /could not be read/)
  assert.doesNotMatch(unclear, /no stored exam/)
  assert.match(promptWithStored, /only for the changed criteria/i)
  assert.match(promptWithStored, /reuse an existing id to replace a test/i)

  const withoutStored = await go(shortTasks)
  assert.equal(withoutStored.error, null, withoutStored.error && withoutStored.error.stack)
  assert.equal(opsCalls(withoutStored, 'ids').length, 1)
  const promptWithoutStored = withoutStored.calls.find((c) => c.label === 'exam: examiner').prompt
  assert.match(promptWithoutStored, /no stored exam/i)
  // With no stored exam, a short design asks for the whole exam, never only the changed criteria (spec 054 R36, third review).
  assert.match(promptWithoutStored, /Write the whole exam: one test for every criterion of the spec/)
  assert.doesNotMatch(promptWithoutStored, /only for the changed criteria/)
})
