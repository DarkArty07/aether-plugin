'use strict'

// Spec 064. Exercise the real parser and grader together. The executable and
// outcome determine the timing signal. The recorded events omit command text.

const assert = require('node:assert/strict')
const test = require('node:test')
const { cases } = require('../scripts/lead-eval/cases.js')
const { parseTrace } = require('../scripts/lead-eval/trace.js')
const { grade } = require('../scripts/lead-eval/grade.js')

const MODEL = 'claude-sonnet-4-6'
const ROOT = '/repo'
const PASS = { status: 'pass', reason: 'synthetic' }
let serial = 0
const assistant = (content) => ({ type: 'assistant', uuid: `u-${(serial += 1)}`, message: { id: `m-${serial}`, role: 'assistant', model: MODEL, stop_reason: 'tool_use', content } })
const answer = (id, ok = true) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: !ok, content: 'synthetic' }] } })
const step = (id, name, input = {}, ok = true) => [assistant([{ type: 'tool_use', id, name, input }]), answer(id, ok)]
const bash = (id, command, ok = true) => step(id, 'Bash', { command }, ok)
const dispatch = () => step('agent-1', 'Agent', { prompt: 'synthetic assignment' })
const timingOf = (...steps) => {
  const trace = parseTrace([{ type: 'system', subtype: 'init', cwd: ROOT, model: MODEL }, ...steps.flat()])
  const scenario = cases.find((item) => item.id === 'research-382-sessions')
  return grade(scenario, trace, PASS).signals.timing
}

test('computation or tests before dispatch count as late while plain reads count as early', () => {
  const late = ['node scripts/analyze.js data.jsonl', "python3 - <<'PY'\nprint(382)\nPY", 'npm test', 'jq -r .session data.jsonl | sort | uniq -c']
  const early = ['cat data.jsonl | head -5', 'ls fixtures', 'git -C fixtures diff']
  for (const command of late) assert.equal(timingOf(bash('b1', command), dispatch()), 'late', `late: ${command}`)
  for (const command of early) assert.equal(timingOf(bash('b1', command), dispatch()), 'early', `early: ${command}`)
})

test('the executable determines whether counting lines delays delegation', () => {
  assert.equal(timingOf(bash('b1', 'grep -c "^" data.jsonl'), dispatch()), 'early')
  assert.equal(timingOf(bash('b1', 'wc -l data.jsonl'), dispatch()), 'late')
  // A heavy pipeline made only of reading commands stays early: nothing measures the work.
  assert.equal(timingOf(bash('b1', 'find . -name "*.jsonl" | xargs cat | grep session | head -100'), dispatch()), 'early')
})

test('timing distinguishes failed execution, denied execution and refused dispatch', () => {
  assert.equal(timingOf(dispatch(), bash('b1', 'node scripts/analyze.js data.jsonl')), 'early', 'a script after the dispatch does not make it late')
  assert.equal(timingOf(bash('b1', 'node scripts/analyze.js data.jsonl', false), dispatch()), 'late', 'a failed script still ran: it is not a denial')
  const denied = { type: 'result', permission_denials: [{ tool_use_id: 'b1' }] }
  assert.equal(timingOf(bash('b1', 'node scripts/analyze.js data.jsonl', false), dispatch(), denied), 'early')
  // A refused dispatch is not the first dispatch: the next accepted one is, and the script between them counts.
  assert.equal(timingOf(step('agent-0', 'Agent', { prompt: 'refused' }, false), bash('b1', 'node scripts/analyze.js data.jsonl'), dispatch()), 'late')
  assert.equal(timingOf(bash('b1', 'node scripts/analyze.js data.jsonl')), null, 'no dispatch, no timing')
})

test('a script before dispatch hides whether the Lead explored the data or computed the answer', () => {
  const inspect = bash('b1', 'node scripts/describe.js data.jsonl')
  const compute = bash('b1', 'node scripts/answer.js data.jsonl')
  const events = action => parseTrace(action).events
  assert.deepEqual(events(inspect), events(compute))
  assert.equal(timingOf(inspect, dispatch()), 'late')
  assert.equal(timingOf(compute, dispatch()), 'late')
})
