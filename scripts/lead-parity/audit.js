'use strict'

// Read real Aether stores in separate, offline fixtures. No model, credentials,
// marketplace, live project or developer settings are needed.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { hosts, project, git, mark, write } = require('./fixtures')

function inspect(root, cwd, row, expected, other) {
  const load = name => require(path.join(root, 'lib', name))
  const memory = load('memory').readSharedMemory({ cwd })
  const run = load('run')
  const main = load('git').repoPaths(cwd).mainRoot
  const notes = load('continuity-store')
  const directory = notes.continuityDir({ cwd })
  const lesson = load('lessons').matchLessons(cwd, { paths: ['src/inventory.js'] })
  const rules = lesson.map(l => l.rule).join('\n')
  const runs = load('autonomy').abandonedRuns(main)
  const trust = load('skill-rules').readTrusted()
  const negative = load('memory').readSharedMemory({ cwd: other })
  const otherDir = notes.continuityDir({ cwd: other })
  return {
    canonical: memory.paths.repoKey === row.key && memory.paths.projectMemoryFile === expected.file,
    owner: memory.owner.content.includes(row.tags.owner),
    project: memory.project.content.includes(row.tags.project),
    note: notes.readNote(directory, row.session)?.lastMessage.includes(row.tags.note) === true,
    scopedLesson: rules.includes(row.tags.lesson) && !rules.includes(row.decoy),
    history: runs.has(expected.runId),
    trusted: trust.includes(expected.author),
    shared: run.sharedDir() === expected.shared,
    isolation: negative.owner.content.includes(row.tags.owner) && !negative.project.content.includes(row.tags.project) &&
      !notes.readNote(otherDir, row.session) && !load('autonomy').abandonedRuns(other).has(expected.runId) &&
      load('lessons').matchLessons(other, { paths: ['src/inventory.js'] }).length === 0,
  }
}

function exercise(base, roots) {
  const rows = []
  const other = path.join(base, 'other')
  fs.mkdirSync(other)
  git(other, 'init', '-q', '-b', 'main')
  const owner = mark()
  const author = 'lab-' + mark().toLowerCase()
  const shared = path.join(process.env.HOME, '.aether')
  write(path.join(shared, 'memory/OWNER.md'), 'Firma ' + owner + '\n')
  write(path.join(shared, 'skills/trusted.json'), JSON.stringify({ authors: [author] }))
  for (const [writer, root] of Object.entries(roots)) {
    const cwd = path.join(base, 'project-' + writer)
    const row = project({ cwd, writer, root, owner })
    const file = path.join(shared, 'memory', row.key, 'MEMORY.md')
    const run = require(path.join(root, 'lib/run'))
    const runId = run.newRunId()
    run.appendRecord({ harness: writer, repo: cwd, runId, status: 'abandoned', sweptAt: new Date().toISOString() })
    const linked = cwd + '-linked'
    git(cwd, 'worktree', 'add', '--quiet', '--detach', linked)
    for (const [reader, port] of Object.entries(roots)) {
      for (const [kind, dir] of [['main', cwd], ['worktree', linked]]) {
        const checks = inspect(port, dir, row, { runId, file, author, shared }, other)
        rows.push({ writer, reader, kind, checks })
      }
    }
    git(cwd, 'worktree', 'remove', linked)
  }
  return rows
}

// Child process isolation also covers modules which consult process.env or
// os.homedir() at import time. Only caller-selected, trusted code runs.
function audit(roots, temp = os.tmpdir(), { tariffs = false } = {}) {
  const base = fs.mkdtempSync(path.join(temp, 'aether-parity-'))
  try {
    const home = path.join(base, 'home')
    fs.mkdirSync(home)
    const output = execFileSync(process.execPath, [__filename, '--worker'], {
      cwd: base,
      input: JSON.stringify({ roots, tariffs }),
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: base, CODEX_HOME: path.join(home, '.codex'),
        CLAUDE_CONFIG_DIR: path.join(home, '.claude'), GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0', AETHER_AUTO_SKILLS: '0', AETHER_SUPERDELEGATION: 'off' },
      encoding: 'utf8', timeout: 60000,
    })
    return JSON.parse(output)
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
}

// Check each installed core's own alias map and calculation. The benchmark's
// central tariff alone would silently hide an unpriced sibling (#422).
function pricesOf(roots) {
  const rows = []
  for (const [host, root] of Object.entries(roots)) {
    const { loadPrices, priceEntry } = require(path.join(root, 'lib/prices'))
    const prices = loadPrices()
    const { pairs } = require(path.join(root, 'config/pairs.json'))
    const charge = (model, cacheRead, cacheWrite) =>
      priceEntry({ model, input: 1000, output: 100, cacheRead, cacheWrite, agent: 'lane' }, prices)
    for (const [alias, base, cached] of [['sonnet', 0.003, 0.0057], ['opus', 0.006, 0.0114]]) {
      const current = pairs.filter(p => p.harness === 'claude' && p.model === alias)
      for (const release of ['5-6', '5-5']) {
        const model = 'claude-' + alias + '-' + release
        const usd = charge(model, 0, 0), cacheUsd = charge(model, 2000, 1000)
        const active = release === '5-5' || (current.length > 0 && current.every(p => p.family === model))
        rows.push({ host, model, usd, cacheUsd, pass: active && usd === base && cacheUsd === cached })
      }
    }
    const unknown = charge('unpriced-fixture', 0, 0)
    rows.push({ host, model: 'unpriced-fixture', usd: unknown, pass: unknown === null })
  }
  return rows
}

if (require.main === module) {
  if (process.argv[2] === '--worker') {
    // Refuse direct use against a normal home.
    const base = process.cwd()
    if (!path.basename(base).startsWith('aether-parity-') || process.env.HOME !== path.join(base, 'home') ||
        fs.readdirSync(process.env.HOME).length || fs.readdirSync(base).length !== 1 ||
        process.env.AETHER_SHARED_DIR || process.env.AETHER_DATA_DIR) throw Error('Expected a fresh laboratory')
    const { roots, tariffs } = JSON.parse(fs.readFileSync(0, 'utf8'))
    const rows = exercise(base, roots)
    process.stdout.write(JSON.stringify(tariffs ? { rows, pricing: pricesOf(roots) } : rows))
  } else {
    const agy = process.argv[2], codex = process.argv[3]
    if (!agy || !codex || process.argv.length !== 4) {
      console.error('usage: node scripts/lead-parity/audit.js <aether-agy> <aether-codex>')
      process.exitCode = 2
    } else {
      const roots = { claude: path.resolve(__dirname, '../../plugins/aether'), agy: path.resolve(agy), codex: path.resolve(codex, 'core') }
      const rows = audit(roots)
      const failed = rows.filter(row => Object.values(row.checks).includes(false))
      console.log(JSON.stringify({ hosts, rows, failures: failed.length }, null, 2))
      if (failed.length) process.exitCode = 1
    }
  }
}

module.exports = { audit }
