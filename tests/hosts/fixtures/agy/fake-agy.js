'use strict'

// A fake `agy -p` for whole workflows: it refuses a flag its captured help does not list, records the agent and the
// model of each call, commits the implementer's file in the folder it runs in, and answers its schema.

const fs = require('node:fs')
const path = require('node:path')
const { fakeCli, helpFile } = require('../../harness.js')

const SCRIPT = `
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { parseHelp, unknownFlags } = require(FAKES)
const argv = process.argv.slice(2)
if (argv.includes('--version')) { console.log('1.6.4'); process.exit(0) }
const unknown = unknownFlags(parseHelp(fs.readFileSync(HELP, 'utf8')), argv)
if (unknown.length) { console.error('unknown flag ' + unknown.join(' ')); process.exit(2) }
const value = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null)
const role = String(value('--agent')).replace('aether-', '')
const unit = (/You are implementing (task-\\d+)/.exec(value('-p') || '') || [])[1] || null
fs.appendFileSync(LOG, JSON.stringify({ role, model: value('--model'), unit, cwd: process.cwd() }) + '\\n')
if (role === 'implementer' && unit) {
  fs.writeFileSync(unit + '.txt', 'done\\n')
  execFileSync('git', ['add', unit + '.txt'])
  execFileSync('git', ['commit', '-q', '-m', unit])
}
const schemaFile = value('--json-schema')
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
const out = fill(schemaFile ? JSON.parse(fs.readFileSync(schemaFile, 'utf8')) : null)
console.log(JSON.stringify({ status: 'SUCCESS', conversation_id: 'fake', response: JSON.stringify(out), structured_output: out, usage: { total_tokens: 10 } }))
`

function fakeAgy() {
  const fake = fakeCli('agy', { stdout: '' })
  const log = path.join(fake.binDir, 'agy.roles.jsonl')
  const head = `#!${process.execPath}\nconst FAKES = ${JSON.stringify(require.resolve('../../fakes/fake-cli.js'))}, HELP = ${JSON.stringify(helpFile('agy').file)}, LOG = ${JSON.stringify(log)}\n`
  fs.writeFileSync(fake.executable, head + SCRIPT, { mode: 0o755 })
  return { binDir: fake.binDir, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []) }
}

module.exports = { fakeAgy }
