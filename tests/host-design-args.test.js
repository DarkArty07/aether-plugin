'use strict'

// A host starts a full design with just a feature. The MCP server need not have
// inherited any shell exports, and the Writer can stop for clarification.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { fakeCli } = require('./hosts/harness.js')
const agy = require('./hosts/fixtures/agy/artifact.js')
const codex = require('./hosts/fixtures/codex/artifact.js')

const feature = 'specs/001-toy'
const answer = { spec: `${feature}/spec.md`, commit: '', assumptions: [], questions: [], clarify: ['Which file?'] }
const replies = {
  agy: { json: { status: 'SUCCESS', conversation_id: 'fake', response: JSON.stringify(answer), structured_output: answer } },
  codex: { stdout: [
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(answer) } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } },
  ].map((line) => JSON.stringify(line) + '\n').join('') },
}

function setup(t, host) {
  const f = (host === 'agy' ? agy : codex).fixture(t)
  const fake = fakeCli(host, replies[host], { binDir: f.codex?.binDir })
  f.env.PATH = fake.binDir
  f.env.AETHER_LANES_CONFIG = path.join(f.scratch, 'missing.json')
  fs.mkdirSync(path.join(f.repo.dir, feature), { recursive: true })
  fs.writeFileSync(path.join(f.repo.dir, feature, 'intent.md'), '# Intent\n\nWrite a file.\n')
  // Codex starts its MCP server in the plugin folder. It has to find the project from the thread.
  if (host === 'codex') codex.rollout(f, { cwd: f.repo.dir })
  const { callTool } = require(path.join(f.out, 'lib', 'mcp-tools.js'))
  const location = host === 'codex' ? { threadId: 'codex-session' } : { cwd: f.repo.dir }
  const call = (name, args) => callTool(name, args, { ...location, env: f.env, pluginRoot: f.out })
  return { ...f, fake, call }
}

test('codex: design-args keeps the recorded session when MCP omits thread metadata', async (t) => {
  const f = setup(t, 'codex')
  codex.hook(f, 'UserPromptSubmit', { prompt: '$aether-codex:using-aether status' })
  delete f.env.CODEX_THREAD_ID
  const call = codex.mcp(f, { cwd: null, threadId: null })
  const args = await call('aether_plan', { action: 'design-args', feature })
  assert.equal(args.session, 'codex-session', JSON.stringify(args))
  assert.equal(args.repoRoot, f.repo.dir)
})

for (const host of ['agy', 'codex']) {
  test(`${host}: a design with no intent card is an MCP error before a flow starts`, (t) => {
    const { repo, out, env } = setup(t, host)
    const missing = 'specs/002-empty'
    fs.mkdirSync(path.join(repo.dir, missing))
    const params = { name: 'aether_flow', arguments: { action: 'start', name: 'design', feature: missing } }
    if (host === 'codex') params._meta = { threadId: 'codex-session' }
    const response = execFileSync(process.execPath, [path.join(out, 'scripts', 'mcp-server.js')], {
      env, cwd: host === 'codex' ? out : repo.dir, encoding: 'utf8', timeout: 10000,
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }) + '\n',
    })
    const { result } = JSON.parse(response)
    assert.equal(result.isError, true, response)
    assert.match(JSON.parse(result.content[0].text).errors[0], /intent\.md not found/)
    assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'runs')), false)
  })

  test(`${host}: aether_flow starts design from the intent card with no switch in the MCP environment`, async (t) => {
    const { call, fake, repo, out } = setup(t, host)
    const started = await call('aether_flow', { action: 'start', name: 'design', feature })
    assert.ok(started.id, JSON.stringify(started))
    const done = await call('aether_flow', { action: 'wait', id: started.id, maxSeconds: 30 })
    assert.equal(done.result?.status, 'clarify', JSON.stringify(done))
    assert.deepEqual(done.result.questions, answer.clarify)
    const [writer] = fake.calls()
    assert.equal(writer.cwd, repo.dir)
    assert.match(writer.argv.join(' '), /aether-writer|AETHER-ROLE: writer/)
    const { model, effort } = require(path.join(out, 'config', `${host}.json`)).design.roles.writer
    assert.equal(writer.argv[writer.argv.indexOf('--model') + 1], host === 'agy' ? `${model}-${effort}` : model)
  })

  test(`${host}: design-args uses the host settings and respects environment overrides`, async (t) => {
    const { call, env } = setup(t, host)
    const options = async () => {
      const args = await call('aether_plan', { action: 'design-args', feature })
      assert.equal(args.session, `${host}-session`, JSON.stringify(args))
      return [args.superdelegation, args.harnesses]
    }
    assert.deepEqual(await options(), ['off', ''])
    await call('aether_config', { action: 'set', key: 'superdelegation', value: 'true' })
    await call('aether_config', { action: 'set', key: 'harnesses', value: 'claude, muse' })
    assert.deepEqual(await options(), ['on', 'claude,muse'])
    await call('aether_config', { action: 'set', key: 'harnesses', value: 'claude', scope: 'data' })
    assert.deepEqual(await options(), ['on', 'claude'])
    env.AETHER_LANE_HARNESSES = 'muse'
    assert.deepEqual(await options(), ['on', 'muse'])
    env.AETHER_SUPERDELEGATION = 'false'
    assert.deepEqual(await options(), ['off', ''])
  })
}
