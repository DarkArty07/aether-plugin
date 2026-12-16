'use strict'

// The skills step of `/aether:design` (spec 045, R22-R25): after the spec is
// approved and before the plan map, the flow searches downloaded skills, has
// the skill-reviewer review at most one per topic and three per design, and
// installs what it approves. Fail closed: no review answer, an invalid one or
// a failed call discards the candidate.

const test = require('node:test')
const assert = require('node:assert/strict')
const { runWorkflow } = require('./workflow-harness.js')

const FEATURE = 'specs/007-demo'
const ARGS = { feature: FEATURE, session: 'sess-1', repoRoot: '/repo', superdelegation: 'off', harnesses: 'agy' }
const SHORT = { ...ARGS, mode: 'short', document: `${FEATURE}/design.md`, intent: 'Understanding: add a retry. Owner: «hazlo robusto»', author: 'opus' }
const ROLES = ['writer', 'judge', 'examiner', 'mapper', 'skill-scout', 'skill-reviewer', 'ops']

const COMMAND = /^cd '[^']*' && (?:PATH='[^']*':"\$PATH" )?(aether-lane|aether-plan|aether-exam) ([a-z-]+)(.*)$/m
function commandOf(prompt) {
  const m = COMMAND.exec(prompt)
  return m ? { tool: m[1], verb: m[2], rest: m[3].trim().split(' ').filter(Boolean), line: `${m[1]} ${m[2]}${m[3]}` } : null
}

const SPEC_ANSWER = { spec: `${FEATURE}/spec.md`, commit: 'c1', clarify: [], assumptions: ['A1. a default'], proposals: ['P1. a proposal'], questions: [], disagreements: [] }
const PLAN_ANSWER = { plan: `${FEATURE}/plan.md`, tasks: `${FEATURE}/tasks.md`, commit: 'c2', check: '{"ok":true}', complexity: '| Violation | Why needed | Simpler alternative rejected because |', assumptions: [], questions: [], disagreements: [] }
const APPROVE = { verdict: 'approve', findings: [], openQuestions: [] }
const EXAM = { tests: [{ id: 'c1', criterion: 'C1', command: 'node --test .aether/exam/c1.test.js', files: ['c1.test.js'] }], notes: 'none' }
const CHECK_OK = { ok: true, tasks: 3, waves: [['task-1', 'task-2', 'task-3']], warnings: [] }

const FIND = (candidates, extra = {}) => ({ ok: true, topics: ['godot', 'containers'], candidates, rejected: [], pending: [], errors: [], ...extra })
const godot = { id: 'godot-helper-1a2b', topic: 'godot', name: 'godot-helper', source: 'vercel-labs/agent-skills', author: 'vercel-labs', hash: 'h1', dir: '/repo/.aether/tmp/skill-review/godot-helper-1a2b', code: { ok: true }, files: ['SKILL.md'] }
const docker = { id: 'dockerfile-3c4d', topic: 'containers', name: 'dockerfile', source: 'anthropics/skills', author: 'anthropics', hash: 'h2', dir: '/repo/.aether/tmp/skill-review/dockerfile-3c4d', code: { ok: true }, files: ['SKILL.md'] }
const skillsOps = (find) => (call, fallback) => {
  if (call.command.verb !== 'skills') return fallback(call)
  const what = call.command.rest[0]
  const id = call.command.rest.at(-1) // `install <feature> <id>` and `discard <id>` both end with the id; `find <feature>` ends with the folder, unused
  if (what === 'find') return find
  if (what === 'install') return { ok: true, name: id.replace(/-[0-9a-f]{4}$/, ''), hash: 'h1', path: `/repo/.agents/skills/${id}`, committed: false }
  return { ok: true }
}
const reviewByName = (verdicts) => (call) => verdicts[call.label.replace('skills: review ', '')]
// A discard carries its reasons by payload, named relative to the checkout (spec 060 finding 14: SKILLS_DIR in design.workflow.js).
const discardOf = (id) => `aether-plan skills discard ${id} --payload .aether/tmp/skills/sess-1/discard-${id}.json`
// spec 060 finding 5 and 22: only a valid reviewer rejection carries its reasons by payload; a missing or invalid answer and a failed install discard without one.
const discardBare = (id) => `aether-plan skills discard ${id}`

function handlers() {
  return {
    writer: (call) => {
      if (call.label.startsWith('spec:')) return SPEC_ANSWER
      if (call.label.startsWith('plan: writer tasks')) return { tasks: `${FEATURE}/tasks.md`, commit: 'c3', check: '{"ok":true}', assumptions: [], questions: [] }
      return { plan: `${FEATURE}/plan.md`, commit: 'c2', complexity: PLAN_ANSWER.complexity, assumptions: [], questions: [] }
    },
    judge: () => APPROVE,
    examiner: () => EXAM,
    'skill-scout': () => ({ topics: ['godot', 'containers'] }),
    ops: (call) => {
      const { verb, rest } = call.command
      if (verb === 'check') return CHECK_OK
      if (verb === 'requirements') return { requirements: 8, threshold: 15, map: false }
      if (verb === 'skills' && rest[0] === 'topics') return { ok: true, topics: [], errors: [], warnings: [] }
      if (verb === 'skills' && rest[0] === 'find') return { ok: true, topics: [], candidates: [], rejected: [], pending: [], errors: [] }
      if (verb === 'store') return { stored: '/data/exams/007-demo' }
      throw new Error(`unexpected ops command: ${call.command.line}`)
    },
  }
}
const go = (args, overrides = {}) => runWorkflow(JSON.stringify(args), overrides, { script: 'design.workflow.js', roles: ROLES, commandOf, defaults: handlers })

test('R22/R23: find runs after the spec is approved and before requirements; an approved candidate is installed, a rejected one is discarded', async () => {
  const run = await go(ARGS, {
    ops: skillsOps(FIND([godot, docker], { pending: [{ source: 'someone/else', author: 'someone' }] })),
    'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'approved', reasons: [] }, dockerfile: { verdict: 'rejected', reasons: ['a script calls curl | sh'] } }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
  assert.ok(lines.indexOf(`aether-plan skills find ${FEATURE} --topic godot --topic containers`) !== -1)
  assert.ok(lines.indexOf(`aether-plan skills find ${FEATURE} --topic godot --topic containers`) < lines.indexOf(`aether-plan requirements ${FEATURE}/spec.md`))
  assert.ok(lines.includes(`aether-plan skills install ${FEATURE} godot-helper-1a2b`))
  assert.ok(lines.includes(discardOf('dockerfile-3c4d')))
  assert.equal(lines.includes(`aether-plan skills install ${FEATURE} dockerfile-3c4d`), false)
  assert.deepEqual(run.result.skills.installed.map((s) => s.name), ['godot-helper'])
  assert.deepEqual(run.result.skills.rejected.map((s) => s.name), ['dockerfile'])
  assert.deepEqual(run.result.skills.pending, [{ source: 'someone/else', author: 'someone' }])
  assert.equal(run.result.status, 'approved')
})

test('R23: the installed skill is reported on a design that ends failed or in dispute after the step', async () => {
  const reviewed = { 'godot-helper': { verdict: 'approved', reasons: [] }, dockerfile: { verdict: 'rejected', reasons: ['a script calls curl | sh'] } }
  const failing = (call, fallback) => {
    if (call.command.verb === 'check') return { ok: false, errors: ['x'] }
    return skillsOps(FIND([godot, docker]))(call, fallback)
  }
  const failed = await go(ARGS, { ops: failing, 'skill-reviewer': reviewByName(reviewed) })
  assert.equal(failed.error, null, failed.error && failed.error.stack)
  assert.deepEqual([failed.result.status, failed.result.step], ['failed', 'plan-check'])
  assert.deepEqual(failed.result.skills.installed.map((s) => s.name), ['godot-helper'])
  const reject = { verdict: 'reject', findings: [{ severity: 'major', type: 'wrong', title: 'the approach is wrong', evidence: '`R1`', fix: 'fix it' }], openQuestions: [] }
  const dispute = await go(ARGS, {
    ops: skillsOps(FIND([godot, docker])),
    'skill-reviewer': reviewByName(reviewed),
    judge: (call, fallback) => (call.label.startsWith('plan:') ? reject : fallback(call)),
  })
  assert.equal(dispute.error, null, dispute.error && dispute.error.stack)
  assert.equal(dispute.result.status, 'dispute')
  assert.deepEqual(dispute.result.skills.installed.map((s) => s.name), ['godot-helper'])
  const clarify = await go(ARGS, {
    ops: skillsOps(FIND([godot, docker])),
    'skill-reviewer': reviewByName(reviewed),
    writer: (call, fallback) => (call.label === 'spec: writer write' ? { ...SPEC_ANSWER, clarify: ['[NEEDS CLARIFICATION: Which database?]'] } : fallback(call)),
  })
  assert.deepEqual([clarify.result.status, Object.hasOwn(clarify.result, 'skills')], ['clarify', false])
  const specDispute = await go(ARGS, {
    ops: skillsOps(FIND([godot, docker])),
    'skill-reviewer': reviewByName(reviewed),
    judge: () => reject,
  })
  assert.deepEqual([specDispute.result.status, Object.hasOwn(specDispute.result, 'skills')], ['dispute', false])
  const specFailed = await go(ARGS, {
    ops: skillsOps(FIND([godot, docker])),
    'skill-reviewer': reviewByName(reviewed),
    writer: () => null,
  })
  assert.deepEqual([specFailed.result.status, specFailed.result.step, Object.hasOwn(specFailed.result, 'skills')], ['failed', 'spec-writer', false])
})

test('R23: a reviewer that ends without an answer, answers something invalid or throws rejects the skill (fail closed)', async () => {
  for (const verdict of [() => null, () => ({ verdict: 'maybe', reasons: [] }), () => { throw new Error('boom') }]) {
    const run = await go(ARGS, { ops: skillsOps(FIND([godot])), 'skill-reviewer': verdict })
    assert.equal(run.error, null, run.error && run.error.stack)
    const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
    assert.equal(lines.includes(`aether-plan skills install ${FEATURE} godot-helper-1a2b`), false)
    assert.ok(lines.includes(discardBare('godot-helper-1a2b')), lines.join('\n'))
    assert.equal(lines.some((line) => line.startsWith('aether-plan skills discard') && line.includes('--payload')), false, 'no reasons by payload for a reviewer that gave no valid verdict')
    assert.deepEqual(run.result.skills.rejected.map((s) => s.name), ['godot-helper'])
    assert.deepEqual(run.result.skills.installed, [])
  }
})

test('R25: a partial search failure still reviews and installs the valid candidate and keeps pending', async () => {
  const find = {
    ok: false,
    candidates: [{ ...godot, code: { ok: true } }],
    rejected: [],
    pending: [{ source: 'someone/else', author: 'someone' }],
    errors: ['topic containers: invalid response: no skill token'],
  }
  const run = await go(ARGS, {
    ops: skillsOps(find),
    'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'approved', reasons: [] } }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved')
  const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
  assert.ok(lines.includes(`aether-plan skills install ${FEATURE} godot-helper-1a2b`))
  assert.deepEqual(run.result.skills.installed.map((s) => s.name), ['godot-helper'])
  assert.deepEqual(run.result.skills.pending, [{ source: 'someone/else', author: 'someone' }])
  assert.ok(run.logs.some((line) => line.startsWith('skills: ') && line.includes('topic containers: invalid response: no skill token')), run.logs.join('\n'))
})

test('R25: find that does not run, answers ok:false or has errors is logged and the design still completes spec, plan, tasks and exam', async () => {
  for (const find of [{ error: 'no network' }, { ok: false, errors: ['boom'] }, { ok: false, topics: [], candidates: [], rejected: [], pending: [], errors: ['timeout'] }]) {
    const run = await go(ARGS, { ops: skillsOps(find) })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.equal(run.result.status, 'approved')
    assert.deepEqual(run.result.skills, { installed: [], rejected: [], pending: [] })
    assert.ok(run.logs.some((line) => line.startsWith('skills: ') && line.includes('; the design goes on')), run.logs.join('\n'))
  }
})

test('R22: a short design runs the skills step first, with its intent by payload and no free text on the command line', async () => {
  const run = await go(SHORT, {
    ops: (call, fallback) => (call.command.verb === 'skills' && call.command.rest[0] === 'topics' ? { ok: true, topics: [{ id: 'godot', label: 'godot', source: 'rule' }], errors: [], warnings: [] } : skillsOps(FIND([godot]))(call, fallback)),
    'skill-scout': () => ({ topics: [] }),
    'skill-reviewer': () => ({ verdict: 'approved', reasons: [] }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const topics = run.calls.find((c) => c.command && c.command.verb === 'skills' && c.command.rest[0] === 'topics')
  assert.equal(topics.command.line, `aether-plan skills topics --document ${FEATURE}/design.md --payload .aether/tmp/skills/sess-1/intent.txt`)
  assert.ok(topics.prompt.includes(SHORT.intent), 'the intent travels in the payload, not on the command line')
  const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
  assert.ok(lines.includes(`aether-plan skills find ${FEATURE} --topic godot`))
  assert.deepEqual(run.result.skills.installed.map((s) => s.name), ['godot-helper'])
  assert.equal(run.result.status, 'approved')
})

test('R23: five approved candidates of five topics get exactly 3 reviews and 3 installs', async () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map((topic) => ({ ...godot, id: `skill-${topic}-1a2b`, topic: `topic-${topic}`, name: `skill-${topic}`, dir: `/repo/.aether/tmp/skill-review/skill-${topic}-1a2b` }))
  const run = await go(ARGS, {
    ops: skillsOps(FIND(five)),
    'skill-reviewer': () => ({ verdict: 'approved', reasons: [] }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.calls.filter((c) => c.role === 'skill-reviewer').length, 3)
  assert.equal(run.calls.filter((c) => c.command && c.command.line.includes('aether-plan skills install')).length, 3)
  assert.equal(run.result.skills.installed.length, 3)
})

test('R23: two candidates of one topic get one review, and only the first is installed (spec 054 minor 25)', async () => {
  const second = { ...godot, id: 'godot-other-5e6f', name: 'godot-other', dir: '/repo/.aether/tmp/skill-review/godot-other-5e6f' }
  const run = await go(ARGS, {
    ops: skillsOps(FIND([godot, second])),
    'skill-reviewer': () => ({ verdict: 'approved', reasons: [] }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const reviewed = run.calls.filter((c) => c.role === 'skill-reviewer')
  assert.equal(reviewed.length, 1)
  assert.ok(reviewed[0].label.includes('godot-helper'), reviewed[0].label)
  const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
  assert.ok(lines.includes(`aether-plan skills install ${FEATURE} godot-helper-1a2b`))
  assert.equal(lines.includes(`aether-plan skills install ${FEATURE} godot-other-5e6f`), false)
})

test('R23: a candidate id that is not a plain name (../x) is never reviewed or installed (spec 054 minor 27)', async () => {
  const traversal = { ...godot, id: '../x', name: 'x', dir: '/repo/.aether/tmp/skill-review/x' }
  const run = await go(ARGS, {
    ops: skillsOps(FIND([traversal])),
    'skill-reviewer': () => ({ verdict: 'approved', reasons: [] }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.calls.filter((c) => c.role === 'skill-reviewer').length, 0)
  const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
  assert.equal(lines.some((line) => line.startsWith('aether-plan skills install')), false, lines.join('\n'))
  assert.deepEqual(run.result.skills.installed, [])
})

test('R24: the reviewer is told the exact folder of the skill files, the folder that holds .agents/skills/<name> (spec 054 minor 24)', async () => {
  const run = await go(ARGS, {
    ops: skillsOps(FIND([godot])),
    'skill-reviewer': () => ({ verdict: 'approved', reasons: [] }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  const reviewed = run.calls.find((c) => c.role === 'skill-reviewer')
  assert.ok(reviewed.prompt.includes(`${godot.dir}/.agents/skills/${godot.name}`), reviewed.prompt)
})

test('R23: an installed entry carries name, topic, hash, path and committed:false, and the log says it is not committed', async () => {
  const run = await go(ARGS, {
    ops: skillsOps(FIND([godot])),
    'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'approved', reasons: [] } }),
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(run.result.skills.installed, [{ name: 'godot-helper', topic: 'godot', hash: 'h1', path: '/repo/.agents/skills/godot-helper-1a2b', committed: false }])
  assert.ok(run.logs.some((line) => line.includes('not committed')), run.logs.join('\n'))
})

test('R23: a code-stage rejection from find is logged and listed in rejected with no review', async () => {
  const find = FIND([], { rejected: [{ name: 'bad', source: 'x/y', topic: 'godot', reasons: ['r'] }] })
  const run = await go(ARGS, { ops: skillsOps(find), 'skill-reviewer': () => { throw new Error('must not be reviewed') } })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(run.result.skills.rejected, [{ name: 'bad', reasons: ['r'] }])
  assert.deepEqual(run.result.skills.installed, [])
  assert.ok(run.logs.some((line) => line.includes('skills: bad rejected: r')), run.logs.join('\n'))
  assert.equal(run.calls.filter((c) => c.role === 'skill-reviewer').length, 0)
})

test('R23: a failed install is logged and the candidate counts as rejected', async () => {
  for (const install of [{ error: 'disk full' }, { ok: false, errors: ['refused'] }]) {
    const ops = (call, fallback) => {
      if (call.command.verb === 'skills' && call.command.rest[0] === 'install') return install
      return skillsOps(FIND([godot]))(call, fallback)
    }
    const run = await go(ARGS, { ops, 'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'approved', reasons: [] } }) })
    assert.equal(run.error, null, run.error && run.error.stack)
    assert.equal(run.result.status, 'approved')
    assert.deepEqual(run.result.skills.installed, [])
    assert.equal(run.result.skills.rejected.length, 1)
    assert.equal(run.result.skills.rejected[0].name, 'godot-helper')
    assert.ok(run.result.skills.rejected[0].reasons.join(' ').length > 0)
    // spec 054 minor 22: a failed install runs discard too, and its failure is one of the reasons
    const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
    assert.ok(lines.includes(discardBare('godot-helper-1a2b')), lines.join('\n'))
    assert.deepEqual(run.result.skills.rejected[0].reasons, [install.error || install.errors[0]])
  }
})

test('R23: the install of a skill the reviewer approved is followed by a discard when it fails (spec 054 minor 22)', async () => {
  const ops = (call, fallback) => {
    if (call.command.verb === 'skills' && call.command.rest[0] === 'install') return { error: 'disk full' }
    return skillsOps(FIND([godot]))(call, fallback)
  }
  const run = await go(ARGS, { ops, 'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'approved', reasons: [] } }) })
  assert.equal(run.error, null, run.error && run.error.stack)
  const lines = run.calls.filter((c) => c.command).map((c) => c.command.line)
  assert.ok(lines.indexOf(discardBare('godot-helper-1a2b')) > lines.indexOf(`aether-plan skills install ${FEATURE} godot-helper-1a2b`))
  assert.ok(run.logs.some((line) => line.includes('the install of godot-helper failed: disk full')), run.logs.join('\n'))
})

test('R23: a failed discard still lists the candidate in rejected', async () => {
  const ops = (call, fallback) => {
    if (call.command.verb === 'skills' && call.command.rest[0] === 'discard') return { error: 'disk full' }
    return skillsOps(FIND([godot]))(call, fallback)
  }
  const run = await go(ARGS, { ops, 'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'rejected', reasons: ['a script calls curl | sh'] } }) })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.deepEqual(run.result.skills.rejected[0].name, 'godot-helper')
  assert.ok(run.logs.some((line) => line.includes('skills: godot-helper rejected:')), run.logs.join('\n'))
})

test('R23: the exam stop of a design with an installed skill still carries skills', async () => {
  const run = await go(ARGS, {
    ops: skillsOps(FIND([godot])),
    'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'approved', reasons: [] } }),
    examiner: () => null,
  })
  assert.equal(run.error, null, run.error && run.error.stack)
  assert.equal(run.result.status, 'approved', 'the spec, plan and tasks stay approved when the exam stops')
  assert.deepEqual([run.result.exam.status, run.result.exam.step], ['failed', 'examiner'])
  assert.deepEqual(run.result.skills.installed.map((s) => s.name), ['godot-helper'])
})

// spec 060 finding 14: a checkout whose path has a space. The payload paths of `skills topics` and `skills discard` go on the
// command line relative to the checkout (the cd before them makes it absolute), so the shell and the mod see one word each.
test('finding 14: with a repoRoot that has a space, skills topics and discard name their payload relative to the checkout, and the marker stays absolute', async () => {
  const SPACED = '/mnt/c/Users/John Doe/app'
  for (const args of [{ ...SHORT, repoRoot: SPACED }, { ...ARGS, repoRoot: SPACED }]) {
    const run = await go(args, {
      ops: skillsOps(FIND([godot])),
      'skill-reviewer': reviewByName({ 'godot-helper': { verdict: 'rejected', reasons: ['a script calls curl | sh'] } }),
    })
    assert.equal(run.error, null, run.error && run.error.stack)
    const commands = run.calls.filter((c) => c.command && c.command.verb === 'skills')
    for (const c of commands) assert.equal(c.command.line.includes(SPACED), false, `${args.mode}: no absolute path on the command line: ${c.command.line}`)
    const discard = commands.find((c) => c.command.rest[0] === 'discard')
    assert.equal(discard.command.line, discardOf('godot-helper-1a2b'), `${args.mode}: discard by a relative payload`)
    assert.ok(discard.prompt.startsWith(`Run this command with the Bash tool, once, exactly as written:\n\ncd '${SPACED}' && aether-plan skills discard`), discard.prompt.split('\n')[2])
    assert.ok(discard.prompt.includes(`=== aether-lane payload: ${SPACED}/.aether/tmp/skills/sess-1/discard-godot-helper-1a2b.json ===`), `${args.mode}: the marker names the file absolutely`)
    if (args.mode === 'short') {
      const topics = commands.find((c) => c.command.rest[0] === 'topics')
      assert.equal(topics.command.line, `aether-plan skills topics --document ${FEATURE}/design.md --payload .aether/tmp/skills/sess-1/intent.txt`)
      assert.ok(topics.prompt.includes(`=== aether-lane payload: ${SPACED}/.aether/tmp/skills/sess-1/intent.txt ===`))
    }
  }
})
