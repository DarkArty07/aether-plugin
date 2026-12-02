'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN } = require('./helpers.js')

const ROOT = path.join(__dirname, '..')
const json = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), 'utf8'))

const EXT_DESCRIPTION =
  "The Lead's main thread answered by another model over the Anthropic messages protocol, with Remote Control, WebSearch and the rest of the account kept. Set it up with /aether-ext:setup, then start it with aeth-ext."

test('the repository is a marketplace that lists the aether plugin and the aether-ext plugin', () => {
  assert.deepEqual(json(ROOT, '.claude-plugin', 'marketplace.json'), {
    name: 'aether-plugin',
    owner: { name: 'DarkArty07' },
    description: 'Aether Plugin: an opt-in Aether mode for Claude Code, built for RADAR: a Lead, a Writer, a Judge and a supervised swarm.',
    plugins: [
      {
        name: 'aether',
        source: './plugins/aether',
        description:
          "Aether mode: the Lead as the owner's right hand, starting on Sonnet and working along three paths (itself, delegate tasks on models it chooses, or the swarm), a Judge on Opus, and a parallel swarm that implements approved plans. Set it up with /aether:setup after installing, then start it with aeth, or with claude --agent aether:lead --effort xhigh.",
      },
      { name: 'aether-ext', source: './plugins/aether-ext', description: EXT_DESCRIPTION },
    ],
  })
})

test('the aether-ext manifest has a version, no dependencies and no options', () => {
  const manifest = json(ROOT, 'plugins', 'aether-ext', '.claude-plugin', 'plugin.json')
  assert.equal(manifest.name, 'aether-ext')
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.version, '0.2.0')
  assert.equal(manifest.dependencies, undefined)
  assert.equal(manifest.userConfig, undefined)
  assert.equal(manifest.license, 'MIT')
  assert.ok(manifest.description.length > 20)
  assert.doesNotMatch(JSON.stringify(manifest), /router/i)
})

test('the manifest has no dependencies, and declares the superdelegation, harnesses, ops, deadlines, quotabrake, brakepush, observedev and autoissue options', () => {
  const manifest = json(PLUGIN, '.claude-plugin', 'plugin.json')
  assert.equal(manifest.name, 'aether')
  assert.equal('dependencies' in manifest, false)
  const { superdelegation, quotabrake, brakepush, observedev, autoissue, ...rest } = manifest.userConfig
  assert.deepEqual([quotabrake.type, quotabrake.default, brakepush.type, brakepush.default], ['string', '95', 'boolean', false])
  assert.deepEqual([observedev.type, observedev.default], ['boolean', false])
  assert.deepEqual([autoissue.type, autoissue.default], ['boolean', false])
  assert.deepEqual(rest, {
    harnesses: {
      type: 'string',
      title: 'Lane harnesses',
      description:
        "The external harnesses superdelegation may use, comma-separated: agy, codex, grok, cursor, muse. The quota decides the order of the candidates, then the cost per task. Default: agy. Each one runs its CLI without permission prompts in Aether's transactional worktree, with your git, GitHub, package-registry and cloud credentials kept out of its environment. Turn one on only once you accept that risk. Cursor is not tested with a real account.",
      default: 'agy',
    },
    ops: {
      type: 'boolean',
      title: 'Ops in the mod',
      description:
        "Run the swarm's own aether-wt and aether-lane commands in the mod, without a model. On by default. Turn it off when your project's test command needs your shell's environment, which the mod's does not have: the Haiku ops agent then runs them with the Bash tool, as before 0.8.",
      default: true,
    },
    deadlines: {
      type: 'string',
      title: 'Delegate time limits',
      description:
        'How long a delegate task waits, in seconds, for the quota decision, written as quota=3; a value above 10 counts as 10. Default: quota=3.',
      default: 'quota=3',
    },
  })
  assert.deepEqual(superdelegation, {
    type: 'boolean',
    title: 'Superdelegation',
    description:
      "Send everything that is not the Lead to other harnesses (agy, grok, muse, ...) while their quota lasts; native Claude is the fallback. It covers the swarm, the design seats and the Lead's delegate tasks: the ones that only read go to the harness the one rule picks, and the ones that edit files go first to another harness on a worktree of their own, which the Lead merges. Off by default: the external CLIs run without permission prompts and spend other plans' quota. Linux only.",
  })
})

test('superdelegation is a boolean with no default', () => {
  const { userConfig } = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'))
  assert.equal(userConfig.superdelegation.type, 'boolean')
  assert.equal(userConfig.superdelegation.title, 'Superdelegation')
  assert.equal('default' in userConfig.superdelegation, false)
  assert.match(userConfig.superdelegation.description, /^Send everything that is not the Lead to other harnesses/)
  assert.match(userConfig.superdelegation.description, /Off by default/)
  assert.deepEqual(Object.keys(userConfig).sort(), ['autoissue', 'brakepush', 'deadlines', 'harnesses', 'observedev', 'ops', 'quotabrake', 'superdelegation'])
})

test('the manifest no longer declares router, decider or fallback, and deadlines is the quota deadline alone (C7)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'))
  for (const key of ['router', 'decider', 'fallback']) assert.equal(Object.hasOwn(manifest.userConfig, key), false, key)
  assert.equal(manifest.userConfig.deadlines.default, 'quota=3')
})

test("the Lead agent runs on Sonnet, with no body, so Claude Code's own system prompt stays", () => {
  assert.equal(
    fs.readFileSync(path.join(PLUGIN, 'agents', 'lead.md'), 'utf8'),
    '---\nname: lead\ndescription: "Aether Lead: the main session of Aether mode, started with claude --agent aether:lead --effort xhigh. It is not a subagent."\nmodel: sonnet\n---\n',
  )
})

test('validate and test:mod cover both plugins and the marketplace', () => {
  const pkg = json(ROOT, 'package.json')
  assert.match(pkg.description, /plugins\/aether\b.*plugins\/aether-ext/)
  assert.doesNotMatch(pkg.description, /plugin itself/)
  const scripts = pkg.scripts
  assert.equal(scripts.validate, 'claude plugin validate plugins/aether --strict && claude plugin validate plugins/aether-ext --strict && claude plugin validate . --strict')
  assert.equal(scripts['test:mod'], 'claude plugin test plugins/aether && claude plugin test plugins/aether-ext')
  assert.equal(scripts.check, 'npm test --silent && npm run --silent test:mod && npm run --silent validate')
})

test('the types and tsconfig that Claude Code generates for aether-ext are ignored by git', () => {
  const lines = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n')
  assert.ok(lines.includes('plugins/aether-ext/.claude-plugin/types/'))
  assert.ok(lines.includes('plugins/aether-ext/tsconfig.json'))
})
