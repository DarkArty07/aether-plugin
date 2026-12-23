'use strict'

const path = require('node:path')
const { audit } = require('../lead-parity/audit')
const { checkCase, metadata } = require('../lead-eval/runner')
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

// Compare the identifiers themselves, not only the grouping within one plugin.
// The same cause may be captured on one host and resolved on another.
function lessonKeys(roots) {
  const read = (host) => require(path.join(roots[host], 'lib/lessons-cases.js')).causeKey
  const keys = hosts.map((host) => {
    const key = read(host)
    const id = (rule, scope = ['src/**', 'test/**']) => key({ rule, scope })
    return {
      host,
      line: id('Guard src/check.js:1'),
      moved: id('Guard src/check.js:94:12'),
      reordered: id('Guard src/check.js:1', ['test/**', './src/**', 'test/**']),
      denied: id('Check status:401'),
      forbidden: id('Check status:403'),
      port: id('Check localhost:8080'),
      otherPort: id('Check localhost:9090'),
    }
  })
  const reference = keys.find((r) => r.host === 'claude')
  return keys.flatMap((r) => [
    { host: r.host, check: 'line', pass: r.line === r.moved },
    { host: r.host, check: 'scope', pass: r.line === r.reordered },
    { host: r.host, check: 'status', pass: r.denied !== r.forbidden },
    { host: r.host, check: 'port', pass: r.port !== r.otherPort },
    { host: r.host, check: 'identity', pass: ['line', 'denied', 'forbidden', 'port', 'otherPort'].every(
      (key) => typeof r[key] === 'string' && r[key].length > 0 && r[key] === reference[key]) },
  ])
}

function check(options) {
  for (const host of hosts) {
    if (options[host] !== undefined && !options[host].trim()) throw Error('Empty plugin directory for ' + host)
  }
  const roots = ports(options)
  const pluginRoot = roots.claude
  // The installed plugin can be a standalone copy with no Git metadata.
  const source = metadata(pluginRoot, { checkout: false })
  const fixtures = selected.map(id => checkCase(scenario(id), pluginRoot, source))
  const result = { kind: 'offline', fixtures }
  if (options.ports) {
    const cores = { ...roots, codex: path.join(roots.codex, 'core') }
    const { rows, pricing } = audit(cores, undefined, { tariffs: true })
    result.lessons = lessonKeys(cores)
    result.storage = storage(rows)
    result.pricing = pricing
    result.failures = [...rows.filter(r => Object.values(r.checks).some(v => !v)), ...pricing.filter(r => !r.pass), ...result.lessons.filter(r => !r.pass)]
  }
  return result
}

module.exports = { check, replay, storage, transfer, lessonKeys }
