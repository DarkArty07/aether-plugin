'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { unexpectedWarnings, validateTarget } = require('../scripts/validate.js')

// Trimmed copies of the report of `claude plugin validate <path> --strict --json` (Claude Code 2.1.345).
const BIN_MESSAGE =
  'claude.ai refuses a plugin with files in its bin/ folder, though Claude Code loads it. To publish there, move the files to another folder and run them by path.'

const BIN_WARNING = { path: 'bin', message: BIN_MESSAGE, code: null }
const ICON_FINDING = {
  code: 'ICON_MISSING',
  title: 'No icon',
  severity: 'warning',
  blocking: false,
  hold: false,
  file: '.claude-plugin/plugin.json',
  field: 'icon',
  message: 'No icon found in the plugin.',
}

const PLUGIN_TARGET = '/repo/plugins/aether/.claude-plugin/plugin.json'

const REPORT_WITH_ONLY_THE_TWO = {
  success: false,
  strict: true,
  target: PLUGIN_TARGET,
  manifest: { file: PLUGIN_TARGET, type: 'plugin', errors: [], warnings: [], notes: [] },
  contents: [
    {
      file: '/repo/plugins/aether/hooks/hooks.json',
      type: 'hooks',
      errors: [],
      warnings: [],
      notes: ['./register.js hooks: classic.SessionStart{agent_type=aether:lead}'],
    },
    {
      file: '/repo/plugins/aether/bin',
      type: 'plugin',
      errors: [],
      warnings: [BIN_WARNING],
      notes: [],
    },
  ],
  directory: { profile: null, findings: [ICON_FINDING], undecided: [], incomplete: true, failure: null, notes: [] },
}

test('the bin/ warning and ICON_MISSING are accepted', () => {
  assert.deepEqual(unexpectedWarnings(REPORT_WITH_ONLY_THE_TWO), [])
})

test('any other warning is returned', () => {
  const other = { path: 'hooks/hooks.json', message: 'The hook matcher is too broad.', code: 'HOOK_BROAD' }
  const report = {
    ...REPORT_WITH_ONLY_THE_TWO,
    contents: [{ ...REPORT_WITH_ONLY_THE_TWO.contents[1], warnings: [BIN_WARNING, other] }],
  }
  assert.deepEqual(unexpectedWarnings(report), ['The hook matcher is too broad.'])
})

test('an error is returned even when it names bin', () => {
  const error = { path: 'bin', message: BIN_MESSAGE, code: null }
  const report = {
    ...REPORT_WITH_ONLY_THE_TWO,
    contents: [{ ...REPORT_WITH_ONLY_THE_TWO.contents[1], errors: [error], warnings: [] }],
  }
  assert.deepEqual(unexpectedWarnings(report), [BIN_MESSAGE])
})

test('a warning that starts like the bin one but has another path is returned', () => {
  const lookalike = { path: 'skills', message: BIN_MESSAGE, code: null }
  const report = {
    ...REPORT_WITH_ONLY_THE_TWO,
    contents: [{ ...REPORT_WITH_ONLY_THE_TWO.contents[1], warnings: [lookalike] }],
  }
  assert.deepEqual(unexpectedWarnings(report), [BIN_MESSAGE])
})

test('the marketplace report is read with the same rule', () => {
  const marketplace = {
    success: true,
    strict: true,
    target: '/repo/.claude-plugin/marketplace.json',
    manifest: { file: '/repo/.claude-plugin/marketplace.json', type: 'marketplace', errors: [], warnings: [], notes: [] },
    contents: [{ file: '/repo/plugins/aether/bin', type: 'plugin', errors: [], warnings: [BIN_WARNING], notes: [] }],
    directory: { profile: null, findings: [], undecided: [], incomplete: false, failure: null, notes: [] },
  }
  assert.deepEqual(unexpectedWarnings(marketplace), [])

  const withManifestWarning = {
    ...marketplace,
    manifest: { ...marketplace.manifest, warnings: [{ path: 'owner', message: 'No owner email.', code: null }] },
  }
  assert.deepEqual(unexpectedWarnings(withManifestWarning), ['No owner email.'])
})

test('a warning or an error in the directory part is returned', () => {
  const directory = { ...REPORT_WITH_ONLY_THE_TWO.directory, errors: [{ path: '.', message: 'No README.', code: null }] }
  const warning = { path: 'README.md', message: 'The README is short.', code: 'README_SHORT' }
  const report = { ...REPORT_WITH_ONLY_THE_TWO, directory: { ...directory, warnings: [warning] } }
  assert.deepEqual(unexpectedWarnings(report), ['No README.', 'The README is short.'])
})

test('directory.failure is reported as a problem', () => {
  const report = {
    ...REPORT_WITH_ONLY_THE_TWO,
    directory: { ...REPORT_WITH_ONLY_THE_TWO.directory, failure: 'directory check timed out' },
  }
  assert.deepEqual(unexpectedWarnings(report), ['directory check timed out'])
})

test('a top-level error or errors on the report is reported as a problem', () => {
  const withError = { ...REPORT_WITH_ONLY_THE_TWO, error: 'cannot read target' }
  assert.deepEqual(unexpectedWarnings(withError), ['cannot read target'])

  const withErrors = {
    ...REPORT_WITH_ONLY_THE_TWO,
    errors: [{ message: 'first top-level error' }, 'second top-level error'],
  }
  assert.deepEqual(unexpectedWarnings(withErrors), ['first top-level error', 'second top-level error'])
})

test('non-zero exit with none of the accepted warnings is reported as a problem, while accepted warnings still pass', () => {
  const emptyReport = {
    success: false,
    strict: true,
    target: PLUGIN_TARGET,
    manifest: { file: PLUGIN_TARGET, type: 'plugin', errors: [], warnings: [], notes: [] },
    contents: [],
    directory: { profile: null, findings: [], undecided: [], incomplete: false, failure: null, notes: [] },
  }
  const failed = validateTarget('plugins/aether', {
    run: { status: 1, stdout: JSON.stringify(emptyReport), stderr: '' },
  })
  assert.equal(failed.problems.length, 1)
  assert.match(failed.problems[0], /exited 1/)

  const acceptedOnly = validateTarget('plugins/aether', {
    run: { status: 1, stdout: JSON.stringify(REPORT_WITH_ONLY_THE_TWO), stderr: '' },
  })
  assert.deepEqual(acceptedOnly.problems, [])
})

test('the adapters of hosts/ are assembled and checked, and a broken one is reported (spec 074)', (t) => {
  const { validateHosts } = require('../scripts/validate.js')
  const { tempDir } = require('./helpers.js')
  const fs = require('node:fs')
  const path = require('node:path')
  const root = tempDir(t)
  assert.deepEqual(validateHosts({ root }), [], 'no hosts folder, nothing to check')
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value))
  }
  write('hosts/core.json', { source: 'plugins/aether', include: ['lib/**'], terms: {} })
  write('plugins/aether/lib/a.js', "'use strict'\n")
  write('hosts/toy/host.json', { id: 'toy', version: '1.0.0', manifest: { path: 'plugin.json' }, files: ['plugin.json'] })
  write('hosts/toy/plugin.json', { name: 'toy', version: '1.0.0' })
  assert.deepEqual(validateHosts({ root }), [{ target: 'hosts/toy', problems: [] }])
  write('hosts/toy/plugin.json', { name: 'toy', version: '2.0.0' })
  assert.match(validateHosts({ root })[0].problems[0], /^V6 plugin\.json: its version 2\.0\.0/)
  write('hosts/toy/run.py', '')
  assert.match(validateHosts({ root })[0].problems[0], /^V3 run\.py/)
})
