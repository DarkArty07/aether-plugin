'use strict'

// Autonomous skill search, outside any workflow (spec 060, R1, R5, R6, R9, R10, R11, R13): the search runs in the
// background at session start, at each design and at each delegate task that edits. The topics come from the rule
// (skill-topics.js), never from a model; each topic keeps only its best candidate; a candidate is installed only when
// the code stage and `aether:skill-reviewer` both approve it, and only in the project's own `.agents/skills/`.
// The owner's `skill-install` entries of `.aether/pending.jsonl` drain through the same review.
// Family: skill.

const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { repoPaths } = require('./git.js')
const runLib = require('./run.js')
const { readPending, removePending } = require('./pending.js')
const { deriveTopics } = require('./skill-topics.js')
const design = require('./skill-design.js')
const installLib = require('./skill-install.js')
const skillRules = require('./skill-rules.js')
const { isHashRejected, readAutoRuns, recordAutoRun, recordInstall, recordRejection } = require('./skill-registry.js')

const TRIGGERS = ['startup', 'delegate']
const MAX_TOPICS = 3
const REVIEW_TIMEOUT_MS = 10 * 60 * 1000
const MAX_TEXT_CHARS = 2000
const SOURCE_PATTERN = /^[A-Za-z0-9._~:/-]+$/
const FEATURE_PATTERN = /^specs\/[A-Za-z0-9][A-Za-z0-9._-]*$/
const USAGE = 'usage: aether-plan skills topics [<feature>] [--document <path>] [--payload <path>] [--intent <text>] | aether-plan skills auto [--trigger <startup|delegate>] [--text <text>] | aether-plan skills drain'

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
}

function projectPaths(cwd) {
  const start = cwd || process.cwd()
  try {
    const paths = repoPaths(start)
    return { worktree: paths.worktree, mainRoot: paths.mainRoot }
  } catch {
    const root = path.resolve(start)
    return { worktree: root, mainRoot: root }
  }
}

function errorText(err) {
  return String((err && err.message) || err)
}

// The review of one downloaded skill by `aether:skill-reviewer`, run as a separate process that reads every file of
// the skill with Read. Fails closed: a process that fails, times out, is missing or gives no explicit approval is
// `rejected`, with its reason.
function reviewSkillWithCli(candidate, { env = process.env, runner } = {}) {
  const run = runner || installLib.runSkillBin
  const reject = (reason) => ({ verdict: 'rejected', reasons: [reason] })
  const folder = path.join(candidate.dir, '.agents', 'skills', candidate.name)
  const files = Array.isArray(candidate.files) ? candidate.files : []
  const message = [
    `Review the downloaded skill "${candidate.name}" (from ${candidate.source || 'an unknown source'}) searched for the topic "${candidate.topic}".`,
    `Its folder is ${folder}.`,
    'Read with Read every file of this list, one by one, then give your verdict as one JSON object:',
    ...files.map((rel) => `- ${rel}`),
  ].join('\n')
  let response = null
  try {
    response = run('claude', ['--print', '--agent', 'aether:skill-reviewer', '--model', 'sonnet', message], {
      cwd: candidate.dir,
      timeoutMs: REVIEW_TIMEOUT_MS,
      env,
    })
  } catch (err) {
    return reject(`the reviewer did not run: ${errorText(err)}`)
  }
  if (!response || response.timedOut) return reject('the reviewer timed out')
  if (response.error || response.status !== 0) {
    const detail = String(response.stderr || (response.error && response.error.message) || `exit ${response.status}`).trim().split('\n')[0]
    return reject(`the reviewer did not run: ${detail}`)
  }
  const block = stripAnsi(response.stdout).match(/\{[\s\S]*\}/)
  let verdict = null
  try {
    verdict = block ? JSON.parse(block[0]) : null
  } catch {
    verdict = null
  }
  if (!verdict || typeof verdict !== 'object') return reject('the reviewer gave no explicit verdict')
  if (verdict.verdict === 'approved' && Array.isArray(verdict.reasons) && verdict.reasons.length === 0) {
    return { verdict: 'approved', reasons: [] }
  }
  const reasons = Array.isArray(verdict.reasons) ? verdict.reasons.filter((entry) => typeof entry === 'string') : []
  return { verdict: 'rejected', reasons: reasons.length > 0 ? reasons : ['the reviewer did not approve the skill'] }
}

// Calls the reviewer and reads its answer; a throw is a rejection, never an install.
function reviewWith(reviewer, candidate) {
  try {
    const answer = reviewer(candidate)
    if (answer && answer.verdict === 'approved') return { approved: true, reasons: [] }
    const reasons = answer && Array.isArray(answer.reasons) ? answer.reasons.filter((entry) => typeof entry === 'string') : []
    return { approved: false, reasons: reasons.length > 0 ? reasons : ['the reviewer did not approve the skill'] }
  } catch (err) {
    return { approved: false, reasons: [`the reviewer failed: ${errorText(err)}`] }
  }
}

// The skill targets of one pending `skills add` command: { source, name } for each source. `name` is null when the
// command names no skill, which no install can resolve.
function skillTargets(command) {
  const install = skillRules.parseInstall(command)
  if (!install) return []
  const tokens = String(command).split(/\s+/)
  const flag = tokens.findIndex((token) => token === '--skill' || token === '-s')
  const named = flag >= 0 && tokens[flag + 1] ? tokens[flag + 1] : null
  return install.sources.map((raw) => {
    const at = raw.lastIndexOf('@')
    const fromSource = at > 0 && !raw.slice(at + 1).includes('/') ? raw.slice(at + 1) : null
    return { source: fromSource ? raw.slice(0, at) : raw, name: named || fromSource }
  })
}

function skillFolder(root, name) {
  return path.join(root, '.agents', 'skills', name)
}

function isSkillFolder(dir) {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

function projectSkillNames(root) {
  try {
    return fs.readdirSync(path.join(root, '.agents', 'skills'))
  } catch {
    return []
  }
}

// The lock of the project lists each installed skill with its hash, as installForDesign does.
function updateSkillsLock(projectRoot, { name, source, hash }) {
  const lockFile = path.join(projectRoot, 'skills-lock.json')
  if (!fs.existsSync(lockFile)) return null
  try {
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'))
    lock.skills = lock.skills && typeof lock.skills === 'object' ? lock.skills : {}
    lock.skills[name] = { ...(lock.skills[name] || {}), source, computedHash: hash }
    if (typeof lock.version !== 'number') lock.version = 1
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + '\n')
    return null
  } catch (err) {
    return `skills-lock.json was not updated: ${errorText(err)}`
  }
}

// One pending target: verified when already installed, else downloaded, cache-checked, code-reviewed, reviewed and
// installed in the owner's project or rejected into rejected.jsonl. Answers true when the target is settled (its
// pending entry may go), false when it must wait for a retry (no name, a bad source, a failed download).
function drainTarget(target, ctx) {
  const { name, source } = target
  const { mainRoot, worktree, home, dataDir, env, runner, reviewer, result } = ctx
  if (!name || !installLib.ID_PATTERN.test(name)) {
    result.errors.push(`skill-install of "${source}" names no valid skill: kept in the owner's list`)
    return false
  }
  if (isSkillFolder(skillFolder(mainRoot, name)) || isSkillFolder(skillFolder(worktree, name))) {
    result.verified.push(name)
    return true
  }
  if (!SOURCE_PATTERN.test(source)) {
    result.errors.push(`${name}: invalid source "${source}": not downloaded`)
    return false
  }
  const downloaded = installLib.fetchForReview({ source, name, env, runner, root: mainRoot })
  if (!downloaded.ok) {
    result.errors.push(`${name}: ${downloaded.errors.join('; ')}`)
    return false
  }
  const discard = () => {
    installLib.removeDir(downloaded.dir)
    installLib.removeReviewRootIfEmpty(mainRoot)
  }
  const cached = dataDir ? isHashRejected(dataDir, downloaded.hash) : null
  if (cached) {
    discard()
    result.rejected.push({ name, source, reasons: cached.reasons.length > 0 ? cached.reasons : ['rejected before: same content'] })
    return true
  }
  const skillDir = path.join(downloaded.dir, '.agents', 'skills', name)
  const topic = { id: name, label: name.split('-').join(' '), skillKeywords: [name] }
  let code
  try {
    code = design.codeReview(skillDir, { topic, installedNames: projectSkillNames(mainRoot), acceptedKeys: [] })
  } catch (err) {
    code = { ok: false, problems: [`the code stage failed: ${errorText(err)}`] }
  }
  const rejectWith = (reasons) => {
    discard()
    if (dataDir) {
      recordRejection(dataDir, { hash: downloaded.hash, name, source, topic: name, repo: mainRoot, reasons, time: Date.now() })
    }
    result.rejected.push({ name, source, reasons })
    return true
  }
  if (!code.ok) return rejectWith(code.problems)
  const files = installLib.listEntries(skillDir).filter((entry) => entry.kind === 'file').map((entry) => entry.rel).sort()
  const review = reviewWith(reviewer, { name, source, topic: name, dir: downloaded.dir, files })
  if (!review.approved) return rejectWith(review.reasons)
  const copied = installLib.copyReviewed({ from: skillDir, name, hash: downloaded.hash, projectRoot: mainRoot, home })
  discard()
  if (!copied.ok) {
    result.errors.push(`${name}: ${copied.errors.join('; ')}`)
    return false
  }
  if (dataDir) {
    recordInstall(dataDir, { time: Date.now(), session: null, source, scope: 'project', repo: mainRoot, name, path: skillFolder(mainRoot, name), hash: copied.hash })
  }
  const lockWarning = updateSkillsLock(mainRoot, { name, source, hash: copied.hash })
  if (lockWarning) result.errors.push(`${name}: ${lockWarning}`)
  result.installed.push({ name, source, project: mainRoot })
  return true
}

// Resolves the owner's `skill-install` entries of <mainRoot>/.aether/pending.jsonl in that project. Verified,
// installed and rejected entries leave the list; a failed one stays for the next drain.
function drainPendingSkills({ cwd, home = os.homedir(), dataDir, env = process.env, runner, reviewer } = {}) {
  const paths = projectPaths(cwd)
  const reviewFn = reviewer || ((candidate) => reviewSkillWithCli(candidate, { env, runner }))
  const result = { installed: [], verified: [], rejected: [], errors: [], removed: 0 }
  const ctx = { mainRoot: paths.mainRoot, worktree: paths.worktree, home, dataDir, env, runner, reviewer: reviewFn, result }
  const entries = readPending(paths.mainRoot).filter((entry) => entry.class === 'skill-install')
  for (const entry of entries) {
    const targets = skillTargets(entry.command)
    if (targets.length === 0) {
      result.errors.push(`skill-install entry without a source: kept in the owner's list`)
      continue
    }
    let settled = true
    for (const target of targets) {
      try {
        if (!drainTarget(target, ctx)) settled = false
      } catch (err) {
        result.errors.push(`${target.name || target.source}: ${errorText(err)}`)
        settled = false
      }
    }
    if (settled) {
      const same = JSON.stringify(entry)
      result.removed += removePending(paths.mainRoot, (parsed) => JSON.stringify(parsed) === same)
    }
  }
  return result
}

// Searches the topics of the rule (at most 3), reviews each best candidate and installs it or discards it.
// Records the run in auto-runs.jsonl. Never throws: a network or CLI failure is one of the run's errors.
function runAutoSkills({ cwd, text = '', trigger = 'startup', home = os.homedir(), dataDir, env = process.env, runner, reviewer } = {}) {
  const paths = projectPaths(cwd)
  const reviewFn = reviewer || ((candidate) => reviewSkillWithCli(candidate, { env, runner }))
  const out = { installed: [], rejected: [], errors: [] }
  try {
    const drained = drainPendingSkills({ cwd, home, dataDir, env, runner, reviewer: reviewFn })
    out.installed.push(...drained.installed)
    out.rejected.push(...drained.rejected)
    out.errors.push(...drained.errors)
  } catch (err) {
    out.errors.push(`drain failed: ${errorText(err)}`)
  }
  // One state per run, so each run keeps its own cap of installs; the state file is removed when the run ends.
  const feature = `auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  try {
    const topics = deriveTopics({ cwd, text, home, dataDir }).slice(0, MAX_TOPICS)
    if (topics.length > 0) {
      const found = design.findForDesign({ cwd, feature, home, dataDir, env, runner, ruleTopics: topics, scoutTopics: [], now: Date.now() })
      out.errors.push(...found.errors)
      for (const candidate of found.candidates) {
        const review = reviewWith(reviewFn, candidate)
        if (review.approved) {
          const done = design.installForDesign({ cwd, feature, id: candidate.id, home, dataDir, env, now: Date.now() })
          if (done.ok) out.installed.push({ name: done.name, source: candidate.source, project: paths.worktree })
          else out.errors.push(...done.errors)
        } else {
          design.discardForDesign({ id: candidate.id, cwd, feature, dataDir, reasons: review.reasons })
          out.rejected.push({ name: candidate.name, source: candidate.source, reasons: review.reasons })
        }
      }
    }
  } catch (err) {
    out.errors.push(`search failed: ${errorText(err)}`)
  } finally {
    if (dataDir) {
      try {
        fs.rmSync(path.join(dataDir, 'skills', 'design-state', `${feature}.json`), { force: true })
      } catch {}
    }
  }
  recordAutoRun(dataDir, {
    time: Date.now(),
    repo: paths.mainRoot,
    project: paths.mainRoot,
    trigger,
    installed: out.installed,
    rejected: out.rejected,
    errors: out.errors,
  })
  return out
}

function defaultSpawner(cmd, args, opts) {
  return spawn(cmd, args, opts)
}

// Starts `aether-plan skills auto` in the background and returns at once. Off when AETHER_AUTO_SKILLS is 0.
function spawnAutoSkills({ cwd, text = '', trigger = 'startup', dataDir, env = process.env, spawner } = {}) {
  if (env.AETHER_AUTO_SKILLS === '0') return { launched: false }
  if (!TRIGGERS.includes(trigger)) return { launched: false }
  const bin = path.join(__dirname, '..', 'bin', 'aether-plan')
  const args = [bin, 'skills', 'auto', '--trigger', trigger]
  if (typeof text === 'string' && text.trim()) args.push('--text', text.slice(0, MAX_TEXT_CHARS))
  const childEnv = dataDir ? { ...env, AETHER_DATA_DIR: dataDir } : { ...env }
  try {
    const child = (spawner || defaultSpawner)(process.execPath, args, { cwd: cwd || process.cwd(), detached: true, stdio: 'ignore', env: childEnv })
    child.unref()
    return { launched: true }
  } catch {
    return { launched: false }
  }
}

// One line for the session start: the last recorded background run of the project and/or that a search was launched.
function startupAutoNotice({ dataDir, repo, launched = false } = {}) {
  const parts = []
  const runs = dataDir ? readAutoRuns(dataDir, repo ? { repo } : {}) : []
  const last = runs[runs.length - 1]
  if (last) {
    const installed = (last.installed || []).map((entry) => entry.name).filter(Boolean)
    const rejected = (last.rejected || []).map((entry) => entry.name).filter(Boolean)
    if (installed.length > 0) parts.push(`installed ${installed.join(', ')} in ${last.project || last.repo}`)
    if (rejected.length > 0) parts.push(`rejected ${rejected.join(', ')}`)
    if ((last.errors || []).length > 0) parts.push(`the search failed: ${String(last.errors[0])}`)
  }
  if (launched) parts.push('a skill search started in the background')
  if (parts.length === 0) return ''
  return `Aether skills: ${parts.join('; ')}.`.replace(/\s*\n\s*/g, ' ')
}

function topicsFor({ cwd, feature, documentPath, text, home, dataDir }) {
  const intentPath = feature ? path.join(feature, 'intent.md') : null
  return deriveTopics({ cwd, text, intentPath, documentPath, home, dataDir })
}

// `skills topics|auto|drain` as one JSON line. Usage errors exit 1; a run's result exits 0.
function main(argv, { cwd = process.cwd(), stdout = process.stdout, env = process.env } = {}) {
  const fail = (message) => {
    stdout.write(JSON.stringify({ ok: false, errors: [message || USAGE], warnings: [] }) + '\n')
    return 1
  }
  const args = Array.isArray(argv) ? argv : []
  const rest = args[0] === 'skills' ? args.slice(1) : args
  const [sub, ...tail] = rest
  const home = env.HOME || os.homedir()
  const dataDir = runLib.dataDir(env)
  const flags = (list, allowed) => {
    const values = {}
    const positional = []
    for (let i = 0; i < list.length; i++) {
      if (list[i].startsWith('--')) {
        if (!allowed.includes(list[i]) || i + 1 >= list.length) return null
        values[list[i]] = list[++i]
      } else {
        positional.push(list[i])
      }
    }
    return { values, positional }
  }
  try {
    if (sub === 'drain') {
      if (tail.length > 0) return fail()
      stdout.write(JSON.stringify(drainPendingSkills({ cwd, home, dataDir, env })) + '\n')
      return 0
    }
    if (sub === 'auto') {
      const parsed = flags(tail, ['--trigger', '--text'])
      if (!parsed || parsed.positional.length > 0) return fail()
      const trigger = parsed.values['--trigger'] || 'startup'
      if (!TRIGGERS.includes(trigger)) return fail(`unknown trigger "${trigger}"`)
      stdout.write(JSON.stringify(runAutoSkills({ cwd, text: parsed.values['--text'] || '', trigger, home, dataDir, env })) + '\n')
      return 0
    }
    if (sub === 'topics') {
      const parsed = flags(tail, ['--document', '--payload', '--intent'])
      if (!parsed || parsed.positional.length > 1) return fail()
      const feature = parsed.positional[0] || null
      if (feature && !FEATURE_PATTERN.test(feature)) return fail(`invalid feature "${feature}"`)
      let text = parsed.values['--intent'] || ''
      if (parsed.values['--payload']) {
        text = fs.readFileSync(path.resolve(cwd, parsed.values['--payload']), 'utf8')
      }
      const topics = topicsFor({ cwd, feature, documentPath: parsed.values['--document'] || null, text, home, dataDir })
      stdout.write(JSON.stringify({ ok: true, topics, errors: [], warnings: [] }) + '\n')
      return 0
    }
    return fail()
  } catch (err) {
    stdout.write(JSON.stringify({ ok: false, errors: [errorText(err)], warnings: [] }) + '\n')
    return 0
  }
}

module.exports = {
  TRIGGERS,
  MAX_TOPICS,
  USAGE,
  reviewSkillWithCli,
  drainPendingSkills,
  runAutoSkills,
  spawnAutoSkills,
  startupAutoNotice,
  skillTargets,
  main,
}
