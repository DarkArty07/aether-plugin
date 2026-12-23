#!/usr/bin/env node
'use strict'

// Development only. The only commands that start a provider require explicit ceilings.
const { parseArgs } = require('node:util')
const { plan, json, selection, version } = require('./benchmark/plan')
const { check, replay } = require('./benchmark/check')
const { run, prepareProfiles, installLocal, preflight, readCampaign } = require('./benchmark/runner')
const { report, compare, markdown } = require('./benchmark/report')

const usage = 'node scripts/benchmark.js COMMAND\n' + [
  '  check [--claude DIR] [--ports [--agy DIR --codex DIR]]',
  '  replay --evidence DIR',
  '  plan [--size smoke|pilot --rounds N --config FILE --hosts LIST --cases LIST --agy-mode accept-edits|auto|lab --claude-tests --claude-report --solo]',
  '  profiles --out NEW_DIR [--install-local] [--hosts LIST]',
  '  doctor --profiles DIR [--hosts LIST]',
  '  run --out DIR [--resume] [plan options] [live options]',
  '  report --in DIR [--format md|json] [--meters FILE --reviews FILE]',
  '  history --data-dir DIR [--gap-minutes N] [--rebuild]',
  '  project --in DIR [--reviews FILE] --history FILE [--hosts LIST --cases LIST --config FILE --format json|md|html]',
  '  Repeat --in and --reviews in order for disjoint hosts. Repeat --history for sensitivity runs.',
  '  compare --before DIR --after DIR [--before-reviews FILE --reviews FILE]',
  '  certify --contract memory|swarm|dormant --out NEW_DIR [live options]',
  'Live options: --paid-call --profiles DIR --max-sessions N --max-seconds N [--hosts LIST --agy-mode MODE]',
  'Specify --claude-usd N when Claude participates. LIST is comma-separated.',
  'Only use dedicated disposable laboratory profiles. See scripts/benchmark/README.md.',
].join('\n')
const groups = {
  planning: ['size', 'rounds', 'config', 'cases', 'hosts', 'agy-mode', 'claude-tests', 'claude-report', 'solo'], ports: ['claude', 'agy', 'codex'],
  live: ['paid-call', 'profiles', 'max-sessions', 'max-seconds', 'claude-usd', 'out'],
}
const allowed = {
  plan: groups.planning, check: ['ports', ...groups.ports], replay: ['evidence'],
  profiles: ['out', 'install-local', 'hosts', ...groups.ports], doctor: ['profiles', 'hosts', ...groups.ports],
  run: [...groups.planning, ...groups.live, ...groups.ports, 'resume'],
  certify: [...groups.live, ...groups.ports, 'config', 'contract', 'hosts', 'agy-mode'],
  report: ['in', 'format', 'meters', 'reviews'], compare: ['before', 'after', 'before-reviews', 'reviews'],
  history: ['data-dir', 'gap-minutes', 'rebuild'],
  project: ['in', 'reviews', 'history', 'hosts', 'cases', 'config', 'format'],
}
async function main([cmd, ...args]) {
  if (!cmd || ['--help', 'help', '-h'].includes(cmd)) return usage
  if (cmd === '--version' || cmd === 'version') return 'Aether Benchmark ' + version
  if (!Object.hasOwn(allowed, cmd)) throw Error(usage)
  const flags = ['ports', 'resume', 'paid-call', 'install-local', 'claude-tests', 'claude-report', 'solo', 'rebuild']
  const opts = Object.fromEntries(allowed[cmd].map(k => [k, {
    type: flags.includes(k) ? 'boolean' : 'string',
    multiple: cmd === 'project' && ['in', 'reviews', 'history'].includes(k),
  }]))
  const o = parseArgs({ args, options: opts }).values
  const read = name => o[name] ? json(o[name]) : undefined
  const active = selection(o.hosts)
  if (cmd === 'history') return require('./benchmark/history').history(o['data-dir'], {
    gapMinutes: o['gap-minutes'] === undefined ? 60 : Number(o['gap-minutes']), rebuild: o.rebuild,
  })
  if (cmd === 'project') {
    if (o.format && !['json', 'md', 'html'].includes(o.format)) throw Error('Expected json|md|html')
    const value = require('./benchmark/projection').fromFiles(o)
    if (o.format === 'md') return require('./benchmark/projection-report').markdown(value)
    if (o.format === 'html') return require('./benchmark/projection-report').html(value)
    return value
  }
  const make = () => plan({ size: o.size, rounds: o.rounds === undefined ? 1 : Number(o.rounds), config: read('config'),
    hosts: active, cases: o.cases, agyMode: o['agy-mode'], claudeTests: o['claude-tests'], claudeReport: o['claude-report'], solo: o.solo })
  if (cmd === 'plan') return make()
  if (cmd === 'check') {
    const data = check(o)
    if (data.failures?.length) process.exitCode = 1
    return data
  }
  if (cmd === 'profiles') {
    prepareProfiles(o.out, active)
    return { created: true, packages: o['install-local'] ? installLocal(o, active) : null }
  }
  if (cmd === 'doctor') return { benchmarkVersion: version, packages: preflight(o, active).packages }
  if (cmd === 'replay') return replay(o.evidence)
  if (cmd === 'run') return report(await run(make(), o))
  if (cmd === 'certify') return require('./benchmark/contracts').certify(make(), o)
  if (cmd === 'compare') return compare(
    report(readCampaign(o.before), { reviews: read('before-reviews') }),
    report(readCampaign(o.after), { reviews: read('reviews') }))
  if (o.format && !['md', 'json'].includes(o.format)) throw Error('Expected md|json')
  const data = report(readCampaign(o.in), { meters: read('meters'), reviews: read('reviews') })
  return o.format === 'md' ? markdown(data) : data
}

if (require.main === module) main(process.argv.slice(2)).then(data => {
  console.log(typeof data === 'string' ? data : JSON.stringify(data, null, 2))
}).catch(e => { console.error(e.message); process.exitCode = 2 })

module.exports = { main }
