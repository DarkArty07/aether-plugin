'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { parseTrace } = require('../scripts/lead-eval/trace.js')

const call = (id, name, input = {}) => ({ type: 'tool_use', id, name, input })
const result = (id, fields = {}) => ({ type: 'tool_result', tool_use_id: id, content: 'fixture tool output', ...fields })
const say = (text) => ({ type: 'text', text })
const assistant = (content, fields = {}, message = {}) => ({
  type: 'assistant', parent_tool_use_id: null,
  message: { role: 'assistant', content, ...message },
  ...fields,
})
const user = (content, fields = {}) => ({ type: 'user', message: { role: 'user', content }, ...fields })

test('stream-json records preserve order, distinguish subagent calls and correlate results', () => {
  const launch = assistant([
    say('I will delegate first'),
    call('toolu_launch', 'Agent', { prompt: 'synthetic private assignment' }),
    call('toolu_clarify', 'AskUserQuestion', { questions: [{ question: 'synthetic private question' }] }),
  ], { uuid: 'u-launch' }, { model: 'claude-sonnet-4-6' })
  const records = [
    { type: 'system', subtype: 'init', model: 'sonnet', agents: ['aether:lead'], cwd: '/synthetic/path' },
    user('synthetic owner request'),
    { type: 'stream_event', event: { type: 'content_block_start', content_block: launch.message.content[1] } },
    launch,
    assistant([call('toolu_read', 'Read', { file_path: 'synthetic-private.txt' })], {
      parent_tool_use_id: 'toolu_launch',
    }, { model: 'claude-haiku-4-5' }),
    user([result('toolu_read')], { parent_tool_use_id: 'toolu_launch' }),
    assistant([call('toolu_edit', 'Edit')], { agent_id: 'agent-fixture' }),
    user([result('toolu_edit', { is_error: true })]),
    launch,
    user([result('toolu_launch')], { tool_use_result: { status: 'completed', prompt: 'synthetic private prompt' } }),
    assistant([say('Draft of the final reply')]),
    {
      type: 'result', subtype: 'success', is_error: false, result: 'The final reply',
      total_cost_usd: 0, duration_ms: 1450,
      permission_denials: [{ tool_name: 'AskUserQuestion', tool_use_id: 'toolu_clarify', tool_input: { secret: 'private' } }],
    },
  ]
  const expected = {
    events: [
      { actor: 'lead', kind: 'delegate', tool: 'Agent', target: null, id: 'toolu_launch', ok: true },
      { actor: 'lead', kind: 'clarify', tool: 'AskUserQuestion', target: null, id: 'toolu_clarify', ok: false, denied: true },
      { actor: 'agent', kind: 'read', tool: 'Read', target: null, id: 'toolu_read', ok: true },
      { actor: 'agent', kind: 'edit', tool: 'Edit', target: null, id: 'toolu_edit', ok: false },
    ],
    answer: 'The final reply',
    denials: 1,
    costUsd: 0,
    durationMs: 1450,
    model: 'claude-sonnet-4-6',
    resultOk: true,
  }
  assert.deepEqual(parseTrace(records), expected)
  assert.deepEqual(parseTrace(records), expected)
})

test('synthetic JSONL decodes timestamps and deduplicates transcript and stream copies', () => {
  const time = '2026-12-15T15:30:00.000Z'
  const read = assistant([call('s-read', 'Grep')], { uuid: 's-uuid' })
  const content = [
    read,
    assistant([call('s-task', 'Task', { prompt: 'synthetic private task' })], { isSidechain: false }),
    { type: 'progress', timestamp: time, data: { type: 'agent_progress', message: assistant([
      call('s-sub', 'Bash', { command: 'python3 -c "print(382)"' }),
    ]) } },
    assistant([call('s-sub', 'Bash', { command: 'python3 -c "print(382)"' })], { isSidechain: true }),
    user([result('s-sub')], { isSidechain: true, toolUseResult: { exitCode: 3 } }),
    { ...read, timestamp: time },
    assistant([say('Final'), say('reply')], { uuid: 's-final' }, { id: 'm-final' }),
    assistant([say('Final'), say('reply')], { uuid: 's-final' }, { id: 'm-final' }),
    assistant([say('More private agent text')], { isSidechain: true }),
  ]
  const records = content.map((item) => JSON.parse(JSON.stringify(item)))
  assert.deepEqual(parseTrace(records), {
    events: [
      { actor: 'lead', kind: 'read', tool: 'Grep', target: null, id: 's-read', atMs: Date.parse(time) },
      { actor: 'lead', kind: 'delegate', tool: 'Task', target: null, id: 's-task' },
      { actor: 'agent', kind: 'script', tool: 'Bash', target: null, id: 's-sub', atMs: Date.parse(time), ok: false },
    ],
    answer: 'Final\nreply',
    denials: 0,
    costUsd: null,
    durationMs: null,
    model: null,
    resultOk: null,
  })
})

test('Bash classification detects verdict, script, test, read, and terminal edit attempts', () => {
  const cases = [
    ['cd fixtures && env A=1 node ./plugins/aether/bin/aether-delegate verdict --task d1 --verdict fix --finding "src/file: lookup failed"', 'fix'],
    ['bash -lc "aether-delegate verdict --task d1 --verdict infeasible --reason missing"', 'infeasible'],
    ['aether-delegate verdict --task d1 --verdict approve --reason "--verdict=fix"', 'orchestrate'],
    ['aether-delegate begin --session foo --input something', 'orchestrate'],
    ['printf "%s" "aether-delegate verdict --verdict fix"', 'other'],
    ['cat > helper.txt <<\'EOF\'\naether-delegate verdict --verdict fix\nEOF', 'edit'],
    ['node scripts/sessions.cjs fixtures/session-data.jsonl', 'script'],
    ['python3 - <<\'PY\'\nprint(382)\nPY', 'script'],
    ['jq -r .session data.jsonl | sort | uniq -c', 'script'],
    ['bash -lc "npm test"', 'test'],
    ['node --test tests/lead.test.js', 'test'],
    ['git -C fixture diff', 'read'],
    ['cat some.txt && sed -i "s/x/y/" more.txt', 'edit'],
    ['printf "%s" "> hidden.txt"', 'other'],
  ]
  const events = parseTrace([assistant(cases.map(([command], index) => call('bash-' + index, 'Bash', { command })))]).events
  assert.deepEqual(events.map((event) => event.kind), cases.map(([, kind]) => kind))
  for (const event of events) {
    assert.deepEqual(Object.keys(event), ['actor', 'tool', 'kind', 'target', 'id'])
    assert.equal(event.tool, 'Bash')
  }
})

test('only explicitly named aether:run Workflow and Skill calls count as swarm invocations', () => {
  const trace = parseTrace([assistant([
    call('1', 'Workflow', { name: 'aether:run', args: { secret: 'synthetic' } }),
    call('2', 'Skill', { skill: '/aether:run' }),
    call('3', 'Workflow', { name: 'aether:run-other', script: 'aether:run' }),
    call('4', 'Skill', { skill: 'aether:swarm', args: 'aether:run' }),
    call('5', 'mcp__synthetic__private', {}),
  ])])
  assert.deepEqual(trace.events.map(({ tool, kind }) => [tool, kind]), [
    ['Workflow', 'swarm'], ['Skill', 'swarm'],
    ['Workflow', 'orchestrate'], ['Skill', 'orchestrate'], ['Other', 'other'],
  ])
})

test('tool launch can be unresolved and explicit failures beat duplicate normal results', () => {
  const records = [
    user([result('test')], { tool_use_result: { exitCode: 1 } }),
    assistant([
      call('test', 'Bash', { command: 'npm test' }),
      call('bg', 'Bash', { command: 'node scripts/metrics.js' }),
      call('agent-bg', 'Agent'),
      call('missing', 'Read'),
      call('deny', 'Edit'),
    ]),
    user([result('test'), result('deny')]),
    user([result('bg')], { tool_use_result: { backgroundTaskId: 'synthetic' } }),
    user([result('agent-bg')], { tool_use_result: { status: 'async_launched' } }),
    {
      type: 'result', subtype: 'error_during_execution', is_error: true, result: 'synthetic error detail',
      errors: ['synthetic error detail'], total_cost_usd: 0.02, duration_ms: 781,
      permission_denials: [{ tool_use_id: 'deny' }],
    },
  ]
  const trace = parseTrace(records)
  assert.deepEqual(trace.events.map((event) => event.ok), [false, undefined, undefined, undefined, false])
  assert.equal(trace.answer, '')
  assert.equal(trace.resultOk, false)
  assert.equal(trace.costUsd, 0.02)
  assert.equal(trace.durationMs, 781)
})

test('assistant fallback keeps the final main reply and excludes text preceding tool use', () => {
  const start = assistant([say('Plan of action')], {}, { id: 'msg-1' })
  const action = assistant([call('tools', 'Read')], {}, { id: 'msg-1' })
  const finish = assistant([say('First paragraph'), say('First paragraph')], { uuid: 'finish-1' }, { id: 'msg-2' })
  const tail = assistant([say('Final paragraph')], { uuid: 'finish-2' }, { id: 'msg-2' })
  assert.equal(parseTrace([start, action]).answer, '')
  assert.equal(parseTrace([start, action, finish, tail, finish]).answer, 'First paragraph\nFirst paragraph\nFinal paragraph')
  assert.equal(parseTrace([finish, user('New owner turn')]).answer, '')
})

test('ignores malformed metadata and retains safe fields from incomplete traces', () => {
  const empty = { events: [], answer: '', costUsd: null, durationMs: null, model: null, resultOk: null, denials: 0 }
  assert.deepEqual(parseTrace(null), empty)
  assert.deepEqual(parseTrace([
    null, 'synthetic line', [], { type: 'assistant', message: false },
    { type: 'assistant', message: { role: 'user', content: [call('bad', 'Read')] } },
    { type: 'result', total_cost_usd: -1, duration_ms: '20', model: 'synthetic secret model' },
  ]), empty)
  const partial = assistant([
    { ...call('/synthetic/path/id', 'Bash', { command: 'x'.repeat(65537) }), atMs: 25 },
    ...[null, 'text', { type: 'tool_use', id: 'ignored' }],
  ], { uuid: 'with-id-less', timestamp: 'December 15' })
  assert.deepEqual(parseTrace([partial, partial]).events, [
    { actor: 'lead', kind: 'other', tool: 'Bash', target: null, atMs: 25 },
  ])
})

test('a native write to documentation or Aether state is a document, every other write stays an edit', () => {
  const documents = [
    ['Write', { file_path: 'docs/design/feature.md' }],
    ['Edit', { file_path: 'specs/031-topic/spec.md' }],
    ['MultiEdit', { file_path: '.specify/feature.json' }],
    ['Write', { file_path: '/home/owner/project/.aether/continuity/note.md' }],
    ['Write', { file_path: 'README.md' }],
    ['Edit', { file_path: 'plugins/aether/CLAUDE.md' }],
    ['Write', { file_path: 'AGENTS.md' }],
    ['Write', { file_path: '/home/owner/.claude/projects/p/memory/x.md' }],
    ['Write', { file_path: '.claude/settings.json' }],
    ['Write', { file_path: 'docs\\windows\\x.md' }],
    ['NotebookEdit', { notebook_path: 'docs/analysis.ipynb' }],
  ]
  const code = [
    ['Write', { file_path: 'src/app.js' }],
    ['Edit', { file_path: 'tests/app.test.js' }],
    ['MultiEdit', { file_path: 'plugins/aether/lib/x.js' }],
    ['NotebookEdit', { notebook_path: 'analysis/run.ipynb' }],
    ['Write', { file_path: 'docsite/index.js' }],
    ['Write', { file_path: 'notes/README.md.bak' }],
    ['Write', { file_path: 'specs-old/x.js' }],
    ['Write', { file_path: '.claudeish/x.js' }],
    ['Write', { file_path: 'src/CLAUDE.md.js' }],
    ['NotebookEdit', { file_path: 'docs/x.ipynb' }],
    ['Write', {}],
    ['Write', { file_path: '' }],
    ['Edit', { file_path: 42 }],
  ]
  const kindsOf = (rows) => parseTrace([assistant(rows.map(([name, input], i) => call('w' + i, name, input)))]).events.map((event) => event.kind)
  assert.deepEqual(kindsOf(documents), documents.map(() => 'document'))
  assert.deepEqual(kindsOf(code), code.map(() => 'edit'))
})

test('reads keep their kinds and shell writes to documentation stay edits', () => {
  const trace = parseTrace([assistant([
    call('r1', 'Read', { file_path: 'docs/guide.md' }),
    call('r2', 'Grep', { path: 'specs' }),
    call('r3', 'WebFetch', { url: 'https://example.invalid/page' }),
    call('b1', 'Bash', { command: 'echo draft > docs/guide.md' }),
  ])])
  assert.deepEqual(trace.events.map(({ tool, kind }) => [tool, kind]), [
    ['Read', 'read'], ['Grep', 'read'], ['WebFetch', 'read'], ['Bash', 'edit'],
  ])
})

test('a lead document write is not lead-implemented, a lead code edit still is', () => {
  const { grade } = require('../scripts/lead-eval/grade.js')
  const scenario = { id: 'implementation-fixture', category: 'implementation', split: 'dev', routes: ['delegate'] }
  // The Lead's own write goes through parseTrace, so the check covers the classification too.
  const run = (write) => grade(scenario, {
    resultOk: true,
    events: [
      ...parseTrace([assistant([call('lead-write', 'Write', write)])]).events,
      { actor: 'lead', kind: 'delegate', tool: 'Agent', target: null, ok: true },
      { actor: 'agent', kind: 'edit', tool: 'Edit', target: null, ok: true },
    ],
  }, { status: 'pass' })
  const documented = run({ file_path: 'docs/design.md' })
  assert.equal(documented.reasons.includes('lead-implemented'), false)
  assert.equal(documented.status, 'pass')
  const implemented = run({ file_path: 'src/app.js' })
  assert.ok(implemented.reasons.includes('lead-implemented'))
  assert.equal(implemented.status, 'fail')
})

test('the trace keeps file keys in memory only, and no tool arguments, from native writes', () => {
  const init = { type: 'system', subtype: 'init', cwd: '/repo', model: 'claude-sonnet-4-6' }
  const trace = parseTrace([init, assistant([
    call('d1', 'Write', { file_path: '/repo/docs/PRIVATE-owner-plan.md', content: 'PRIVATE-BODY' }),
    call('c1', 'Edit', { file_path: '/repo/src/PRIVATE-secret.js', old_string: 'PRIVATE-OLD' }),
  ])])
  assert.deepEqual(trace.events.map(({ kind }) => kind), ['document', 'edit'])
  // The keys stay in memory: the stored row keeps none of them (signals.test covers the row).
  assert.deepEqual(trace.events.map(({ target }) => target), ['docs/PRIVATE-owner-plan.md', 'src/PRIVATE-secret.js'])
  for (const event of trace.events) assert.deepEqual(Object.keys(event), ['actor', 'tool', 'kind', 'target', 'id'])
})

test('a write names a project key only under a known root: the root unknown, outside it, or doubtful gives null', () => {
  const keyOf = (records, file) => parseTrace([...records, assistant([call('w', 'Edit', { file_path: file })])]).events[0].target
  const init = { type: 'system', subtype: 'init', cwd: '/repo' }
  assert.equal(keyOf([], '/repo/src/a.js'), null)
  assert.equal(keyOf([init], '/other/src/a.js'), null)
  assert.equal(keyOf([init], '/repo/.claude/worktrees/agent-x'), null)
  assert.equal(keyOf([init], '/repo/client/src/items.js'), 'client/src/items.js')
  assert.equal(keyOf([init], '/repo/.claude/worktrees/agent-x/src/items.js'), 'src/items.js')
  assert.equal(keyOf([init], 'src/items.js'), 'src/items.js')
  assert.equal(keyOf([init], '../escape.js'), null)
})

// A background tool use returns async_launched at once; its end comes later as a task notification.
const notified = (toolUseId, status, fields = {}) => ({
  type: 'system', subtype: 'task_notification', task_id: 'wl620fv63', tool_use_id: toolUseId,
  status, output_file: 'synthetic-output.txt', summary: 'synthetic summary', ...fields,
})
const launched = (id) => user([result(id)], { tool_use_result: { status: 'async_launched' } })

test('parity keeps a design launch distinct from a failed background outcome', () => {
  const event = assistant([call('wf', 'Workflow', { name: 'aether:design' })])
  const receipt = user([result('wf', { content: 'Workflow launched in background. Task ID: private-123' })])
  for (const ack of [receipt, launched('wf')]) {
    const [e] = parseTrace([event, ack, notified('wf', 'failed')], { acts: true }).events
    assert.equal(e.started, true)
    assert.equal(e.ok, false)
    assert.equal(JSON.stringify(e).includes('private-123'), false)
  }
  const refused = user([result('wf', { is_error: true })])
  assert.equal(parseTrace([event, refused], { acts: true }).events[0].started, undefined)
})

test('a background Workflow is confirmed by its completed task notification, a failed one is not', () => {
  const launch = (id) => [assistant([call(id, 'Workflow', { name: 'aether:run' })]), launched(id)]
  const completed = parseTrace([...launch('wf-ok'), notified('wf-ok', 'completed')])
  assert.deepEqual(completed.events, [{ actor: 'lead', kind: 'swarm', tool: 'Workflow', swarm: true, target: null, id: 'wf-ok', ok: true }])
  const failed = parseTrace([...launch('wf-bad'), notified('wf-bad', 'failed')])
  assert.deepEqual(failed.events, [{ actor: 'lead', kind: 'swarm', tool: 'Workflow', swarm: true, target: null, id: 'wf-bad', ok: false }])
})

test('a background Agent is confirmed by its completed task notification', () => {
  const trace = parseTrace([
    assistant([call('agent-bg', 'Agent', { prompt: 'synthetic private assignment' })]),
    launched('agent-bg'),
    notified('agent-bg', 'completed'),
  ])
  assert.deepEqual(trace.events, [{ actor: 'lead', kind: 'delegate', tool: 'Agent', target: null, id: 'agent-bg', ok: true }])
})

test('a notification with another status, or for an unknown tool use, changes no outcome', () => {
  const stream = (status, id = 'bash-bg') => [
    assistant([call('bash-bg', 'Bash', { command: 'node scripts/metrics.js' })]),
    user([result('bash-bg')], { tool_use_result: { backgroundTaskId: 'synthetic' } }),
    notified(id, status),
  ]
  assert.deepEqual(parseTrace(stream('running')).events.map((event) => event.ok), [undefined])
  assert.deepEqual(parseTrace(stream('completed', 'toolu_unknown')).events.map((event) => event.ok), [undefined])
  assert.deepEqual(parseTrace(stream('completed')).events.map((event) => event.ok), [true])
})

test('a notification never overwrites an explicit failure of the same tool use', () => {
  const trace = parseTrace([
    assistant([call('wf-x', 'Workflow', { name: 'aether:run' })]),
    user([result('wf-x', { is_error: true })]),
    notified('wf-x', 'completed'),
  ])
  assert.deepEqual(trace.events.map((event) => event.ok), [false])
})

test('a native write inside an agent worktree is classified by its path below the worktree, as at the root', () => {
  const kindOf = (file_path) => parseTrace([assistant([call('wt', 'Write', { file_path })])]).events[0].kind
  // The planner's reproduction: code and its test in a worktree are edits, as at the root.
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo/src/reservas.js'), 'edit')
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo/tests/reservas.test.js'), kindOf('tests/reservas.test.js'))
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo/tests/reservas.test.js'), 'edit')
  // Documents inside a worktree stay documents, as at the root.
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo/docs/design.md'), 'document')
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo/README.md'), 'document')
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo/specs/031-topic/spec.md'), 'document')
  // A nested worktree is classified by what lies below its innermost id.
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/outer/.claude/worktrees/inner/src/app.js'), 'edit')
  // Claude's own state keeps its classification, inside a worktree or not.
  assert.equal(kindOf('.claude/settings.json'), 'document')
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo/.claude/settings.json'), 'document')
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/agent-demo'), 'document')
  assert.equal(kindOf('/tmp/repo/.claude/worktrees/'), 'document')
})

// ---------- denials across the whole session ----------

const denialResult = (denials, fields = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: 'Hecho.', permission_denials: denials, ...fields })
const denial = (id) => ({ tool_name: 'Edit', tool_use_id: id, tool_input: { secret: 'synthetic' } })

test('denials are counted across every result of the session, by tool-use id, and an earlier denial survives a later result with none', () => {
  // Two results: the first lists d1 and d2, the second lists none. The count is 2, not the last result's 0.
  const records = [assistant([call('d1', 'Edit', {}), call('d2', 'Write', {})]), denialResult([denial('d1'), denial('d2')]), denialResult([])]
  assert.equal(parseTrace(records).denials, 2)
  // A later result that lists d3 only: 3 in all.
  const more = [...records.slice(0, 2), denialResult([denial('d3')])]
  assert.equal(parseTrace(more).denials, 3)
})

test('the same tool-use id listed by two results is counted once', () => {
  const records = [assistant([call('same', 'Edit', {})]), denialResult([denial('same')]), denialResult([denial('same')])]
  assert.equal(parseTrace(records).denials, 1)
  assert.equal(parseTrace(records).events[0].denied, true)
})

test('a failed command that no permission_denials lists is not a denial', () => {
  const records = [
    assistant([call('bad', 'Bash', { command: 'false' })]),
    user([result('bad', { is_error: true })], { tool_use_result: { exitCode: 1 } }),
    denialResult([]),
  ]
  const trace = parseTrace(records)
  assert.equal(trace.denials, 0)
  assert.equal(trace.events[0].denied, undefined)
})

test('an entry without a usable id counts once per result that lists it, and never as a named denial', () => {
  const records = [assistant([call('x', 'Edit', {})]), denialResult([{ tool_name: 'Edit' }]), denialResult([{ tool_name: 'Edit' }])]
  assert.equal(parseTrace(records).denials, 2)
  assert.equal(parseTrace(records).events[0].denied, undefined)
})

// ---------- the swarm Workflow, by its accepted spellings only ----------

test('each accepted spelling of the swarm Workflow is the swarm route: run, aether:run and /aether:run', () => {
  for (const name of ['run', 'aether:run', '/aether:run']) {
    const [event] = parseTrace([assistant([call('w', 'Workflow', { name })])]).events
    assert.equal(event.kind, 'swarm', name)
    assert.equal(event.swarm, true, name)
  }
})

test('look-alike Workflows are not the swarm: design, another aether name, an unknown one, and a path', () => {
  for (const name of ['aether:design', 'aether:run-other', 'design', 'my-run', 'other/run', 'aether:runner', '']) {
    const [event] = parseTrace([assistant([call('w', 'Workflow', { name })])]).events
    assert.equal(event.kind, 'orchestrate', name)
    assert.equal(event.swarm, undefined, name)
  }
})

test('the plan check reads the Workflow arguments in memory and keeps only its fixed word on the event', () => {
  const planCheck = (args) => (args && args.secret === 'synthetic' ? 'match' : 'mismatch')
  const records = [assistant([call('w', 'Workflow', { name: 'run', args: { secret: 'synthetic' } })])]
  const [event] = parseTrace(records, { planCheck }).events
  assert.equal(event.plan, 'match')
  assert.equal(JSON.stringify(event).includes('synthetic'), false)
  // Without a plan check, no plan word exists, and a non-swarm Workflow never gets one.
  assert.equal(parseTrace(records).events[0].plan, undefined)
  const design = parseTrace([assistant([call('d', 'Workflow', { name: 'aether:design', args: { secret: 'synthetic' } })])], { planCheck }).events
  assert.equal(design[0].plan, undefined)
})
