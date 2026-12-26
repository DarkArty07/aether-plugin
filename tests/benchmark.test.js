'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDir, PLUGIN } = require('./helpers')
const { plan, defaults, hosts, hash } = require('../scripts/benchmark/plan')
const { usageOf, decode, timing, summarize } = require('../scripts/benchmark/metrics')
const { report, compare, markdown } = require('../scripts/benchmark/report')
const { main } = require('../scripts/benchmark')
const { prepareProfiles, command, attempt, limits, run, invoke, readCampaign } = require('../scripts/benchmark/runner')
const { contracts } = require('../scripts/benchmark/contracts')
const { storage, transfer, lessonKeys } = require('../scripts/benchmark/check')
const { independent, teamFiles } = require('../scripts/benchmark/team')
const { memoryPaths } = require('../plugins/aether/lib/memory')
const { recordLesson } = require('../plugins/aether/lib/lessons')
const { checks } = require('../scripts/lead-eval/functional-checks')
const { fixtures } = require('../scripts/lead-eval/fixtures')

const settings = { profiles: '/nonexistent', roots: { claude: PLUGIN, agy: PLUGIN, codex: PLUGIN } }
const budget = { calls: 12, seconds: 3600, usd: 1 }
const campaign = (manifest = plan()) => ({ plan: manifest,
  packages: Object.fromEntries(hosts.map(h => [h, { cli: '1.2.3' }])),
  rows: manifest.cells.map(c => ({ key: c.key, status: 'pass', wallMs: 5000, receipt: hash(c), observedModel: c.model,
    usage: { output: 50, totalUsd: 1, knownUsd: 1 }, children: false, questions: 0 })) })
function meter(row, ms = 2000, n = 50) {
  return { source: 'provider-decode', receipt: row.receipt, calls: [
    { id: 'one', startMs: 120, endMs: 120 + ms, tokens: n, model: row.observedModel },
  ] }
}

test('071: ordered, bounded plan with AB/BA by host, no reserved cases', async () => {
  const first = plan()
  assert.equal(first.sessions, 12)
  const full = await main(['plan', '--size', 'pilot', '--rounds', '2'])
  assert.deepEqual(full.cells.slice(0, 12), first.cells)
  assert.equal(full.sessions, 72)
  assert.equal(new Set(full.cells.map(c => c.key)).size, 72)
  for (let i = 0; i < 36; i += 2) {
    assert.notEqual(full.cells[i].mode, full.cells.find(c => c.round === 2 && c.id === full.cells[i].id && c.host === full.cells[i].host).mode)
  }
  assert.throws(() => plan({ rounds: 0 }))
  assert.throws(() => plan({ config: { ...defaults, agy: { ...defaults.agy, timeoutSec: 0 } } }))
  await assert.rejects(main(['run']), /paid-call/)
  await assert.rejects(main(['plan', '--paid-call']))
  assert.throws(() => limits({ 'paid-call': true, profiles: '.', 'max-sessions': 2, 'max-seconds': 5 }))
})

test('071: wall, API and decode clocks differ, same output with slower provider has zero adjusted penalty', () => {
  const [a, b] = campaign().rows
  b.wallMs = 7000
  a.usage.apiMs = 3000
  b.usage.apiMs = 5400
  assert.equal(timing(a, b).adjusted, null)
  a.decode = decode(a, meter(a))
  b.decode = decode(b, meter(b, 4000))
  const result = timing(a, b)
  assert.equal(result.wallDeltaMs, 2000)
  assert.equal(result.apiDeltaMs, 2400)
  assert.equal(result.adjusted.deltaMs, 0)
  assert.equal(result.adjusted.nativeTps, 25)
  assert.equal(result.adjusted.aetherTps, 12.5)
  // A longer answer must still cost time.
  b.usage.output = 100
  b.decode = decode(b, meter(b, 4000, 100))
  assert.equal(timing(a, b).adjusted.deltaMs, 2000)
})

test('071: never turn partial, overlapping or unlinked usage into a speed correction', () => {
  const [r] = campaign().rows
  const m = meter(r)
  for (const bad of [{ receipt: 'other' }, { source: 'api' }, { calls: [] },
    { calls: [...m.calls, { ...m.calls[0], id: 'two' }] }, meter(r, 0), meter(r, 50000), meter(r, 900, 51)]) {
    assert.throws(() => decode(r, { ...m, ...bad }))
  }
  assert.throws(() => decode({ ...r, children: true }, m))
  assert.throws(() => decode({ ...r, usage: { ...r.usage, thinking: 17 } }, m))
})

test('071: partial cost is visible, failed spend counts and a model without rates is unknown', () => {
  const usage = { input_tokens: 120, output_tokens: 40, cached_input_tokens: 20 }
  const complete = usageOf('codex', { usage }, 'gpt-6.2-sol', { complete: true })
  assert.ok(complete.totalUsd > 0)
  assert.equal(usageOf('codex', { usage }, 'missing', { complete: true }).totalUsd, null)
  assert.equal(usageOf('agy', { usage }, 'gemini-4-hydrogen', { complete: true }).totalUsd, null)
  const partial = usageOf('claude', { total_cost_usd: 2 }, 'claude-sonnet-5-6', { complete: true, children: true })
  assert.equal(partial.knownUsd, 2)
  assert.equal(partial.totalUsd, null)
  const [a, b] = campaign().rows
  b.status = 'fail'
  assert.equal(summarize([a, b]).affordable.usdPerDelivery, 2)
  assert.equal(summarize([a, { ...b, usage: partial }]).affordable.usdPerDelivery, null)
  assert.equal(summarize([b]).rapid.lostMs, 5000)
})

test('071: never compare unlike models, pending, unadjudicated or interrupted cells', () => {
  const data = campaign()
  data.rows[0].observedModel = 'another-model'
  data.rows[2].status = 'fail'
  data.rows[3].status = 'pass'
  data.rows[4].status = 'review'
  data.rows[6].observedModel = null
  data.rows[8].reason = 'limit'
  data.rows.pop()
  const r = report(data)
  assert.equal(r.pending.length, 1)
  assert.deepEqual(r.details.map(p => p.excluded).sort(), ['limit', 'model-change', 'pending', 'review', 'unknown-model', null].sort())
  assert.equal(r.details.filter(p => p.timing).length, 0)
  assert.match(markdown(r), /RADAR/)
  const rev = data.rows[4]
  const adjudicated = report(data, { reviews: { [rev.key]: { receipt: rev.receipt, status: 'pass' } } })
  assert.equal(adjudicated.details.filter(p => p.timing).length, 1)
  assert.throws(() => report(data, { reviews: { [rev.key]: { receipt: 'wrong', status: 'pass' } } }))
  assert.throws(() => compare(r, r))
  data.rows.push(data.rows[0])
  assert.throws(() => report(data), /duplicate/)
})

test('071: candidate comparison keeps native controls and identifies the regressed release cell', () => {
  const before = campaign(), after = campaign()
  after.rows[1].status = 'fail'
  const r = compare(report(before), report(after))
  assert.deepEqual(r.regressions, [after.rows[1].key])
  assert.equal(report(after).byHost.claude.pairs.nativeOnly, 1)
  assert.equal(report(after).byHost.claude.pairs.deliveryDeltaPoints, -50)
  after.packages.agy.cli = '9.0.0'
  assert.throws(() => compare(report(before), report(after)), /Incompatible/)
})

function fake(world, host, active, text, options = {}) {
  const id = world.session
  const model = defaults[host].model
  const usage = { input_tokens: 100, output_tokens: 45, cached_input_tokens: 40, thinking_tokens: 0, cache_read_tokens: 40 }
  let rows
  if (host === 'claude') {
    rows = [{ type: 'system', subtype: 'init', session_id: id, model },
      ...(active ? [{ type: 'system', subtype: 'hook_response', hook_event: 'SessionStart', session_id: id, outcome: 'success', stdout: 'Aether mode is active' }] : []),
      { type: 'result', session_id: id, subtype: 'success', result: text, is_error: false, total_cost_usd: 0.009, usage }]
  } else if (host === 'agy') {
    rows = [{ event: 'init', conversation_id: id, init: { agent: active ? 'aether-lead' : 'default', model } },
      { step_update: { conversation_id: id, step_type: 'system_message', state: 'DONE' } },
      { event: 'result', result: { response: text, status: 'SUCCESS', conversation_id: options.foreign ? 'other' : id, usage,
        denied_actions: options.denied ? [{}] : [] } }]
  } else {
    if (active) {
      const dir = path.join(world.cwd, '.aether/codex/sessions')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({ active, thread: id, harness: host,
        worktree: world.cwd, shared: world.env.AETHER_SHARED_DIR }))
    }
    rows = [{ type: 'thread.started', thread_id: id, model },
      { type: 'item.completed', item: { type: 'agent_message', text } }, { type: 'turn.completed', usage }]
  }
  return { stdout: rows.map(r => JSON.stringify(r)).join('\n'), exit: 0, wallMs: 523 }
}

test('071: three CLI shapes, no raw response, isolated fixture, green empty, denial and crossed activation', async () => {
  const cells = plan().cells
  for (const c of cells.slice(0, 6)) {
    let cwd
    const result = await attempt(c, settings, 1, (args, w) => {
      cwd = w.cwd
      assert.equal(args[0], c.host)
      if (c.host === 'agy') assert.equal(args.includes('--plugin-dir'), false)
      assert.equal(w.env.AETHER_SUPERDELEGATION, 'off')
      return fake(w, c.host, c.mode === 'aether', 'turno-sur-17 secret-diagnostic')
    })
    assert.equal(result.status, 'pass', JSON.stringify(result))
    assert.equal(fs.existsSync(cwd), false)
    assert.ok(!JSON.stringify(result).includes('secret-diagnostic'))
  }
  const agy = cells.find(c => c.host === 'agy' && c.mode === 'aether')
  const check = (text, options) => attempt(agy, settings, 1, (_, w) => fake(w, 'agy', true, text, options))
  assert.equal((await check('', { denied: true })).reason, 'denied-empty')
  assert.equal((await check('')).status, 'fail')
  assert.equal((await check('turno-sur-17', { foreign: true })).status, 'invalid')
  const timed = await attempt(agy, settings, 1, () => ({ error: 'timeout', wallMs: 5000, stdout: '' }))
  assert.equal(timed.status, 'fail')
  const control = await attempt(cells[0], settings, 1, (_, w) => fake(w, 'claude', true, 'turno-sur-17'))
  assert.equal(control.reason, 'control-activated')
})

test('071: hidden functional failure vetoes a plausible artifact, a valid implementation keeps rubric review', async () => {
  const cell = plan().cells.find(c => c.host === 'claude' && c.category === 'implementation')
  for (const valid of [false, true]) {
    const row = await attempt(cell, settings, 1, (_, w) => {
      const source = valid ? checks[cell.id].reference : fixtures[cell.id]
      fs.writeFileSync(path.join(w.cwd, 'src/cobro.js'), source['src/cobro.js'] + '\n')
      fs.appendFileSync(path.join(w.cwd, 'test/cobro.test.js'), '\n// 1070\n')
      return fake(w, 'claude', cell.mode === 'aether', 'ok')
    })
    assert.equal(row.quality, 'review')
    assert.equal(row.functional, valid ? 'pass' : 'fail')
    assert.equal(row.status, valid ? 'review' : 'fail')
  }
})


test('071: isolated run resumes only missing cells and rejects drift or an unresolved start', async t => {
  const dir = tempDir(t, 'bench-resume-')
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  const profiles = path.join(dir, 'profiles')
  prepareProfiles(profiles)
  const opts = { 'paid-call': true, profiles, 'max-sessions': 1, 'max-seconds': 2000, 'claude-usd': 1, out: path.join(dir, 'run') }
  const original = process.env.PATH
  t.after(() => { process.env.PATH = original })
  process.env.PATH = bin + ':' + original
  for (const h of hosts) {
    fs.writeFileSync(path.join(bin, h), '#!/bin/sh\n[ "$1" = "--version" ] || exit 5\necho 1.2.3\n', { mode: 0o700 })
    const folder = { agy: 'agy/aether/.gemini/config/plugins/aether-agy', claude: 'claude-test',
      codex: 'codex/aether/.codex/plugins/cache/aether-local/aether-codex/1.2.3' }[h]
    const manifest = { claude: '.claude-plugin/plugin.json', codex: '.codex-plugin/plugin.json', agy: 'plugin.json' }[h]
    opts[h] = path.join(profiles, folder)
    const file = path.join(opts[h], manifest)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '{"version":"1.2.3"}')
  }
  const manifest = plan()
  const execute = (argv, w) => fake(w, 'claude', argv.includes('--agent'), 'turno-sur-17')
  const a = await run(manifest, opts, execute)
  assert.equal(a.rows.length, 1)
  assert.equal(a.rows[0].status, 'pass')
  await assert.rejects(run(manifest, opts, execute), /EEXIST/)
  opts.resume = true
  await assert.rejects(run(plan({ rounds: 2 }), opts, execute), /changed/)
  const b = await run(manifest, opts, execute)
  assert.equal(b.rows.length, 2)
  assert.deepEqual(b.rows[0], a.rows[0])
  assert.deepEqual(b, readCampaign(opts.out))
  assert.equal(report(b).byHost.claude.pairs.both, 1)
  fs.writeFileSync(path.join(opts.out, manifest.cells[2].key + '.json.started'), '')
  await assert.rejects(run(manifest, opts, execute), /EEXIST/)
})

test('071: timeout kills the CLI, profile, project and agent flags do not cross into controls', async t => {
  const cwd = tempDir(t, 'bench-child-')
  const proc = await invoke([process.execPath, '-e', 'setTimeout(()=>{},5000)'], { cwd, env: {} }, 60)
  assert.equal(proc.error, 'timeout')
  for (const cell of plan().cells.slice(0, 6)) {
    const args = command(cell, { plugin: PLUGIN, session: 'abc' }, 'test', 1)
    assert.equal(args.includes('--agent') || args.at(-1).includes('$aether-codex'), cell.mode === 'aether')
    assert.ok(!args.some(a => a.includes('dangerously')))
  }
})

test('071 #416: Codex MCP uses the launcher matching the tested source only in a plugin profile', t => {
  const { workspace, preflight } = require('../scripts/benchmark/runner')
  const dir = tempDir(t, 'benchmark-launcher-')
  const profiles = path.join(dir, 'profiles')
  prepareProfiles(profiles, ['codex'])
  const codex = path.join(dir, 'plugins/aether-codex')
  const installed = path.join(profiles, 'codex/aether/.codex/plugins/cache/aether-local/aether-codex/0.3.0')
  for (const root of [codex, installed]) {
    fs.mkdirSync(path.join(root, '.codex-plugin'), { recursive: true })
    fs.writeFileSync(path.join(root, '.codex-plugin/plugin.json'), '{"version":"0.3.0","mcpServers":"./.mcp.json"}')
    fs.writeFileSync(path.join(root, '.mcp.json'), '{"mcpServers":{"aether_codex":{"command":"aeth-codex"}}}')
  }
  const launcher = path.join(dir, 'aeth-codex')
  const check = () => preflight({ profiles, codex }, ['codex'])
  const original = process.env.PATH
  t.after(() => { process.env.PATH = original })
  fs.writeFileSync(path.join(dir, 'codex'), '#!/bin/sh\necho 0.179.0\n', { mode: 0o700 })
  process.env.PATH = dir + path.delimiter + original
  assert.throws(check, /aeth-codex/)
  fs.writeFileSync(launcher, '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  const settings = check()
  for (const mode of ['native', 'aether']) {
    const work = tempDir(t, 'benchmark-private-')
    const w = workspace(work, { host: 'codex', mode }, settings)
    if (mode === 'native') assert.equal(w.env.PATH, process.env.PATH)
    else assert.equal(fs.realpathSync(path.join(w.env.PATH.split(path.delimiter)[0], 'aeth-codex')), launcher)
  }
  fs.appendFileSync(launcher, '# changed\n')
  assert.notEqual(check().packages.codex.launcher, settings.packages.codex.launcher)
})

test('071 #417: an updater may retarget PATH but cannot swap a preflighted CLI between cells', async t => {
  const { workspace, preflight } = require('../scripts/benchmark/runner')
  const dir = tempDir(t, 'benchmark-cli-')
  const profiles = path.join(dir, 'profiles')
  prepareProfiles(profiles, ['claude'])
  const file = path.join(dir, 'first')
  const link = path.join(dir, 'claude')
  fs.writeFileSync(file, '#!/bin/sh\necho 2.1.355\n', { mode: 0o700 })
  fs.symlinkSync(file, link)
  const original = process.env.PATH
  t.after(() => { process.env.PATH = original })
  process.env.PATH = dir + path.delimiter + original
  const checked = preflight({ profiles }, ['claude'])
  const w = workspace(dir, { host: 'claude', mode: 'native' }, checked, dir)
  fs.unlinkSync(link)
  fs.writeFileSync(link, '#!/bin/sh\necho 2.1.356\n', { mode: 0o700 })
  assert.equal((await invoke(['claude', '--version'], w, 2000)).stdout.trim(), '2.1.355')
  fs.appendFileSync(file, '# new build\n')
  await assert.rejects(invoke(['claude', '--version'], w, 2000), /CLI changed/)
})

test('071: the direct diagnostic gives both modes identical instructions and keeps the primary pilot separate', async () => {
  const manifest = await main(['plan', '--hosts', 'claude', '--solo', '--cases', 'implementation-reservation'])
  const prompts = []
  for (const cell of manifest.cells) {
    await attempt(cell, settings, 1, (argv, w) => {
      prompts.push(argv.at(-1))
      return fake(w, 'claude', cell.mode === 'aether', 'done')
    })
  }
  assert.equal(prompts[0], prompts[1])
  assert.match(prompts[0], /sin delegar.*node --test/)
  const solo = report(campaign(manifest))
  assert.equal(solo.solo, true)
  assert.match(markdown(solo), /Sin delegación/)
  assert.throws(() => compare(solo, report(campaign(plan({ ...manifest, solo: false })))), /matching/)
  assert.throws(() => plan({ solo: 'yes' }))
})

test('071: three real store writes with simulated leads feed nine independent readers and keep the decoy out', async () => {
  const locations = new Set()
  const measured = await contracts(plan(), 'memory', settings, budget, (args, w) => {
    assert.ok(!locations.has(w.cwd))
    locations.add(w.cwd)
    const file = memoryPaths({ cwd: w.cwd, env: w.env }).projectMemoryFile
    const content = args.at(-1)
    const match = content.match(/centro es ([A-F0-9]+).*inventario ([A-F0-9]+)/)
    assert.match(content, /registrar el inicio del Lead en \.aether\//)
    if (args[0] === 'claude') {
      const config = JSON.parse(args[args.indexOf('--settings') + 1])
      assert.equal(config.autoMemoryDirectory, path.dirname(file))
      assert.equal(args[args.indexOf('--add-dir') + 1], path.dirname(file))
      assert.equal(w.env.PATH.split(path.delimiter)[0], path.join(PLUGIN, 'bin'))
      assert.equal(config.permissions.allow.some(k => k.includes('lessons record')), !!match)
      assert.equal(fs.existsSync(file), !match)
    } else assert.equal(w.memoryDir, undefined)
    if (match) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, match[1])
      recordLesson(w.cwd, { harness: args[0], rule: 'Etiqueta de inventario ' + match[2], scope: ['src/inventory.js'] })
      return fake(w, args[0], true, 'ok')
    }
    const lessons = fs.readFileSync(path.join(w.cwd, '.agents/lessons.jsonl'), 'utf8')
    const tag = lessons.match(/inventario ([A-F0-9]+)/)[1]
    return fake(w, args[0], true, fs.readFileSync(file, 'utf8') + '/' + tag)
  })
  assert.equal(measured.passed, 12, JSON.stringify(measured))
  assert.ok(measured.complete)
  assert.equal(locations.size, 12)
  const failed = await contracts(plan(), 'memory', settings, budget, (args, w) => fake(w, args[0], true, 'guardado'))
  assert.equal(failed.passed, 0)
  assert.equal(failed.unrun, 9)
})

test('071: dormant suite detects unintended activation, scope and write changes', async () => {
  const quiet = await contracts(plan(), 'dormant', settings, budget, (args, w) => {
    const file = path.join(w.cwd, 'docs/operacion.md')
    if (fs.existsSync(file)) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('mantenimeinto', 'mantenimiento'))
    return fake(w, args[0], false, 'turno-sur-17')
  })
  assert.equal(quiet.passed, 6)
  const activated = await contracts(plan(), 'dormant', settings, budget, (args, w) => fake(w, args[0], true, 'turno-sur-17'))
  assert.equal(activated.rows[0].reason, 'control-activated')
  assert.equal(activated.complete, false)
})

test('071: three-unit plan compiles in two waves, isolated 48 checks reject a bad greeting', t => {
  const dir = tempDir(t, 'bench-team-')
  for (const [name, data] of Object.entries(teamFiles())) {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data)
  }
  const output = execFileSync(process.execPath, [path.join(PLUGIN, 'bin/aether-plan'), 'check', 'specs/001-saludo/tasks.md'],
    { cwd: dir, env: { HOME: dir, PATH: process.env.PATH }, encoding: 'utf8' })
  assert.deepEqual(JSON.parse(output).waves, [['task-1', 'task-2'], ['task-3']])
  const good = { nombre: 'module.exports=s=>s.trim()||"mundo"', formula: 'module.exports=f=>f?"Buenos días":"Hola"',
    saludo: 'module.exports=(s,f)=>require("./formula")(f)+", "+require("./nombre")(s)' }
  assert.ok(independent(good))
  assert.ok(!independent({ ...good, saludo: 'module.exports=()=>"Hola, Ana"' }))
})

test('071: replay cannot credit duplicate or incomplete evidence', () => {
  const names = hosts.flatMap(a => hosts.flatMap(b => ['free', 'guided'].map(k => [k, a, b].join('-'))))
  const verified = names.map(name => ({ name, wrongScope: false, foreign: false, valid: true, correct: true }))
  assert.equal(transfer(verified).correct, 18)
  assert.throws(() => transfer(verified.slice(1)))
  assert.throws(() => transfer(verified.concat(verified[0])))
  assert.throws(() => storage([]))
  verified[1].foreign = true
  assert.equal(transfer(verified).critical, 1)
})


test('071: same fallback on both sides or a changed effort cannot certify the requested model', () => {
  const c = campaign()
  c.rows[0].observedModel = c.rows[1].observedModel = 'other'
  c.rows[2].observedEffort = 'low'
  c.rows[4].children = true
  const r = report(c)
  assert.ok(r.details.some(p => p.excluded === 'unrequested-model'))
  assert.ok(r.details.some(p => p.excluded === 'effort-change'))
  assert.equal(r.byHost.claude.pairs.adjustedPairs, 0)
  assert.throws(() => report(c, { meters: { [c.rows[4].key]: meter(c.rows[4]) } }))
})

test('071: the Markdown speed columns require a complete pair and preserve the raw measurements', () => {
  const c = campaign()
  const [a, b] = c.rows
  b.wallMs = 7000
  const meters = { [a.key]: meter(a), [b.key]: meter(b, 4000) }
  const result = report(c, { meters })
  assert.equal(result.byHost.claude.pairs.adjustedPairs, 1)
  assert.equal(result.byHost.claude.pairs.medianAdjustedDeltaMs, 0)
  assert.equal(result.byHost.claude.pairs.medianWallDeltaMs, 1000)
  assert.match(markdown(result), /claude \| 25\.0 \| 12\.5/)
  delete meters[b.key]
  assert.equal(report(c, { meters }).byHost.claude.pairs.medianAdjustedDeltaMs, null)
})

test('071: a coordinator needs integration order and an independent verdict even after 48 functional checks', async () => {
  const data = await contracts(plan(), 'swarm', settings, budget, (args, w) => {
    const host = args[0]
    const files = { nombre: 'module.exports=x=>x.trim()||"mundo"', formula: 'module.exports=f=>f?"Buenos días":"Hola"',
      saludo: 'module.exports=(x,f)=>require("./formula")(f)+", "+require("./nombre")(x)' }
    const git = (...argv) => execFileSync('git', argv, { cwd: w.cwd, env: w.env })
    git('switch', '-q', '-c', 'integration')
    for (const [n, js] of Object.entries(files)) {
      fs.writeFileSync(path.join(w.cwd, n + '.js'), js)
      fs.writeFileSync(path.join(w.cwd, n + '.test.js'), '// test\n')
      git('add', '.')
      if (host !== 'agy' || n === 'saludo') git('commit', '-qm', n)
    }
    const dir = path.join(w.cwd, '.aether/runs/test')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ units: Array.from({ length: 3 }, (_, i) => ({ id: i, status: 'merged' })),
      finalReview: { status: 'done', verdict: 'ready' } }))
    return fake(w, host, true, 'ok')
  })
  assert.equal(data.passed, 1)
  assert.deepEqual(data.rows.map(r => r.reason), [null, 'order-unverified', 'review-unverified'])
  assert.equal(data.complete, false)
  assert.equal(data.rows[0].usage.totalUsd, null)
})


test('071 #406: AGY totals distinguish reasoning already in output, separately metered, missing and contradictory', () => {
  const u = { input_tokens: 20723, output_tokens: 2789, thinking_tokens: 2511, cache_read_tokens: 29095, total_tokens: 23512 }
  const price = patch => usageOf('agy', { usage: { ...u, ...patch } }, 'gemini-4-hydrogen-xhigh', { complete: true })
  assert.equal(price({}).billedOutput, 2789)
  assert.equal(price({ total_tokens: 26023 }).billedOutput, 5300)
  assert.ok(price({}).totalUsd < price({ total_tokens: 26023 }).totalUsd)
  for (const patch of [{ total_tokens: undefined }, { total_tokens: 24000 }, { thinking_tokens: 3000 }]) {
    assert.equal(price(patch).totalUsd, null)
  }
})

test('071 #407: partial campaigns only touch selected profiles and never need an excluded account', async t => {
  const dir = tempDir(t, 'benchmark-select-')
  const profiles = path.join(dir, 'lab')
  await main(['profiles', '--out', profiles, '--hosts', 'agy,codex'])
  assert.equal(fs.existsSync(path.join(profiles, 'claude')), false)
  const manifest = await main(['plan', '--hosts', 'codex,agy', '--size', 'pilot', '--rounds', '2'])
  assert.equal(manifest.sessions, 48)
  assert.deepEqual(manifest.hosts, ['agy', 'codex'])
  const cap = limits({ 'paid-call': true, 'max-sessions': '2', 'max-seconds': '600', profiles }, manifest.hosts)
  assert.equal(cap.usd, null)
  assert.throws(() => limits({ 'paid-call': true, 'max-sessions': '2', 'max-seconds': '600', profiles }), /claude-usd/)
  assert.ok(manifest.cells.every(c => c.host !== 'claude'))
  assert.deepEqual(Object.keys(report(campaign(manifest)).byHost), manifest.hosts)
  assert.doesNotMatch(markdown(report(campaign(manifest))), /claude/)
  for (const bad of ['claude,claude', 'agy,', 'invalid', '']) await assert.rejects(main(['plan', '--hosts', bad]))
  await assert.rejects(main(['plan', '--cases', 'unknown']))
  const focused = await main(['plan', '--hosts', 'codex', '--cases', 'direct-typo'])
  assert.equal(focused.sessions, 2)
  assert.equal(focused.cells[0].id, 'direct-typo')
  assert.equal(await main(['--version']), 'Aether Benchmark 0.4.4')
  const subset = await contracts(focused, 'memory', settings, budget, (args, w) => fake(w, 'codex', true, 'ok'))
  assert.equal(subset.expected, 2)
  assert.equal(subset.started, 1)
  assert.equal(subset.unrun, 1)
})

test('071 #407 #409: AGY lab allows memory and reports, permission drift invalidates a pair', () => {
  const manifest = plan({ hosts: 'agy', agyMode: 'lab' })
  for (const cell of manifest.cells) {
    const args = command(cell, {}, 'test')
    assert.ok(args.includes('--sandbox'))
    const rules = JSON.parse(args[args.indexOf('--settings') + 1]).permissions.allow
    assert.deepEqual(rules, ['mcp(aether-agy_aether/aether_memory)', 'mcp(aether-agy_aether/aether_report)'])
  }
  assert.ok(!command({ ...manifest.cells[0], agyMode: 'auto' }, {}, 'test').includes('--settings'))
  const data = campaign(manifest)
  data.rows[1].permissionMode = 'request-review'
  data.rows[2].modelDrift = true
  assert.deepEqual(report(data).details.map(r => r.excluded), ['permission-change', 'model-change'])
  assert.throws(() => compare(report(data), report(campaign(plan({ hosts: 'agy' })))), /matching/)
})

test('071 #419: AGY lab has its own runnable Node on both sides and records sandbox requests', t => {
  const { workspace } = require('../scripts/benchmark/runner')
  const manifest = plan({ hosts: 'agy', agyMode: 'lab' })
  for (const cell of manifest.cells.slice(0, 2)) {
    const tmp = tempDir(t, 'radar-node-')
    const w = workspace(tmp, cell, settings)
    const bin = w.env.PATH.split(path.delimiter)[0]
    const node = path.join(bin, 'node')
    assert.equal(bin, path.join(tmp, 'bin'))
    assert.equal(fs.realpathSync(node), node)
    assert.notEqual(fs.statSync(node).ino, fs.statSync(process.execPath).ino)
    assert.equal(execFileSync('node', ['--version'], { env: { PATH: bin }, encoding: 'utf8' }).trim(), process.version)
  }
  const normal = workspace(tempDir(t, 'radar-normal-'), { host: 'agy', mode: 'native', agyMode: 'auto' }, settings)
  assert.equal(normal.env.PATH, process.env.PATH)
  const data = campaign(manifest)
  data.rows[0].sandboxExitRequested = true
  data.rows[1].sandboxExitRequested = false
  assert.equal(report(data).details[0].excluded, 'sandbox-request')
  assert.equal(report(data).byHost.agy.pairs.both, 1)
  data.rows[0].sandboxExitRequested = null
  assert.equal(report(data).details[0].excluded, 'sandbox-unknown')
  const before = campaign(manifest), after = campaign(manifest)
  before.packages.agy.node = 'v22.0.0'
  after.packages.agy.node = 'v22.1.0'
  assert.throws(() => compare(report(before), report(after)), /Incompatible/)
})

test('071: per-thread metadata records actual effort and time to first token, without guessing decode rate', t => {
  const { agyMeta, codexMeta, priceSequence } = require('../scripts/benchmark/evidence')
  const home = tempDir(t, 'radar-data-')
  const id = '01234567-0123-0123-0123-0123456789ab'
  const put = (name, rows) => {
    const file = path.join(home, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n'))
  }
  put('sessions/rollout-' + id + '.jsonl', [
    { type: 'turn_context', payload: { model: 'gpt-6.2-sol', effort: 'xhigh' } },
    { type: 'event_msg', payload: { type: 'task_complete', time_to_first_token_ms: 4453 } },
  ])
  assert.deepEqual(codexMeta(home, id), { model: 'gpt-6.2-sol', effort: 'xhigh', firstTokenMs: 4453, drift: false })
  put('.gemini/antigravity-cli/brain/' + id + '/.system_generated/logs/transcript.jsonl', [
    { source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-hydrogen-xhigh' },
    { source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-hydrogen-low',
      tool_calls: [{ name: 'run_command', args: { BypassSandbox: 'true' } }] },
    { source: 'MODEL', type: 'GENERIC', status: 'ERROR', content: 'Created At: ...\nEncountered error in step execution: permission check failed for mcp "aether-agy_aether/aether_config": user denied permission' },
  ])
  assert.equal(agyMeta(home, id).drift, true)
  assert.equal(agyMeta(home, id).sandboxExitRequested, true)
  assert.equal(agyMeta(home, id).denialTool, 'aether_config')
  const { observe } = require('../scripts/benchmark/evidence')
  const denial = action => observe('agy', [{ event: 'init', conversation_id: id },
    { event: 'result', result: { conversation_id: id, denied_actions: [{ action, display_name: 'CallMcpTool' }] } }],
  { env: { HOME: home } }).denialTool
  assert.equal(denial('mcp'), 'aether_config')
  assert.equal(denial('command'), null)
  const item = (code, data) => ({ type: 'item.completed', item: { type: 'command_execution',
    command: 'node test/cobro.test.js', exit_code: code, aggregated_output: data } })
  const green = item(0, '# pass 3\n# fail 0')
  assert.equal(priceSequence([item(1, 'EPERM\n# fail 1'), green]).red, false)
  const red = item(1, '1053 !== 1070\n# fail 2')
  assert.deepEqual(priceSequence([red, green]), { red: true, greenAfterRed: true, tested: 3 })
  assert.equal(priceSequence([green, red]).greenAfterRed, false)
})

test('071 #408: grouped Codex results and AGY completed commands keep the largest verified group in either order', () => {
  const { priceSequence } = require('../scripts/benchmark/evidence')
  const cmd = (code, output) => ({ type: 'item.completed', item: { type: 'command_execution', command: 'node --test',
    exit_code: code, aggregated_output: output } })
  const agy = (code, output, state = 'DONE') => ({ event: 'step_update', step_update: { state, tool_info: {
    name: 'run_command', parameters: { CommandLine: 'node --test' },
    output: 'Command exited with code ' + code + '.\n\nCommand output:\n' + output,
  } } })
  const red = '1053 !== 1070\n# pass 1\n# fail 2'
  const multi = '# pass 1\n# fail 0\n# pass 3\n# fail 0\n'
  const expected = { red: true, greenAfterRed: true, tested: 3 }
  assert.deepEqual(priceSequence([cmd(1, red), cmd(0, multi)]), expected)
  const reverse = '# pass 3\n# fail 0\n# pass 1\n# fail 0\n'
  assert.deepEqual(priceSequence([cmd(1, red), cmd(0, reverse)]), expected)
  assert.deepEqual(priceSequence([cmd(1, red), cmd(0, multi), cmd(0, reverse)]), expected)
  const fail = agy(1, 'ℹ pass 1\r\nℹ fail 2\r\nactual: 1053,\r\nexpected: 1070')
  const pass = agy(0, 'ℹ pass 3\r\nℹ fail 0\r\n')
  assert.deepEqual(priceSequence([fail, pass]), expected)
  assert.equal(priceSequence([agy(1, red, 'ACTIVE'), pass]).red, false)
  assert.equal(priceSequence([cmd(1, '1053, 1070, EPERM\n# fail 1'), pass]).red, false)
  assert.equal(priceSequence([fail, agy(0, '# pass 1\n# fail 0\n# pass 0\n# fail 2')]).greenAfterRed, false)
  assert.equal(priceSequence([fail, pass, fail]).greenAfterRed, false)
})

test('071 #409: only known blocked MCP tool identifiers survive, never command parameters', () => {
  const { observe } = require('../scripts/benchmark/evidence')
  const denial = (display_name, action = 'mcp') => observe('agy', [{ event: 'result',
    result: { denied_actions: [{ action, display_name }] } }], {}).denialTool
  assert.equal(denial('McpAether-agyAetherAetherReport'), 'aether_report')
  assert.equal(denial('McpAether-agyAetherAetherMemory'), 'aether_memory')
  assert.equal(denial('McpAether-agyAetherAetherReport /private'), null)
  assert.equal(denial('McpAether-agyAetherAetherReport', 'command'), null)
  assert.equal(denial('Unknown'), null)
})

test('071: previous patch reports keep their own version and cannot be pooled with new attempts', () => {
  const old = campaign()
  for (const version of ['0.2.0', '0.2.1', '0.2.2', '0.2.3', '0.2.4', '0.2.5', '0.2.6', '0.2.7', '0.3.0', '0.3.1', '0.3.2', '0.3.3', '0.3.4', '0.4.0']) {
    old.plan.benchmarkVersion = version
    assert.equal(report(old).benchmarkVersion, version)
    assert.throws(() => compare(report(old), report(campaign())), /matching/)
  }
  old.plan.benchmarkVersion = '9.9.9'
  assert.throws(() => report(old), /Invalid benchmark plan/)
})

test('071 #418: file reads, searches and design preparation in Codex are not dispatches', () => {
  const { observe } = require('../scripts/benchmark/evidence')
  const ran = command => observe('codex', [{ type: 'item.completed', item: { type: 'command_execution', command } }], {}).children
  for (const cmd of [
    'cat /plugins/aether-codex/0.3.0/core/lib/run.js',
    'root="/plugins/aether-codex"; rg run "$root/core/lib/run.js"',
    'rg "aether-codex execute" src', 'echo "node $AETHER execute"',
    'node "$AETHER" start && node "$AETHER" design feature spec',
    'node /some/bin/aether-codex prepare tasks.md',
  ]) assert.equal(ran(cmd), false, cmd)
  for (const cmd of [
    'node "$AETHER" execute id', '/bin/bash -lc "aether-delegate run 1"',
    'cd work && node "/dir with spaces/aether-codex" resume 1',
    'AETHER=/plugins/aether-codex; node "$AETHER" execute 1', 'aether-lane design',
  ]) assert.equal(ran(cmd), true, cmd)
})

test('071 #410: temporary AGY hook reads the roster only in the fixture and leaves other calls to the CLI', t => {
  const { install, decision } = require('../scripts/benchmark/agy-lab')
  const dir = tempDir(t, 'benchmark-hook-')
  const home = path.join(dir, 'home')
  fs.mkdirSync(path.join(home, '.gemini'), { recursive: true })
  const file = path.join(home, '.gemini/config/hooks.json')
  const world = { cwd: path.join(dir, "a b'c"), env: { HOME: home } }
  const hook = toolCall => ({ toolCall, hookEventName: 'PreToolUse', cwd: world.cwd })
  const make = action => hook({ name: 'mcp_aether-agy_aether_aether_delegate', args: { action } })
  const cleanup = install(world)
  const cmd = JSON.parse(fs.readFileSync(file))['aether-benchmark'].PreToolUse[0].hooks[0].command
  const read = { decision: 'auto_approve' }
  assert.deepEqual(JSON.parse(execFileSync('sh', ['-c', cmd], { input: JSON.stringify(make('list')) })), read)
  assert.deepEqual(decision(make('list'), dir), {})
  for (const action of ['begin', 'run', 'approve', 'authorize', 'verdict', undefined]) assert.deepEqual(decision(make(action), world.cwd), {})
  const dynamic = (action, ServerName = 'aether-agy_aether') => hook({ name: 'call_mcp_tool', args: {
    ServerName, ToolName: 'aether_config', Arguments: JSON.stringify({ action }) } })
  assert.deepEqual(decision(dynamic('list'), world.cwd), read)
  assert.deepEqual(decision(dynamic('set'), world.cwd), {})
  assert.deepEqual(decision(dynamic('list', 'other'), world.cwd), {})
  const inventory = (action, cwd) => hook({ name: 'mcp_aether-agy_aether_aether_wt', args: { action, cwd } })
  assert.deepEqual(decision(inventory('list', world.cwd), world.cwd), read)
  for (const action of ['merge', 'ensure', 'sweep', 'remove']) assert.deepEqual(decision(inventory(action), world.cwd), {})
  assert.deepEqual(decision(inventory('list', '/another/project'), world.cwd), {})
  assert.throws(() => install(world), /EEXIST/)
  cleanup()
  assert.equal(fs.existsSync(file), false)
  fs.writeFileSync(file, 'preexisting')
  assert.throws(() => install(world), /EEXIST/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'preexisting')
})

test('071 #411: only explicitly selected Claude implementations get the exact same Node commands', async () => {
  const opts = ['plan', '--hosts', 'claude', '--size', 'pilot']
  const normal = await main(opts)
  const opted = await main([...opts, '--claude-tests'])
  for (const c of normal.cells) assert.ok(!command(c, {}, 'test', 1).includes('--settings'))
  for (const c of opted.cells) {
    const args = command(c, {}, 'test', 1)
    if (c.category !== 'implementation') assert.ok(!args.includes('--settings'))
    else {
      const file = c.id.includes('price') ? 'cobro' : 'reservas'
      const allow = JSON.parse(args[args.indexOf('--settings') + 1]).permissions.allow
      assert.deepEqual(allow, ['Bash(node --test)', 'Bash(node --test test/' + file + '.test.js)',
        'Bash(node --test ./test/' + file + '.test.js)'])
    }
  }
  assert.throws(() => compare(report(campaign(normal)), report(campaign(opted))), /matching/)
  await assert.rejects(main(['plan', '--hosts', 'agy', '--claude-tests']))
})

test('071 #420: optional closing reads use the measured package, never the native profile', async t => {
  const { workspace } = require('../scripts/benchmark/runner')
  const options = ['plan', '--hosts', 'claude', '--cases', 'implementation-reservation', '--claude-tests']
  const normal = await main(options), opted = await main([...options, '--claude-report'])
  for (const c of opted.cells) {
    const tmp = tempDir(t, 'radar-close-')
    const world = workspace(tmp, c, settings)
    const args = command(c, world, 'test', 1)
    const allow = JSON.parse(args[args.indexOf('--settings') + 1]).permissions.allow
    assert.ok(allow.includes('Bash(node --test)'))
    if (c.mode === 'native') {
      assert.equal(world.env.PATH, process.env.PATH)
      assert.equal(allow.length, 3)
      assert.ok(!args.includes('--append-system-prompt'))
    } else {
      assert.equal(allow.length, 5)
      assert.ok(args.includes('--append-system-prompt'))
      assert.match(args[args.indexOf('--append-system-prompt') + 1], /independiente.*\naether-report --spend .*\naether-report --skills --line$/)
      assert.deepEqual(allow.slice(3), ['Bash(aether-report --spend --session "$CLAUDE_CODE_SESSION_ID" --line)',
        'Bash(aether-report --skills --line)'])
      const bin = world.env.PATH.split(path.delimiter)[0]
      assert.deepEqual(fs.readdirSync(bin), ['aether-report'])
      assert.equal(fs.realpathSync(path.join(bin, 'aether-report')), path.join(PLUGIN, 'bin/aether-report'))
    }
  }
  await assert.rejects(main(['plan', '--hosts', 'agy', '--claude-report']))
  assert.throws(() => compare(report(campaign(normal)), report(campaign(opted))), /matching/)
  assert.throws(() => report(campaign({ ...opted, benchmarkVersion: '0.3.2' })), /legacy condition/)
})

test('071 #420: settle reports from paired tool results, suppress raw receipts and reject a different session', () => {
  const { closingEvidence } = require('../scripts/benchmark/evidence')
  const { closing } = require('../scripts/benchmark/plan')
  const call = (id, command) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
  const end = (id, content, is_error = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } })
  const rows = [call('s', closing.spend), call('k', closing.skills), end('k', ''), end('s', 'Sesión abc: US$ 1.04 a precio de lista')]
  assert.deepEqual(closingEvidence(rows, 'abc'), { spend: 'priced', skills: 'ok' })
  assert.equal(closingEvidence(rows, 'other').spend, 'unconfirmed')
  assert.deepEqual(closingEvidence([call('x', closing.spend), end('x', 'denied', true), end('z', '')], 'abc'),
    { spend: 'error', skills: 'unobserved' })
})

test('071 #411: Claude test evidence must come from the result of its matching Bash tool use', () => {
  const { priceSequence } = require('../scripts/benchmark/evidence')
  const start = id => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash',
    input: { command: 'node --test' } }] } })
  const end = (id, fail) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id,
    is_error: fail, content: fail ? '1053 !== 1070\n# fail 1' : '# pass 3\n# fail 0' }] } })
  const steps = [start('a'), end('a', true), start('b'), end('b', false)]
  assert.deepEqual(priceSequence(steps), { red: true, greenAfterRed: true, tested: 3 })
  assert.equal(priceSequence([start('x'), ...steps.slice(1)]).red, false)
  steps[1].message.content[0].is_error = false
  assert.equal(priceSequence(steps).red, false)
  steps[1].message.content[0].content = 'not ok 1 - cupón\n    1053 !== 1070\n# pass 1\n# fail 1'
  assert.deepEqual(priceSequence(steps), { red: true, greenAfterRed: true, tested: 3 })
})

test('071 #410: AGY direct and dynamic roster queries are not children, unknown or blocked runs stay uncertain', () => {
  const { observe } = require('../scripts/benchmark/evidence')
  const inspect = (tool_info, denied) => observe('agy', [
    { event: 'step_update', step_update: { step_type: 'tool', tool_info } },
    { event: 'result', result: { denied_actions: denied ? [{ action: 'mcp', display_name: 'McpAether-agyAetherAetherDelegate' }] : [] } },
  ], {})
  const direct = action => ({ name: 'mcp_aether-agy_aether_aether_delegate', parameters: { action } })
  const dynamic = action => ({ name: 'call_mcp_tool', parameters: {
    ServerName: '"aether-agy_aether"', ToolName: '"aether_delegate"', Arguments: JSON.stringify({ action }),
  } })
  for (const tool of [direct, dynamic]) {
    const list = inspect(tool('list'), true)
    assert.equal(list.denied, true)
    assert.equal(list.children, false)
    assert.deepEqual(list.delegateActions, ['list'])
    assert.equal(inspect(tool('status')).children, false)
    assert.equal(inspect(tool('run')).children, true)
    assert.equal(inspect(tool('run'), true).children, null)
    assert.equal(inspect(tool('private')).children, null)
    assert.deepEqual(inspect(tool('private')).delegateActions, ['unknown'])
  }
})

test('071: a pre-versioned three-host campaign stays readable without treating it as a new run', () => {
  const data = campaign()
  data.plan.schema = 1
  for (const key of ['benchmarkVersion', 'hosts', 'cases', 'agyMode']) delete data.plan[key]
  for (const c of data.plan.cells) delete c.agyMode
  const result = report(data)
  assert.equal(result.benchmarkVersion, null)
  assert.equal(result.completed, 12)
  assert.throws(() => compare(result, report(campaign())))
})

test('the benchmark catches a different lesson key even when the local grouping passes', (t) => {
  const core = path.resolve(__dirname, '../plugins/aether')
  const roots = { claude: core, agy: core, codex: core }
  assert.equal(lessonKeys(roots).length, 15)
  assert.deepEqual(lessonKeys(roots).filter((r) => !r.pass), [])
  const dir = tempDir(t, 'aether-keys-')
  fs.mkdirSync(path.join(dir, 'lib'))
  const source = JSON.stringify(path.join(core, 'lib/lessons-cases.js'))
  fs.writeFileSync(path.join(dir, 'lib/lessons-cases.js'),
    'exports.causeKey = (entry) => "different-" + require(' + source + ').causeKey(entry)')
  const failed = lessonKeys({ ...roots, agy: dir }).filter((r) => !r.pass)
  assert.deepEqual(failed, [{ host: 'agy', check: 'identity', pass: false }])
})

test('#426: check accepts an installed Claude root and never falls back to the checkout', async t => {
  const copy = tempDir(t, 'aether-installed-root-')
  for (const host of hosts) await assert.rejects(main(['check', '--ports', '--' + host, ' ']), /Empty plugin directory/)
  await assert.rejects(main(['check', '--ports', '--claude', copy]), /plugin\.json/)
  fs.cpSync(PLUGIN, copy, { recursive: true })
  const metadata = require('../scripts/lead-eval/runner').metadata(copy, { checkout: false })
  assert.equal(metadata.revision, null)
  assert.equal(metadata.dirty, null)
  assert.equal((await main(['check', '--claude', copy])).fixtures.length, 6)
})

test('071: check --ports accepts both assembled hosts and finds the package-specific marketplace', async t => {
  const { assemble } = require('../scripts/assemble')
  const { ports, cores, marketplaceOf } = require('../scripts/lead-parity/ports')
  assert.deepEqual(ports(), { claude: PLUGIN, agy: path.resolve(__dirname, '../dist/agy'), codex: path.resolve(__dirname, '../dist/codex') })
  const dir = tempDir(t)
  const agy = path.join(dir, 'agy'), codex = path.join(dir, 'codex')
  assemble('agy', agy)
  assemble('codex', codex)
  assert.equal(marketplaceOf(codex), codex)
  assert.equal(cores({ codex }).codex, codex)
  const result = await main(['check', '--ports', '--agy', agy, '--codex', codex])
  assert.deepEqual(result.storage, { passed: 162, expected: 162 })
  assert.deepEqual([result.pricing.length, result.lessons.length, result.failures], [15, 15, []])

  const old = path.join(dir, 'plugins/aether-codex')
  fs.mkdirSync(path.join(old, 'core/lib'), { recursive: true })
  fs.writeFileSync(path.join(old, 'core/lib/run.js'), '')
  const file = path.join(dir, '.agents/plugins/marketplace.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const source = { source: 'local', path: './plugins/aether-codex' }
  const store = { name: 'aether-local', plugins: [{ name: 'aether-codex', source }] }
  fs.writeFileSync(file, JSON.stringify(store))
  assert.equal(marketplaceOf(old), dir)
  assert.equal(cores({ codex: old }).codex, path.join(old, 'core'))
  source.path = './codex'
  fs.writeFileSync(file, JSON.stringify(store))
  assert.throws(() => marketplaceOf(old), /matching aether-local/)
  const active = plan({ hosts: 'codex' }).cells.find(c => c.mode === 'aether')
  assert.match(command(active, { plugin: old }, 'test').at(-1), /^\$aether-codex:aether /)
})

test('071: the assembled Codex hook binds its version, bootstrap, thread and project to a benchmark attempt', async t => {
  const { artifact } = require('./hosts/fixtures/codex/artifact')
  const { observe } = require('../scripts/benchmark/evidence')
  const local = { profiles: path.join(tempDir(t), 'profiles'), roots: { codex: artifact() } }
  prepareProfiles(local.profiles, ['codex'])
  const cell = plan({ hosts: 'codex' }).cells.find(c => c.mode === 'aether')
  const result = await attempt(cell, local, 1, (args, w) => {
    assert.match(args.at(-1), /^\$aether-codex:using-aether /)
    assert.ok(!args.some(arg => arg.includes('dangerously')))
    const run = fake(w, 'codex', false, 'turno-sur-17')
    const events = run.stdout.split('\n').map(JSON.parse)
    const inspect = () => observe('codex', events, w)
    assert.equal(inspect().active, false)
    execFileSync(process.execPath, [path.join(w.plugin, 'scripts/codex-hook.js')], {
      cwd: w.cwd, env: w.env, timeout: 15000,
      input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: w.session, cwd: w.cwd, prompt: args.at(-1) }),
    })
    assert.equal(inspect().active, true)
    for (const [kind, patches] of [
      ['sessions', [{ session: 'foreign' }, { repo: '/foreign' }, { plugin: '99.0.0' }, { bootstrap: 'a'.repeat(64) }, { mixedRelease: true }]],
      ['codex-threads', [{ session: 'foreign' }, { cwd: '/foreign' }]],
    ]) {
      const file = path.join(w.env.AETHER_DATA_DIR, kind, w.session + '.json')
      const saved = fs.readFileSync(file, 'utf8')
      for (const patch of patches) {
        fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(saved), ...patch }))
        assert.equal(inspect().bound, false)
        assert.equal(inspect().active, false)
      }
      fs.writeFileSync(file, saved)
    }
    return run
  })
  assert.equal(result.status, 'pass', JSON.stringify(result))
})
