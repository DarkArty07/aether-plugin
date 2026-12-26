'use strict'

// Contracts of the approval receipt (spec 074 R3, plan §6, task 6).

const { PLUGIN, tempDir, makeRepo, runBin } = require('./helpers.js')
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const approval = require(path.join(PLUGIN, 'lib', 'approval.js'))
const autonomy = require(path.join(PLUGIN, 'lib', 'autonomy.js'))
const { decide, decideBash } = require(path.join(PLUGIN, 'lib', 'guard.js'))
const claudePort = require(path.join(PLUGIN, 'lib', 'host', 'claude.js'))

const SESSION = 'sess-approval-1'
const PROPOSED = Date.parse('2026-12-25T10:00:00.000Z')
const BEFORE = '2026-12-25T09:00:00.000Z'
const AFTER = '2026-12-25T10:05:00.000Z'

const PROPOSAL = [
  '# Propuesta',
  '## Intención', '«hazlo y trabaja por horas»',
  '## Criterios', '- npm run check en verde',
  '## Recursos', '- 3 h, US$ 7',
  '## Ruta', 'spec y plan',
  '## Supuestos', '- ninguno',
  '## Qué esperará de ti', 'nada',
  '## Costo y tiempo estimados', 'US$ 5, 2 h',
  '',
].join('\n')

// Each host's transcript: where it lives, how the owner speaks in it and how the model or the system do.
const FORMATS = {
  claude: {
    file: (home) => path.join(home, 'claude', 'projects', 'p', `${SESSION}.jsonl`),
    owner: (text, time) => ({ type: 'user', timestamp: time, origin: { kind: 'human' }, message: { role: 'user', content: text } }),
    model: (text, time) => ({ type: 'assistant', timestamp: time, message: { role: 'assistant', content: [{ type: 'text', text }] } }),
    system: (text, time) => ({ type: 'user', timestamp: time, toolUseResult: {}, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: text }] } }),
  },
  agy: {
    file: (home) => path.join(home, 'agy', 'brain', SESSION, '.system_generated', 'logs', 'transcript.jsonl'),
    owner: (text, time) => ({ source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: time, content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>` }),
    model: (text, time) => ({ source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: time, status: 'DONE', content: text }),
    system: (text, time) => ({ source: 'SYSTEM', type: 'USER_INPUT', created_at: time, content: text }),
  },
  codex: {
    file: (home) => path.join(home, 'codex', 'sessions', '2026', '12', '25', `rollout-${SESSION}.jsonl`),
    owner: (text, time) => ({ type: 'response_item', timestamp: time, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } }),
    model: (text, time) => ({ type: 'response_item', timestamp: time, payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } }),
    system: (text, time) => ({ type: 'response_item', timestamp: time, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `<subagent_notification>\n${text}\n</subagent_notification>` }] } }),
  },
}

const port = (format, extra = {}) => ({ ...claudePort, id: 'toy', productName: 'Toy', nativePlanApproval: false, transcriptHarness: format, ...extra })

function fixture(t, format = 'claude', content = PROPOSAL) {
  const repo = makeRepo(t)
  const home = tempDir(t, 'aether-approval-home-')
  const env = { HOME: home, CLAUDE_CONFIG_DIR: path.join(home, 'claude'), AGY_APP_DATA_DIR: path.join(home, 'agy'), CODEX_HOME: path.join(home, 'codex') }
  const file = path.join(repo.dir, 'proposal.md')
  fs.writeFileSync(file, content)
  const kind = FORMATS[format]
  const transcript = kind.file(home)
  fs.mkdirSync(path.dirname(transcript), { recursive: true })
  const lines = [kind.owner('haz la propuesta', BEFORE)]
  const write = () => fs.writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  write()
  const say = (who, text, time = AFTER) => { lines.push(kind[who](text, time)); write() }
  const propose = () => approval.propose(file, SESSION, { cwd: repo.dir, now: PROPOSED })
  const approve = (code, quote = `apruebo ${code}`) => approval.approve({ code, quote, session: SESSION }, { cwd: repo.dir, env, host: port(format) })
  const start = (code, extra = {}) => autonomy.start(repo.dir, { quote: `apruebo ${code}`, session: SESSION, proposal: code, ...extra }, { env, host: port(format), dataDir: path.join(home, 'data'), redeem: approval.redeem })
  return { repo, home, env, file, say, propose, approve, start }
}

for (const format of Object.keys(FORMATS)) {
  test(`${format}: an approval after the proposal opens the run, with the ceilings of the approved file, once`, (t) => {
    const f = fixture(t, format)
    const proposed = f.propose()
    assert.match(proposed.code, /^P-[0-9A-F]{6}$/)
    f.say('owner', `Sí, apruebo ${proposed.code}`)
    const res = f.start(proposed.code)
    assert.equal(res.ok, true, res.reason)
    assert.deepEqual([res.run.ceilings.hours, res.run.ceilings.usd], [3, 7])
    assert.deepEqual([res.run.proposal.code, res.run.proposal.route], [proposed.code, 'spec'])
    assert.equal(res.run.quoteTime, AFTER)
    autonomy.end(f.repo.dir, 'done', { session: SESSION, env: f.env, dataDir: path.join(f.home, 'data') })
    assert.match(f.start(proposed.code).reason, /already used/)
    assert.match(f.approve(proposed.code).reason, /already used/)
    assert.match(f.propose().reason, /already used/)
  })

  const refusals = [
    ['no message', () => {}, /not in the owner's messages/],
    ['a message earlier than the proposal', (f, code) => f.say('owner', `apruebo ${code}`, BEFORE), /not later than the proposal/],
    ['the model wrote it', (f, code) => f.say('model', `apruebo ${code}`), /not in the owner's messages/],
    ['the system wrote it', (f, code) => f.say('system', `apruebo ${code}`), /not in the owner's messages/],
    ['it is negated', (f, code) => f.say('owner', `todavía no apruebo ${code}`), /negated/],
    ['it is a question', (f, code) => f.say('owner', `¿si apruebo ${code} empiezas hoy?`), /question/],
    ['the code is only a prefix of what was written', (f, code) => f.say('owner', `apruebo ${code}9`), /without approving/],
    ['the file changed', (f, code) => { f.say('owner', `apruebo ${code}`); fs.appendFileSync(f.file, 'otra cosa\n') }, /changed or is gone/],
    ['the file is gone', (f, code) => { f.say('owner', `apruebo ${code}`); fs.rmSync(f.file) }, /changed or is gone/],
  ]
  for (const [name, act, reason] of refusals) {
    test(`${format}: refused when ${name}`, (t) => {
      const f = fixture(t, format)
      const { code } = f.propose()
      act(f, code)
      const res = f.approve(code)
      assert.equal(res.ok, false)
      assert.match(res.reason, reason)
    })
  }
}

test('a quote without the code, a rejection, an unknown code and another session are refused', (t) => {
  const f = fixture(t)
  const { code } = f.propose()
  f.say('owner', `rechazo ${code}, no sigas`)
  assert.match(f.approve(code, 'haz la propuesta').reason, /with the code/)
  assert.match(f.approve(code, `rechazo ${code}`).reason, /without approving it/)
  assert.match(f.approve('P-000000').reason, /no proposal with code/)
  const other = approval.approve({ code, quote: `apruebo ${code}`, session: 'other' }, { cwd: f.repo.dir, env: f.env, host: port('claude') })
  assert.match(other.reason, /another session/)
})

test('a change to the proposal is another code, and the old approval does not carry over', (t) => {
  const f = fixture(t)
  const first = f.propose().code
  f.say('owner', `apruebo ${first}`)
  fs.appendFileSync(f.file, '- y algo más\n')
  const second = f.propose().code
  assert.notEqual(second, first)
  assert.equal(f.approve(second, `apruebo ${first}`).ok, false)
  assert.equal(f.approve(second).ok, false)
})

test('a proposal needs every section, one route and readable ceilings', (t) => {
  const f = fixture(t)
  const tryWith = (content) => { fs.writeFileSync(f.file, content); return f.propose() }
  assert.match(tryWith(PROPOSAL.replace('## Supuestos\n- ninguno\n', '')).reason, /Supuestos/)
  assert.match(tryWith(PROPOSAL.replace('nada', '')).reason, /Qué esperará de ti/)
  assert.match(tryWith(PROPOSAL.replace('spec y plan', 'ya veremos')).reason, /exactly one of/)
  assert.match(tryWith(PROPOSAL.replace('spec y plan', 'sin diseño o diseño breve')).reason, /exactly one of/)
  assert.match(tryWith(PROPOSAL.replace('3 h, US$ 7', 'los de siempre')).reason, /ceilings cannot be read/)
  const labels = ['**Intención**: x', '**Criterios:** y', 'Recursos: 2 h, US$ 4', 'Ruta: diseño breve', '**Supuestos**', 'z', 'Qué esperará de ti: nada', '**Costo y tiempo estimados**: poco'].join('\n')
  const read = tryWith(labels)
  assert.deepEqual([read.ok, read.route, read.ceilings], [true, 'short', { hours: 2, usd: 4 }])
})

test('without plan approval a start needs the receipt, and its ceilings cannot be raised by flags', (t) => {
  const f = fixture(t, 'agy')
  const { code } = f.propose()
  f.say('owner', `apruebo ${code} y trabaja por horas`)
  const bare = autonomy.start(f.repo.dir, { quote: 'trabaja por horas', session: SESSION }, { env: f.env, host: port('agy') })
  assert.match(bare.reason, /has no plan approval to verify/)
  assert.match(f.start(code, { hours: 40 }).reason, /leave out --hours/)
  assert.equal(autonomy.openRuns(f.repo.dir).length, 0)
  assert.equal(f.start(code).ok, true, 'a refused start does not spend the code')
})

test('permission: an approve or an open run lets a session launch a swarm, and nothing else does', (t) => {
  const f = fixture(t, 'codex')
  const { code } = f.propose()
  assert.equal(approval.permission(f.repo.dir, SESSION), null)
  f.say('owner', `apruebo ${code}`)
  assert.equal(f.approve(code).ok, true)
  assert.deepEqual(approval.permission(f.repo.dir, SESSION), { kind: 'receipt', code, route: 'spec' })
  assert.equal(approval.permission(f.repo.dir, 'other'), null)
  fs.appendFileSync(f.file, 'cambio\n')
  assert.equal(approval.permission(f.repo.dir, SESSION), null)
  const again = f.propose().code
  f.say('owner', `apruebo ${again}`)
  const started = f.start(again)
  assert.deepEqual(approval.permission(f.repo.dir, SESSION), { kind: 'run', id: started.run.id, route: 'spec' })
})

test('interactive Claude Code keeps plan mode: a receipt neither replaces ExitPlanMode nor is accepted by start', (t) => {
  const f = fixture(t)
  const { code } = f.propose()
  f.say('owner', `apruebo ${code} y trabaja por horas`)
  const data = path.join(f.home, 'data')
  fs.mkdirSync(path.join(data, 'sessions'), { recursive: true })
  fs.writeFileSync(path.join(data, 'sessions', `${SESSION}.json`), '{}')
  const opts = { env: f.env, configDir: f.env.CLAUDE_CONFIG_DIR, dataDir: data, host: claudePort, redeem: approval.redeem }
  const withProposal = autonomy.start(f.repo.dir, { quote: `apruebo ${code}`, session: SESSION, proposal: code }, opts)
  assert.match(withProposal.reason, /approves in plan mode/)
  const plain = autonomy.start(f.repo.dir, { quote: 'trabaja por horas', session: SESSION }, opts)
  assert.match(plain.reason, /ExitPlanMode/)
  assert.equal(autonomy.openRuns(f.repo.dir).length, 0)
})

// The actual bins run in separate processes, as they do in Claude's Bash tool and the Agent hook.
function headlessLead(t, { saved = true } = {}) {
  const f = fixture(t)
  const data = path.join(f.home, 'data')
  const env = { ...f.env, AETHER_DATA_DIR: data, CLAUDE_CODE_SESSION_ID: SESSION }
  const transcript = FORMATS.claude.file(f.home)
  const mark = (id = SESSION) => require('../plugins/aether/lib/session.js').markSession(data, id, Date.now(), {
    repo: f.repo.dir, delegate: { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } },
  })
  mark()
  const say = (who, text, time = new Date(Date.now() + 1000).toISOString(), entrypoint = 'sdk-cli') =>
    fs.appendFileSync(transcript, JSON.stringify({ ...FORMATS.claude[who](text, time), entrypoint }) + '\n')
  fs.rmSync(transcript)
  if (saved) say('owner', 'trabaja por horas', BEFORE)
  const cli = (...args) => runBin(path.join(PLUGIN, 'bin', 'aether-autonomy'), args, f.repo.dir, env)
  const begin = (task, { edits = true, session = SESSION, cwd = f.repo.dir } = {}) => {
    const input = path.join(f.home, 'event.json')
    const prompt = `AETHER-TASK: ${task}\n${edits ? 'AETHER-OWNS: src/**\nAETHER-TESTS: node --test\nEdit.' : 'Inspect.'}`
    fs.writeFileSync(input, JSON.stringify({ subagent_type: 'general-purpose', prompt }))
    const result = runBin(path.join(PLUGIN, 'bin', 'aether-delegate'), ['begin', '--session', session, '--input', input], cwd, env)
    assert.equal(result.status, 0, result.stdout + result.stderr)
    return result.json
  }
  return { ...f, cli, begin, mark, say }
}

test('#434: a rejected start without session persistence blocks editing delegates before a proposal exists', (t) => {
  const f = headlessLead(t, { saved: false })
  const refused = f.cli('start', '--quote', 'trabaja por horas')
  assert.equal(refused.status, 2)
  assert.match(refused.json.reason, /no transcript.*propose/)
  const blocked = f.begin('blocked')
  assert.deepEqual([blocked.kind, blocked.stop, blocked.args, blocked.external], ['refused', 'approval', null, null])
  assert.match(blocked.deny, /owner approval/)
  assert.equal(f.begin('inspect', { edits: false }).kind, 'first')
  f.mark('another-lead')
  assert.equal(f.begin('other', { session: 'another-lead' }).kind, 'first')
  const proposed = f.cli('propose', 'proposal.md')
  assert.equal(proposed.status, 0)
  const { code, answer } = proposed.json.proposed
  assert.match(proposed.stderr, new RegExp(`Para aprobar responde: apruebo ${code}`))
  assert.equal(f.cli('start', '--proposal', code, '--quote', answer).status, 2)
  assert.deepEqual(f.cli('status').json, { open: false })
})

test('#434: a saved headless Lead waits for the owner, opens once at the proposed ceilings and lifts the hold', (t) => {
  const f = headlessLead(t)
  const { code, answer } = f.cli('propose', 'proposal.md').json.proposed
  const start = (...args) => f.cli('start', '--proposal', code, '--quote', answer, ...args)
  assert.equal(start().status, 2)
  f.mark() // A refreshed marker preserves the hold on this turn, including from another worktree.
  const wt = path.join(f.home, 'linked')
  f.repo.git('worktree', 'add', '-q', '-b', 'feature/y', wt)
  assert.equal(f.begin('pending', { cwd: wt }).stop, 'approval')
  f.say('owner', answer, BEFORE)
  f.say('system', answer)
  f.say('model', answer)
  assert.equal(start().status, 2)
  f.say('owner', `no ${answer}`)
  assert.equal(start().status, 2)
  assert.deepEqual(f.cli('status').json, { open: false })
  assert.equal(f.begin('unapproved').stop, 'approval')
  f.say('owner', answer)
  assert.equal(start('--hours', '40').status, 2)
  const started = start()
  assert.equal(started.status, 0, started.stdout)
  assert.deepEqual([started.json.started.ceilings.hours, started.json.started.ceilings.usd], [3, 7])
  assert.equal(f.begin('approved').kind, 'first')
  assert.equal(f.cli('end', '--outcome', 'done').status, 0)
  assert.equal(f.begin('outside-run').kind, 'first')
  assert.match(start().json.reason, /already used/)
})

test('#434: a mixed Claude transcript cannot use a headless receipt to skip ExitPlanMode', (t) => {
  const f = headlessLead(t)
  const { code, answer } = f.cli('propose', 'proposal.md').json.proposed
  f.say('owner', answer, undefined, 'cli')
  assert.match(f.cli('start', '--proposal', code, '--quote', answer).json.reason, /approves in plan mode/)
  assert.match(f.cli('start', '--quote', 'trabaja por horas').json.reason, /ExitPlanMode/)
})

test('#434: a proposal by itself does not block unrelated work in an interactive session', (t) => {
  const f = headlessLead(t, { saved: false })
  f.say('owner', 'hazme una propuesta', BEFORE, 'cli')
  assert.equal(f.cli('propose', 'proposal.md').status, 0)
  assert.equal(f.begin('unrelated').kind, 'first')
})

test('#434: only another owner turn lifts a refused start for unrelated work, without approving a run', (t) => {
  const f = headlessLead(t)
  const { code, answer } = f.cli('propose', 'proposal.md').json.proposed
  assert.equal(f.cli('start', '--quote', 'trabaja por horas').status, 2)
  f.say('model', answer)
  f.say('system', 'cancelled')
  assert.equal(f.begin('same-turn').stop, 'approval')
  f.say('owner', 'Cancela la propuesta. Ahora corrige una errata.')
  assert.equal(f.begin('new-turn').kind, 'first')
  assert.equal(f.cli('start', '--proposal', code, '--quote', answer).status, 2)
  assert.deepEqual(f.cli('status').json, { open: false })
})

test('#434: a verified standalone approval releases a same-turn hold without opening a run', (t) => {
  const f = headlessLead(t)
  const { code, answer } = f.cli('propose', 'proposal.md').json.proposed
  f.say('owner', answer)
  assert.equal(f.cli('start', '--quote', 'trabaja por horas').status, 2)
  assert.equal(f.begin('before').stop, 'approval')
  assert.equal(f.cli('approve', '--proposal', code, '--quote', answer).status, 0)
  assert.equal(f.begin('after').kind, 'first')
  assert.deepEqual(f.cli('status').json, { open: false })
})

test('the guard refuses every other writer of proposals.jsonl', (t) => {
  const repo = makeRepo(t)
  const target = path.join(repo.dir, '.aether', 'autonomy', 'proposals.jsonl')
  for (const tool_name of ['Write', 'Edit']) {
    const res = decide({ tool_name, tool_input: { file_path: target }, cwd: repo.dir, session_id: SESSION, agent_type: 'aether:lead' })
    assert.match(res.reason, /written only by aether-autonomy/)
  }
  for (const command of [
    'echo x >> .aether/autonomy/proposals.jsonl',
    'cd .aether/autonomy && echo x >> proposals.jsonl',
    'rm .aether/autonomy/proposals.jsonl',
    'sed -i s/a/b/ .aether/autonomy/proposals.jsonl',
  ]) {
    const res = decideBash({ tool_name: 'Bash', tool_input: { command }, cwd: repo.dir, session_id: SESSION, agent_type: 'aether:lead' }, { ...process.env })
    assert.match(res && res.reason, /written only by aether-autonomy/, command)
  }
})

test('bins: propose, approve and start on a host without plan approval, end to end', (t) => {
  const root = tempDir(t, 'aether-approval-plugin-')
  const plugin = path.join(root, 'plugin')
  fs.cpSync(PLUGIN, plugin, { recursive: true })
  fs.writeFileSync(path.join(plugin, 'host.json'), JSON.stringify({ id: 'toy' }))
  fs.writeFileSync(path.join(plugin, 'lib', 'host', 'toy.js'), "module.exports = { ...require('./claude.js'), id: 'toy', productName: 'Toy', nativePlanApproval: false, transcriptHarness: 'agy' }\n")
  const f = fixture(t, 'agy')
  const bin = path.join(plugin, 'bin', 'aether-autonomy')
  const env = { ...f.env, AETHER_DATA_DIR: path.join(root, 'data'), AGY_SESSION_ID: SESSION }
  const cli = (...args) => runBin(bin, args, f.repo.dir, env)

  const proposed = cli('propose', 'proposal.md')
  assert.equal(proposed.status, 0, proposed.stdout)
  const { code } = proposed.json.proposed
  assert.match(proposed.stderr, new RegExp(`Para aprobar responde: apruebo ${code}`))

  const early = cli('start', '--proposal', code, '--quote', `apruebo ${code}`)
  assert.equal(early.status, 2, early.stdout)
  assert.equal(cli('start', '--quote', 'haz la propuesta').status, 2)

  f.say('owner', `apruebo ${code}`, new Date(Date.now() + 60000).toISOString())
  const started = cli('start', '--proposal', code, '--quote', `apruebo ${code}`)
  assert.equal(started.status, 0, started.stdout)
  assert.deepEqual([started.json.started.ceilings.hours, started.json.started.ceilings.usd], [3, 7])
  const again = cli('approve', '--proposal', code, '--quote', `apruebo ${code}`)
  assert.equal(again.status, 2)
  assert.match(again.json.reason, /already used/)
})
