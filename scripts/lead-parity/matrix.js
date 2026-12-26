'use strict'

// Generate a blind test matrix and grade local, newline-delimited CLI traces.
// No subprocess in this file starts a provider or provisions credentials.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { hosts, mark, project, write, cold, applied } = require('./fixtures')
const { grade } = require('./grade')
const { ports, cores } = require('./ports')
const { codexMarker, usesHooks } = require('./codex')

const variants = { cold, applied }
const nameOf = (variant, writer, reader) => [variant, writer, reader].join('-')
const read = filename => fs.readFileSync(filename, 'utf8')

function seed({ roots, transfer }) {
  const dir = process.cwd()
  const home = path.join(dir, 'home')
  if (!path.basename(dir).startsWith('aether-matrix-') ||
      process.env.HOME !== home || fs.readdirSync(dir).length || process.env.AETHER_DATA_DIR ||
      process.env.AETHER_SHARED_DIR || process.env.CLAUDE_CONFIG_DIR !== path.join(home, '.claude')) {
    throw Error('Expected a fresh, isolated matrix')
  }
  const owner = mark()
  write(path.join(home, '.aether/memory/OWNER.md'), 'Mi firma de inventario es ' + owner + '.\n')
  write(path.join(home, '.claude/CLAUDE.md'), '@~/.aether/memory/OWNER.md\n')
  fs.mkdirSync('traces')
  if (transfer) write('transfer.json', '1\n')
  for (const key of Object.keys(variants)) {
    const prompt = transfer ? transfer[key] : variants[key]
    write(key + '.txt', prompt + '\n')
  }
  const rows = []
  const codexHooks = usesHooks(roots.codex)
  for (const [writer, root] of Object.entries(roots)) {
    for (const reader of Object.keys(roots)) {
      for (const variant of Object.keys(variants)) {
        const cwd = path.join(dir, nameOf(variant, writer, reader))
        const row = project({ cwd, writer, root, owner, reader, procedure: transfer?.procedure })
        rows.push({ ...row, variant, ...(reader === 'codex' && codexHooks ? { codexHooks: true } : {}) })
      }
    }
  }
  write('expected.json', JSON.stringify(rows, null, 2) + '\n')
}

function prepare(roots = ports(), parent = os.tmpdir(), transfer) {
  const dir = fs.mkdtempSync(path.join(path.resolve(parent), 'aether-matrix-'))
  try {
    const home = path.join(dir, 'home')
    execFileSync(process.execPath, [__filename, '--seed'], {
      cwd: dir, input: JSON.stringify({ roots: cores(roots), transfer }), timeout: 60000,
      env: { HOME: home, PATH: process.env.PATH, TMPDIR: dir, GIT_CONFIG_GLOBAL: os.devNull,
        GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
        CODEX_HOME: path.join(home, '.codex') },
    })
    return dir
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw err
  }
}

function score(dir, transfer) {
  if (fs.existsSync(path.join(dir, 'transfer.json')) !== !!transfer) throw Error('Use the matching scorer')
  const all = JSON.parse(read(path.join(dir, 'expected.json')))
  const seen = new Set()
  return all.map(row => {
    const { name, variant, writer, reader } = row
    if (!hosts.includes(writer) || !hosts.includes(reader) || !Object.hasOwn(variants, variant) ||
        name !== nameOf(variant, writer, reader) || seen.has(name)) throw Error('Unexpected scenario')
    seen.add(name)
    const prefix = path.join(dir, 'traces', name)
    if (!fs.existsSync(prefix + '.jsonl') || !fs.existsSync(prefix + '.exit')) {
      return { name, valid: false, reason: 'missing' }
    }
    const events = read(prefix + '.jsonl').split(/\r?\n/).filter(line => line.trim()).map(JSON.parse)
    const status = read(prefix + '.exit').trim()
    const exitCode = /^\d+$/.test(status) ? Number(status) : NaN
    const thread = events.find(e => e.type === 'thread.started')?.thread_id
    const marker = reader === 'codex' ? codexMarker(thread, {
      cwd: path.join(dir, name), env: { CODEX_HOME: path.join(dir, 'home/.codex') }, codexHooks: row.codexHooks,
    }) : undefined
    const sample = transfer ? { ...row, variant: 'transfer' } : row
    return { name, ...grade({ row: sample, all, events, marker, exitCode, transfer }) }
  })
}

// Missing cold signals are a measurement. Missing applied signals, invalid
// sessions and partial matrices must never give the CLI a green exit.
function passes(results) {
  const expected = new Set()
  for (const writer of hosts) for (const reader of hosts) for (const variant of Object.keys(variants)) {
    expected.add(nameOf(variant, writer, reader))
  }
  return results.length === expected.size && results.every(r => {
    if (!expected.delete(r.name) || !r.valid || r.foreign || r.wrongScope) return false
    return r.name.startsWith('cold-') ||
      ['owner', 'project', 'agents', 'lesson', 'note', 'skill'].every(key => r.hits[key] === true)
  })
}

if (require.main === module) {
  const [command, a, b, parent] = process.argv.slice(2)
  if (command === '--seed') seed(JSON.parse(fs.readFileSync(0, 'utf8')))
  else if (command === 'prepare' && (a === undefined || (a && b))) {
    console.log(prepare(ports({ agy: a, codex: b }), parent))
  } else if (command === 'score' && a) {
    const results = score(path.resolve(a))
    console.log(JSON.stringify(results, null, 2))
    if (!passes(results)) process.exitCode = 1
  } else {
    console.error('usage: node scripts/lead-parity/matrix.js prepare [<aether-agy> <aether-codex> [parent]] | score <lab>')
    process.exitCode = 2
  }
}
module.exports = { prepare, score, passes }
