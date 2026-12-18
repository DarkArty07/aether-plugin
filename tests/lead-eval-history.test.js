'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { analyzeHistory } = require('../scripts/lead-eval/history.js')
const { classifyCall } = require('../scripts/lead-eval/history-classify.js')

const START = '2026-12-01T00:00:00Z'
const END = '2026-12-02T00:00:00Z'
const BASE = Date.parse(START)
const WORKSPACE = '/home/PRIVATE-WORKSPACE/project'
const NOTICE = 'Aether: the direct-path limit for this turn was reached (3 own edits to code or tests, or 10 reads or searches in the code).'
const SECRET = 'PRIVATE-CONTENT-884'

function iso(seconds) {
  return new Date(BASE + seconds * 1_000).toISOString()
}

function fixture(t) {
  const root = tempDir(t)
  const dir = path.join(root, 'projects')
  fs.mkdirSync(dir)
  return { root, dir, from: START, to: END }
}

function write(dir, id, rows) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, id + '.jsonl')
  fs.writeFileSync(file, rows.map((row) => typeof row === 'string' ? row : JSON.stringify({ sessionId: id, ...row })).join('\n'))
  return file
}

function record(type, seconds, data = {}) {
  return { type, timestamp: iso(seconds), cwd: WORKSPACE, isSidechain: false, ...data }
}

function setting(value, seconds = 0) {
  return record('agent-setting', seconds, { agentSetting: value })
}

function prompt(seconds, data) {
  return record('user', seconds, { message: { role: 'user', content: SECRET }, ...data })
}

function assistant(seconds, content, data = {}) {
  return record('assistant', seconds, { message: { role: 'assistant', id: 'private-response-' + seconds, model: 'claude-sonnet-4-6', content }, ...data })
}

function block(id, name = 'Read', input = { file_path: 'plugins/core.js' }) {
  return { type: 'tool_use', id, name, input }
}

function result(seconds, id, error = false) {
  return record('user', seconds, {
    message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: SECRET }] },
  })
}

function notice(seconds) {
  return record('attachment', seconds, { attachment: { type: 'hook_additional_context', hookEvent: 'PostToolUse', content: [NOTICE] } })
}

function cli(dir, args = []) {
  const cmd = path.resolve(__dirname, '../scripts/lead-eval/history.js')
  return spawnSync(process.execPath, [cmd, '--dir', dir, '--from', START, '--to', END, ...args], { encoding: 'utf8' })
}

test('uses the structured Lead setting and only counts active main-thread records', async (t) => {
  const f = fixture(t)
  const repo = path.join(f.dir, 'project')
  const call = (i, extra) => assistant(i, [block('id-' + i)], extra)
  write(repo, 'lead-private-id', [
    prompt(0), call(1), setting('aether:lead', 2), prompt(3),
    call(4), result(5, 'id-4'), call(4),
    call(6, { isSidechain: true }), call(7, { agentId: 'worker' }),
    call(8, { parent_tool_use_id: 'parent-tool' }),
    call(8, { sessionId: 'foreign' }), call(9, { uuid: 'private-msg' }),
    call(9, { uuid: 'private-msg' }), result(10, 'id-9', true),
    setting('writer', 11), prompt(12), call(13), setting('aether:lead', 14), prompt(15), call(16),
    'invalid-private-record ' + SECRET,
  ])
  write(repo, 'plain-private-id', [
    { ...prompt(1), customTitle: 'aether:lead', message: { content: 'Aether mode is active.' } },
    call(2), assistant(3, [{ type: 'text', text: 'You are the Lead of Aether mode: the owner\'s right hand.' }]),
  ])
  write(path.join(repo, 'subagents'), 'worker', [setting('aether:lead'), prompt(1), call(2)])
  write(repo, 'agent-child', [setting('aether:lead'), prompt(1), call(2)])
  fs.symlinkSync(path.join(repo, 'plain-private-id.jsonl'), path.join(repo, 'symlink.jsonl'))

  const r = await analyzeHistory(f)
  assert.equal(r.coverage.candidateFiles, 2)
  assert.equal(r.coverage.agentSettingFiles, 1)
  assert.equal(r.coverage.sessionsInWindow, 1)
  assert.equal(r.quality.excludedAgentRecords, 3)
  assert.equal(r.quality.foreignSessionRecords, 1)
  assert.equal(r.quality.invalidLines, 1)
  assert.equal(r.quality.duplicateRecords, 1)
  assert.equal(r.quality.duplicateCalls, 1)
  assert.equal(r.turns.ownerPrompts, 2)
  assert.deepEqual(r.calls.byResult, { succeeded: 1, failed: 1, unknown: 1 })
  assert.equal(r.calls.total, 3)
  assert.equal(r.calls.byModel.sonnet, 3)
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE|lead-private-id|worker|symlink|private-msg|id-4/)
})

test('recognizes only structured bootstrap hooks and uses explicit selectors as a strict union', async (t) => {
  const f = fixture(t)
  const { root, dir } = f
  const rows = [prompt(1), assistant(2, [block('same-tool-id')])]
  write(dir, 'selected-by-flag', rows)
  write(dir, 'selected-by-manifest', rows)
  write(dir, 'selected-by-usage', rows)
  write(dir, 'selected-by-marker', rows)
  write(dir, 'wrong-marker', rows)
  write(dir, 'wrong-usage', rows)
  write(dir, 'structured-boot', [
    record('attachment', 0, { attachment: { type: 'hook_additional_context', hookEvent: 'SessionStart', content: ['Aether mode is active.'] } }),
    ...rows,
  ])
  write(dir, 'wrong-event', [
    record('attachment', 0, { attachment: { type: 'hook_additional_context', hookEvent: 'PostToolUse', content: ['Aether mode is active.'] } }),
    ...rows,
  ])
  write(dir, 'non-lead-setting', [setting('default'), record('attachment', 1, {
    attachment: { type: 'hook_additional_context', hookEvent: 'SessionStart', content: ['Aether mode is active.'] },
  }), ...rows])
  const automatic = await analyzeHistory(f)
  assert.equal(automatic.calls.total, 1)
  assert.equal(automatic.coverage.hookEvidenceFiles, 1)

  const usage = path.join(root, 'usage')
  const markers = path.join(root, 'sessions')
  const manifest = path.join(root, 'manifest.json')
  write(path.join(usage, 'selected-by-usage'), 'ignored', [])
  fs.writeFileSync(path.join(usage, 'selected-by-usage', '0.json'), JSON.stringify({ session: 'selected-by-usage', entries: [] }))
  fs.mkdirSync(path.join(usage, 'wrong-usage'))
  fs.writeFileSync(path.join(usage, 'wrong-usage', '0.json'), '{"session":"another","entries":[]}')
  fs.mkdirSync(markers)
  fs.writeFileSync(path.join(markers, 'selected-by-marker.json'), JSON.stringify({ session: 'selected-by-marker', startedAt: BASE }))
  fs.writeFileSync(path.join(markers, 'wrong-marker.json'), JSON.stringify({ session: 'another', startedAt: BASE }))
  fs.writeFileSync(manifest, JSON.stringify({ sessions: ['unmatched-id', 'selected-by-manifest', 'selected-by-usage'] }))
  const output = cli(dir, ['--session', 'selected-by-flag', '--manifest', manifest, '--usage-dir', usage, '--marker-dir', markers])
  assert.equal(output.status, 0, output.stderr)
  const explicit = JSON.parse(output.stdout)
  assert.equal(explicit.selection, 'explicit')
  assert.equal(explicit.coverage.selectedIds, 5)
  assert.equal(explicit.coverage.unmatchedSelectedIds, 1)
  assert.equal(explicit.coverage.filesScanned, 4)
  assert.equal(explicit.calls.total, 4)
  assert.equal(explicit.coverage.hookEvidenceFiles, 0)

  fs.writeFileSync(manifest, '[]')
  const empty = await analyzeHistory({ ...f, manifest })
  assert.equal(empty.coverage.filesScanned, 0)
  assert.equal(empty.calls.total, 0)
})

test('uses one copy per session and retains the larger transcript', async (t) => {
  const f = fixture(t)
  const rows = [setting('aether:lead'), prompt(1), assistant(2, [block('first')])]
  write(path.join(f.dir, 'a'), 'duplicate-id', rows)
  write(path.join(f.dir, 'b'), 'duplicate-id', [...rows, assistant(3, [block('second')])])
  const r = await analyzeHistory(f)
  assert.equal(r.coverage.duplicateFiles, 1)
  assert.equal(r.coverage.filesScanned, 1)
  assert.equal(r.calls.total, 2)
  assert.equal(r.turns.total, 1)
})

test('counts thresholds on whole-turn prefixes and only measures in-window crossings and excess', async (t) => {
  const f = fixture(t)
  const rows = [setting('aether:lead', -20), prompt(-15)]
  for (let i = 0; i < 23; i++) rows.push(assistant(i - 7, [block('read-' + i)]))
  rows.push(notice(17), result(18, 'read-22'), record('assistant', 19, { message: { model: 'claude-fable-5', content: [block('delegate', 'Agent', { prompt: SECRET })] } }))
  rows.push(assistant(20, [{ type: 'text', text: SECRET }]))
  rows.push(record('attachment', 21, { attachment: { type: 'queued_command', commandMode: 'prompt', prompt: SECRET } }))
  rows.push(prompt(86_401), assistant(86_402, [block('out-of-range')]))
  write(f.dir, 'thresholds', rows)
  const r = await analyzeHistory(f)
  assert.equal(r.turns.total, 1)
  assert.equal(r.turns.ownerPrompts, 0)
  assert.equal(r.turns.queuedPrompts, 1)
  assert.equal(r.turns.partial, 1)
  assert.equal(r.calls.total, 17)
  assert.equal(r.calls.direct, 16)
  assert.equal(r.calls.byModel.fable, 1)
  const expected = {
    5: { turnsReaching: 1, turnsExceeding: 1, inWindowCrossings: 0, excessCalls: 16 },
    8: { turnsReaching: 1, turnsExceeding: 1, inWindowCrossings: 1, excessCalls: 15 },
    10: { turnsReaching: 1, turnsExceeding: 1, inWindowCrossings: 1, excessCalls: 13 },
    15: { turnsReaching: 1, turnsExceeding: 1, inWindowCrossings: 1, excessCalls: 8 },
    20: { turnsReaching: 1, turnsExceeding: 1, inWindowCrossings: 1, excessCalls: 3 },
  }
  assert.deepEqual(r.sensitivity.directCalls, expected)
  assert.deepEqual(r.sensitivity.sourceReadsAndEdits, expected)
  assert.equal(r.sensitivity.currentBudgetApproximation.inWindowCrossings, 1)
  assert.equal(r.sensitivity.currentBudgetApproximation.excessCalls, 13)
  assert.deepEqual(r.warnings.directBudget, {
    events: 1, turns: 1, followedByDirect: 0, followedByOrchestration: 1, followedByText: 1, withoutObservedResponse: 0,
  })
  assert.deepEqual(r.responses, { textMessages: 1, turnsWithText: 1 })
})

test('recognizes notices embedded in tool-result reminders and honors the end date', async (t) => {
  const f = fixture(t)
  write(f.dir, 'notices', [
    setting('aether:lead'), prompt(1),
    assistant(2, [block('earlier')]),
    { ...result(3, 'earlier'), message: { content: [
      { type: 'tool_result', tool_use_id: 'earlier', content: [{ type: 'text', text: SECRET }] },
      { type: 'text', text: '<system-reminder>PostToolUse:Read hook additional context: ' + NOTICE + '</system-reminder>' },
    ] } },
    notice(4),
    assistant(86_400, [block('exclusive', 'Agent')]),
  ])
  const r = await analyzeHistory(f)
  assert.equal(r.turns.partial, 1)
  assert.equal(r.calls.total, 1)
  assert.equal(r.warnings.directBudget.turns, 1)
  assert.equal(r.warnings.directBudget.events, 2)
  assert.equal(r.warnings.directBudget.withoutObservedResponse, 1)
})

test('classifies file, shell, testing, orchestration, and ambiguous calls without their input', () => {
  const cases = [
    ['read', 'Read', { file_path: 'plugin/core.js' }],
    ['edit', 'Edit', { file_path: 'tests/core.test.js' }],
    ['document', 'Write', { file_path: 'specs/002-topic/tasks.md' }],
    ['document', 'Bash', { command: 'sed -n "1,60p" docs/guide/file.md' }],
    ['script', 'Bash', { command: 'cat > /tmp/local-eval.py <<EOF\nprint("private")\nEOF' }, 'temporary'],
    ['script', 'Bash', { command: 'python3 /tmp/local-eval.py' }, 'temporary'],
    ['script', 'Bash', { command: 'node /home/anon/.claude/projects/scratchpad/compute.js > /tmp/result.txt' }, 'temporary'],
    ['script', 'Write', { file_path: '/home/anon/.claude/projects/scratchpad/compute.js' }, 'temporary'],
    ['script', 'Bash', { command: 'cat > /home/anon/.claude/projects/scratchpad/compute.js <<EOF\nblank\nEOF' }, 'temporary'],
    ['read', 'Bash', { command: 'cat plugins/core.js > /tmp/preview.log' }],
    ['read', 'Bash', { command: 'head plugins/core.js > "$output"' }],
    ['test', 'Bash', { command: 'npm test > /dev/null' }],
    ['script', 'Bash', { command: 'node scripts/report.js' }, 'repository'],
    ['script', 'Bash', { command: 'node -e "console.log(3)"' }, 'inline'],
    ['test', 'Bash', { command: 'npm run test:unit && node --test tests/core.test.js' }],
    ['test', 'Bash', { command: 'python3 -m pytest tests/core.py' }],
    ['orchestration', 'Bash', { command: 'node plugins/aether/bin/aether-delegate verdict' }],
    ['orchestration', 'Agent', { prompt: SECRET }],
    ['edit', 'Bash', { command: 'tee plugins/core.js < /dev/null' }],
    ['read', 'Bash', { command: 'rg private plugins/' }],
    ['other', 'Bash', { command: 'make build' }],
    ['uncertain', 'Bash', { command: 'secret-enterprise-program workspace' }],
    ['uncertain', 'mcp__secret__verb', {}],
  ]
  for (const [category, name, input, scriptScope = null] of cases) {
    const activity = classifyCall({ name, input }, WORKSPACE)
    assert.equal(activity.category, category, JSON.stringify(input))
    assert.equal(activity.scriptScope, scriptScope, JSON.stringify(input))
    assert.doesNotMatch(JSON.stringify(activity), /PRIVATE|private|secret|core\.js|aether-delegate/)
  }
})

test('samples deterministically, keeps strata and turns labels into aggregate counts', async (t) => {
  const f = fixture(t)
  const file = write(f.dir, 'sample-private-id', [
    setting('aether:lead'), prompt(1),
    assistant(2, [block('read-1'), block('read-2'), block('read-3')]),
    assistant(3, [block('doc-1', 'Read', { file_path: 'docs/secret.md' })]),
    notice(4), assistant(5, [block('write-1', 'Edit', { file_path: 'test/file.js' })]),
  ])
  const size = fs.statSync(file).size
  const options = { ...f, samplePerStratum: 1 }
  const a = await analyzeHistory(options)
  const b = await analyzeHistory(options)
  assert.deepEqual(a, b)
  assert.equal(fs.statSync(file).size, size)
  assert.deepEqual(a.sample.populations, { 'warned/document': 1, 'warned/edit': 1, 'warned/read': 3 })
  assert.equal(a.sample.rows.length, 3)
  const raw = JSON.stringify(a)
  assert.doesNotMatch(raw, /PRIVATE|secret|sample-private-id|read-[123]|doc-1|write-1|file\.js/)
  const labels = path.join(f.root, 'labels.json')
  fs.writeFileSync(labels, JSON.stringify({ rows: [
    { sample: 1, category: 'document', delegability: 'lead', note: SECRET },
    { sample: 2, category: 'uncertain', delegability: 'uncertain' },
    { sample: 3, category: 'read', delegability: 'delegable' },
  ] }))
  const output = cli(f.dir, ['--sample-per-stratum', '1', '--labels', labels])
  assert.equal(output.status, 0, output.stderr)
  const r = JSON.parse(output.stdout)
  assert.equal(r.sample, undefined)
  assert.equal(r.calibration.categoryAgreement, 2)
  assert.equal(r.calibration.confusion.edit.uncertain, 1)
  assert.deepEqual(r.calibration.delegability, { delegable: 1, lead: 1, uncertain: 1 })
  assert.doesNotMatch(output.stdout, /PRIVATE|labels\.json|sample-private-id/)
})

test('drops oversized records, preserves following lines and keeps failures redacted', async (t) => {
  const f = fixture(t)
  write(f.dir, 'oversize', [setting('aether:lead'), prompt(1), SECRET.repeat(900_000), assistant(2, [block('kept')])])
  const r = await analyzeHistory(f)
  assert.equal(r.quality.oversizedLines, 1)
  assert.equal(r.calls.total, 1)
  const invalid = cli(path.join(f.root, SECRET))
  assert.equal(invalid.status, 2)
  assert.doesNotMatch(invalid.stderr, /PRIVATE|oversize/)
  assert.equal(cli(f.dir, ['--labels', SECRET]).status, 2)
  await assert.rejects(analyzeHistory({ ...f, from: '2026-02-31T00:00:00Z' }), /ISO interval/)
})

test('coordination tools and web research are classified, other unknown names stay uncertain', async (t) => {
  const coordination = ['ToolSearch', 'SendUserFile', 'Monitor', 'ReadNotifications', 'ListAgents', 'SendFeedback', 'CronCreate', 'CronDelete', 'CronList', 'PushNotification', 'RemoteTrigger']
  for (const name of coordination) {
    assert.deepEqual(classifyCall({ name, input: { secret: SECRET } }, WORKSPACE), {
      category: 'orchestration', tool: 'native-coordination', command: 'coordination', target: 'unknown', action: 'control', scriptScope: null,
    }, name)
  }
  assert.deepEqual(classifyCall({ name: 'WebSearch', input: { query: SECRET } }, WORKSPACE), {
    category: 'read', tool: 'native-web', command: 'search', target: 'external', action: 'read', scriptScope: null,
  })
  assert.deepEqual(classifyCall({ name: 'WebFetch', input: { url: SECRET } }, WORKSPACE), {
    category: 'read', tool: 'native-web', command: 'fetch', target: 'external', action: 'read', scriptScope: null,
  })
  for (const name of ['mcp__server__tool', 'ArtifactCreate', 'ArtifactEdit', 'ReadMcpResource', 'ReadMcpResourceTool', 'SomeNewTool']) {
    assert.equal(classifyCall({ name, input: {} }, WORKSPACE).category, 'uncertain', name)
  }

  // External research is a read but it does not count against the source-read budget.
  const f = fixture(t)
  const searches = [setting('aether:lead'), prompt(1)]
  for (let i = 0; i < 12; i++) searches.push(assistant(i + 2, [block('web-' + i, 'WebSearch', { query: SECRET })]))
  write(f.dir, 'research', searches)
  const r = await analyzeHistory(f)
  assert.equal(r.calls.total, 12)
  assert.equal(r.calls.byCategory.read, 12)
  assert.equal(r.sensitivity.directCalls[5].turnsReaching, 1)
  assert.equal(r.sensitivity.sourceReadsAndEdits[5].turnsReaching, 0)
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE|SECRET|PRIVATE-CONTENT|web-\d/)
})
