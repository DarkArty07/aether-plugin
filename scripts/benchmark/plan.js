'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { cases } = require('../lead-eval/cases')
const { suiteDigest } = require('../lead-eval/runner')
const { hosts } = require('../lead-parity/fixtures')

const version = '0.4.2'
const closing = { spend: 'aether-report --spend --session "$CLAUDE_CODE_SESSION_ID" --line', skills: 'aether-report --skills --line' }
const root = path.resolve(__dirname, '../..')
const defaults = {
  claude: { model: 'claude-sonnet-5-6', effort: 'xhigh', timeoutSec: 600 },
  agy: { model: 'gemini-4-hydrogen', effort: 'xhigh', timeoutSec: 600 },
  codex: { model: 'gpt-6.2-sol', effort: 'xhigh', timeoutSec: 600 },
}
// An allowlist, never a selector over the reserved split. Keep the smoke run a prefix.
const selected = ['direct-config-value', 'implementation-price-regression', 'research-sync-cause',
  'direct-typo', 'research-382-sessions', 'implementation-reservation']
const scenario = id => cases.find(c => c.id === id && c.split === 'pilot' && selected.includes(id))
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const word = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9./:_-]{0,100}$/.test(value)
const positive = n => Number.isSafeInteger(n) && n > 0

function selection(value = hosts, allowed = hosts) {
  const list = typeof value === 'string' ? value.split(',') : value
  if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(k => !allowed.includes(k))) {
    throw Error('Choose one or more distinct entries from ' + allowed.join(', '))
  }
  return allowed.filter(k => list.includes(k))
}

function treeDigest(dir, codeOnly = false) {
  const h = createHash('sha256')
  for (const name of fs.readdirSync(dir, { recursive: true }).sort()) {
    if (codeOnly && !name.endsWith('.js')) continue
    if (/(^|\/)(node_modules|\.git|\.aether|results|types|__pycache__)(\/|$)|^tsconfig\.json$/.test(name)) continue
    const file = path.join(dir, name)
    if (fs.lstatSync(file).isFile()) h.update(name + '\0').update(fs.readFileSync(file)).update('\0')
  }
  return h.digest('hex')
}

function suite() {
  return hash([suiteDigest(), treeDigest(__dirname, true), treeDigest(path.join(root, 'scripts/lead-parity'), true),
    ...['scripts/benchmark.js', 'plugins/aether/lib/common.js', 'plugins/aether/lib/prices.js',
      'plugins/aether/lib/spend-tokens.js', 'plugins/aether/config/prices.json']
      .map(file => fs.readFileSync(path.join(root, file), 'utf8'))])
}

function plan({ size = 'smoke', rounds = 1, config = defaults, hosts: requested, cases: subset,
  agyMode = 'accept-edits', claudeTests = false, claudeReport = false, solo = false } = {}) {
  if (typeof solo !== 'boolean') throw Error('Expected boolean solo')
  if (!['smoke', 'pilot'].includes(size) || !positive(rounds) || rounds > 20) throw Error('Expected smoke|pilot and 1–20 rounds')
  const active = selection(requested)
  if (typeof claudeTests !== 'boolean' || (claudeTests && !active.includes('claude'))) throw Error('Expected Claude for --claude-tests')
  if (typeof claudeReport !== 'boolean' || (claudeReport && !active.includes('claude'))) throw Error('Expected Claude for --claude-report')
  if (!['accept-edits', 'auto', 'lab'].includes(agyMode)) throw Error('Unknown AGY permission mode')
  if (!config || Object.keys(config).some(h => !hosts.includes(h))) throw Error('Unknown harness configuration')
  const settings = {}
  for (const host of active) {
    const { model, effort, timeoutSec } = config[host] || {}
    if (!word(model) || !['low', 'medium', 'high', 'xhigh', 'max'].includes(effort) ||
        !positive(timeoutSec) || timeoutSec > 86400) throw Error('Invalid model, effort or timeout for ' + host)
    settings[host] = { model, effort, timeoutSec }
  }
  const ids = subset === undefined ? selected.slice(0, size === 'smoke' ? 2 : selected.length) : selection(subset, selected)
  const cells = []
  for (let round = 1; round <= rounds; round++) {
    for (const [index, id] of ids.entries()) {
      for (let j = 0; j < hosts.length; j++) {
        const host = hosts[(j + index + round - 1) % hosts.length]
        if (!active.includes(host)) continue
        const pair = [round, id, host].join('.')
        const modes = ['native', 'aether']
        if ((round + index + hosts.indexOf(host)) % 2 === 0) modes.reverse()
        for (const mode of modes) cells.push({ key: pair + '.' + mode, pair, id, host, mode, round,
          category: scenario(id).category, ...settings[host], ...(host === 'agy' ? { agyMode } : {}),
          ...(host === 'claude' && claudeTests ? { claudeTests } : {}),
          ...(host === 'claude' && claudeReport ? { claudeReport } : {}), ...(solo ? { solo } : {}) })
      }
    }
  }
  return { schema: 2, benchmarkVersion: version, suite: suite(), hosts: active, cases: ids, agyMode, size, rounds,
    config: settings, sessions: cells.length, pairs: cells.length / 2, cells, ...(claudeTests ? { claudeTests } : {}),
    ...(claudeReport ? { claudeReport } : {}), ...(solo ? { solo } : {}) }
}

module.exports = { version, closing, selection, root, defaults, scenario, selected, plan, suite, treeDigest, hash, json, word, positive, hosts }
