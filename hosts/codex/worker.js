'use strict'

// The worker of aether-flow on Codex CLI (spec 074, plan §5): one `codex exec` call of one role, with the role's text
// in the prompt (Codex has no --agent) and the exact model and effort of its rung.
// Family: host.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { createCodex } = require('./lib/harness/codex.js')
const table = require('./config/codex.json')

// These roles only read: Codex's own read-only sandbox holds them.
const READ_ONLY = new Set(['judge', 'supervisor', 'reviewer', 'mapper', 'skill-scout', 'skill-reviewer'])
const TIMEOUT_SECONDS = { implementer: 2700, writer: 2700, examiner: 1800 }
const PACKAGE = /^Package: when you are done, run `(\S+) diff (\S+) (\S+)` from (.+)\.$/m

// The model codex runs for a tier of a workflow: a rung of the ladder names it, and a tier of Claude is translated.
const modelOf = (tier) => table.tiers[tier] || tier || table.tiers.haiku

function roleText(role) {
  try {
    return fs.readFileSync(path.join(__dirname, 'agents', `${role}.md`), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim()
  } catch {
    return ''
  }
}

function argvOf({ role, tier, effort, schemaFile = null, prompt }) {
  const asked = [`AETHER-ROLE: ${role}`, roleText(role), prompt].filter(Boolean).join('\n\n')
  const args = createCodex().argv({ model: modelOf(tier), level: effort || 'high', schemaFile, prompt: asked, editsCode: role === 'implementer' })
  if (READ_ONLY.has(role)) args[args.indexOf('workspace-write')] = 'read-only'
  return args
}

function exec(argv, cwd, { env = process.env, timeoutMs = 1200000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, env: { ...env, AETHER_HARNESS: 'codex', AETHER_PLUGIN_ROOT: __dirname }, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    child.on('error', (err) => resolve({ stdout, stderr: err.message, exitCode: 127 }))
    child.on('close', (code) => resolve({ stdout, stderr, exitCode: code === null ? 124 : code }))
  })
}

// Codex's sandbox cannot write git metadata, so what an editing role left is committed for it.
function commitAll(cwd, message) {
  const git = (...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (!git('status', '--porcelain', '--', '.', ':!.aether').stdout.trim()) return false
  git('add', '-A', '--', '.', ':!.aether')
  return git('commit', '-q', '-m', message).status === 0
}

// The diff package the supervisor reads, built again after the implementer's work is committed. Only this plugin's
// aether-wt runs.
function buildPackage(prompt) {
  const found = PACKAGE.exec(prompt)
  if (!found) return
  const [, bin, run, unit, root] = found
  const own = path.join(__dirname, 'bin', 'aether-wt')
  if (path.resolve(bin) !== own) return
  spawnSync(process.execPath, [own, 'diff', run, unit], { cwd: root, encoding: 'utf8' })
}

async function run({ role, tier, effort, schema, prompt, cwd }) {
  const scratch = schema ? fs.mkdtempSync(path.join(os.tmpdir(), 'aether-codex-schema-')) : null
  try {
    const schemaFile = scratch ? path.join(scratch, 'schema.json') : null
    if (schemaFile) fs.writeFileSync(schemaFile, JSON.stringify(schema))
    const answer = await exec(argvOf({ role, tier, effort, schemaFile, prompt }), cwd, { timeoutMs: (TIMEOUT_SECONDS[role] || 1200) * 1000 })
    const parsed = createCodex().parse(answer, { required: (schema && schema.required) || [] })
    if (answer.exitCode !== 0) throw new Error(`codex ${role}: ${parsed.reason}`)
    if (role === 'implementer') {
      commitAll(cwd, `aether: ${(/task-\d+/.exec(prompt) || ['unit'])[0]} by the Codex implementer`)
      buildPackage(prompt)
    }
    return { result: schema ? parsed.structured || parsed.response : parsed.response, usage: parsed.usage }
  } finally {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true })
  }
}

module.exports = { run, argvOf, modelOf, exec, commitAll }
