'use strict'

// The downloader and byte-for-byte installer behind `aether-plan skills`
// (spec 045, R23): one download, a hash of the review, and a verified copy.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, tempDir } = require('./helpers.js')
const installLib = require('../plugins/aether/lib/skill-install.js')
const design = require('../plugins/aether/lib/skill-design.js')
const { computedHash } = require('../plugins/aether/lib/skill-registry.js')

function putTrusted(dataDir, authors) {
  const file = path.join(dataDir, 'skills', 'trusted.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ authors }))
}

function writeSkill(root, name, { description = 'Build Godot scenes with GDScript.', body = ['Do the work.'] } = {}) {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), ['---', `name: ${name}`, `description: ${description}`, '---', '', ...body].join('\n') + '\n')
  return dir
}

function fakeBin(t, { behavior = 'ok', skill = 'godot-helper' } = {}) {
  const dir = tempDir(t, 'aether-fake-install-')
  const home = tempDir(t, 'aether-fake-install-home-')
  const src = path.join(dir, 'src', skill)
  writeSkill(path.join(dir, 'src'), skill)
  const bin = path.join(dir, 'skills-fake')
  fs.writeFileSync(bin, `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
if (args[0] !== 'add' || args[1] !== 'acme/scene' || args[2] !== '--skill' || args[3] !== ${JSON.stringify(skill)}) process.exit(2)
${behavior === 'missing' ? 'process.exit(1)' : `fs.cpSync(${JSON.stringify(src)}, path.join(process.cwd(), '.agents', 'skills', ${JSON.stringify(skill)}), { recursive: true })`}
`)
  fs.chmodSync(bin, 0o755)
  return { env: { AETHER_SKILLS_BIN: bin, HOME: home }, home, dir }
}

test('fetchForReview downloads once into an isolated folder under .aether/tmp/skill-review/ of the worktree and writes review.json', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  putTrusted(data, ['acme'])
  const fake = fakeBin(t)
  const r = installLib.fetchForReview({ source: 'acme/scene', name: 'godot-helper', env: fake.env, root: repo.dir })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.ok(r.dir.startsWith(path.join(repo.dir, '.aether', 'tmp', 'skill-review') + path.sep), r.dir)
  assert.ok(!path.resolve(r.dir).startsWith(path.join(repo.dir, '.agents', 'skills') + path.sep), 'never in .agents/skills')
  assert.ok(!path.resolve(r.dir).startsWith(path.join(repo.dir, '.claude', 'skills') + path.sep), 'never in .claude/skills')
  assert.equal(r.hash, computedHash(path.join(r.dir, '.agents', 'skills', 'godot-helper')))
  const review = JSON.parse(fs.readFileSync(path.join(r.dir, 'review.json'), 'utf8'))
  assert.equal(review.name, 'godot-helper')
  assert.equal(review.source, 'acme/scene')
  assert.equal(review.author, 'acme')
  assert.equal(review.hash, r.hash)
})

test('fetchForReview fails when the download leaves no skill folder, and leaves no review folder', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  putTrusted(data, ['acme'])
  const fake = fakeBin(t, { behavior: 'missing' })
  const r = installLib.fetchForReview({ source: 'acme/scene', name: 'godot-helper', env: fake.env, root: repo.dir })
  assert.equal(r.ok, false)
  assert.ok(r.errors.length > 0)
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'tmp', 'skill-review', 'godot-helper')), false)
})

test('copyReviewed copies byte for byte, links .claude/skills and verifies the hash', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  const from = writeSkill(tempDir(t, 'aether-review-'), 'godot-helper')
  fs.mkdirSync(path.join(from, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(from, 'scripts', 'run.js'), 'console.log(1)\n')
  const hash = computedHash(from)
  const r = installLib.copyReviewed({ from, name: 'godot-helper', hash, projectRoot: repo.dir, home: tempDir(t, 'aether-home-') })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.hash, hash)
  const to = path.join(repo.dir, '.agents', 'skills', 'godot-helper')
  for (const rel of ['SKILL.md', path.join('scripts', 'run.js')]) {
    assert.equal(fs.readFileSync(path.join(to, rel), 'utf8'), fs.readFileSync(path.join(from, rel), 'utf8'), rel)
  }
  const link = path.join(repo.dir, '.claude', 'skills', 'godot-helper')
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true)
  assert.equal(fs.realpathSync(link), fs.realpathSync(to))
})

test('copyReviewed removes the copy and fails when the hash differs', (t) => {
  const repo = makeRepo(t)
  const from = writeSkill(tempDir(t, 'aether-review-'), 'godot-helper')
  const r = installLib.copyReviewed({ from, name: 'godot-helper', hash: '0'.repeat(64), projectRoot: repo.dir, home: tempDir(t, 'aether-home-') })
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /hash/i)
  assert.equal(fs.existsSync(path.join(repo.dir, '.agents', 'skills', 'godot-helper')), false)
})

test('copyReviewed never overwrites and never writes under home', (t) => {
  const repo = makeRepo(t)
  const home = tempDir(t, 'aether-home-')
  const from = writeSkill(tempDir(t, 'aether-review-'), 'godot-helper')
  const existing = writeSkill(path.join(repo.dir, '.agents', 'skills'), 'godot-helper', { description: 'The owners own stew book.' })
  const before = fs.readFileSync(path.join(existing, 'SKILL.md'), 'utf8')
  const r = installLib.copyReviewed({ from, name: 'godot-helper', hash: computedHash(from), projectRoot: repo.dir, home })
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /already exists/)
  assert.equal(fs.readFileSync(path.join(existing, 'SKILL.md'), 'utf8'), before)
  assert.equal(fs.existsSync(path.join(home, '.agents', 'skills')), false)
})

test('copyReviewed refuses a name that is not a safe path segment and writes nothing', async (t) => {
  for (const name of ['../godot-x', 'a/godot', '-godot']) {
    await t.test(name, () => {
      const repo = makeRepo(t)
      const from = writeSkill(tempDir(t, 'aether-review-'), 'godot-helper')
      const r = installLib.copyReviewed({ from, name, hash: computedHash(from), projectRoot: repo.dir, home: tempDir(t, 'aether-home-') })
      assert.equal(r.ok, false)
      assert.ok(r.errors.length > 0)
      assert.equal(fs.existsSync(path.join(repo.dir, '.agents')), false, 'nothing is written to the project')
    })
  }
})

test('skill-install.js runs no git command and no global install flag', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'aether', 'lib', 'skill-install.js'), 'utf8')
  for (const needle of ['git add', 'git commit', '-g', '--global']) {
    assert.equal(text.includes(needle), false, `skill-install.js contains ${needle}`)
  }
})

test('codeReview refuses a skill that carries node_modules or .git, and passes the same skill without them (046 minor 41)', (t) => {
  const topic = { id: 'godot', label: 'godot', skillKeywords: ['godot'] }
  const clean = writeSkill(tempDir(t, 'aether-review-clean-'), 'godot-helper')
  assert.equal(design.codeReview(clean, { topic }).ok, true, 'the control skill passes')
  const withModules = writeSkill(tempDir(t, 'aether-review-modules-'), 'godot-helper')
  fs.mkdirSync(path.join(withModules, 'node_modules'))
  fs.writeFileSync(path.join(withModules, 'node_modules', 'x.js'), 'module.exports = 1\n')
  const modules = design.codeReview(withModules, { topic })
  assert.equal(modules.ok, false)
  assert.ok(modules.problems.some((p) => p.includes('node_modules/x.js')), JSON.stringify(modules.problems))
  const withGit = writeSkill(tempDir(t, 'aether-review-git-'), 'godot-helper')
  fs.mkdirSync(path.join(withGit, '.git'))
  fs.writeFileSync(path.join(withGit, '.git', 'config'), '[core]\n')
  const git = design.codeReview(withGit, { topic })
  assert.equal(git.ok, false)
  assert.ok(git.problems.some((p) => p.includes('.git/config')), JSON.stringify(git.problems))
})

// Spec 060, eighth review, finding 8: copyReviewed never writes a project skill under the home folder, nor under
// ~/.agents or ~/.claude, whatever the caller passes.
test('eighth review, finding 8: copyReviewed refuses a project root equal to home, or inside ~/.agents or ~/.claude, and writes nothing', (t) => {
  const home = tempDir(t, 'aether-install-home-')
  const from = writeSkill(tempDir(t, 'aether-install-src-'), 'godot-helper')
  const hash = computedHash(from)
  for (const projectRoot of [home, path.join(home, '.agents'), path.join(home, '.claude')]) {
    fs.mkdirSync(projectRoot, { recursive: true })
    const before = fs.readdirSync(projectRoot).sort()
    const copied = installLib.copyReviewed({ from, name: 'godot-helper', hash, projectRoot, home })
    assert.equal(copied.ok, false, `refused for ${projectRoot}`)
    assert.match(copied.errors.join(' '), /home|personal|global/, copied.errors.join(' '))
    assert.deepEqual(fs.readdirSync(projectRoot).sort(), before, `nothing written in ${projectRoot}`)
    assert.equal(fs.existsSync(path.join(projectRoot, '.agents', 'skills', 'godot-helper')), false)
    assert.equal(fs.existsSync(path.join(projectRoot, '.claude', 'skills', 'godot-helper')), false)
  }
})
