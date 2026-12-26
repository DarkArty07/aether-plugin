'use strict'

// The worker of aether-flow on Antigravity CLI (spec 074, plan §5): one `agy -p` call of one role, with the role's
// agent and the exact model of its rung.
// Family: host.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { createAgy } = require('./lib/harness/agy.js')
const { extractJsonObject } = require('./lib/harness/structured.js')
const table = require('./config/agy.json')

// These roles only read. agy's own hooks of their agent deny writes; --sandbox restricts their terminal too.
const READ_ONLY = new Set(['judge', 'supervisor', 'reviewer', 'mapper', 'skill-scout', 'skill-reviewer'])
const TIMEOUT_SECONDS = { implementer: 2700, writer: 2700, examiner: 1800 }
const PACKAGE = /^Package: when you are done, run `(\S+) diff (\S+) (\S+)` from (.+)\.$/m

// The model agy runs for a tier of a workflow: a rung of the ladder names it, and a tier of Claude is translated.
const modelOf = (tier) => table.tiers[tier] || tier || table.tiers.haiku

function argvOf({ role, tier, effort, schemaFile, prompt }) {
  const args = createAgy().argv({
    model: modelOf(tier),
    level: effort || 'high',
    schemaFile,
    timeoutSeconds: TIMEOUT_SECONDS[role] || 1200,
    prompt,
  })
  if (!schemaFile) args.splice(args.indexOf('--json-schema'), 2)
  args.push('--agent', `aether-${role}`, '--disable-slash-commands')
  if (READ_ONLY.has(role)) args.push('--sandbox')
  return args
}

function exec(argv, cwd) {
  return new Promise((resolve) => {
    const env = { ...process.env, AETHER_HARNESS: 'agy', AETHER_PLUGIN_ROOT: __dirname }
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    child.on('error', (err) => resolve({ stdout, stderr: err.message, exitCode: 127 }))
    child.on('close', (code) => resolve({ stdout, stderr, exitCode: code === null ? 124 : code }))
  })
}

// The diff package the supervisor reads. The implementer is told to build it; the worker builds it again after it,
// so a supervisor on another harness can start even when the implementer did not. Only this plugin's aether-wt runs.
function buildPackage(prompt) {
  const found = PACKAGE.exec(prompt)
  if (!found) return
  const [, bin, run, unit, root] = found
  const own = path.join(__dirname, 'bin', 'aether-wt')
  if (path.resolve(bin) !== own) return
  spawnSync(process.execPath, [own, 'diff', run, unit], { cwd: root, encoding: 'utf8' })
}

// agy can emit the Complexity table as one string per row even with --json-schema.
// Only that field of the plan Writer has this representation. Keep all other values
// for the workflow's schema check, including lists with non-text entries.
function writerResult(role, schema, result) {
  if (role !== 'writer' || schema?.properties?.plan?.type !== 'string' || schema.properties.complexity?.type !== 'string') return result
  const plan = typeof result === 'string' ? extractJsonObject(result) : result
  const rows = plan?.complexity
  if (!Array.isArray(rows) || !rows.every(row => typeof row === 'string')) return result
  return { ...plan, complexity: rows.join('\n') }
}

async function run({ role, tier, effort, schema, prompt, cwd }) {
  const scratch = schema ? fs.mkdtempSync(path.join(os.tmpdir(), 'aether-agy-schema-')) : null
  try {
    const schemaFile = scratch ? path.join(scratch, 'schema.json') : null
    if (schemaFile) fs.writeFileSync(schemaFile, JSON.stringify(schema))
    const answer = await exec(argvOf({ role, tier, effort, schemaFile, prompt }), cwd)
    const parsed = createAgy().parse(answer, { required: (schema && schema.required) || [] })
    // An answer that is not clean is handed back as text: the engine retries it once and then fails the call.
    if (answer.exitCode !== 0) throw new Error(`agy ${role}: ${parsed.reason}`)
    if (role === 'implementer') buildPackage(prompt)
    const result = schema ? parsed.structured || parsed.response : parsed.response
    return { result: writerResult(role, schema, result), usage: parsed.usage }
  } finally {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true })
  }
}

module.exports = { run, argvOf, modelOf, writerResult }
