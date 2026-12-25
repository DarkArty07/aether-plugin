#!/usr/bin/env node
'use strict'

// Validate the two plugins and the marketplace with `claude plugin validate --strict --json`, and fail on any error or
// warning except the two the plugin accepts on purpose: the warning that claude.ai refuses files in bin/ (Aether runs
// its bins by path) and the missing icon (ICON_MISSING). Then it assembles the artifact of every host adapter in
// hosts/ into a temporary folder and checks it against rules V1 to V8 (spec 074, plan §4). Nothing here calls a model.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const assembler = require('./assemble.js')
const { matchesAny } = require('../plugins/aether/lib/globs.js')

const ROOT = path.join(__dirname, '..')
const TARGETS = ['plugins/aether', 'plugins/aether-ext', '.']
const BIN_WARNING_PREFIX = 'claude.ai refuses a plugin with files in its bin/ folder'

function collectItems(report) {
  const items = []
  const collect = (part) => {
    if (!part) return
    for (const error of part.errors || []) items.push({ ...error, severity: 'error' })
    for (const warning of part.warnings || []) items.push({ ...warning, severity: 'warning' })
  }
  collect(report.manifest)
  for (const content of report.contents || []) collect(content)
  collect(report.directory)
  for (const finding of (report.directory && report.directory.findings) || []) items.push(finding)
  return items
}

const errorMessage = (err) => (typeof err === 'string' ? err : (err && err.message) || JSON.stringify(err))

// The messages of the errors and warnings of one report that are not one of the two accepted warnings,
// plus directory.failure or top-level error/errors when present.
function unexpectedWarnings(report) {
  const problems = collectItems(report)
    .filter((item) => item.severity === 'error' || item.severity === 'warning')
    .filter((item) => !isAcceptedWarning(item))
    .map((item) => item.message)

  if (report.directory && report.directory.failure) problems.push(errorMessage(report.directory.failure))
  if (report.error) problems.push(errorMessage(report.error))
  for (const err of report.errors || []) problems.push(errorMessage(err))
  return problems
}

function isAcceptedWarning(item) {
  if (item.severity !== 'warning') return false
  if (item.code === 'ICON_MISSING') return true
  return item.path === 'bin' && typeof item.message === 'string' && item.message.startsWith(BIN_WARNING_PREFIX)
}

function validateTarget(target, { run } = {}) {
  const result =
    run ||
    spawnSync('claude', ['plugin', 'validate', target, '--strict', '--json'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
  if (result.error) return { target, problems: [`could not run claude: ${result.error.message}`] }
  let report
  try {
    report = JSON.parse(result.stdout)
  } catch {
    return { target, problems: [`no JSON report from claude (exit ${result.status}): ${(result.stderr || result.stdout).trim()}`] }
  }
  const problems = unexpectedWarnings(report)
  if (problems.length === 0 && result.status !== 0 && !collectItems(report).some(isAcceptedWarning)) {
    const detail = result.stderr && result.stderr.trim() ? `: ${result.stderr.trim()}` : ''
    problems.push(`claude exited ${result.status} with no accepted warnings${detail}`)
  }
  return { target, problems }
}

// --- the artifacts of the other hosts (spec 074, plan §4) --------------------------------------

const SCRIPT = /\.(js|mjs|cjs|jsx)$/
// A literal relative specifier of require(), import() or import ... from. A computed one is not judged.
const SPECIFIER = /(?:\brequire\(\s*|\bimport\(\s*|^\s*(?:import|export)\b[^'"\n]*?\bfrom\s*|^\s*\}\s*from\s*|^\s*import\s*)(['"])(\.{1,2}(?:\/[^'"\n]*)?)\1/gm

const inside = (dir, target) => !path.relative(dir, target).startsWith('..') && !path.isAbsolute(path.relative(dir, target))
const isFile = (file) => fs.existsSync(file) && fs.statSync(file).isFile()
const resolves = (target) => [target, `${target}.js`, `${target}.json`, path.join(target, 'index.js')].some(isFile)

function isScript(dir, file) {
  if (SCRIPT.test(file)) return true
  return file.startsWith('bin/') && /^#!.*\bnode\b/.test(fs.readFileSync(path.join(dir, file), 'utf8').split('\n')[0])
}

// Every "command" string of a hooks file, at any depth.
function hookCommands(value) {
  if (Array.isArray(value)) return value.flatMap(hookCommands)
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, v]) => (key === 'command' && typeof v === 'string' ? [v] : hookCommands(v)))
}

// V5: every literal relative require and every path of a hook command lands on a file of the artifact, resolved
// from the folder it runs in.
function closureProblems(dir, files, host) {
  const problems = []
  const add = (file, message) => problems.push({ rule: 'V5', path: file, message })
  for (const file of files.filter((f) => isScript(dir, f))) {
    for (const [, , specifier] of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(SPECIFIER)) {
      const target = path.resolve(dir, path.dirname(file), specifier)
      if (!inside(dir, target) || !resolves(target)) add(file, `"${specifier}" resolves to no file of the artifact`)
    }
  }
  const variables = host.rootVariables || ['CLAUDE_PLUGIN_ROOT']
  for (const file of files.filter((f) => path.basename(f) === 'hooks.json')) {
    let commands
    try {
      commands = hookCommands(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')))
    } catch (err) {
      add(file, `not JSON: ${err.message}`)
      continue
    }
    const cwd = host.hookCwd === 'root' ? dir : path.join(dir, path.dirname(file))
    for (const command of commands) {
      for (const word of command.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || []) {
        let token = word.replace(/["']/g, '')
        for (const name of variables) token = token.split(`\${${name}}`).join(dir).split(`$${name}`).join(dir)
        if (!token.includes('/') || token.startsWith('-') || token.startsWith('/dev/')) continue
        const target = path.resolve(cwd, token)
        if (!inside(dir, target) || !isFile(target)) add(file, `the hook command names ${word}, which is no file of the artifact`)
      }
    }
  }
  return problems
}

// V6: the manifest is where the adapter says, keeps to the allowed keys, carries the adapter's version, and the
// marketplace, when there is one, offers that same plugin from inside the artifact.
function manifestProblems(dir, host) {
  const declared = host.manifest || {}
  if (!declared.path) return [{ rule: 'V6', path: 'host.json', message: 'it declares no "manifest.path"' }]
  const problems = []
  const add = (file, message) => problems.push({ rule: 'V6', path: file, message })
  const read = (file) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
    } catch (err) {
      add(file, `missing or not JSON: ${err.message}`)
      return null
    }
  }
  const manifest = read(declared.path)
  if (!manifest) return problems
  if (declared.allowedKeys) for (const key of Object.keys(manifest)) if (!declared.allowedKeys.includes(key)) add(declared.path, `the key "${key}" is not allowed`)
  if (typeof manifest.name !== 'string' || !manifest.name) add(declared.path, 'it has no "name"')
  if (manifest.version !== undefined && manifest.version !== host.version) add(declared.path, `its version ${manifest.version} is not ${host.version} of host.json`)
  if (!declared.marketplace) return problems
  const market = read(declared.marketplace)
  if (!market) return problems
  const entry = (market.plugins || []).find((plugin) => plugin.name === manifest.name)
  if (!entry) {
    add(declared.marketplace, `no plugin named ${manifest.name}`)
    return problems
  }
  const source = typeof entry.source === 'string' ? entry.source : entry.source && entry.source.path
  const target = typeof source === 'string' ? path.resolve(dir, source) : null
  if (!target || !inside(dir, target) || !fs.existsSync(target)) add(declared.marketplace, `the source of ${entry.name} is not a folder of the artifact`)
  if (entry.version !== undefined && entry.version !== host.version) add(declared.marketplace, `its version ${entry.version} is not ${host.version} of host.json`)
  return problems
}

// V7: no text of the artifact and no file of the adapter names another host, except where the adapter says why.
function termProblems(dir, files, sources) {
  const { core, host } = sources
  const forbidden = Object.entries(core.terms || {}).filter(([id]) => id !== host.id).flatMap(([, terms]) => terms)
  const own = new Set([...assembler.adapterFiles(sources).shipped])
  const exceptions = host.exceptions || []
  const problems = exceptions
    .filter((e) => typeof e.reason !== 'string' || !e.reason.trim())
    .map((e) => ({ rule: 'V7', path: e.path, message: `the exception for "${e.term}" gives no reason` }))
  for (const file of files.filter((f) => f.endsWith('.md') || own.has(f))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8')
    for (const term of forbidden.filter((t) => text.includes(t))) {
      const excused = exceptions.some((e) => e.term === term && matchesAny(file, [e.path]) && typeof e.reason === 'string' && e.reason.trim())
      if (!excused) problems.push({ rule: 'V7', path: file, message: `it says "${term}", a term of another host` })
    }
  }
  return problems
}

// The problems of the artifact in dir, assembled for hostId from the tree at root: [] when rules V1 to V8 hold.
function checkArtifact(dir, hostId, { root = assembler.ROOT } = {}) {
  const sources = assembler.loadSources(hostId, root)
  const { coreDir, coreFiles, host } = sources
  const problems = []
  const add = (rule, file, message) => problems.push({ rule, path: file, message })
  const files = assembler.walk(dir).filter((file) => file !== assembler.LOCK)
  const present = new Set(files)
  const hashOf = (file) => assembler.sha256(fs.readFileSync(path.join(dir, file)))

  problems.push(...assembler.adapterProblems(sources))
  const stale = assembler.sectionProblems(sources)
  problems.push(...stale)
  const unjudged = new Set([...stale.map((p) => p.path), ...(host.overrides || [])])

  // V1: each core file is its source, or for a text what the declared rewriting gives.
  for (const file of coreFiles.filter((f) => !unjudged.has(f))) {
    if (!present.has(file)) add('V1', file, 'a core file is missing')
    else if (hashOf(file) !== assembler.sha256(assembler.coreContent(sources, file))) add('V1', file, 'it differs from its source')
  }

  problems.push(...closureProblems(dir, files, host))
  problems.push(...manifestProblems(dir, host))
  problems.push(...termProblems(dir, files, sources))

  // V8: the lock names this version and exactly these contents.
  let lock = null
  try {
    lock = JSON.parse(fs.readFileSync(path.join(dir, assembler.LOCK), 'utf8'))
  } catch (err) {
    add('V8', assembler.LOCK, `missing or not JSON: ${err.message}`)
  }
  if (lock) {
    if (lock.host !== hostId || lock.version !== host.version) add('V8', assembler.LOCK, `it says ${lock.host} ${lock.version}, the adapter is ${hostId} ${host.version}`)
    const locked = lock.files || {}
    for (const file of files) if (locked[file] !== hashOf(file)) add('V8', file, locked[file] ? 'its content is not the one locked' : 'it is not in the lock')
    for (const file of Object.keys(locked)) if (!present.has(file)) add('V8', file, 'locked and missing')
    const coreHashes = (lock.core && lock.core.files) || {}
    for (const [file, hash] of Object.entries(coreHashes)) {
      const source = path.join(coreDir, file)
      if (!isFile(source) || assembler.sha256(fs.readFileSync(source)) !== hash) add('V8', file, 'the core changed since the artifact was assembled')
    }
  }
  return problems
}

// Assembles every adapter of hosts/ into a temporary folder and checks it.
function validateHosts({ root = assembler.ROOT } = {}) {
  const hostsDir = path.join(root, 'hosts')
  if (!fs.existsSync(hostsDir)) return []
  const ids = fs.readdirSync(hostsDir).filter((id) => fs.existsSync(path.join(hostsDir, id, 'host.json'))).sort()
  return ids.map((id) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), `aether-validate-${id}-`))
    try {
      assembler.assemble(id, out, { root })
      return { target: `hosts/${id}`, problems: checkArtifact(out, id, { root }).map((p) => `${p.rule} ${p.path}: ${p.message}`) }
    } catch (err) {
      return { target: `hosts/${id}`, problems: [err.message] }
    } finally {
      fs.rmSync(out, { recursive: true, force: true })
    }
  })
}

function main() {
  const hosts = validateHosts()
  const failed = [...TARGETS.map((target) => validateTarget(target)), ...hosts].filter((result) => result.problems.length > 0)
  if (failed.length === 0) {
    console.log(`validate: ${TARGETS.join(', ')} pass (accepted: the bin/ warning and ICON_MISSING)`)
    console.log(hosts.length ? `validate: ${hosts.map((h) => h.target).join(', ')} pass V1 to V8` : 'validate: no host adapter in hosts/ yet: V1 to V8 had nothing to assemble')
    return 0
  }
  for (const { target, problems } of failed) {
    console.error(`validate: ${target} has problems:`)
    for (const problem of problems) console.error(`  - ${problem}`)
  }
  return 1
}

if (require.main === module) process.exitCode = main()

module.exports = { unexpectedWarnings, validateTarget, checkArtifact, validateHosts }
