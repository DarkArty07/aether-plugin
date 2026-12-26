#!/usr/bin/env node
'use strict'

// Developer-only evaluation. The default and "check" paths never start a model.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { parseArgs } = require('node:util')
const { cases } = require('./lead-eval/cases.js')
const { pluginRoot, metadata, checkCase, runCase, suiteDigest, runHostCase, checkHostCase } = require('./lead-eval/runner.js')
const { drivers, HOSTS, evidenceOfRun } = require('./lead-eval/hosts.js')
const { parityCases } = require('./lead-eval/parity.js')
const { summary } = require('./lead-eval/grade.js')
const { compare } = require('./lead-eval/compare.js')
const { regrade } = require('./lead-eval/regrade.js')
const { subset } = require('./lead-eval/subset.js')

const help = `Usage: node scripts/lead-eval.js COMMAND
  list    [--split pilot|holdout|parity] [--host claude|agy|codex]
  check   [--split pilot|holdout|parity] [--host HOST] [--case ID] [--plugin-dir DIR]
  plan    --model NAME --budget-usd TOTAL [--repeat N] [--effort LEVEL] [--case ID | --cases SET]
  run     [same as plan] --paid-call --out NEW_FILE
  compare BEFORE.json AFTER.json [--regraded] [--cases SET]
                                  --regraded accepts a regraded report (regrade) of an older suite
                                  beside a plain report on the current suite, or two regraded
                                  reports, when every regraded grader is the current one
                                  --cases pairs only the rows of those cases; both reports must
                                  contain each one. Without it, both reports must list the same cases.
                                  Each report must hold every cell of its cases x models x repetitions
                                  (1 to repeats), once each, all finished and of its own split; a
                                  truncated, duplicated or invalid report is refused, even with --cases.
                                  A report may hold several models; the summary is grouped by model.
  regrade REPORT --out NEW_FILE   re-grades a run report with the current rules into a new file;
                                  the report itself is never changed
  subset REPORT --repeat N --out NEW_FILE [--case ID | --cases SET]
                                  writes the rows of repetition N as a report of one repetition
                                  (renumbered to 1) for a small pilot; the report itself is never changed.
                                  --case or --cases keeps only those cases; the repetition must hold each.
  history --help
Without --cases or --case, the default is the pilot split: its 12 normal cases. An optional development case
(swarm-two-units) runs only when it is named, for example with the pilot swarm cases:
--cases swarm-two-units,swarm-approved-plan,swarm-independent-requests.
Repeat --case or --model to select more than one. Each run uses one new repo
per case/model/repetition. Without --session-usd, TOTAL is split equally among
sessions. With --session-usd CAP (dollars, above zero, not above TOTAL), each
session may spend up to CAP and the run starts a session only while it fits
TOTAL. A session that reaches CAP is recorded as invalid (budget-cap) with its
cost and does not stop the run. Review the plan first. Only 'run' makes live
calls. Do not mix pilot and holdout.

Hosts. --host is claude (the default), agy or codex, with the same cases and rubric. --split parity selects the
six RADAR parity cases. A live run of claude takes --paid-call (or --live); a live run of agy or codex takes
--live. Without it no model process starts. agy and codex run the plugin already installed, which must have the
version of this tree, report no cost and take no session cap: a run stops after its first session, so name one
case. parity-no-skip-design can resume the same conversation once to confirm the design within the same
clock and Claude budget. agy uses --dangerously-skip-permissions with --sandbox and an isolated server.
Live agy and parity-superdelegation require Linux bubblewrap (bwrap). The latter enables a second harness
for the case and can spend its quota. Each report names its evidence: live, offline or unverified.
--cases SET is a named set or a comma list of case ids; --cases and --case do not
combine. The set key4 is the four pilot cases research-382-sessions,
research-sync-cause, implementation-reservation and implementation-price-regression.
It is pilot only: --cases key4 with --split holdout is refused. A plan also prints
minBudgetUsdIfEachCostsCap, the count times the cap of one session: the budget that
starts every planned session even if each spends its whole cap. The real minimum is
lower when sessions cost less than their cap.
`

// Named case sets. key4 is the four pilot cases that the first pilot compares across models, in
// dry plans and in live pilots; it is a pilot set, so it never names a holdout case.
const CASE_SETS = {
  key4: ['research-382-sessions', 'research-sync-cause', 'implementation-reservation', 'implementation-price-regression'],
}

// The ids of --cases: a named set (key4), or a comma list of case ids.
function caseSet(value) {
  return Object.hasOwn(CASE_SETS, value) ? CASE_SETS[value] : value.split(',')
}

// The cases of a run. With --cases or --case: exactly the named cases, once each, all of the split (pilot by default;
// a holdout case needs --split holdout). Without them: every case of the split except the optional ones, which run only
// when named. A plain run therefore lists the 12 normal pilot cases.
function parse(args) {
  const { values } = parseArgs({ args, options: {
    split: { type: 'string' },
    host: { type: 'string', default: 'claude' },
    live: { type: 'boolean' },
    case: { type: 'string', multiple: true },
    cases: { type: 'string' },
    model: { type: 'string', multiple: true },
    effort: { type: 'string', default: 'xhigh' },
    repeat: { type: 'string', default: '1' },
    'budget-usd': { type: 'string' }, 'session-usd': { type: 'string' }, 'plugin-dir': { type: 'string' },
    'paid-call': { type: 'boolean' }, out: { type: 'string' },
  } })
  if (values.split !== undefined && !['pilot', 'holdout', 'parity'].includes(values.split)) throw Error('Choose pilot or holdout (or parity).')
  if (!HOSTS.includes(values.host)) throw Error('Choose --host claude, agy or codex.')
  if (values.case && values.cases !== undefined) throw Error('Use --case or --cases, not both.')
  if (values.cases !== undefined && Object.hasOwn(CASE_SETS, values.cases) && values.split !== undefined && values.split !== 'pilot') {
    throw Error('The ' + values.cases + ' set is a pilot set: it does not take --split ' + values.split + '.')
  }
  const split = values.split ?? 'pilot'
  const wanted = values.cases !== undefined ? caseSet(values.cases) : values.case
  const known = split === 'parity' ? parityCases : cases
  const selected = wanted
    ? known.filter((s) => wanted.includes(s.id) && s.split === split)
    : known.filter((s) => s.split === split && !s.optional)
  if (!selected.length || (wanted && selected.length !== wanted.length)) throw Error('Unknown, duplicate or out-of-split case.')
  const root = path.resolve(values['plugin-dir'] || pluginRoot)
  return { values, selected, root, split }
}

function plan(values, selected) {
  const models = values.model || []
  if (!models.length || models.some((m) => !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(m)) ||
    new Set(models).size !== models.length) throw Error('Specify distinct --model names.')
  const repeats = Number(values.repeat)
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 50) throw Error('Repetitions must be 1 to 50.')
  if (!['low', 'medium', 'high', 'xhigh', 'max'].includes(values.effort)) throw Error('Unknown effort.')
  const count = selected.length * repeats * models.length
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(values['budget-usd'] || '')) throw Error('Specify a total --budget-usd in dollars and cents.')
  const budgetUsd = Number(values['budget-usd'])
  let perCase
  let sessionUsd = null
  if (values['session-usd'] !== undefined) {
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(values['session-usd']) || Number(values['session-usd']) <= 0) {
      throw Error('Specify --session-usd in dollars and cents, above zero.')
    }
    sessionUsd = Number(values['session-usd'])
    if (Math.round(sessionUsd * 100) > Math.round(budgetUsd * 100)) throw Error('--session-usd cannot exceed the total --budget-usd.')
    perCase = sessionUsd
  } else {
    perCase = Math.floor(Math.round(budgetUsd * 100) / count) / 100
    if (perCase <= 0) throw Error('Insufficient budget per session.')
  }
  return { models, repeats, count, effort: values.effort, budgetUsd, perCase, sessionUsd, cases: selected.map((s) => s.id) }
}

// The run starts a session only while the next one fits the total budget at its
// cap. The loop goes on after a session that reached its own cap (budget-cap, with
// a known cost); any other invalid row, or an unknown cost, stops the run.
function mayStartNext(spent, perCase, budgetUsd) {
  return spent + perCase <= budgetUsd + 1e-8
}

function mayContinueAfter(row) {
  if (row.costUsd === null) return false
  return !(row.status === 'invalid' && row.reason !== 'budget-cap')
}

// The revision under test for agy and Codex: the version their manifest declares, and this checkout.
function hostMetadata(host) {
  const repo = path.resolve(__dirname, '..')
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const { version } = JSON.parse(fs.readFileSync(path.join(repo, 'hosts', host, 'host.json'), 'utf8'))
  return { suite: suiteDigest(), version, revision: git('rev-parse', 'HEAD'), dirty: !!git('status', '--porcelain') }
}

function main(args) {
  const [mode, ...rest] = args
  if (!mode || mode === '--help') return help
  if (mode === 'compare') {
    const { values, positionals } = parseArgs({ args: rest, options: {
      regraded: { type: 'boolean' }, cases: { type: 'string' },
    }, allowPositionals: true })
    if (positionals.length !== 2) throw Error('Expected two report paths.')
    const reports = positionals.map((file) => JSON.parse(fs.readFileSync(file, 'utf8')))
    const named = values.cases === undefined ? null : caseSet(values.cases)
    return compare(reports[0], reports[1], { regraded: values.regraded === true, cases: named })
  }
  if (mode === 'regrade') {
    const { values, positionals } = parseArgs({ args: rest, options: { out: { type: 'string' } }, allowPositionals: true })
    if (positionals.length !== 1 || !values.out) throw Error('Expected REPORT and --out NEW_FILE.')
    const derived = regrade(positionals[0], values.out)
    return { written: path.resolve(values.out), regrade: derived.regrade, summary: derived.summary }
  }
  if (mode === 'subset') {
    const { values, positionals } = parseArgs({ args: rest, options: {
      repeat: { type: 'string' }, out: { type: 'string' }, case: { type: 'string', multiple: true }, cases: { type: 'string' },
    }, allowPositionals: true })
    if (positionals.length !== 1 || values.repeat === undefined || !values.out) throw Error('Expected REPORT, --repeat N and --out NEW_FILE.')
    if (values.case && values.cases !== undefined) throw Error('Use --case or --cases, not both.')
    const kept = values.cases !== undefined ? caseSet(values.cases) : values.case || null
    const derived = subset(positionals[0], values.out, Number(values.repeat), undefined, kept)
    return { written: path.resolve(values.out), subset: derived.subset, count: derived.count, summary: derived.summary }
  }
  if (!['list', 'check', 'plan', 'run'].includes(mode)) throw Error('Unknown command. See --help.')
  const { values, selected, root, split } = parse(rest)
  if (mode === 'list') return selected.map(({ id, category, routes }) => ({ id, category, routes }))
  const host = values.host
  if (mode === 'run' && host === 'claude' && (!(values['paid-call'] || values.live) || !values.out)) throw Error('Live runs require --paid-call and --out NEW_FILE.')
  if (mode === 'run' && host !== 'claude' && (!values.live || !values.out)) throw Error(`Live runs of ${host} require --live and --out NEW_FILE.`)
  const source = host === 'claude' ? metadata(root) : hostMetadata(host)
  const base = { schema: 1, mode, host, evidence: mode === 'check' ? 'offline' : 'unverified', split, ...source }
  if (mode === 'check') return { ...base, rows: selected.map((s) => (host === 'claude' ? checkCase(s, root, source) : checkHostCase(s))) }
  const options = plan(values, selected)
  if (mode === 'plan') {
    // The budget that starts every planned session even when each one spends its whole cap. A run
    // whose sessions cost less than their cap needs less, so this is an upper bound on the minimum.
    const cap = options.sessionUsd ?? options.perCase
    return { ...base, ...options, minBudgetUsdIfEachCostsCap: Math.round(options.count * cap * 100) / 100 }
  }
  const driver = drivers[host]
  if (host !== 'claude') driver.preflight(source.version)
  const cliVersion = execFileSync(driver.command, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
  const report = { ...base, ...options, [host === 'claude' ? 'claudeVersion' : 'hostVersion']: cliVersion, rows: [], complete: false }
  const out = fs.openSync(values.out, 'wx', 0o600)
  const save = () => {
    report.summary = summary(report.rows)
    report.evidence = evidenceOfRun(report.rows)
    const content = Buffer.from(JSON.stringify(report, null, 2) + '\n')
    fs.writeSync(out, content, 0, content.length, 0)
    fs.ftruncateSync(out, content.length)
  }
  try {
    save()
    let spent = 0
    for (let repeat = 1; repeat <= options.repeats; repeat++) {
      for (const scenario of selected) {
        for (const model of options.models) {
          if (!mayStartNext(spent, options.perCase, options.budgetUsd)) return report
          const session = { source, root, model, repeat, effort: options.effort, budgetUsd: options.perCase }
          const row = host === 'claude' ? runCase(scenario, session) : runHostCase(scenario, { ...session, host })
          report.rows.push(row)
          save()
          // Unknown spend or an unconfirmed session must never start another paid case.
          if (!mayContinueAfter(row)) {
            // agy and Codex never report a cost: a run of one planned session is complete when that one was graded.
            if (host !== 'claude' && row.status !== 'invalid' && report.rows.length === options.count) {
              report.complete = true
              save()
            }
            return report
          }
          spent += row.costUsd
        }
      }
    }
    report.complete = true
    save()
    return report
  } finally {
    fs.closeSync(out)
  }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  if (args[0] === 'history') {
    require('./lead-eval/history.js').main(args.slice(1)).then((code) => { process.exitCode = code })
  } else {
    try {
      const result = main(args)
      process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result, null, 2) + '\n')
      if (result.complete === false) process.exitCode = 1
    } catch (error) {
      console.error(error.message)
      process.exitCode = 2
    }
  }
}

module.exports = { main, mayStartNext, mayContinueAfter }
