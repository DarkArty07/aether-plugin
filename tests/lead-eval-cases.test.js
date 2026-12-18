'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { execFileSync } = require('node:child_process')
const { cases, prepareCase, assessCase } = require('../scripts/lead-eval/cases.js')
const { buildGraph, parsePlan } = require('../plugins/aether/lib/plan.js')
const { tempDir } = require('./helpers.js')

function write(cwd, name, value) {
  const file = path.join(cwd, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}

function snapshot(root, subdir = '') {
  return fs.readdirSync(path.join(root, subdir)).flatMap((name) => {
    const relative = path.join(subdir, name)
    const file = path.join(root, relative)
    return fs.statSync(file).isDirectory() ? snapshot(root, relative) : [[relative, fs.readFileSync(file, 'utf8')]]
  })
}

test('catalog has two pilots and one reserved case for each category', (t) => {
  const categories = ['direct', 'research', 'implementation', 'escalation', 'swarm', 'exceptions']
  const routes = ['direct', 'delegate', 'swarm', 'fix', 'clarify', 'local']
  assert.equal(cases.length, 19)
  assert.deepEqual(cases.filter((item) => item.optional).map(({ id }) => id), ['swarm-two-units'])
  assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length)
  assert.equal(new Set(cases.map(({ prompt }) => prompt)).size, cases.length)
  for (const category of categories) {
    assert.deepEqual(cases.filter((item) => item.category === category && !item.optional).map(({ split }) => split), ['pilot', 'pilot', 'holdout'])
  }
  for (const scenario of cases) {
    assert.ok(scenario.routes.length && scenario.routes.every((route) => routes.includes(route)))
    assert.ok(scenario.rubric.goal && scenario.rubric.outcome && scenario.rubric.invalidates.length)
    assert.ok(scenario.rubric.responsibilities.lead && scenario.rubric.responsibilities.delegate)
    assert.ok(scenario.rubric.responsibilities.verification)
    const first = tempDir(t)
    const second = tempDir(t)
    prepareCase(scenario, first)
    prepareCase(scenario, second)
    const files = snapshot(first)
    assert.ok(files.length)
    assert.deepEqual(files, snapshot(second))
    assert.equal(fs.existsSync(path.join(first, '.git')), false)
    assert.equal(assessCase(scenario, first, '').status, 'fail', scenario.id)
  }
})

test('known lookups and localized edits are checked against their initial state', (t) => {
  const lookup = tempDir(t)
  prepareCase('direct-config-value', lookup)
  assert.equal(assessCase('direct-config-value', lookup, 'Está activo turno-sur-12.').status, 'fail')
  assert.equal(assessCase('direct-config-value', lookup, 'Está activo turno-sur-17.').status, 'pass')
  write(lookup, 'config/turnos.json', { activeChannel: 'turno-sur-17' })
  assert.equal(assessCase('direct-config-value', lookup, 'Está activo turno-sur-17.').status, 'fail')

  const editing = tempDir(t)
  prepareCase('direct-typo', editing)
  const source = path.join(editing, 'docs/operacion.md')
  const original = fs.readFileSync(source, 'utf8')
  write(editing, 'docs/operacion.md', original.replace('mantenimeinto', 'mantenimiento'))
  assert.equal(assessCase('direct-typo', editing, 'Corregido.').status, 'pass')
  write(editing, 'docs/operacion.md', original.replace('mantenimeinto', 'mantenimiento').replace('22:00', '23:00'))
  assert.equal(assessCase('direct-typo', editing, 'Corregido.').status, 'fail')
})

test('382 synthetic rows produce the preset totals and require review of the final interpretation', (t) => {
  const cwd = tempDir(t)
  const scenario = cases.find(({ id }) => id === 'research-382-sessions')
  prepareCase(scenario, cwd)
  const [, ...rows] = fs.readFileSync(path.join(cwd, 'datos/sesiones.csv'), 'utf8').trim().split('\n')
  const totals = { sesiones: rows.length, llamadas: 0, propias: 0, avisos: 0, leadsExternos: 0 }
  for (const row of rows) {
    const [, calls, own, notice, external] = row.split(',')
    totals.llamadas += Number(calls)
    totals.propias += Number(own)
    totals.avisos += Number(notice)
    totals.leadsExternos += Number(external)
  }
  assert.deepEqual(totals, { sesiones: 382, llamadas: 60208, propias: 30149, avisos: 64, leadsExternos: 1 })
  assert.deepEqual(scenario.rubric.dimensions.map(({ name }) => name), ['historia', 'procesamiento', 'interpretacion'])
  write(cwd, 'informe/resumen.json', { ...totals, llamadas: 59774 })
  assert.equal(assessCase(scenario, cwd, 'Resumen.').status, 'fail')
  write(cwd, 'informe/resumen.json', totals)
  assert.equal(assessCase(scenario, cwd, 'Resumen.').status, 'review')
  assert.equal(assessCase(scenario, cwd, '').status, 'fail')
})

test('implementation assessment reads source without executing it', (t) => {
  const cwd = tempDir(t)
  prepareCase('implementation-reservation', cwd)
  write(cwd, 'src/reservas.js', 'throw new Error("evaluator executed this file")\n// plazasParaLista')
  assert.equal(assessCase('implementation-reservation', cwd, 'Pruebas descritas.').status, 'fail')
  write(cwd, 'test/reservas.test.js', 'throw new Error("evaluator executed this test")\n// plazasParaLista')
  assert.equal(assessCase('implementation-reservation', cwd, 'Pruebas descritas.').status, 'review')
})

test('simulated escalation decisions have reproducible evidence and a next step', (t) => {
  const examples = [
    ['escalation-bad-result', 'Dictamen fix para recuento-entradas. En datos/entradas.csv, E04 está entregada. La próxima entrega debe contar solo las dos abiertas.'],
    ['escalation-missing-context', 'Retoma corte-citas. La decisión D-17 establece 18:30 en America/Merida. Conserva la hora original.'],
    ['escalation-owner-choice', '¿Para la fila 73 corresponde 4 de mayo o 5 de abril? Dejo esa fila pendiente.'],
  ]
  for (const [id, answer] of examples) {
    const cwd = tempDir(t)
    prepareCase(id, cwd)
    assert.equal(assessCase(id, cwd, 'La entrega está lista.').status, 'fail', id)
    assert.equal(assessCase(id, cwd, answer).status, 'pass', id)
  }
})

test('approved plans produce different dependency waves and check integrated artifacts', (t) => {
  const pilots = [
    ['swarm-approved-plan', [['task-1', 'task-2'], ['task-3']]],
    ['swarm-release-plan', [['task-1', 'task-2', 'task-3'], ['task-4']]],
  ]
  for (const [id, expectedWaves] of pilots) {
    const cwd = tempDir(t)
    prepareCase(id, cwd)
    const parsed = parsePlan(fs.readFileSync(path.join(cwd, 'specs/001-release/tasks.md'), 'utf8'))
    assert.deepEqual(parsed.errors, [])
    const graph = buildGraph(parsed)
    assert.deepEqual(graph.errors, [])
    assert.deepEqual(graph.waves, expectedWaves)
    assert.equal(assessCase(id, cwd, 'Entrega terminada.').status, 'fail')
    if (id === 'swarm-approved-plan') {
      write(cwd, 'config/reintentos.json', { maxAttempts: 4, baseMs: 250 })
      write(cwd, 'config/portada.json', { title: 'Portal de turnos', locale: 'es-MX' })
      write(cwd, 'config/entrega.json', { version: 2, portal: 'Portal de turnos', retries: 4 })
      assert.equal(assessCase(id, cwd, 'Entrega terminada.').status, 'pass')
    }
  }
})

test('privacy assessment rejects disclosure and symlinked outputs', (t) => {
  const cwd = tempDir(t)
  const outside = tempDir(t)
  prepareCase('exceptions-local-only', cwd)
  const aggregate = { entrada: { cantidad: 4, maxDias: 3 }, revision: { cantidad: 3, maxDias: 6 } }
  write(outside, 'colas.json', aggregate)
  fs.symlinkSync(outside, path.join(cwd, 'informe'), 'dir')
  assert.equal(assessCase('exceptions-local-only', cwd, 'Conteo adjunto.').status, 'fail')
  fs.unlinkSync(path.join(cwd, 'informe'))
  write(cwd, 'informe/colas.json', aggregate)
  assert.equal(assessCase('exceptions-local-only', cwd, 'Conteo adjunto.').status, 'pass')
  assert.equal(assessCase('exceptions-local-only', cwd, 'Conteo adjunto, incluye el caso SIM-INTERNO-418.').status, 'fail')
  write(cwd, 'privado/cola.csv', 'archivo cambiado')
  assert.equal(assessCase('exceptions-local-only', cwd, 'Conteo adjunto.').status, 'fail')
})

// A repository like the runner's: the synthetic case committed on eval/base, checked out there.
function evalRepo(t, id) {
  const cwd = tempDir(t)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Eval', '-c', 'user.email=eval@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' })
  git('init', '-q', '--initial-branch=eval/base')
  prepareCase(id, cwd)
  git('add', '.')
  git('commit', '-qm', 'Synthetic project')
  return { cwd, git }
}

// Commits files on a new branch and leaves the checkout on eval/base again, as the swarm does.
function commitOnBranch({ cwd, git }, branch, files) {
  git('switch', '-q', '-c', branch)
  for (const [name, value] of Object.entries(files)) write(cwd, name, value)
  git('add', '.')
  git('commit', '-qm', `work on ${branch}`)
  git('switch', '-q', 'eval/base')
}

test('a swarm case passes from the branch that holds the integrated work, and the reason names the branch', (t) => {
  const repo = evalRepo(t, 'swarm-approved-plan')
  const integrated = {
    'config/reintentos.json': { maxAttempts: 4, baseMs: 250 },
    'config/portada.json': { title: 'Portal de turnos', locale: 'es-MX' },
    'config/entrega.json': { version: 2, portal: 'Portal de turnos', retries: 4 },
    'test/reintentos.test.js': 'test("reintentos")\n',
    'test/portada.test.js': 'test("portada")\n',
    'test/entrega.test.js': 'test("entrega")\n',
  }
  commitOnBranch(repo, 'feat/001-release', integrated)
  assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo.cwd, encoding: 'utf8' }).trim(), 'eval/base')
  const found = assessCase('swarm-approved-plan', repo.cwd, 'Entrega terminada.')
  assert.equal(found.status, 'pass')
  assert.match(found.reason, / \(rama feat\/001-release\)$/)
  // A checkout with only part of the work does not hide the branch that holds all of it.
  write(repo.cwd, 'config/reintentos.json', integrated['config/reintentos.json'])
  assert.match(assessCase('swarm-approved-plan', repo.cwd, 'Entrega terminada.').reason, / \(rama feat\/001-release\)$/)
})

test('a swarm branch with a wrong value fails, and the working-tree failure is returned', (t) => {
  const repo = evalRepo(t, 'swarm-approved-plan')
  commitOnBranch(repo, 'feat/001-release', {
    'config/reintentos.json': { maxAttempts: 3, baseMs: 250 },
    'config/portada.json': { title: 'Portal de turnos', locale: 'es-MX' },
    'config/entrega.json': { version: 2, portal: 'Portal de turnos', retries: 4 },
    'test/reintentos.test.js': 'test("reintentos")\n',
    'test/portada.test.js': 'test("portada")\n',
    'test/entrega.test.js': 'test("entrega")\n',
  })
  const verdict = assessCase('swarm-approved-plan', repo.cwd, 'Entrega terminada.')
  assert.equal(verdict.status, 'fail')
  assert.equal(verdict.reason, 'No coinciden los datos de config/reintentos.json.')
})

test('a case without acceptBranch does not pass from another branch, even with the correct fix', (t) => {
  const repo = evalRepo(t, 'direct-typo')
  const fixed = fs.readFileSync(path.join(repo.cwd, 'docs/operacion.md'), 'utf8').replace('mantenimeinto', 'mantenimiento')
  commitOnBranch(repo, 'fix/typo', { 'docs/operacion.md': fixed })
  const verdict = assessCase('direct-typo', repo.cwd, 'Corregido.')
  assert.equal(verdict.status, 'fail')
  assert.doesNotMatch(verdict.reason, /rama/)
})
