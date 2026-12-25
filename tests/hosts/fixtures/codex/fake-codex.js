'use strict'

// A fake `codex exec` for whole workflows: it refuses a flag its captured help does not list, records the role, model,
// effort and sandbox of each call, writes the implementer's file in the folder it runs in (it commits nothing, as
// Codex's sandbox cannot), and answers its schema as `--json` events.

const fs = require('node:fs')
const path = require('node:path')
const { fakeCli, helpFile } = require('../../harness.js')

const SCRIPT = `
const fs = require('node:fs')
const { parseHelp, unknownFlags } = require(FAKES)
const argv = process.argv.slice(2)
if (argv.includes('--version')) { console.log('codex-cli 0.180.0'); process.exit(0) }
const unknown = unknownFlags(parseHelp(fs.readFileSync(HELP, 'utf8')), argv)
if (argv[0] !== 'exec' || unknown.length) { console.error('unknown argument ' + unknown.join(' ')); process.exit(2) }
const value = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null)
const prompt = argv[1]
const role = (/AETHER-ROLE: (\\S+)/.exec(prompt) || [])[1] || null
const unit = (/You are implementing (task-\\d+)/.exec(prompt) || [])[1] || null
const effort = (argv.find((a) => a.startsWith('model_reasoning_effort=')) || '').split('=')[1]
fs.appendFileSync(LOG, JSON.stringify({ role, model: value('--model'), effort, sandbox: value('--sandbox'), unit, cwd: process.cwd() }) + '\\n')
if (role === 'implementer' && unit) fs.writeFileSync(unit + '.txt', 'done\\n')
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
const schema = value('--output-schema')
const out = schema ? JSON.stringify(fill(JSON.parse(fs.readFileSync(schema, 'utf8')))) : 'done'
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: out } }))
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 } }))
`

function fakeCodex({ binDir } = {}) {
  const fake = fakeCli('codex', { stdout: '' }, binDir ? { binDir } : {})
  const log = path.join(fake.binDir, 'codex.roles.jsonl')
  const head = `#!${process.execPath}\nconst FAKES = ${JSON.stringify(require.resolve('../../fakes/fake-cli.js'))}, HELP = ${JSON.stringify(helpFile('codex').file)}, LOG = ${JSON.stringify(log)}\n`
  fs.writeFileSync(fake.executable, head + SCRIPT, { mode: 0o755 })
  return { binDir: fake.binDir, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []) }
}

module.exports = { fakeCodex }
