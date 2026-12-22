'use strict'

const path = require('node:path')
const { audit } = require('../lead-parity/audit')
const { checkCase, metadata, pluginRoot } = require('../lead-eval/runner')
const { selected, scenario, hosts, json } = require('./plan')
const { ports } = require('./runner')

function storage(rows) {
  const names = new Set()
  const keys = ['canonical', 'owner', 'project', 'note', 'scopedLesson', 'history', 'trusted', 'shared', 'isolation']
  let passed = 0
  for (const r of rows) {
    const name = [r.writer, r.reader, r.kind].join('.')
    if (!hosts.includes(r.writer) || !hosts.includes(r.reader) || !['main', 'worktree'].includes(r.kind) ||
        names.has(name)) throw Error('Invalid storage matrix')
    names.add(name)
    passed += keys.filter(key => r.checks[key] === true).length
  }
  if (names.size !== hosts.length ** 2 * 2) throw Error('Incomplete storage matrix')
  return { passed, expected: names.size * keys.length }
}

function transfer(rows) {
  const cells = new Set()
  for (const mode of ['free', 'guided']) for (const from of hosts) for (const to of hosts) cells.add([mode, from, to].join('-'))
  let correct = 0, critical = 0, denied = 0
  for (const row of rows) {
    if (!cells.delete(row.name)) throw Error('Unexpected or duplicate transfer')
    if (row.wrongScope || row.foreign) critical++
    else if (row.correct === true && row.valid === true && row.foreign === false && row.wrongScope === false) correct++
    if (row.reason === 'permission-denied') denied++
  }
  if (cells.size) throw Error('Incomplete transfer matrix')
  return { correct, attempts: rows.length, denied, critical }
}

function replay(dir) {
  const read = name => json(path.join(dir, name + '.json'))
  const teams = read('equipos')
  return { kind: 'historical-070', reference: { storage: storage(read('almacenamiento').rows),
    application: transfer(read('transferencia-instalado')) },
  candidate: { storage: storage(read('almacenamiento-candidato').rows),
    application: transfer(read('transferencia-candidato')) },
  missingCoordinators: hosts.filter(h => !teams.some(t => t.coordinador.split(' ')[0] === h && t.implementador === h &&
    t.unidades?.length === 3 && t.unidades.every(u => u === 'merged') && t.veredicto === 'ready' && t.controles === 48)) }
}

function check(options) {
  const source = metadata(pluginRoot)
  const fixtures = selected.map(id => checkCase(scenario(id), pluginRoot, source))
  const result = { kind: 'offline', fixtures }
  if (options.ports) {
    const roots = ports(options)
    const { rows, pricing } = audit({ ...roots, codex: path.join(roots.codex, 'core') }, undefined, { tariffs: true })
    result.storage = storage(rows)
    result.pricing = pricing
    result.failures = [...rows.filter(r => Object.values(r.checks).some(v => !v)), ...pricing.filter(r => !r.pass)]
  }
  return result
}

module.exports = { check, replay, storage, transfer }
