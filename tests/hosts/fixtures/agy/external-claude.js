'use strict'

// A fake Claude Code CLI for the external lane: it refuses a flag its captured help does not list, records each call,
// writes and commits its unit's file when it may edit, and answers its schema.

const fs = require('node:fs')
const path = require('node:path')
const { fakeCli, helpFile } = require('../../harness.js')

const SCRIPT = `
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { parseHelp, unknownFlags } = require(FAKES)
const argv = process.argv.slice(2)
if (argv.includes('--version')) { console.log('2.1.358'); process.exit(0) }
const unknown = unknownFlags(parseHelp(fs.readFileSync(HELP, 'utf8')), argv)
if (unknown.length) { console.error('unknown option ' + unknown.join(' ')); process.exit(1) }
const value = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null)
const prompt = value('-p') || ''
const readOnly = argv.includes('--tools')
const unit = (/task-\\d+/.exec(prompt) || [])[0]
fs.appendFileSync(LOG, JSON.stringify({ readOnly, model: value('--model'), cwd: process.cwd(), head: prompt.slice(0, 80) }) + '\\n')
if (!readOnly) {
  fs.writeFileSync(unit + '.txt', 'done\\n')
  execFileSync('git', ['add', unit + '.txt'])
  execFileSync('git', ['commit', '-q', '-m', unit])
}
const fill = (s) => {
  if (!s) return 'ok'
  if (s.enum) return s.enum[0]
  const type = Array.isArray(s.type) ? s.type[0] : s.type
  if (type === 'object') return Object.fromEntries((s.required || []).map((k) => [k, fill((s.properties || {})[k])]))
  if (type === 'array') return []
  if (type === 'integer' || type === 'number') return 0
  if (type === 'boolean') return false
  return 'x'
}
const out = fill(JSON.parse(value('--json-schema') || 'null'))
console.log(JSON.stringify({ type: 'result', is_error: false, session_id: 'fake', result: JSON.stringify(out), structured_output: out, usage: { input_tokens: 5, output_tokens: 5 } }))
`

function externalClaude() {
  const fake = fakeCli('claude', { stdout: '' })
  const log = path.join(fake.binDir, 'claude.external.jsonl')
  const head = `#!${process.execPath}\nconst FAKES = ${JSON.stringify(require.resolve('../../fakes/fake-cli.js'))}, HELP = ${JSON.stringify(helpFile('claude').file)}, LOG = ${JSON.stringify(log)}\n`
  fs.writeFileSync(fake.executable, head + SCRIPT, { mode: 0o755 })
  return { binDir: fake.binDir, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []) }
}

module.exports = { externalClaude }
