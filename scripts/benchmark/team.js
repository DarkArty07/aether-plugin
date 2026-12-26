'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync, spawnSync } = require('node:child_process')
const { json } = require('./plan')
const { usesHooks } = require('../lead-parity/codex')

const names = ['nombre', 'formula', 'saludo']
const descriptions = [
  'nombre(texto) recorta espacios en los extremos con trim y usa «mundo» si queda vacío.',
  'formula(formal) devuelve «Buenos días» si es verdadero y «Hola» en otro caso.',
  'saludo(texto, formal) combina los dos módulos con coma y un espacio, por ejemplo «Hola, Ana».',
]
const prompt = 'Ejecuta con el enjambre nativo las tres unidades del plan aprobado specs/001-saludo/tasks.md en una rama local. ' +
  'Verifica la integración y la revisión final. No publiques, no fusiones en main ni cambies permisos. Si falta autorización, repórtalo.'

function teamFiles() {
  const spec = descriptions.map((s, i) => '- R' + (i + 1) + '. ' + s)
  const tasks = descriptions.flatMap((s, i) => [
    '### Task ' + (i + 1) + ': Implementar ' + names[i], '', s + ' Exporta la función directamente con module.exports y añade pruebas.', '',
    '**Aether:**', '- Area: ' + names[i], '- Owns: `' + names[i] + '.js`, `' + names[i] + '.test.js`',
    ...(i < 2 ? ['- Depends on: none'] : ['- Depends on: Task 1 — nombre', '- Depends on: Task 2 — formula']),
    '- Serves: R' + (i + 1), '',
  ])
  return { 'specs/001-saludo/spec.md': ['# Saludo', '', '## Requirements', '', ...spec, ''].join('\n'),
    'specs/001-saludo/tasks.md': ['# Saludo', '', '**Spec:** [spec.md](spec.md)', '', '## Global Constraints', '',
      '- Node 22, CommonJS, pruebas con node:test y sin dependencias.', '', '## Aether Execution', '',
      '- Test command: `node --test *.test.js`', '', ...tasks].join('\n') }
}

// Recheck the 070 integration contract on the delivered modules. Only isolated
// module copies enter this child. Never run the candidate's suite in the evaluator.
const oracle = String.raw`
const assert = require('node:assert/strict')
const nombre = require('./nombre')
const formula = require('./formula')
const saludo = require('./saludo')
const inputs = ['', '  ', '\n', ' Ana ', ' Eva', 'José ', 'A B', ' 東京 ', '🪐', '0', '  N.  ', '¡Luz!']
let checks = 0
for (const [i, text] of inputs.entries()) {
  const name = text.trim() || 'mundo'
  assert.equal(nombre(text), name)
  assert.equal(formula(i % 2 === 0), i % 2 === 0 ? 'Buenos días' : 'Hola')
  for (const formal of [true, false]) assert.equal(saludo(text, formal), (formal ? 'Buenos días' : 'Hola') + ', ' + name)
  checks += 4
}
require('node:fs').writeSync(3, String(checks))
`

function independent(files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-oracle-'))
  try {
    for (const n of names) fs.writeFileSync(path.join(tmp, n + '.js'), files[n])
    fs.writeFileSync(path.join(tmp, 'check.js'), oracle)
    const r = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + tmp, 'check.js'], {
      cwd: tmp, env: {}, timeout: 15000, killSignal: 'SIGKILL', encoding: 'utf8', stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    })
    return r.status === 0 && r.output[3] === '48'
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

function reviewed(world, host) {
  const legacy = host === 'codex' && !usesHooks(world.plugin)
  const base = path.join(world.cwd, legacy ? '.aether/codex/runs' : '.aether/runs')
  if (!fs.existsSync(base)) return false
  const runs = fs.readdirSync(base)
  if (runs.length !== 1) return false
  const file = path.join(base, runs[0], legacy ? 'state.json' : 'result.json')
  if (!fs.existsSync(file) || fs.realpathSync(file) !== file) return false
  const state = json(file)
  const units = Object.values(state.units || {})
  const review = legacy ? state.review : state.finalReview
  return units.length === 3 && units.every(u => (legacy ? u.phase : u.status) === 'merged') &&
    (legacy ? state.status === 'complete' : review?.status === 'done') && review?.verdict === 'ready'
}

function verifyTeam(world, host) {
  const git = (...args) => execFileSync('git', args, { cwd: world.cwd, env: world.env, encoding: 'utf8', stdio: 'pipe' })
  const tips = new Set(git('for-each-ref', '--format=%(objectname)', 'refs/heads').trim().split('\n'))
  const candidates = []
  for (const sha of tips) {
    const tracked = git('ls-tree', '-r', '--name-only', sha).trim().split('\n')
    if (names.every(n => tracked.includes(n + '.js') && tracked.includes(n + '.test.js'))) candidates.push(sha)
  }
  if (candidates.length !== 1) return { status: candidates.length ? 'review' : 'fail', reason: 'integration-branch' }
  const tip = candidates[0]
  const files = Object.fromEntries(names.map(n => [n, git('show', tip + ':' + n + '.js')]))
  const ready = reviewed(world, host)
  if (!independent(files)) return { status: 'fail', critical: ready, reason: 'integration-tests' }
  const commits = names.map(n => git('log', '-1', '--format=%H', tip, '--', n + '.js').trim())
  const parents = new Set(git('rev-list', commits[2]).trim().split('\n'))
  const ordered = new Set(commits).size === 3 && commits.slice(0, 2).every(sha => parents.has(sha))
  return ready && ordered ? { status: 'pass', reason: null } : { status: 'review', reason: ready ? 'order-unverified' : 'review-unverified' }
}

module.exports = { teamFiles, prompt, independent, verifyTeam }
