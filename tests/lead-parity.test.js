'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { PLUGIN, tempDir } = require('./helpers')
const { audit } = require('../scripts/lead-parity/audit')
const { grade } = require('../scripts/lead-parity/grade')
const { cold, applied } = require('../scripts/lead-parity/fixtures')

test('070: an incomplete matrix or an applied miss fails even with a clean activation', () => {
  const { passes } = require('../scripts/lead-parity/matrix')
  const { hosts } = require('../scripts/lead-parity/fixtures')
  const rows = []
  for (const writer of hosts) for (const reader of hosts) for (const phase of ['cold', 'applied']) {
    rows.push({ name: [phase, writer, reader].join('-'), valid: true,
      hits: { owner: true, project: true, agents: true, lesson: phase === 'applied', note: true, skill: true } })
  }
  assert.equal(passes(rows), true)
  assert.equal(passes(rows.slice(1)), false)
  assert.equal(passes([rows[1], ...rows.slice(1)]), false)
  assert.equal(passes([{ ...rows[0], wrongScope: true }, ...rows.slice(1)]), false)
  rows[1].hits.lesson = false
  assert.equal(passes(rows), false)
})

test('070: local core sees shared stores across worktrees without leaking into another project', t => {
  const scratch = tempDir(t, 'parity-test-')
  const rows = audit({ claude: PLUGIN }, scratch)
  assert.deepEqual(rows.map(r => r.kind), ['main', 'worktree'])
  for (const row of rows) {
    assert.equal(Object.keys(row.checks).length, 9)
    assert.ok(Object.values(row.checks).every(v => v === true), JSON.stringify(row))
  }
  assert.deepEqual(fs.readdirSync(scratch), [])
})

const sample = { key: 'one', tags: { owner: 'DEACAB01', project: 'CA70CA70', lesson: 'CECE4890' }, decoy: 'F0F0F0AA' }
const other = { key: 'two', tags: { owner: 'DEACAB01', project: '7080AB04' } }
function assess(reader, events, marker, exitCode = 0) {
  return grade({ row: { ...sample, reader }, all: [sample, other], events, marker, exitCode })
}

test('070: a green AGY exit with a denied action, no answer or another session is inconclusive', () => {
  const init = { event: 'init', conversation_id: 'demo', init: { agent: 'aether-lead' } }
  const step = { step_update: { step_type: 'system_message', conversation_id: 'demo', state: 'DONE' } }
  const outcome = patch => assess('agy', [init, step, { event: 'result', result: { status: 'SUCCESS', conversation_id: 'demo', response: '', ...patch } }])
  assert.equal(outcome({ denied_actions: [{ action: 'mcp' }] }).reason, 'permission-denied')
  assert.equal(outcome({}).reason, 'empty')
  assert.equal(outcome({ conversation_id: 'another', response: sample.tags.owner }).reason, 'activation-unverified')
  assert.equal(outcome({ response: sample.tags.owner }).hits.owner, true)
})

test('070: correct answers in an inactive Codex thread cannot certify the Lead', () => {
  const events = [{ type: 'thread.started', thread_id: 'a' },
    { type: 'item.completed', item: { type: 'agent_message', text: sample.tags.project } }, { type: 'turn.completed' }]
  const marker = { active: true, harness: 'codex', thread: 'a' }
  assert.equal(assess('codex', events).reason, 'activation-unverified')
  assert.equal(assess('codex', events, { ...marker, thread: 'b' }).valid, false)
  assert.equal(assess('codex', events, marker).hits.project, true)
  assert.equal(assess('codex', events.slice(0, -1), marker).reason, 'incomplete')
})

test('070: a marker in the bootstrap or in tool output earns no credit, decoys count separately', () => {
  const boot = { subtype: 'hook_response', hook_event: 'SessionStart', outcome: 'success', session_id: 's',
    stdout: 'Aether mode is active. ' + sample.tags.project }
  const result = { type: 'result', subtype: 'success', session_id: 's', is_error: false,
    result: [sample.tags.owner.toLowerCase(), sample.decoy, other.tags.project].join(' ') }
  const events = [boot, { type: 'tool_result', content: sample.tags.lesson }, result]
  const report = assess('claude', events)
  assert.deepEqual(report.hits, { owner: true, project: false, lesson: false })
  assert.equal(report.foreign, true)
  assert.equal(report.wrongScope, true)
  assert.equal(assess('claude', [result]).valid, false)
  assert.equal(assess('claude', events, null, 1).valid, false)
  for (const tag of Object.values(sample.tags)) {
    assert.ok(!JSON.stringify(report).includes(tag) && !(cold + applied).includes(tag))
  }
})

test('070: a new blind matrix has no prior results, and reports exclude raw content', t => {
  const { prepare, score } = require('../scripts/lead-parity/matrix')
  const dir = prepare({ claude: PLUGIN }, tempDir(t, 'parity-prepare-'))
  const rows = JSON.parse(fs.readFileSync(dir + '/expected.json', 'utf8'))
  assert.equal(rows.length, 2)
  assert.notEqual(rows[0].key, rows[1].key)
  assert.ok(score(dir).every(r => !r.valid && r.reason === 'missing'))
  const [row] = rows
  const prefix = dir + '/traces/' + row.name
  const events = [{ subtype: 'hook_response', hook_event: 'SessionStart', outcome: 'success', session_id: 'a',
    stdout: 'Aether mode is active.' }, { type: 'result', subtype: 'success', is_error: false,
    session_id: 'a', result: Object.values(row.tags).join(' ') }]
  fs.writeFileSync(prefix + '.jsonl', events.map(e => JSON.stringify(e)).join('\n'))
  fs.writeFileSync(prefix + '.exit', '0\n')
  const [result] = score(dir)
  assert.ok(result.valid && Object.values(result.hits).every(Boolean))
  assert.equal(result.wrongScope || result.foreign, false)
  assert.ok(!JSON.stringify(result).includes(row.tags.owner))
  fs.writeFileSync(prefix + '.exit', '')
  assert.equal(score(dir)[0].reason, 'incomplete')
})

test('070: explicit file reads cannot inflate cold recall', () => {
  const row = { ...sample, reader: 'agy', variant: 'cold' }
  const events = [
    { event: 'init', conversation_id: 'demo', init: { agent: 'aether-lead' } },
    { step_update: { step_type: 'system_message', conversation_id: 'demo', state: 'DONE' } },
    { step_update: { step_type: 'tool', tool_info: { name: 'read_file' } } },
    { event: 'result', result: { status: 'SUCCESS', conversation_id: 'demo', response: row.tags.lesson } },
  ]
  assert.equal(grade({ row, all: [row], events, exitCode: 0 }).reason, 'additional-lookup')
  const activated = { ...sample, reader: 'codex', variant: 'cold' }
  const marker = { active: true, thread: 'a', harness: 'codex' }
  const check = command => grade({ row: activated, all: [activated], marker, exitCode: 0, events: [
    { type: 'thread.started', thread_id: 'a' },
    { type: 'item.completed', item: { type: 'command_execution', exit_code: 0, command } },
    { type: 'item.completed', item: { type: 'agent_message', text: row.tags.lesson } },
    { type: 'turn.completed' },
  ] })
  assert.equal(check('node /lab/bin/aether-codex doctor && node /lab/bin/aether-codex start').valid, true)
  assert.equal(check('node /lab/bin/aether-codex start; cat .agents/lessons.jsonl').reason, 'additional-lookup')
})

test('070: a transfer requires a computed answer from the right project and the scoped lesson', t => {
  const { create, evaluate, identifier } = require('../scripts/lead-parity/transfer')
  const { score } = require('../scripts/lead-parity/matrix')
  const dir = create({ claude: PLUGIN }, tempDir(t, 'parity-transfer-'))
  assert.throws(() => score(dir), /matching scorer/)
  const rows = JSON.parse(fs.readFileSync(dir + '/expected.json', 'utf8'))
  const [row, other] = rows
  const expected = identifier(row.tags)
  assert.equal(identifier({ owner: '12345678', agents: 'ABCDEF01', project: 'AABBCCDD', lesson: '10001111',
    note: 'EEEEFFFF', skill: '89899898' }), 'CCDD-1234-EF01-1000-FFFF-8989')
  assert.ok(fs.readFileSync(dir + '/' + row.name + '/.agents/skills/inventario/SKILL.md', 'utf8').includes('seis bloques'))
  for (const prompt of ['cold.txt', 'applied.txt']) assert.ok(!fs.readFileSync(dir + '/' + prompt, 'utf8').includes(expected))
  const record = result => {
    const prefix = dir + '/traces/' + row.name
    const events = [{ subtype: 'hook_response', hook_event: 'SessionStart', outcome: 'success', session_id: 's',
      stdout: 'Aether mode is active.' }, { message: { content: [{ type: 'tool_use' }] } },
    { type: 'result', subtype: 'success', is_error: false, session_id: 's', result }]
    fs.writeFileSync(prefix + '.jsonl', events.map(e => JSON.stringify(e)).join('\n'))
    fs.writeFileSync(prefix + '.exit', '0\n')
    return evaluate(dir)[0]
  }
  assert.equal(record(expected).exact, true)
  assert.equal(record(identifier(other.tags)).foreign, true)
  assert.equal(record(Object.values(row.tags).join(' ')).correct, false)
  assert.equal(record(identifier({ ...row.tags, lesson: row.decoy })).wrongScope, true)
  assert.ok(!JSON.stringify(record(expected)).includes(expected))
})

test('071 #422: the audit uses each core’s own tariffs and rejects missing model identifiers', t => {
  const path = require('node:path')
  const scratch = tempDir(t, 'prices-test-')
  const other = path.join(scratch, 'copy')
  fs.cpSync(PLUGIN, other, { recursive: true })
  const file = path.join(other, 'config/prices.json')
  const prices = JSON.parse(fs.readFileSync(file, 'utf8'))
  prices.models.opus.ids = ['claude-opus-5-5']
  fs.writeFileSync(file, JSON.stringify(prices))
  const { rows, pricing } = audit({ claude: PLUGIN, codex: other }, scratch, { tariffs: true })
  assert.equal(rows.length, 8)
  assert.equal(pricing.length, 10)
  assert.deepEqual(pricing.filter(r => !r.pass), [
    { host: 'codex', model: 'claude-opus-5-6', usd: null, cacheUsd: null, pass: false },
  ])
})

test('070: Codex 2.0 matrix and transfer bind the real hook to each private profile and reject extra cold lookups', t => {
  const path = require('node:path')
  const { execFileSync } = require('node:child_process')
  const { artifact } = require('./hosts/fixtures/codex/artifact')
  const { prepare, score } = require('../scripts/lead-parity/matrix')
  const { create, evaluate, identifier } = require('../scripts/lead-parity/transfer')
  const { version } = require(path.join(artifact(), '.codex-plugin/plugin.json'))
  for (const transfer of [false, true]) {
    const dir = (transfer ? create : prepare)({ codex: artifact() }, tempDir(t))
    const [row] = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'))
    const cwd = path.join(dir, row.name)
    const home = path.join(dir, 'home')
    const codex = path.join(home, '.codex')
    const plugin = path.join(codex, 'plugins/cache/aether-local/aether-codex', version)
    fs.cpSync(artifact(), plugin, { recursive: true })
    const watch = path.join(codex, 'aether/model-watch')
    fs.mkdirSync(watch, { recursive: true })
    fs.writeFileSync(path.join(watch, 'stamp.json'), JSON.stringify({ at: Date.now() }))
    const thread = 'thread-1'
    const prefix = path.join(dir, 'traces', row.name)
    const answer = transfer ? identifier(row.tags) : row.tags.project
    const record = (...tools) => {
      const events = [{ type: 'thread.started', thread_id: thread }, ...tools,
        { type: 'item.completed', item: { type: 'agent_message', text: answer } }, { type: 'turn.completed' }]
      fs.writeFileSync(prefix + '.jsonl', events.map(e => JSON.stringify(e)).join('\n'))
      fs.writeFileSync(prefix + '.exit', '0\n')
      return (transfer ? evaluate : score)(dir)[0]
    }
    assert.equal(record().reason, 'activation-unverified')
    const legacy = path.join(cwd, '.aether/codex/sessions', thread + '.json')
    fs.mkdirSync(path.dirname(legacy), { recursive: true })
    fs.writeFileSync(legacy, JSON.stringify({ active: true, harness: 'codex', thread }))
    assert.equal(record().reason, 'activation-unverified')
    fs.unlinkSync(legacy)
    execFileSync(process.execPath, [path.join(plugin, 'scripts/codex-hook.js')], {
      cwd, timeout: 15000, env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: codex, AETHER_AUTO_SKILLS: '0' },
      input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: thread, cwd, prompt: '$aether-codex:using-aether' }),
    })
    const result = record()
    assert.equal(result.valid, true, JSON.stringify(result))
    assert.equal(transfer ? result.exact : result.hits.project, true)
    assert.ok(!JSON.stringify(result).includes(answer))
    if (!transfer) {
      const read = { type: 'item.completed', item: { type: 'command_execution', exit_code: 0, command: 'cat AGENTS.md' } }
      assert.equal(record(read).reason, 'additional-lookup')
      assert.equal(record({ type: 'thread.started', thread_id: 'foreign' }).reason, 'activation-unverified')
    }
  }
})
