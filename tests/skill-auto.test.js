'use strict'

// Spec 060 (R1, R5, R6, R9, R10, R11, R13, R15): the background search, the review outside a workflow and the
// drain of the owner's skill-install entries. Every case runs in a throwaway repository, with a stub for the
// skills CLI (the runner), a stub reviewer and a stub spawner: no network, no model, no real install.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, tempDir, runBin, PLAN_BIN } = require('./helpers.js')
const auto = require('../plugins/aether/lib/skill-auto.js')
const { appendPending, readPending } = require('../plugins/aether/lib/pending.js')
const { computedHash, readAutoRuns, readInstalls, readRejections } = require('../plugins/aether/lib/skill-registry.js')

const { drainPendingSkills, runAutoSkills, reviewSkillWithCli, spawnAutoSkills, startupAutoNotice } = auto

const approve = () => ({ verdict: 'approved', reasons: [] })
const reject = (reason = 'stub: the skill does not pass the review') => ({ verdict: 'rejected', reasons: [reason] })

// A project with a Godot manifest: the rule derives the `godot` topic, so a search runs.
function setup(t) {
  const { dir: repo } = makeRepo(t)
  fs.writeFileSync(path.join(repo, 'project.godot'), '[application]\n')
  return { repo, dataDir: tempDir(t, 'aether-data-'), home: tempDir(t, 'aether-home-') }
}

// A topic label such as "Godot Engine" has spaces; the search answer names it with its slug.
const slug = (query) => query.toLowerCase().split(/\s+/).join('-')

function writeSkillMd(dir, name, description) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\nUse this skill for ${description}.\n`)
}

// A skills CLI stub: `find <query>` answers the lines of `find(query)`; `add <source> --skill <name>` writes the
// downloaded folder under its working directory, as the real CLI does into the review folder.
function skillsCli({ find = () => [], descriptions = {}, fail = null } = {}) {
  const calls = []
  const runner = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, cwd: opts.cwd })
    if (fail) return { status: 1, stdout: '', stderr: fail, timedOut: false, error: null }
    if (args.includes('find')) {
      const lines = find(args[args.indexOf('find') + 1]) || []
      return { status: 0, stdout: lines.join('\n') + '\n', stderr: '', timedOut: false, error: null }
    }
    if (args.includes('add')) {
      const name = args[args.indexOf('--skill') + 1]
      writeSkillMd(path.join(opts.cwd, '.agents', 'skills', name), name, descriptions[name] || `${name} skill`)
    }
    return { status: 0, stdout: '', stderr: '', timedOut: false, error: null }
  }
  return { runner, calls }
}

function addPendingInstall(repo, command) {
  appendPending(repo, { time: Date.now(), session: 's1', class: 'skill-install', command, cwd: repo, mode: 'log' })
}

function skillInstalled(root, name) {
  return fs.existsSync(path.join(root, '.agents', 'skills', name, 'SKILL.md'))
}

test('drainPendingSkills: verifies already-installed skill without overwriting and reviews+installs missing ones', (t) => {
  const { repo, dataDir, home } = setup(t)
  const kept = path.join(repo, '.agents', 'skills', 'nodejs-backend-patterns')
  writeSkillMd(kept, 'nodejs-backend-patterns', 'original project copy')
  const before = computedHash(kept)
  addPendingInstall(repo, 'npx skills add wshobson/agents --skill nodejs-backend-patterns')
  addPendingInstall(repo, 'npx skills add gamedev-skills/awesome-gamedev-agent-skills --skill godot-ui-control')
  addPendingInstall(repo, 'npx skills add github/awesome-copilot --skill github-issues')
  const { runner, calls } = skillsCli({ descriptions: { 'godot-ui-control': 'Godot UI control', 'github-issues': 'GitHub issues' } })
  const reviewed = []
  const reviewer = (candidate) => {
    reviewed.push(candidate.name)
    return candidate.name === 'github-issues' ? reject('stub: scope') : approve()
  }

  const out = drainPendingSkills({ cwd: repo, home, dataDir, env: {}, runner, reviewer })

  // 1. Already installed: verified, not overwritten, no download for it.
  assert.deepEqual(out.verified, ['nodejs-backend-patterns'])
  assert.equal(computedHash(kept), before)
  assert.equal(calls.some((c) => c.args.includes('nodejs-backend-patterns')), false)
  // 2. Missing and approved: installed in the project's own skills folder.
  assert.deepEqual(out.installed.map((entry) => entry.name), ['godot-ui-control'])
  assert.ok(skillInstalled(repo, 'godot-ui-control'))
  // 3. Missing and rejected: not installed, its hash kept in rejected.jsonl.
  assert.deepEqual(out.rejected.map((entry) => entry.name), ['github-issues'])
  assert.equal(fs.existsSync(path.join(repo, '.agents', 'skills', 'github-issues')), false)
  const rejection = readRejections(dataDir).find((entry) => entry.name === 'github-issues')
  assert.ok(rejection && /^[0-9a-f]{64}$/.test(rejection.hash))
  assert.deepEqual(reviewed.sort(), ['github-issues', 'godot-ui-control'])
  // Every entry is resolved, so the owner's list keeps none of them; nothing reached the home folder.
  assert.equal(readPending(repo).filter((entry) => entry.class === 'skill-install').length, 0)
  assert.equal(out.removed, 3)
  assert.equal(fs.existsSync(path.join(home, '.agents', 'skills')), false)
  assert.deepEqual(out.errors, [])
})

test('runAutoSkills: degrades gracefully without throwing on network or missing CLI error', (t) => {
  const { repo, dataDir, home } = setup(t)
  const failingRunner = () => ({ status: 1, stdout: '', stderr: 'ENOTFOUND registry', timedOut: false, error: null })
  const out = runAutoSkills({ cwd: repo, trigger: 'startup', home, dataDir, env: {}, runner: failingRunner, reviewer: () => approve() })
  assert.ok(out.errors.length > 0)
  const runs = readAutoRuns(dataDir, { repo })
  assert.equal(runs.length, 1)
  assert.ok(runs[0].errors.length > 0)
  assert.equal(runs[0].trigger, 'startup')
})

test('runAutoSkills: a missing CLI (spawn error) is recorded as an error and does not throw', (t) => {
  const { repo, dataDir, home } = setup(t)
  const missing = () => ({ status: null, stdout: '', stderr: '', timedOut: false, error: new Error('spawn npx ENOENT') })
  const out = runAutoSkills({ cwd: repo, trigger: 'delegate', home, dataDir, env: {}, runner: missing, reviewer: () => approve() })
  assert.ok(out.errors.some((message) => /ENOENT/.test(message)))
  assert.equal(readAutoRuns(dataDir, { repo })[0].trigger, 'delegate')
})

test('runAutoSkills: searches at most 3 topics, installs only the best candidate per topic, and discards rejects', (t) => {
  const { repo, dataDir, home } = setup(t)
  // Manifests for many stacks: the rule produces more topics than the 3 a moment may search.
  fs.writeFileSync(path.join(repo, 'requirements.txt'), 'flask\n')
  fs.writeFileSync(path.join(repo, 'Cargo.toml'), '[package]\n')
  fs.writeFileSync(path.join(repo, 'Dockerfile'), 'FROM node\n')
  const queries = []
  const { runner } = skillsCli({
    find: (query) => {
      queries.push(query)
      const s = slug(query)
      return [`best-author/${s}-pack@${s}-best best ${query} skill`, `other/${s}-pack@${s}-second second ${query} skill`]
    },
  })
  const reviewed = []
  const reviewer = (candidate) => {
    reviewed.push(candidate.name)
    return approve()
  }
  const out = runAutoSkills({ cwd: repo, trigger: 'startup', home, dataDir, env: {}, runner, reviewer })

  assert.ok(new Set(queries).size <= 3, `searched ${new Set(queries).size} topics`)
  assert.ok(out.installed.length >= 1 && out.installed.length <= 3, `installed ${out.installed.length}`)
  // Only the best candidate of each searched topic is reviewed or installed: the second-ranked one never is.
  assert.equal(reviewed.some((name) => /-second$/.test(name)), false)
  for (const entry of out.installed) {
    assert.ok(skillInstalled(repo, entry.name), `${entry.name} lands in the project`)
  }
  assert.equal(fs.existsSync(path.join(home, '.agents', 'skills')), false, 'nothing global')
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills')), false, 'nothing global')
})

test('runAutoSkills: a reviewer that rejects keeps the skill out of the project and records its hash in rejected.jsonl', (t) => {
  const { repo, dataDir, home } = setup(t)
  const { runner } = skillsCli({ find: (query) => [`someone/pack@${slug(query)}-tool ${query} tool`] })
  const out = runAutoSkills({ cwd: repo, trigger: 'delegate', home, dataDir, env: {}, runner, reviewer: () => reject('stub: unsafe') })

  assert.deepEqual(out.installed, [])
  assert.ok(out.rejected.length >= 1)
  assert.ok(out.rejected.every((entry) => Array.isArray(entry.reasons) && entry.reasons.includes('stub: unsafe')))
  assert.equal(fs.existsSync(path.join(repo, '.agents', 'skills')), false)
  assert.ok(readRejections(dataDir).some((entry) => entry.reasons.includes('stub: unsafe')))
  assert.equal(fs.existsSync(path.join(repo, '.aether', 'tmp', 'skill-review')), false, 'the review folder is removed')
})

test('runAutoSkills: a reviewer that throws is treated as a rejection, never as an install', (t) => {
  const { repo, dataDir, home } = setup(t)
  const { runner } = skillsCli({ find: (query) => [`dev/pack@${slug(query)}-tool ${query} tool`] })
  const out = runAutoSkills({ cwd: repo, trigger: 'startup', home, dataDir, env: {}, runner, reviewer: () => { throw new Error('boom') } })
  assert.deepEqual(out.installed, [])
  assert.ok(out.rejected.some((entry) => entry.reasons.some((reason) => /boom/.test(reason))))
  assert.equal(readInstalls(dataDir).length, 0)
})

test('reviewSkillWithCli: approves only an explicit approved verdict and fails closed otherwise', (t) => {
  const dir = tempDir(t, 'aether-review-')
  const candidate = { name: 'godot-ui-control', topic: 'godot', source: 'gamedev-skills/awesome-gamedev-agent-skills', dir, files: ['SKILL.md'] }
  const answer = (stdout, extra = {}) => ({ status: 0, stdout, stderr: '', timedOut: false, error: null, ...extra })
  const calls = []
  const ok = reviewSkillWithCli(candidate, {
    env: {},
    runner: (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts.cwd })
      return answer('{ "verdict": "approved", "reasons": [] }')
    },
  })
  assert.deepEqual(ok, { verdict: 'approved', reasons: [] })
  assert.equal(calls[0].cmd, 'claude')
  assert.deepEqual(calls[0].args.slice(0, 5), ['--print', '--agent', 'aether:skill-reviewer', '--model', 'sonnet'])
  assert.equal(calls[0].cwd, dir)

  const cases = [
    ['a rejected verdict', answer('{ "verdict": "rejected", "reasons": ["reads ~/.ssh"] }')],
    ['no JSON at all', answer('I looked and it seems fine.')],
    ['approved with reasons (contradictory)', answer('{ "verdict": "approved", "reasons": ["unsafe"] }')],
    ['a failed process', answer('', { status: 1, stderr: 'claude: not logged in' })],
    ['a missing CLI', { status: null, stdout: '', stderr: '', timedOut: false, error: new Error('spawn claude ENOENT') }],
    ['a timeout', { status: null, stdout: '', stderr: '', timedOut: true, error: null }],
  ]
  for (const [label, response] of cases) {
    const out = reviewSkillWithCli(candidate, { env: {}, runner: () => response })
    assert.equal(out.verdict, 'rejected', label)
    assert.ok(out.reasons.length > 0, `${label} gives a reason`)
  }
})

test('spawnAutoSkills: spawns the detached bin in the background, unrefs it, and stays off when AETHER_AUTO_SKILLS is 0', (t) => {
  const dir = tempDir(t, 'aether-spawn-')
  const spawned = []
  const spawner = (cmd, args, opts) => {
    const child = { unref() { child.unrefed = true } }
    spawned.push({ cmd, args, opts, child })
    return child
  }
  const launched = spawnAutoSkills({ cwd: dir, text: 'build a godot game', trigger: 'startup', dataDir: dir, env: {}, spawner })
  assert.deepEqual(launched, { launched: true })
  assert.equal(spawned.length, 1)
  assert.equal(spawned[0].args[0], PLAN_BIN)
  assert.deepEqual(spawned[0].args.slice(1), ['skills', 'auto', '--trigger', 'startup', '--text', 'build a godot game'])
  assert.equal(spawned[0].opts.detached, true)
  assert.equal(spawned[0].opts.stdio, 'ignore')
  assert.equal(spawned[0].child.unrefed, true)

  const off = spawnAutoSkills({ cwd: dir, trigger: 'delegate', dataDir: dir, env: { AETHER_AUTO_SKILLS: '0' }, spawner })
  assert.deepEqual(off, { launched: false })
  assert.equal(spawned.length, 1, 'no second spawn')
})

test('startupAutoNotice: one synchronous line with the last background result and the launch', (t) => {
  const { repo, dataDir, home } = setup(t)
  assert.equal(startupAutoNotice({ dataDir, repo, launched: false }), '')
  const launchLine = startupAutoNotice({ dataDir, repo, launched: true })
  assert.match(launchLine, /background/)
  assert.ok(!launchLine.includes('\n'))

  const { runner } = skillsCli({ find: (query) => [`dev/pack@${slug(query)}-tool ${query} tool`] })
  runAutoSkills({ cwd: repo, trigger: 'startup', home, dataDir, env: {}, runner, reviewer: () => reject('stub: no') })
  const line = startupAutoNotice({ dataDir, repo, launched: false })
  assert.ok(line.length > 0 && !line.includes('\n'))
  assert.match(line, /rejected/)
})

test('skills CLI: topics answers the derived topics, and an unknown trigger is a usage error', (t) => {
  const { repo } = setup(t)
  const topics = runBin(PLAN_BIN, ['skills', 'topics', '--intent', 'build a godot game'], repo)
  assert.equal(topics.status, 0)
  assert.equal(topics.json.ok, true)
  assert.ok(topics.json.topics.some((topic) => topic.id === 'godot'))
  const bad = runBin(PLAN_BIN, ['skills', 'auto', '--trigger', 'nope'], repo)
  assert.equal(bad.status, 1)
  assert.equal(bad.json.ok, false)
})
