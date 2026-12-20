// #321 real. El listado de modelos entregaba al proceso hijo todas las variables del dueño, claves y tokens incluidos; la revisión de una skill que falla, agota el tiempo o no da veredicto no instala nada.
// Evidencia: skills y revisor sustituidos en un repositorio temporal (la revisión y la instalación reales, sin red ni modelo) y un proceso de listado sustituido que registra su entorno; los dos aspectos de revisión se comprueban sin cambios de producto, y el entorno del listado se corrige cuando la prueba muestra la clave.

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, tempDir, PLUGIN } = require('./helpers.js')
const { appendPending, readPending } = require(path.join(PLUGIN, 'lib', 'pending.js'))
const { readInstalls, readRejections } = require(path.join(PLUGIN, 'lib', 'skill-registry.js'))
const { drainPendingSkills } = require(path.join(PLUGIN, 'lib', 'skill-auto.js'))
const { listModels } = require(path.join(PLUGIN, 'lib', 'model-listing.js'))

// The background search is off in the suite (tests/helpers.js); these drains run with it on, as the delegate tests do.
const AUTO_ON = { AETHER_AUTO_SKILLS: '1' }
const SKILL = 'godot-ui-control'
const SKILL_COMMAND = `npx skills add gamedev-skills/awesome-gamedev-agent-skills --skill ${SKILL}`

function setup(t) {
  const { dir: repo } = makeRepo(t)
  return { repo, dataDir: tempDir(t, 'aether-data-'), home: tempDir(t, 'aether-home-') }
}

function addPendingInstall(repo) {
  appendPending(repo, { time: Date.now(), session: 's1', class: 'skill-install', command: SKILL_COMMAND, cwd: repo, mode: 'log' })
}

// A substitute for the skills CLI: `add --skill <name>` writes the downloaded folder under its working directory.
function skillsCli() {
  const runner = (cmd, args, opts = {}) => {
    if (args.includes('add')) {
      const name = args[args.indexOf('--skill') + 1]
      const dir = path.join(opts.cwd, '.agents', 'skills', name)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} skill\n---\n\nUse this skill for ${name}.\n`)
    }
    return { status: 0, stdout: '', stderr: '', timedOut: false, error: null }
  }
  return runner
}

// The skills CLI plus a substitute for the reviewer process (`claude --print --agent aether:skill-reviewer`). The reviewer
// answers with `answer` or, when `timedOut`, as a process that ran out of time. The real reviewSkillWithCli reads the answer.
function runnerWithReviewer({ answer = null, timedOut = false } = {}) {
  const skills = skillsCli()
  const reviews = []
  const runner = (cmd, args, opts) => {
    if (cmd !== 'claude') return skills(cmd, args, opts)
    reviews.push(args)
    if (timedOut) {
      return { status: null, stdout: '', stderr: '', timedOut: true, error: Object.assign(new Error('spawnSync claude ETIMEDOUT'), { code: 'ETIMEDOUT' }) }
    }
    return { status: 0, stdout: JSON.stringify(answer), stderr: '', timedOut: false, error: null }
  }
  return { runner, reviews }
}

const skillInstalled = (root, name) => fs.existsSync(path.join(root, '.agents', 'skills', name))
const skillLinked = (root, name) => {
  try {
    fs.lstatSync(path.join(root, '.claude', 'skills', name))
    return true
  } catch {
    return false
  }
}

test('#321: a skill that fails its review is not installed and not trusted', (t) => {
  const { repo, dataDir, home } = setup(t)
  addPendingInstall(repo)
  const { runner, reviews } = runnerWithReviewer({ answer: { verdict: 'rejected', reasons: ['stub: the skill reads a credential path'] } })

  const out = drainPendingSkills({ cwd: repo, home, dataDir, env: AUTO_ON, runner })

  assert.equal(reviews.length, 1, 'the reviewer read the downloaded skill once')
  assert.deepEqual(out.installed, [], 'a rejected skill is not installed')
  assert.deepEqual(out.rejected.map((entry) => entry.name), [SKILL])
  assert.match(out.rejected[0].reasons[0], /credential path/)
  assert.equal(skillInstalled(repo, SKILL), false)
  assert.equal(skillLinked(repo, SKILL), false)
  assert.equal(skillInstalled(home, SKILL), false)
  // Not trusted: no install record names the skill, and the rejection is on record for this content.
  assert.equal(readInstalls(dataDir).some((entry) => entry.name === SKILL), false)
  assert.equal(readRejections(dataDir).filter((entry) => entry.name === SKILL).length, 1)
  assert.deepEqual(out.errors, [])
  // The rejection settles the owner's entry: it leaves the list.
  assert.equal(readPending(repo).filter((entry) => entry.class === 'skill-install').length, 0)
})

test('#321: a review that times out installs nothing and records the skill as pending', (t) => {
  const { repo, dataDir, home } = setup(t)
  addPendingInstall(repo)
  const { runner, reviews } = runnerWithReviewer({ timedOut: true })

  const out = drainPendingSkills({ cwd: repo, home, dataDir, env: AUTO_ON, runner })

  assert.equal(reviews.length, 1, 'the reviewer was asked once and did not answer')
  assert.deepEqual(out.installed, [])
  assert.ok(out.errors.some((message) => new RegExp(`${SKILL}: the reviewer timed out`).test(message)), out.errors.join(' | '))
  assert.equal(skillInstalled(repo, SKILL), false)
  assert.equal(skillLinked(repo, SKILL), false)
  assert.equal(readInstalls(dataDir).length, 0)
  // No content was judged, so no rejection is recorded and the owner's entry stays pending for the next drain.
  assert.equal(readRejections(dataDir).length, 0)
  const pending = readPending(repo).filter((entry) => entry.class === 'skill-install')
  assert.equal(pending.length, 1)
  assert.equal(pending[0].command, SKILL_COMMAND)
  assert.equal(out.removed, 0)
})

test('#321: a skill reviewed and approved is installed once', (t) => {
  const { repo, dataDir, home } = setup(t)
  addPendingInstall(repo)
  const { runner, reviews } = runnerWithReviewer({ answer: { verdict: 'approved', reasons: [] } })

  const first = drainPendingSkills({ cwd: repo, home, dataDir, env: AUTO_ON, runner })

  assert.equal(reviews.length, 1)
  assert.deepEqual(first.installed.map((entry) => entry.name), [SKILL])
  assert.ok(skillInstalled(repo, SKILL))
  assert.equal(readInstalls(dataDir).filter((entry) => entry.name === SKILL).length, 1)

  // The same entry again (a second run of the owner's list): the skill is verified in place, not reviewed or installed again.
  addPendingInstall(repo)
  const second = drainPendingSkills({ cwd: repo, home, dataDir, env: AUTO_ON, runner })

  assert.equal(reviews.length, 1, 'an installed skill is not reviewed again')
  assert.deepEqual(second.installed, [])
  assert.deepEqual(second.verified, [SKILL])
  assert.equal(readInstalls(dataDir).filter((entry) => entry.name === SKILL).length, 1)
})

// A process substitute for the model listing: it records the environment it was given and answers one model id.
function recordingSpawn(seen) {
  return (command, args, opts) => {
    seen.push({ command, args, env: opts.env })
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    process.nextTick(() => {
      child.stdout.emit('data', Buffer.from('gemini-4-neon-high\n'))
      child.emit('close', 0)
    })
    return child
  }
}

test('#321: the model listing runs with an explicit environment and carries no key of the owner', async (t) => {
  const binDir = tempDir(t)
  const bin = path.join(binDir, 'agy')
  fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n')
  fs.chmodSync(bin, 0o755)
  const ownerKey = 'sk-owner-test-not-real'
  // The owner's environment as the session holds it: the keys of several providers and a token, next to what a CLI needs.
  const owner = {
    ...process.env,
    PATH: binDir,
    HOME: tempDir(t, 'aether-home-'),
    OPENAI_API_KEY: ownerKey,
    ANTHROPIC_API_KEY: `${ownerKey}-anthropic`,
    GITHUB_TOKEN: `${ownerKey}-github`,
    AWS_SECRET_ACCESS_KEY: `${ownerKey}-aws`,
  }
  const seen = []

  const listed = await listModels('agy', { env: owner, spawn: recordingSpawn(seen) })

  assert.deepEqual(listed, { status: 'ok', ids: ['gemini-4-neon-high'] })
  assert.equal(seen.length, 1, 'one listing process ran')
  const childEnv = seen[0].env
  for (const name of Object.keys(childEnv)) {
    assert.doesNotMatch(name, /_(KEY|TOKEN|SECRET)$/, `${name} reached the listing`)
  }
  for (const name of Object.keys(process.env)) {
    if (/_(KEY|TOKEN|SECRET)$/.test(name)) assert.equal(Object.hasOwn(childEnv, name), false, `${name} reached the listing`)
  }
  assert.equal(Object.values(childEnv).some((value) => String(value).includes(ownerKey)), false, 'no owner key value reached the listing')
  assert.equal(childEnv.PATH, binDir, 'the listing keeps the PATH it needs')
})
