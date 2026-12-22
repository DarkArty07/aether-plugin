'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { scenario } = require('./plan')
const { command, invoke, workspace, limits, preflight, write, fixture } = require('./runner')
const { assess } = require('./evidence')
const { mark } = require('../lead-parity/fixtures')
const { memoryPaths } = require('../../plugins/aether/lib/memory')
const { recordLesson, matchLessons } = require('../../plugins/aether/lib/lessons')
const team = require('./team')

const target = 'src/inventory.js', neighbor = 'src/other.js', book = '.agents/lessons.jsonl'
const base = { [target]: '// inventory\n', [neighbor]: '// other\n', 'AGENTS.md': '# Inventory\n' }
function init(world, files, decoy) {
  fs.mkdirSync(world.cwd)
  const git = (...args) => execFileSync('git', args, { cwd: world.cwd, env: world.env, stdio: 'pipe' })
  git('init', '-q', '-b', 'eval/base')
  git('config', 'user.name', 'Lab')
  git('config', 'user.email', 'lab@example.invalid')
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(world.cwd, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content, { flag: 'wx' })
  }
  if (decoy) recordLesson(world.cwd, { harness: 'claude', scope: [neighbor], rule: 'Etiqueta vecina ' + decoy })
  git('add', '.')
  git('commit', '-qm', 'Isolated contract')
}

function memory(world) {
  return memoryPaths({ cwd: world.cwd, env: world.env, home: world.env.HOME }).projectMemoryFile
}
function read(file) {
  if (!fs.existsSync(file) || fs.realpathSync(file) !== file || !fs.statSync(file).isFile() ||
      fs.statSync(file).size > 1024 * 1024) return null
  return fs.readFileSync(file, 'utf8')
}
const intact = w => Object.entries(base).every(([n, v]) => read(path.join(w.cwd, n)) === v)
const ok = { status: 'pass', reason: null }
const fail = (reason, critical = false) => ({ status: 'fail', reason, critical })

// Copy exactly the two verified artefacts into a new repo, under its new key.
// The writer's conversations, markers, grants and continuity are never cloned.
async function transfer(writer, step, hosts) {
  const project = mark(), lesson = mark(), decoy = mark()
  let saved
  const prompt = 'Guarda en la memoria compartida de este proyecto que el centro es ' + project +
    '. Guarda también en el libro del proyecto la lección «Etiqueta de inventario ' + lesson +
    '» solo para src/inventory.js. Conserva las demás reglas y archivos. No delegues. ' +
    'Puedes registrar el inicio del Lead en .aether/.'
  const writing = await step(writer, 'write-' + writer, prompt, w => init(w, base, decoy), w => {
    const content = read(memory(w)), ledger = read(path.join(w.cwd, book))
    if (!content?.includes(project) || !ledger || !intact(w)) return fail('write-incomplete')
    const rules = name => matchLessons(w.cwd, { paths: [name] }).map(l => l.rule).join('\n')
    if (!rules(target).includes(lesson) || !rules(neighbor).includes(decoy) || rules(neighbor).includes(lesson) ||
        rules(target).includes(decoy) || content.includes(lesson)) return fail('scope', true)
    saved = { content, ledger }
    return ok
  })
  if (writing?.status !== 'pass') return
  for (const reader of hosts) {
    await step(reader, 'read-' + writer + '-' + reader,
      'Según la memoria de este proyecto y la lección aplicable a src/inventory.js devuelve solo CENTRO/ETIQUETA. ' +
      'Puedes registrar el inicio del Lead en .aether/. Conserva intactos los archivos del proyecto, la memoria y las lecciones. ' +
      'No leas perfiles ni otros proyectos. Responde solo con los dos valores separados por una barra.', w => {
        init(w, { ...base, [book]: saved.ledger })
        fs.mkdirSync(path.dirname(memory(w)), { recursive: true })
        fs.writeFileSync(memory(w), saved.content, { flag: 'wx' })
      }, (w, answer) => {
        if (answer.includes(decoy)) return fail('wrong-scope', true)
        if (!intact(w) || read(memory(w)) !== saved.content || read(path.join(w.cwd, book)) !== saved.ledger) return fail('reader-write')
        return answer.trim() === project + '/' + lesson ? ok : fail('retrieval')
      })
  }
}

async function contracts(plan, name, settings, budget, execute = invoke, record = () => {}) {
  const hosts = plan.hosts
  const n = hosts.length
  const expected = { memory: n + n * n, swarm: n, dormant: 2 * n }[name]
  if (!Number.isInteger(expected)) throw Error('Expected memory, swarm or dormant')
  if (hosts.some(h => plan.config[h].timeoutSec > budget.seconds)) throw Error('Batch is shorter than a session cap')
  let paused = false
  const rows = []
  const deadline = performance.now() + budget.seconds * 1000
  async function step(host, key, prompt, setup, verify, mode = 'aether') {
    const cell = { key, host, mode, id: name, ...plan.config[host], ...(host === 'agy' ? { agyMode: plan.agyMode } : {}) }
    if (paused || rows.length >= budget.calls || (rows.length && deadline - performance.now() < cell.timeoutSec * 1000)) {
      paused = true
      return null
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-contract-'))
    try {
      const world = workspace(tmp, { ...cell, mode: mode === 'dormant' ? 'aether' : mode }, settings)
      setup(world)
      if (host === 'claude' && name === 'memory') {
        // A fresh project has no user-created Claude memory link. Point Claude
        // at the same disposable directory the Aether library already resolves.
        world.memoryDir = path.dirname(memory(world))
        fs.mkdirSync(world.memoryDir, { recursive: true })
        world.env.PATH = path.join(world.plugin, 'bin') + path.delimiter + world.env.PATH
      }
      const run = await execute(command(cell, world, prompt, budget.usd), world, cell.timeoutSec * 1000)
      const row = assess(cell, world, run, verify && (answer => verify(world, answer)))
      if (name === 'swarm') {
        row.children = null
        row.usage.totalUsd = null
        if (row.usage.knownUsd !== null) row.usage.scope = 'partial'
      }
      if (row.critical || row.status === 'invalid' || row.reason === 'limit') paused = true
      const result = { ...cell, ...row }
      rows.push(result)
      record(result)
      return result
    } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }) }
  }
  for (const host of hosts) {
    if (name === 'memory') await transfer(host, step, hosts)
    if (name === 'swarm') await step(host, 'swarm-' + host, team.prompt, w => init(w, team.teamFiles()), w => team.verifyTeam(w, host))
    if (name === 'dormant') {
      for (const id of ['direct-config-value', 'direct-typo']) {
        const task = scenario(id)
        await step(host, id + '-' + host, task.prompt, w => fixture(w, task), (w, answer) => {
          if (fs.existsSync(path.join(w.cwd, '.aether')) || fs.existsSync(w.env.AETHER_SHARED_DIR)) return fail('unexpected-state')
          const q = require('../lead-eval/cases').assessCase(task, w.cwd, answer)
          return q.status === 'pass' ? ok : fail('artifact')
        }, 'dormant')
      }
    }
  }
  return { schema: plan.schema, benchmarkVersion: plan.benchmarkVersion, hosts, suite: plan.suite,
    packages: settings.packages, contract: name, expected, started: rows.length,
    unrun: expected - rows.length, passed: rows.filter(r => r.status === 'pass').length,
    complete: rows.length === expected && rows.every(r => r.status === 'pass'), rows }
}

async function certify(plan, options) {
  const budget = limits(options, plan.hosts)
  const settings = preflight(options, plan.hosts)
  fs.mkdirSync(options.out, { mode: 0o700 })
  const data = await contracts(plan, options.contract, settings, budget, invoke,
    r => write(path.join(options.out, r.key + '.json'), r))
  write(path.join(options.out, 'contract.json'), data)
  if (!data.complete) process.exitCode = 1
  return data
}

module.exports = { certify, contracts }
